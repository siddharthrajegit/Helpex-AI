import { useEffect, useState } from "react";
import { apiOrigin, connectOAuth, defaultModel, request, runPage, themeCommand } from "./assistant-api.js";
import { listDocuments } from "./library.js";

function Title({ title, children }) {
  return <header className="intro"><h1>{title}</h1><p>{children}</p></header>;
}

function Feedback({ notice }) {
  if (!notice) return null;
  return <div className={notice.error ? "status error" : "status"} role={notice.error ? "alert" : "status"}>{notice.text}</div>;
}

function useOperation() {
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState(null);

  async function run(label, operation) {
    setBusy(label);
    setNotice(null);
    try {
      const message = await operation();
      if (message) setNotice({ text: message });
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      setBusy("");
    }
  }
  return { busy, notice, run };
}

function useCloud(connection) {
  return (task, input) => {
    if (!connection.token) throw new Error("Connect your OpenRouter account in AI settings first.");
    return request("ai/" + task, { ...input, model: connection.model }, connection.token);
  };
}

function PageContext({ target }) {
  return <div className="page-context">
    <span className="context-label">Website</span>
    {target ? <><strong>{target.title}</strong><span>{new URL(target.url).hostname}</span></> :
      <span>Open a regular website and click the HELPEX toolbar icon to give it access to that page.</span>}
  </div>;
}

const webTasks = [
  ["auto", "Auto"], ["summarize", "Summarize"], ["ask", "Ask a question"], ["explain", "Explain"],
  ["extract", "Extract details"], ["translate", "Translate"], ["chat", "General chat"],
];
const taskInputs = {
  auto: "What should HELPEX do on this page?",
  ask: "What would you like to know?",
  explain: "What should HELPEX explain?",
  extract: "What details are you looking for?",
  translate: "Which language should HELPEX translate into?",
  chat: "What would you like to ask?",
};

function routeInstruction(text, hasPage) {
  if (/^\s*(?:please\s+)?(?:fill|complete|scan|autofill|draft)\b.*\b(?:form|application|fields?|answers?)\b/i.test(text)) return "forms";
  if (/^\s*(?:please\s+)?(?:make|turn|switch|change|use|apply|customize|set)\b.*\b(?:dark|light|theme|palette|colors?|colours?|contrast|background|sidebar)\b/i.test(text)) return "themes";
  if (/^\s*(?:please\s+)?summari[sz]e\b/i.test(text)) return "summarize";
  if (/^\s*(?:please\s+)?explain\b/i.test(text)) return "explain";
  if (/^\s*(?:please\s+)?translate\b/i.test(text)) return "translate";
  if (/^\s*(?:please\s+)?(?:extract|list|find)\b/i.test(text)) return "extract";
  return hasPage ? "ask" : "chat";
}

