import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { createApp } from "./server.js";

const secret = randomBytes(32).toString("base64");
const extId = "a".repeat(32);
const origin = `chrome-extension://${extId}`;
const validKey = "sk-or-v1-testkey1234567890abcdef";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("HELPEX backend", () => {
  let server;
  let baseUrl;
  let calls = [];
  let responder;

  before(async () => {
    const app = createApp({
      secret,
      allowedIds: [extId],
      production: true,
      providerFetch: async (url, init) => {
        const body = init?.body ? JSON.parse(init.body) : undefined;
        calls.push({ url, method: init?.method, headers: init?.headers, body });
        return responder(url, body);
      },
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function post(path, payload, { token, reqOrigin = origin } = {}) {
    const response = await fetch(baseUrl + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(reqOrigin && { Origin: reqOrigin }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(payload),
    });
    return { status: response.status, body: await response.json() };
  }

  async function getToken() {
    responder = () => jsonResponse({ data: { label: "HELPEX" } });
    const res = await post("/api/connection/key", { key: validKey });
    assert.equal(res.status, 200);
    return res.body.token;
  }

  it("exposes health endpoint without extension origin", async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
  });

  it("rejects unauthorized origins and invalid secrets in production", () => {
    assert.throws(() => createApp({ production: true, allowedIds: [extId] }));
    assert.throws(() => createApp({ production: true, secret, allowedIds: [] }));
  });

  it("blocks disallowed extension origins", async () => {
    const res = await post("/api/connection/start", {}, { reqOrigin: `chrome-extension://${"b".repeat(32)}` });
    assert.equal(res.status, 403);
  });

  it("rejects invalid API key format and tampered bearer tokens", async () => {
    const badKey = await post("/api/connection/key", { key: "not-a-valid-key" });
    assert.equal(badKey.status, 400);

    const badToken = await post("/api/ai/web", { task: "chat", prompt: "hi" }, { token: "tampered_token" });
    assert.equal(badToken.status, 401);
  });

  it("completes OAuth PKCE start and finish flow", async () => {
    calls = [];
    const start = await post("/api/connection/start", {});
    assert.equal(start.status, 200);
    assert.match(start.body.url, /^https:\/\/openrouter\.ai\/auth\?/);
    assert.ok(start.body.state);

    responder = () => jsonResponse({ key: validKey });
    const finish = await post("/api/connection/finish", { state: start.body.state, code: "auth-code-123" });
    assert.equal(finish.status, 200);
    assert.ok(finish.body.token);
    assert.equal(calls.at(-1).body.code, "auth-code-123");
    assert.equal(calls.at(-1).body.code_challenge_method, "S256");

    // Token minted for /connection/start ("oauth") cannot be reused as an AI bearer token ("connection")
    const misuse = await post("/api/ai/web", { task: "chat", prompt: "hi" }, { token: start.body.state });
    assert.equal(misuse.status, 401);
  });

  it("uses map-reduce chunking without tiny trailing chunks for long summaries", async () => {
    const token = await getToken();
    calls = [];
    responder = () => jsonResponse({ choices: [{ message: { content: "Short summary." }, finish_reason: "stop" }] });

    const text = "a".repeat(28001);
    const res = await post("/api/ai/web", { task: "summarize", text, prompt: "Summarize" }, { token });
    assert.equal(res.status, 200);
    assert.equal(res.body.text, "Short summary.");
    // 2 map calls (0..14500, 14000..28001) + 1 reduce call; no 1-char 3rd map call.
    assert.equal(calls.length, 3);
  });

  it("enforces ZDR and strips markdown fences for profile extraction", async () => {
    const token = await getToken();
    calls = [];
    responder = () => jsonResponse({
      choices: [{
        message: { content: '```json\n{"name":"Ada","email":"ada@example.com","skills":"JS"}\n```' },
        finish_reason: "stop",
      }],
    });

    const res = await post("/api/ai/profile", { text: "Ada — ada@example.com — JS" }, { token });
    assert.equal(res.status, 200);
    assert.equal(res.body.profile.name, "Ada");
    assert.equal(res.body.profile.phone, "");
    assert.equal(calls[0].body.provider.zdr, true);
    assert.equal(calls[0].body.provider.data_collection, "deny");
  });

  it("filters drafted form answers to only requested field IDs", async () => {
    const token = await getToken();
    calls = [];
    responder = () => jsonResponse({
      choices: [{
        message: {
          content: JSON.stringify({
            answers: [
              { id: "1", value: "Valid answer" },
              { id: "99", value: "Injected unknown field" },
            ],
          }),
        },
        finish_reason: "stop",
      }],
    });

    const res = await post("/api/ai/forms", {
      text: "Job form",
      profile: { skills: "React, Node" },
      fields: [{ id: "1", label: "Why us?" }],
      verify: false,
    }, { token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.answers, [{ id: "1", value: "Valid answer" }]);
    assert.equal(res.body.verified, false);
    assert.equal(calls[0].body.provider.zdr, true);
  });

  it("runs bounded Draft -> Verify pipeline and falls back cleanly when verification fails", async () => {
    const token = await getToken();
    calls = [];
    let count = 0;
    responder = () => {
      count += 1;
      if (count === 1) {
        return jsonResponse({ choices: [{ message: { content: JSON.stringify({ answers: [{ id: "1", value: "I led React teams." }] }) }, finish_reason: "stop" }] });
      }
      return jsonResponse({ choices: [{ message: { content: JSON.stringify({ checks: [{ id: "1", supported: false, note: "Leadership not in profile" }] }) }, finish_reason: "stop" }] });
    };
    const verified = await post("/api/ai/forms", {
      text: "Job form",
      context: "Company builds React tools",
      profile: { skills: "React" },
      fields: [{ id: "1", label: "Why us?" }],
    }, { token });
    assert.equal(verified.status, 200);
    assert.equal(verified.body.verified, true);
    assert.equal(verified.body.answers[0].supported, false);
    assert.equal(verified.body.answers[0].note, "Leadership not in profile");
    assert.equal(calls.length, 2);

    count = 0;
    responder = () => {
      count += 1;
      if (count === 1) {
        return jsonResponse({ choices: [{ message: { content: JSON.stringify({ answers: [{ id: "1", value: "React fit." }] }) }, finish_reason: "stop" }] });
      }
      return jsonResponse({ choices: [{ message: { content: "bad json" }, finish_reason: "stop" }] });
    };
    const fallback = await post("/api/ai/forms", {
      text: "Job form",
      profile: { skills: "React" },
      fields: [{ id: "1", label: "Why us?" }],
    }, { token });
    assert.equal(fallback.status, 200);
    assert.equal(fallback.body.verified, false);
    assert.equal(fallback.body.answers[0].value, "React fit.");
  });

  it("maps unmatched form fields via /api/ai/forms/map and filters to valid IDs", async () => {
    const token = await getToken();
    calls = [];
    responder = () => jsonResponse({
      choices: [{
        message: {
          content: JSON.stringify({
            mappings: [
              { id: "1", kind: "linkedin" },
              { id: "2", kind: "draft" },
              { id: "99", kind: "skip" },
            ],
          }),
        },
        finish_reason: "stop",
      }],
    });
    const res = await post("/api/ai/forms/map", {
      fields: [
        { id: "1", label: "Profile URL", inputType: "url" },
        { id: "2", label: "Share your biggest win", inputType: "textarea" },
      ],
    }, { token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.mappings, [{ id: "1", kind: "linkedin" }, { id: "2", kind: "draft" }]);
    assert.equal(calls[0].body.provider.zdr, true);
  });

  it("supports live company research via OpenRouter web plugin and Tavily", async () => {
    const token = await getToken();
    calls = [];
    responder = () => jsonResponse({ choices: [{ message: { content: "Acme builds developer tools." }, finish_reason: "stop" }] });
    const pluginRes = await post("/api/ai/research", { query: "Acme Corp", pageTitle: "Careers at Acme" }, { token });
    assert.equal(pluginRes.status, 200);
    assert.equal(pluginRes.body.text, "Acme builds developer tools.");
    assert.deepEqual(calls[0].body.plugins, [{ id: "web", max_results: 5 }]);

    const tavilyApp = createApp({
      secret,
      allowedIds: [extId],
      production: true,
      tavilyKey: "tvly-test",
      searchFetch: async () => jsonResponse({ results: [{ title: "Acme", url: "https://acme.test", content: "Dev tools" }] }),
      providerFetch: async (url, init) => {
        if (url.endsWith("/key")) return jsonResponse({ data: { label: "HELPEX" } });
        calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined });
        return jsonResponse({ choices: [{ message: { content: "Brief from Tavily." }, finish_reason: "stop" }] });
      },
    });
    const tavilyServer = tavilyApp.listen(0, "127.0.0.1");
    await new Promise((resolve) => tavilyServer.once("listening", resolve));
    const tavilyBase = `http://127.0.0.1:${tavilyServer.address().port}`;
    try {
      const auth = await fetch(`${tavilyBase}/api/connection/key`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ key: validKey }),
      }).then((r) => r.json());
      const res = await fetch(`${tavilyBase}/api/ai/research`, {
        method: "POST",
        headers: { Origin: origin, Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query: "Acme Corp" }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.text, "Brief from Tavily.");
      assert.deepEqual(body.sources, [{ title: "Acme", url: "https://acme.test" }]);
    } finally {
      await new Promise((resolve) => tavilyServer.close(resolve));
    }
  });

  it("supports compare task on /api/ai/web", async () => {
    const token = await getToken();
    responder = () => jsonResponse({ choices: [{ message: { content: "Use Frontend Resume." }, finish_reason: "stop" }] });
    const res = await post("/api/ai/web", { task: "compare", text: "Job + Resume A + Resume B", prompt: "Best fit?" }, { token });
    assert.equal(res.status, 200);
    assert.equal(res.body.text, "Use Frontend Resume.");
  });

  it("validates theme hex output, reports contrast warnings, and rejects malformed model JSON with 502", async () => {
    const token = await getToken();
    responder = () => jsonResponse({ choices: [{ message: { content: "not json" }, finish_reason: "stop" }] });
    const bad = await post("/api/ai/themes", {
      instruction: "make it dark",
      current: { background: "#ffffff", surface: "#f3f5f4", text: "#182d28", link: "#1f604f", border: "#d7e1d8" },
      page: "example.com",
    }, { token });
    assert.equal(bad.status, 502);

    responder = () => jsonResponse({
      choices: [{
        message: { content: JSON.stringify({ background: "#777777", surface: "#707070", text: "#888888", link: "#999999", border: "#666666" }) },
        finish_reason: "stop",
      }],
    });
    const low = await post("/api/ai/themes", {
      instruction: "gray",
      current: { background: "#ffffff", surface: "#f3f5f4", text: "#182d28", link: "#1f604f", border: "#d7e1d8" },
      page: "example.com",
    }, { token });
    assert.equal(low.status, 200);
    assert.equal(low.body.contrastWarnings.length, 4);
  });

  it("chunks long translations and large ask prompts", async () => {
    const token = await getToken();
    calls = [];
    responder = () => jsonResponse({ choices: [{ message: { content: "Translated." }, finish_reason: "stop" }] });
    const longText = `${"p".repeat(5000)}\n\n${"q".repeat(5000)}`;
    const tr = await post("/api/ai/web", { task: "translate", text: longText, prompt: "Spanish" }, { token });
    assert.equal(tr.status, 200);
    assert.equal(tr.body.text, "Translated.\n\nTranslated.");
    assert.equal(calls.length, 2);

    calls = [];
    responder = () => jsonResponse({ choices: [{ message: { content: "Answer." }, finish_reason: "stop" }] });
    const bigAsk = await post("/api/ai/web", { task: "ask", text: "x".repeat(26000), prompt: "What?" }, { token });
    assert.equal(bigAsk.status, 200);
    assert.equal(calls.length, 3);
  });

  it("streams SSE deltas from /api/ai/web/stream", async () => {
    const token = await getToken();
    responder = () => new Response(
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"lo!"}}]}\n\n' +
      "data: [DONE]\n\n",
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );
    const res = await fetch(`${baseUrl}/api/ai/web/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ task: "chat", prompt: "Hi" }),
    });
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.match(body, /event: delta\ndata: \{"text":"Hel"\}/);
    assert.match(body, /event: delta\ndata: \{"text":"lo!"\}/);
    assert.match(body, /event: done/);
  });

  it("lists models with free and vision flags and routes intents", async () => {
    const token = await getToken();
    responder = () => jsonResponse({
      data: [
        { id: "openai/gpt-4o-mini", name: "GPT-4o mini", pricing: { prompt: "0.0001", completion: "0.0004" }, context_length: 128000, architecture: { input_modalities: ["text", "image"] } },
        { id: "meta/llama:free", name: "Llama Free", pricing: { prompt: "0", completion: "0" }, context_length: 32000, architecture: { input_modalities: ["text"] } },
      ],
    });
    const list = await post("/api/ai/models", {}, { token });
    assert.equal(list.status, 200);
    assert.equal(list.body.models[0].id, "meta/llama:free");
    assert.equal(list.body.models[0].free, true);
    assert.equal(list.body.models[1].supportsVision, true);

    responder = () => jsonResponse({
      choices: [{ message: { content: JSON.stringify({ steps: [{ tool: "summarize", prompt: "Summarize page" }, { tool: "themes", prompt: "Make dark" }] }) }, finish_reason: "stop" }],
    });
    const routed = await post("/api/ai/route", { prompt: "Summarize and make dark", hasPage: true }, { token });
    assert.equal(routed.status, 200);
    assert.equal(routed.body.steps.length, 2);
  });

  it("supports OCR with vision image payloads and chunks large profiles", async () => {
    const token = await getToken();
    calls = [];
    responder = () => jsonResponse({ choices: [{ message: { content: "Page OCR text" }, finish_reason: "stop" }] });
    const ocr = await post("/api/ai/ocr", { images: ["data:image/png;base64,iVBORw0KGgo="] }, { token });
    assert.equal(ocr.status, 200);
    assert.equal(ocr.body.text, "Page OCR text");
    assert.equal(calls[0].body.provider.zdr, true);

    calls = [];
    responder = () => jsonResponse({
      choices: [{ message: { content: JSON.stringify({ name: "Ada", skills: "Node" }) }, finish_reason: "stop" }],
    });
    const bigProfile = await post("/api/ai/profile", { text: "r".repeat(26000) }, { token });
    assert.equal(bigProfile.status, 200);
    assert.equal(bigProfile.body.profile.name, "Ada");
    assert.equal(calls.length, 2);
  });

  it("enforces sliding-window rate limits", async () => {
    const limitedApp = createApp({
      secret,
      allowedIds: [extId],
      production: true,
      rateLimit: { auth: 1, ai: 1 },
      providerFetch: async () => jsonResponse({ data: {} }),
    });
    const limitedServer = limitedApp.listen(0, "127.0.0.1");
    await new Promise((resolve) => limitedServer.once("listening", resolve));
    const url = `http://127.0.0.1:${limitedServer.address().port}/api/connection/start`;
    try {
      const first = await fetch(url, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}" });
      const second = await fetch(url, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}" });
      assert.equal(first.status, 200);
      assert.equal(second.status, 429);
      assert.ok(second.headers.get("Retry-After"));
    } finally {
      await new Promise((resolve) => limitedServer.close(resolve));
    }
  });
});
