import { useEffect, useState } from "react";
import { apiOrigin, checkForUpdate, connectOAuth, defaultModel, downloadUrl, request, requestStream, runPage, themeCommand } from "./assistant-api.js";
import { contrastWarnings, isNewerVersion, parseMarkdownBlocks, profileValue, routeInstruction } from "./helpers.js";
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

function renderInline(text) {
  const pattern = /(`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  return text.split(pattern).map((part, index) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) return <code key={index}>{part.slice(1, -1)}</code>;
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (link) return <a key={index} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a>;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={index}>{part.slice(1, -1)}</em>;
    return part;
  });
}

function ReplyMarkdown({ text }) {
  const blocks = parseMarkdownBlocks(text);
  return <div className="reply-body">
    {blocks.map((block, index) => {
      if (block.type === "code") return <pre key={index} className="reply-code"><code>{block.content}</code></pre>;
      if (block.type === "heading") return <p key={index} className="reply-heading">{renderInline(block.text)}</p>;
      if (block.type === "blockquote") return <blockquote key={index} className="reply-quote">{renderInline(block.text)}</blockquote>;
      if (block.type === "table") {
        return <div key={index} className="reply-table-wrap"><table className="reply-table">
          <thead><tr>{block.headers.map((cell, ci) => <th key={ci}>{renderInline(cell)}</th>)}</tr></thead>
          <tbody>{block.rows.map((row, ri) => <tr key={ri}>{row.map((cell, ci) => <td key={ci}>{renderInline(cell)}</td>)}</tr>)}</tbody>
        </table></div>;
      }
      if (block.type === "list") {
        const Tag = block.ordered ? "ol" : "ul";
        return <Tag key={index}>
          {block.items.map((item, li) => (
            <li key={li} style={item.depth ? { marginLeft: `${item.depth * 14}px` } : undefined}>{renderInline(item.text)}</li>
          ))}
        </Tag>;
      }
      return <p key={index}>{renderInline(block.text)}</p>;
    })}
  </div>;
}

const chatStorageKey = "chat-history";
const maxChatPages = 30;

function historyBucket(target, sourceId) {
  if (sourceId.startsWith("doc:")) return sourceId;
  if (!target) return "general";
  try {
    const parsed = new URL(target.url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return "general";
  }
}

async function loadChat(bucket) {
  const stored = await chrome.storage.local.get(chatStorageKey);
  return stored[chatStorageKey]?.[bucket]?.messages || [];
}

async function saveChat(bucket, messages) {
  const stored = await chrome.storage.local.get(chatStorageKey);
  const all = { ...(stored[chatStorageKey] || {}) };
  if (messages.length) all[bucket] = { updatedAt: Date.now(), messages: messages.slice(-24) };
  else delete all[bucket];
  const entries = Object.entries(all).sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0)).slice(0, maxChatPages);
  await chrome.storage.local.set({ [chatStorageKey]: Object.fromEntries(entries) });
}

export function Assistant({ connection, target, openTool, active }) {
  const cloud = useCloud(connection);
  const { busy, run, notice } = useOperation();
  const [task, setTask] = useState("auto");
  const [sourceId, setSourceId] = useState("page");
  const [documents, setDocuments] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState([]);
  const [streamingText, setStreamingText] = useState("");
  const [scope, setScope] = useState("");
  const taskLabel = webTasks.find(([key]) => key === task)[1];
  const bucket = historyBucket(target, sourceId);

  useEffect(() => {
    if (!active) return;
    listDocuments().then((items) => {
      const sorted = items.sort((a, b) => b.importedAt - a.importedAt);
      setDocuments(sorted);
      setSourceId((current) => (current.startsWith("doc:") && !sorted.some((doc) => doc.id === current.slice(4)) ? "page" : current));
    }).catch(() => {});
  }, [active]);

  useEffect(() => {
    let cancelled = false;
    loadChat(bucket).then((saved) => {
      if (!cancelled) setMessages(saved);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [bucket]);

  async function resolvePlan(question, hasDoc) {
    if (task !== "auto") return [{ tool: task, prompt: question }];
    const regexParts = question.split(/,?\s+(?:and\s+)?then\s+/i).map((part) => part.trim()).filter(Boolean);
    if (connection.token && regexParts.length >= 1) {
      try {
        const routed = await cloud("route", { prompt: question, hasPage: Boolean(target), hasDocument: hasDoc });
        if (Array.isArray(routed?.steps) && routed.steps.length) return routed.steps;
      } catch {
        // Fall back to deterministic regex routing if AI routing fails or returns unreadable JSON.
      }
    }
    return (regexParts.length ? regexParts : [question]).map((part) => ({
      tool: routeInstruction(part, Boolean(target) || hasDoc),
      prompt: part,
    }));
  }

  function submit(event) {
    event.preventDefault();
    const question = prompt.trim() || taskLabel;
    const selectedDoc = sourceId.startsWith("doc:") ? documents.find((doc) => doc.id === sourceId.slice(4)) : null;

    run("Reading and preparing an answer…", async () => {
      if (!connection.token) throw new Error("Connect your OpenRouter account in AI settings first.");
      const steps = await resolvePlan(question, Boolean(selectedDoc));
      const first = steps[0];
      if ((first.tool === "forms" || first.tool === "themes") && steps.length === 1) {
        if (!target) throw new Error("Open HELPEX from the webpage you want to work with.");
        setPrompt("");
        openTool(first.tool, question);
        return;
      }

      let currentMessages = messages;
      let handoffStep = null;
      for (const step of steps) {
        if (step.tool === "forms" || step.tool === "themes") {
          handoffStep = step;
          continue;
        }
        let sourceText;
        let sourceTitle;
        if (step.tool !== "chat") {
          if (selectedDoc) {
            sourceText = selectedDoc.text.slice(0, 200000);
            sourceTitle = selectedDoc.name;
            setScope(selectedDoc.text.length > 200000 ? `Used the first 200,000 characters of ${selectedDoc.name}.` : `Used saved document: ${selectedDoc.name}.`);
          } else {
            if (!target) throw new Error("Open HELPEX from a webpage, pick a saved document, or choose General chat.");
            const page = await runPage(target, "inspect");
            const useSelection = Boolean(page?.selection && ["explain", "translate", "extract"].includes(step.tool));
            sourceText = useSelection ? page.selection : page?.text;
            sourceTitle = page?.title;
            if (!sourceText) throw new Error("There is no readable text on this page.");
            setScope(useSelection ? "Used the selected text." : page?.truncated ? "Used the first 200,000 characters of the page." : "");
          }
        } else {
          setScope("");
        }

        const history = currentMessages
          .filter((message) => (step.tool === "chat" ? message.task === "chat" : message.task !== "chat"))
          .slice(-6)
          .map(({ role, content }) => ({ role, content: content.slice(0, 3000) }));

        setStreamingText("");
        let result;
        try {
          result = await requestStream(
            "ai/web/stream",
            { task: step.tool, text: sourceText, title: sourceTitle, prompt: step.prompt, history, model: connection.model },
            connection.token,
            (partial) => setStreamingText(partial),
          );
        } finally {
          setStreamingText("");
        }
        currentMessages = [...currentMessages, { role: "user", content: step.prompt, task: step.tool }, { role: "assistant", content: result.text, task: step.tool }].slice(-24);
        setMessages(currentMessages);
        await saveChat(bucket, currentMessages).catch(() => {});
      }
      setPrompt("");
      if (handoffStep && target) {
        openTool(handoffStep.tool, handoffStep.prompt);
        return "Completed AI step(s). Return here to read the full response.";
      }
    });
  }

  function clearChat() {
    setMessages([]);
    setScope("");
    saveChat(bucket, []).catch(() => {});
  }

  return <section>
    <Title title="Web assistant">Read, summarize, and ask questions about the page or a saved document.</Title>
    <PageContext target={target} />
    <div className="tool-card">
      <div className="task-buttons" role="group" aria-label="Web actions">
        {webTasks.map(([id, label]) => <button className="button task" aria-pressed={id === task} key={id} onClick={() => { setTask(id); setPrompt(""); }} disabled={Boolean(busy)}>{label}</button>)}
      </div>
      <label className="source-select">Source
        <select value={sourceId} onChange={(event) => setSourceId(event.target.value)} disabled={Boolean(busy) || task === "chat"}>
          <option value="page">Current webpage</option>
          {documents.map((doc) => <option key={doc.id} value={`doc:${doc.id}`}>Document: {doc.name}</option>)}
        </select>
      </label>
      {(messages.length > 0 || streamingText) && <div className="conversation" aria-label="Conversation" aria-live="polite">
        {messages.map((message, index) => <article key={index} className={message.role === "user" ? "user-message" : "reply"}>
          <strong>{message.role === "user" ? "You" : "HELPEX"}</strong>
          {message.role === "user" ? <p>{message.content}</p> : <ReplyMarkdown text={message.content} />}
        </article>)}
        {streamingText && <article className="reply"><strong>HELPEX</strong><ReplyMarkdown text={streamingText} /></article>}
      </div>}
      <form onSubmit={submit} className="stack">
        {task !== "summarize" && <label>{taskInputs[task]}<input maxLength={1000} value={prompt} onChange={(event) => setPrompt(event.target.value)} required={task !== "explain"} /></label>}
        {task !== "chat" && <p className="helper">HELPEX sends readable page or document text to OpenRouter when you run this action. Select a passage on the site to explain or translate just that part.</p>}
        <div className="inline-actions">
          <button type="submit" className="button command" disabled={Boolean(busy)}>{task === "auto" ? "Run request" : taskLabel}</button>
          {messages.length > 0 && <button type="button" className="button quiet" disabled={Boolean(busy)} onClick={clearChat}>Clear chat</button>}
        </div>
      </form>
      {busy && <p className="status" role="status">{busy}</p>}
      {scope && <p className="helper scope">{scope}</p>}
      <Feedback notice={notice} />
    </div>
  </section>;
}

const profileFields = [
  ["name", "Full name"], ["email", "Email"], ["phone", "Phone"], ["location", "City or location"],
  ["state", "State or province"], ["zip", "ZIP or postal code"], ["country", "Country"],
  ["website", "Portfolio or website"], ["linkedin", "LinkedIn"], ["github", "GitHub"],
  ["university", "University"], ["degree", "Degree"], ["company", "Current company"],
  ["role", "Current role"], ["yearsExperience", "Years of experience"],
  ["education", "Education"], ["skills", "Skills"], ["experience", "Experience"], ["projects", "Projects"],
];
const longProfileStart = 15;
const profilesKey = "resume-profiles";

async function loadProfiles() {
  const stored = await chrome.storage.local.get([profilesKey, "resume-profile"]);
  if (stored[profilesKey]?.profiles?.length) return stored[profilesKey];
  const initial = { id: "default", name: "Default profile", data: stored["resume-profile"] || {} };
  return { activeId: initial.id, profiles: [initial] };
}

export function ProfileForms({ connection, target, handoff }) {
  const cloud = useCloud(connection);
  const { busy, run, notice } = useOperation();
  const [store, setStore] = useState({ activeId: "default", profiles: [{ id: "default", name: "Default profile", data: {} }] });
  const [newProfileName, setNewProfileName] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [docId, setDocId] = useState("");
  const [scan, setScan] = useState(null);
  const [answers, setAnswers] = useState([]);
  const [includeFilled, setIncludeFilled] = useState(false);
  const [share, setShare] = useState(false);
  const [dirty, setDirty] = useState(false);

  const activeProfile = store.profiles.find((item) => item.id === store.activeId) || store.profiles[0];
  const profile = activeProfile.data;

  function setProfile(nextData) {
    setStore((current) => ({
      ...current,
      profiles: current.profiles.map((item) => item.id === activeProfile.id ? { ...item, data: typeof nextData === "function" ? nextData(item.data) : nextData } : item),
    }));
  }

  useEffect(() => {
    run("Loading local profiles…", async () => {
      const [loadedStore, items] = await Promise.all([loadProfiles(), listDocuments()]);
      setStore(loadedStore);
      const current = loadedStore.profiles.find((item) => item.id === loadedStore.activeId) || loadedStore.profiles[0];
      setDocuments(items.sort((a, b) => b.importedAt - a.importedAt));
      setDocId(items[0]?.id || "");
      setLoaded(true);
      if (handoff && target) return loadFields(current.data, false);
    });
  }, []);

  async function persistStore(nextStore) {
    await chrome.storage.local.set({ [profilesKey]: nextStore });
    setStore(nextStore);
  }

  function createProfile() {
    const name = newProfileName.trim();
    if (!name) return;
    run("Creating profile…", async () => {
      const next = { id: crypto.randomUUID(), name, data: {} };
      await persistStore({ activeId: next.id, profiles: [...store.profiles, next] });
      setNewProfileName("");
      setDirty(false);
      return `Switched to “${name}”.`;
    });
  }

  function renameActiveProfile() {
    const name = window.prompt("Rename this profile:", activeProfile.name)?.trim();
    if (!name || name === activeProfile.name) return;
    run("Renaming profile…", async () => {
      await persistStore({
        ...store,
        profiles: store.profiles.map((item) => item.id === activeProfile.id ? { ...item, name } : item),
      });
      return "Profile renamed.";
    });
  }

  function deleteActiveProfile() {
    if (store.profiles.length <= 1) return;
    if (!window.confirm(`Delete profile “${activeProfile.name}”?`)) return;
    run("Deleting profile…", async () => {
      const remaining = store.profiles.filter((item) => item.id !== activeProfile.id);
      await persistStore({ activeId: remaining[0].id, profiles: remaining });
      setDirty(false);
      return "Profile deleted.";
    });
  }

  function extractProfile() {
    run("Reading the saved document with AI…", async () => {
      const document = documents.find(({ id }) => id === docId);
      if (!document) throw new Error("Import and choose a résumé in Documents first.");
      if (document.text.length > 200000) throw new Error("The saved document exceeds the 200,000-character limit for AI extraction.");
      const result = await cloud("profile", { text: document.text });
      setProfile((current) => ({ ...current, ...Object.fromEntries(Object.entries(result.profile).filter(([, value]) => value.trim())) }));
      setDirty(true);
      return "Review the extracted fields and save your profile.";
    });
  }

  function saveProfile(event) {
    event.preventDefault();
    run("Saving your profile…", async () => {
      await persistStore(store);
      setDirty(false);
      return "Profile saved in this Chrome profile.";
    });
  }

  async function loadFields(currentProfile, overwrite = includeFilled) {
    const next = await runPage(target, "scan", { includeFilled: overwrite });
    setScan(next);
    setAnswers(next.fields.map((field) => ({
      ...field, value: profileValue(currentProfile, field.kind).slice(0, field.maxLength), approved: false, source: field.kind === "draft" ? "Open-ended" : "Profile",
    })));
    const notes = [];
    if (!next.fields.length) notes.push("No supported fields were found on this page.");
    else if (next.truncated) notes.push("Showing the first 150 supported fields.");
    else notes.push("Review and select the fields you want to fill.");
    if (next.iframeCount > 0) notes.push(`${next.iframeCount} embedded iframe(s) couldn't be scanned due to browser security.`);
    return notes.join(" ");
  }

  function scanPage() {
    run("Looking for supported form fields…", () => loadFields(profile, includeFilled));
  }

  function draftAnswers() {
    run("Drafting answers…", async () => {
      const blank = answers.filter((answer) => answer.kind === "draft" && !answer.value.trim());
      if (!blank.length) throw new Error("There are no blank open-ended fields to draft.");
      const page = await runPage(target, "inspect");
      const limitedProfile = Object.fromEntries(profileFields.slice(longProfileStart).map(([key]) => [key, profile[key] || ""]));
      if (!Object.values(limitedProfile).some((value) => value.trim())) throw new Error("Add skills, education, experience, or projects to your profile first.");
      const values = new Map();
      const batchSize = 12;
      for (let i = 0; i < blank.length; i += batchSize) {
        const batch = blank.slice(i, i + batchSize).map(({ id, label }) => ({ id, label }));
        const result = await cloud("forms", { text: (page.text || page.title || "Form").slice(0, 50000), profile: limitedProfile, fields: batch });
        for (const { id, value } of result.answers) values.set(id, value);
      }
      setAnswers((current) => current.map((answer) => values.has(answer.id) ? {
        ...answer, value: values.get(answer.id).slice(0, answer.maxLength), source: "AI draft", approved: false, result: undefined,
      } : answer));
      return values.size ? `Drafted ${values.size} of ${blank.length} open-ended field(s) for review.` : "The model didn’t find enough information to draft an answer.";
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
    <Title title="Form fill">Use saved profiles and review every answer before it goes on the page.</Title>
    <PageContext target={target} />
    <div className="tool-grid">
      <div className="tool-card">
        <h2>Your profiles</h2>
        <div className="stack profile-import">
          <label>Active profile
            <select value={activeProfile.id} onChange={(event) => {
              if (dirty && !window.confirm("Discard unsaved changes to this profile?")) return;
              const next = { ...store, activeId: event.target.value };
              persistStore(next).catch(() => {});
              setDirty(false);
            }} disabled={Boolean(busy)}>
              {store.profiles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <div className="inline-actions">
            <button type="button" className="button task" disabled={!loaded || Boolean(busy)} onClick={renameActiveProfile}>Rename</button>
            {store.profiles.length > 1 && <button type="button" className="button quiet" disabled={Boolean(busy)} onClick={deleteActiveProfile}>Delete</button>}
          </div>
          <div className="inline-actions">
            <input placeholder="New profile name (e.g. Frontend)" value={newProfileName} maxLength={60} onChange={(event) => setNewProfileName(event.target.value)} aria-label="New profile name" />
            <button type="button" className="button secondary" disabled={!newProfileName.trim() || Boolean(busy)} onClick={createProfile}>Add</button>
          </div>
          <label>Saved résumé<select value={docId} onChange={(event) => setDocId(event.target.value)} disabled={Boolean(busy)}>
            {documents.length === 0 && <option value="">Import a file in Documents</option>}
            {documents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <button className="button secondary" disabled={!docId || Boolean(busy)} onClick={() => {
            if (window.confirm("Send this document’s extracted text to OpenRouter to build your profile?")) extractProfile();
          }}>Extract profile with AI</button>
        </div>
        <form className="stack" onSubmit={saveProfile}>
          <div className="profile-fields">
            {profileFields.map(([key, label], index) => <label key={key}>{label}
              {index >= longProfileStart ? <textarea rows={2} maxLength={4000} value={profile[key] || ""} onChange={(event) => {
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
        <p className="helper">HELPEX skips sensitive fields. You submit the form yourself.</p>
        <label className="check-line overwrite-toggle"><input type="checkbox" checked={includeFilled} onChange={(event) => setIncludeFilled(event.target.checked)} />Include already-filled fields</label>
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
            <span className="helper">{answer.result || `${answer.source}${answer.inputType ? ` · ${answer.inputType}` : ""}`}</span>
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
      return result.contrastWarnings?.length
        ? "Palette generated with low-contrast warnings. Tweak colors below before applying."
        : "Review the palette, then apply it to the page.";
    });
  }

  function tweakColor(key, value) {
    const base = preview || state.active || presets.Light;
    setPreview({ ...base, [key]: value });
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

  const shownPalette = preview || state.active;
  const warnings = contrastWarnings(shownPalette);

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
        {shownPalette && <div className="palette">
          <h3>{preview ? "Preview (click a swatch to tweak)" : "Applied palette (click a swatch to tweak)"}</h3>
          <div className="swatches">
            {Object.entries(shownPalette).map(([name, hex]) => <label key={name} className="swatch-picker">
              <input type="color" value={hex} aria-label={`Pick ${name} color`} onChange={(event) => tweakColor(name, event.target.value)} disabled={Boolean(busy)} />
              <strong>{name}</strong><span>{hex}</span>
            </label>)}
          </div>
          {warnings.length > 0 && (
            <p className="status error" role="alert">Low contrast detected: {warnings.join(", ")}. Adjust colors for readability.</p>
          )}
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
  const [models, setModels] = useState([]);
  const [filter, setFilter] = useState("");
  const [updateInfo, setUpdateInfo] = useState(null);
  const currentVersion = chrome.runtime.getManifest().version;
  useEffect(() => setModel(connection.model), [connection.model]);

  function runUpdateCheck() {
    run("Checking for updates…", async () => {
      const info = await checkForUpdate(currentVersion);
      const hasUpdate = isNewerVersion(info.currentVersion, info.latest);
      setUpdateInfo({ ...info, hasUpdate });
      return hasUpdate ? `Update available: v${info.latest}` : `You’re up to date (v${info.currentVersion}).`;
    });
  }

  function connect(method) {
    run("Connecting to OpenRouter…", async () => {
      const result = method === "oauth" ? await connectOAuth() : await request("connection/key", { key });
      await save({ ...connection, token: result.token });
      setKey("");
      return "Your OpenRouter account is connected.";
    });
  }

  function loadModels() {
    run("Loading OpenRouter models…", async () => {
      if (!connection.token) throw new Error("Connect your OpenRouter account first.");
      const result = await request("ai/models", { model: connection.model }, connection.token);
      setModels(result.models || []);
      return `Loaded ${result.models?.length || 0} models.`;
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

  const visibleModels = models.filter((item) => {
    const q = filter.trim().toLowerCase();
    return !q || item.id.toLowerCase().includes(q) || item.name.toLowerCase().includes(q);
  }).slice(0, 150);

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
        <p className="helper">The default uses OpenRouter’s free router. Résumé extraction, OCR, and form drafts require providers that support zero data retention, which can limit available models.</p>
        <div className="inline-actions">
          <button type="button" className="button secondary" disabled={!connection.token || Boolean(busy)} onClick={loadModels}>Browse models</button>
          <button type="button" className="button task" onClick={() => setModel(defaultModel)}>Use free router</button>
        </div>
        {models.length > 0 && <div className="stack">
          <input type="search" placeholder="Filter models (e.g. free, vision, llama)" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Filter models" />
          <select value={visibleModels.some((item) => item.id === model) ? model : ""} onChange={(event) => { if (event.target.value) setModel(event.target.value); }} aria-label="Choose an OpenRouter model">
            <option value="">Select from {visibleModels.length} matching models…</option>
            {visibleModels.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({item.free ? "Free" : "Paid"}{item.supportsVision ? " · Vision" : ""}{item.contextLength ? ` · ${Math.round(item.contextLength / 1000)}k` : ""})
              </option>
            ))}
          </select>
        </div>}
        <form className="stack" onSubmit={saveModel}>
          <label>OpenRouter model ID<input value={model} required maxLength={120} onChange={(event) => setModel(event.target.value)} /></label>
          <div className="inline-actions"><button className="button command" disabled={!ready || model.trim() === connection.model || Boolean(busy)}>Save model</button></div>
        </form>
        <p className="helper">HELPEX API · {apiOrigin}</p>
      </div>
      <div className="tool-card stack">
        <h2>Updates</h2>
        <p className="helper">Installed version: <strong>v{currentVersion}</strong>. Chrome blocks unpacked extensions from overwriting themselves, so updates download and unzip cleanly via the site or updater script, then reload with ↻ on <code>chrome://extensions</code>.</p>
        <div className="inline-actions">
          <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={runUpdateCheck}>Check for updates</button>
          <a className="button task" href={downloadUrl} target="_blank" rel="noopener noreferrer">Open downloads</a>
        </div>
        {updateInfo && (
          <p className="helper">
            {updateInfo.hasUpdate
              ? <>New version <strong>v{updateInfo.latest}</strong> is available (installed: v{updateInfo.currentVersion}). Unzip over your HELPEX folder (or run <code>update.ps1</code> / <code>update.sh</code>), restart the local AI backend, and click ↻ on <code>chrome://extensions</code>.</>
              : <>No newer version found (latest: v{updateInfo.latest}).</>}
          </p>
        )}
      </div>
    </div>
  </section>;
}