export function Assistant({ connection, target, openTool }) {
  const cloud = useCloud(connection);
  const { busy, run, notice } = useOperation();
  const [task, setTask] = useState("auto");
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState([]);
  const [scope, setScope] = useState("");
  const taskLabel = webTasks.find(([key]) => key === task)[1];

  function submit(event) {
    event.preventDefault();
    const question = prompt.trim() || taskLabel;
    const [first, followup] = task === "auto" ? question.split(/,?\s+(?:and\s+)?then\s+/i, 2) : [question];
    const step = task === "auto" ? routeInstruction(first, Boolean(target)) : task;
    if (step === "forms" || step === "themes") {
      if (!target) {
        run("", () => { throw new Error("Open HELPEX from the webpage you want to work with."); });
        return;
      }
      setPrompt("");
      openTool(step, question);
      return;
    }
    run("Reading and preparing an answer…", async () => {
      if (step !== "chat" && !target) throw new Error("Open HELPEX from the webpage you want to analyze.");
      const page = step !== "chat" && await runPage(target, "inspect");
      const useSelection = Boolean(page?.selection && ["explain", "translate", "extract"].includes(step));
      const text = useSelection ? page.selection : page?.text;
      if (page && !text) throw new Error("There is no readable text on this page.");
      const history = messages.filter((message) => message.task === step).slice(-6).map(({ role, content }) => ({ role, content: content.slice(0, 3000) }));
      setScope(useSelection ? "Used the selected text." : page?.truncated ? "Used the first 50,000 characters of the page." : "");
      const result = await cloud("web", { task: step, text, title: page?.title, prompt: first, history });
      setMessages((old) => [...old, { role: "user", content: first, task: step }, { role: "assistant", content: result.text, task: step }].slice(-24));
      setPrompt("");
      const next = followup && routeInstruction(followup, Boolean(target));
      if (next === "forms" || next === "themes") {
        openTool(next, followup);
        return "First step complete. Return here to read the answer.";
      }
    });
  }

  return <section>
    <Title title="Web assistant">Read, summarize, and ask questions about the page you’re on.</Title>
    <PageContext target={target} />
    <div className="tool-card">
      <div className="task-buttons" role="group" aria-label="Web actions">
        {webTasks.map(([id, label]) => <button className="button task" aria-pressed={id === task} key={id} onClick={() => { setTask(id); setPrompt(""); }} disabled={Boolean(busy)}>{label}</button>)}
      </div>
      {messages.length > 0 && <div className="conversation" aria-label="Conversation" aria-live="polite">
        {messages.map((message, index) => <article key={index} className={message.role === "user" ? "user-message" : "reply"}>
          <strong>{message.role === "user" ? "You" : "HELPEX"}</strong><p>{message.content}</p>
        </article>)}
      </div>}
      <form onSubmit={submit} className="stack">
        {task !== "summarize" && <label>{taskInputs[task]}<input maxLength={1000} value={prompt} onChange={(event) => setPrompt(event.target.value)} required={task !== "explain"} /></label>}
        {task !== "chat" && <p className="helper">HELPEX sends readable page text to OpenRouter when you run this action. Select a passage on the site to explain or translate just that part.</p>}
        <div><button type="submit" className="button command" disabled={Boolean(busy)}>{task === "auto" ? "Run request" : taskLabel}</button></div>
      </form>
      {busy && <p className="status" role="status">{busy}</p>}
      {scope && <p className="helper scope">{scope}</p>}
      <Feedback notice={notice} />
    </div>
  </section>;
}

const profileFields = [
  ["name", "Full name"], ["email", "Email"], ["phone", "Phone"], ["location", "City or location"],
  ["website", "Portfolio or website"], ["linkedin", "LinkedIn"], ["github", "GitHub"],
  ["education", "Education"], ["skills", "Skills"], ["experience", "Experience"], ["projects", "Projects"],
];

function profileValue(profile, field) {
  const parts = (profile.name || "").trim().split(/\s+/);
  if (field === "firstName") return parts[0] || "";
  if (field === "lastName") return parts.length > 1 ? parts.at(-1) : "";
  return profile[field] || "";
}

export function ProfileForms({ connection, target, handoff }) {
  const cloud = useCloud(connection);
  const { busy, run, notice } = useOperation();
  const [profile, setProfile] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [docId, setDocId] = useState("");
  const [scan, setScan] = useState(null);
  const [answers, setAnswers] = useState([]);
  const [share, setShare] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    run("Loading local profile…", async () => {
      const [stored, items] = await Promise.all([chrome.storage.local.get("resume-profile"), listDocuments()]);
      setProfile(stored["resume-profile"] || {});
      setDocuments(items.sort((a, b) => b.importedAt - a.importedAt));
      setDocId(items[0]?.id || "");
      setLoaded(true);
      if (handoff && target) return loadFields(stored["resume-profile"] || {});
    });
  }, []);

  function extractProfile() {
    run("Reading the saved résumé with AI…", async () => {
      const document = documents.find(({ id }) => id === docId);
      if (!document) throw new Error("Import and choose a résumé PDF first.");
      if (document.text.length > 50000) throw new Error("The saved résumé exceeds the 50,000-character limit for AI extraction.");
      const result = await cloud("profile", { text: document.text });
      setProfile((current) => ({ ...current, ...Object.fromEntries(Object.entries(result.profile).filter(([, value]) => value.trim())) }));
      setDirty(true);
      return "Review the extracted fields and save your profile.";
    });
  }

  function saveProfile(event) {
    event.preventDefault();
    run("Saving your profile…", async () => {
      await chrome.storage.local.set({ "resume-profile": profile });
      setDirty(false);
      return "Profile saved in this Chrome profile.";
    });
  }

  async function loadFields(currentProfile) {
    const next = await runPage(target, "scan");
    setScan(next);
    setAnswers(next.fields.map((field) => ({
      ...field, value: profileValue(currentProfile, field.kind).slice(0, field.maxLength), approved: false, source: field.kind === "draft" ? "Open-ended" : "Profile",
    })));
    return next.fields.length ? "Review and select the fields you want to fill." : "No supported empty fields were found on this page.";
  }

  function scanPage() {
    run("Looking for supported form fields…", () => loadFields(profile));
  }

  function draftAnswers() {
    run("Drafting answers…", async () => {
      const fields = answers.filter((answer) => answer.kind === "draft" && !answer.value.trim()).slice(0, 12);
      if (!fields.length) throw new Error("There are no blank open-ended fields to draft.");
      const page = await runPage(target, "inspect");
      const limitedProfile = Object.fromEntries(profileFields.slice(7).map(([key]) => [key, profile[key] || ""]));
      if (!Object.values(limitedProfile).some((value) => value.trim())) throw new Error("Add skills, education, experience, or projects to your profile first.");
      const result = await cloud("forms", { text: page.text || page.title || "Form", profile: limitedProfile, fields });
      const values = new Map(result.answers.map(({ id, value }) => [id, value]));
      setAnswers((current) => current.map((answer) => values.has(answer.id) ? {
        ...answer, value: values.get(answer.id).slice(0, answer.maxLength), source: "AI draft", approved: false, result: undefined,
      } : answer));
      return values.size ? "AI drafts are ready for review." : "The model didn’t find enough information to draft an answer.";
    });
  }

  function editAnswer(id, change) {
    setAnswers((current) => current.map((answer) => answer.id === id ? { ...answer, ...change } : answer));
  }

  function fillApproved() {
    run("Filling approved fields…", async () => {
      const approved = answers.filter(({ approved, value }) => approved && value.trim()).map(({ id, value }) => ({ id, value }));
      const report = await runPage(target, "fill", { scanId: scan.scanId, answers: approved });
      const results = new Map(report.map(({ id, filled }) => [id, filled]));
      const count = report.filter(({ filled }) => filled).length;
      setAnswers((current) => current.map((answer) => results.has(answer.id) ? {
        ...answer, result: results.get(answer.id) ? "Filled" : "Skipped or changed", approved: false,
      } : answer));
      return `Filled ${count} of ${approved.length} approved fields. Review the form before submitting.`;
    });
  }

  return <section>
    <Title title="Form fill">Use your saved profile and review every answer before it goes on the page.</Title>
    <PageContext target={target} />
    <div className="tool-grid">
      <div className="tool-card">
        <h2>Your profile</h2>
        <p className="helper">Saved in this Chrome profile. You can enter it yourself or extract it from an imported PDF.</p>
        <div className="stack profile-import">
          <label>Saved résumé<select value={docId} onChange={(event) => setDocId(event.target.value)} disabled={Boolean(busy)}>
            {documents.length === 0 && <option value="">Import a PDF in Documents</option>}
            {documents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <button className="button secondary" disabled={!docId || Boolean(busy)} onClick={() => {
            if (window.confirm("Send this résumé’s extracted text to OpenRouter to build your profile?")) extractProfile();
          }}>Extract profile with AI</button>
        </div>
        <form className="stack" onSubmit={saveProfile}>
          <div className="profile-fields">
            {profileFields.map(([key, label], index) => <label key={key}>{label}
              {index >= 7 ? <textarea rows={2} maxLength={4000} value={profile[key] || ""} onChange={(event) => {
                setProfile({ ...profile, [key]: event.target.value }); setDirty(true);
              }} /> : <input maxLength={1000} value={profile[key] || ""} onChange={(event) => {
                setProfile({ ...profile, [key]: event.target.value }); setDirty(true);
              }} />}
            </label>)}
          </div>
          <div><button className="button command" disabled={!loaded || Boolean(busy) || !dirty}>Save profile</button></div>
        </form>
      </div>
      <div className="tool-card">
        <h2>Review fields</h2>
        <p className="helper">HELPEX skips sensitive and already-filled fields. You submit the form yourself.</p>
        <div className="inline-actions">
          <button className="button command" disabled={!target || Boolean(busy)} onClick={scanPage}>Scan form</button>
          {scan && <button className="button secondary" disabled={!answers.some(({ value, result }) => value.trim() && !result) || Boolean(busy)} onClick={() =>
            setAnswers(answers.map((answer) => ({ ...answer, approved: Boolean(answer.value.trim()) && !answer.result })))
          }>Select all answers</button>}
        </div>
        {answers.length > 0 && <div className="field-list">
          {answers.map((answer) => <div className="field-review" key={answer.id}>
            <label className="check-line"><input type="checkbox" checked={answer.approved} disabled={!answer.value.trim() || Boolean(busy) || answer.result === "Filled"}
              onChange={(event) => editAnswer(answer.id, { approved: event.target.checked })} />{answer.label}</label>
            <textarea aria-label={`Proposed answer for ${answer.label}`} value={answer.value} rows={answer.kind === "draft" ? 3 : 1}
              maxLength={answer.maxLength} disabled={Boolean(busy)} onChange={(event) => editAnswer(answer.id, { value: event.target.value, approved: false, result: undefined })} />
            <span className="helper">{answer.result || answer.source}</span>
          </div>)}
        </div>}
        {answers.some((answer) => answer.kind === "draft" && !answer.value.trim()) && <div className="stack draft-actions">
          <label className="check-line"><input type="checkbox" checked={share} onChange={(event) => setShare(event.target.checked)} />
            Allow OpenRouter to use this page and the education, skills, experience, and projects in my profile.</label>
          <div><button className="button secondary" onClick={draftAnswers} disabled={!share || Boolean(busy)}>Draft open-ended answers</button></div>
        </div>}
        {answers.length > 0 && <div className="inline-actions"><button className="button command" disabled={!answers.some(({ approved }) => approved) || Boolean(busy)} onClick={fillApproved}>Fill approved fields</button></div>}
        {busy && <p className="status" role="status">{busy}</p>}
        <Feedback notice={notice} />
      </div>
    </div>
  </section>;
}

const presets = {
  Dark: { background: "#111b18", surface: "#1c2a26", text: "#edf5ef", link: "#9fe8c8", border: "#476057" },
  Light: { background: "#f5f7f1", surface: "#ffffff", text: "#182c26", link: "#1a5847", border: "#cbd9d0" },
  Contrast: { background: "#090909", surface: "#161616", text: "#ffffff", link: "#ffe56b", border: "#eeeeee" },
};

export function SiteThemes({ connection, target, handoff }) {
  const cloud = useCloud(connection);
  const { busy, run, notice } = useOperation();
  const [preview, setPreview] = useState(null);
  const [state, setState] = useState({});
  const [instruction, setInstruction] = useState(handoff || "");
  const [remember, setRemember] = useState(false);
  const [saved, setSaved] = useState([]);

  useEffect(() => {
    run("Loading themes…", async () => {
      setSaved(await themeCommand("list"));
      if (target) {
        const next = await themeCommand("state", target);
        setState(next);
        setRemember(next.remembered);
        if (handoff) {
          const mode = handoff.match(/\b(?:make (?:this|the) (?:site|page)|switch to|use|apply|turn on) (dark|light)(?: mode| theme)?[.!]?$/i)?.[1].toLowerCase();
          if (mode) {
            setPreview(mode === "dark" ? presets.Dark : presets.Light);
            setInstruction("");
          }
        }
      }
    });
  }, [target]);

  function generate(event) {
    event.preventDefault();
    run("Designing a palette…", async () => {
      const current = preview || state.active || await runPage(target, "colors");
      const result = await cloud("themes", { instruction, current, page: new URL(target.url).hostname });
      setPreview(result.theme);
      setInstruction("");
      return "Review the palette, then apply it to the page.";
    });
  }

  function apply() {
    const sitePermission = remember ? chrome.permissions.request({ origins: [new URL(target.url).origin + "/*"] }) : Promise.resolve(true);
    run("Applying theme…", async () => {
      if (!await sitePermission) throw new Error("Allow site access to save this theme, or uncheck the remember option.");
      const next = await themeCommand("apply", target, { theme: preview, remember });
      setState(next);
      setSaved(await themeCommand("list"));
      setPreview(null);
      return next.remembered ? "Theme applied and saved for this site." : "Theme applied to this page.";
    });
  }

  function updateTheme(command) {
    run("Updating theme…", async () => {
      const next = await themeCommand(command, target);
      setState(next);
      setRemember(next.remembered);
      setSaved(await themeCommand("list"));
      setPreview(null);
      return command === "reset" ? "The site’s original colors are restored." : "The previous colors are restored.";
    });
  }

  function forget(origin) {
    run("Removing the saved theme…", async () => {
      if (target && new URL(target.url).origin === origin) {
        setState(await themeCommand("reset", target));
        setRemember(false);
        setPreview(null);
      } else {
        await themeCommand("forget", null, { origin });
      }
      setSaved(await themeCommand("list"));
      return "Theme removed from saved sites.";
    });
  }

  return <section>
    <Title title="Site themes">Change a website’s colors, and decide whether to keep them for your next visit.</Title>
    <PageContext target={target} />
    <div className="tool-grid">
      <div className="tool-card">
        <h2>Choose a palette</h2>
        <div className="task-buttons">
          {Object.keys(presets).map((name) => <button className="button task" disabled={!target || Boolean(busy)} key={name} onClick={() => setPreview(presets[name])}>{name}</button>)}
        </div>
        <form className="stack theme-request" onSubmit={generate}>
          <label>Describe the colors you want<input placeholder="Use a warmer background and blue links" maxLength={1000} value={instruction} onChange={(event) => setInstruction(event.target.value)} required /></label>
          <div><button className="button secondary" disabled={!target || Boolean(busy) || !instruction.trim()}>Generate with AI</button></div>
        </form>
        {(preview || state.active) && <div className="palette">
          <h3>{preview ? "Preview" : "Applied palette"}</h3>
          <div className="swatches">
            {Object.entries(preview || state.active).map(([name, hex]) => <div key={name}>
              <span className="swatch" style={{ backgroundColor: hex }} aria-hidden="true" />
              <strong>{name}</strong><span>{hex}</span>
            </div>)}
          </div>
        </div>}
        <label className="check-line remember"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} disabled={!target || Boolean(busy)} />Remember this theme on this site</label>
        <div className="inline-actions">
          <button className="button command" disabled={!target || !preview || Boolean(busy)} onClick={apply}>Apply theme</button>
          <button className="button task" disabled={!state.canUndo || Boolean(busy)} onClick={() => updateTheme("undo")}>Undo</button>
          <button className="button quiet" disabled={(!state.active && !state.remembered) || Boolean(busy)} onClick={() => updateTheme("reset")}>Reset site</button>
        </div>
      </div>
      <div className="tool-card">
        <h2>Saved themes</h2>
        <p className="helper">Themes are saved by website in this Chrome profile.</p>
        {saved.length > 0 ? <ul className="saved-sites">
          {saved.map((origin) => <li key={origin}><span>{origin}</span><button className="button quiet" disabled={Boolean(busy)} onClick={() => forget(origin)}>Remove</button></li>)}
        </ul> : <p className="helper empty-library">No saved themes yet.</p>}
        {busy && <p className="status" role="status">{busy}</p>}
        <Feedback notice={notice} />
      </div>
    </div>
  </section>;
}

export function AiSettings({ connection, save, ready }) {
  const { busy, run, notice } = useOperation();
  const [key, setKey] = useState("");
  const [model, setModel] = useState(connection.model);
  useEffect(() => setModel(connection.model), [connection.model]);

  function connect(method) {
    run("Connecting to OpenRouter…", async () => {
      const result = method === "oauth" ? await connectOAuth() : await request("connection/key", { key });
      await save({ ...connection, token: result.token });
      setKey("");
      return "Your OpenRouter account is connected.";
    });
  }

  function saveModel(event) {
    event.preventDefault();
    const next = model.trim();
    if (!/^[\w.-]+\/[\w.:-]+$/.test(next)) return run("", () => { throw new Error("Enter an OpenRouter model ID in provider/model format."); });
    if (next !== defaultModel && !next.endsWith(":free") && !window.confirm("This model may charge your OpenRouter account. Use it in HELPEX?")) return;
    run("Saving model…", async () => {
      await save({ ...connection, model: next });
      return "Model saved.";
    });
  }

  return <section>
    <Title title="AI settings">Connect your OpenRouter account to use your own quota and credits.</Title>
    <div className="tool-grid">
      <div className="tool-card stack">
        <h2>OpenRouter connection</h2>
        <p className="helper">{connection.token ? "This browser is connected to OpenRouter." : "Sign in to OpenRouter and approve HELPEX to enable its AI features."}</p>
        <div className="inline-actions">
          <button className="button command" disabled={!ready || Boolean(busy)} onClick={() => connect("oauth")}>{connection.token ? "Reconnect OpenRouter" : "Connect OpenRouter"}</button>
          {connection.token && <button className="button quiet" disabled={Boolean(busy)} onClick={() => run("Disconnecting…", async () => {
            await save({ ...connection, token: "" });
            return "Disconnected on this device. You can revoke the key from your OpenRouter account.";
          })}>Disconnect</button>}
        </div>
        <details>
          <summary>Use an existing OpenRouter key</summary>
          <form className="stack" onSubmit={(event) => { event.preventDefault(); connect("key"); }}>
            <label>OpenRouter API key<input type="password" value={key} onChange={(event) => setKey(event.target.value)} maxLength={220} autoComplete="off" required /></label>
            <div><button className="button secondary" disabled={!ready || Boolean(busy)}>Verify and connect</button></div>
          </form>
        </details>
        {busy && <p className="status" role="status">{busy}</p>}
        <Feedback notice={notice} />
      </div>
      <div className="tool-card stack">
        <h2>Model</h2>
        <p className="helper">The default uses OpenRouter’s free router. Résumé extraction and form drafts require providers that support zero data retention, which can limit available models.</p>
        <form className="stack" onSubmit={saveModel}>
          <label>OpenRouter model ID<input value={model} required maxLength={120} onChange={(event) => setModel(event.target.value)} /></label>
          <div className="inline-actions"><button className="button command" disabled={!ready || model.trim() === connection.model || Boolean(busy)}>Save model</button>
            <button type="button" className="button task" onClick={() => setModel(defaultModel)}>Use free router</button></div>
        </form>
        <p className="helper">HELPEX API · {apiOrigin}</p>
      </div>
    </div>
  </section>;
}
