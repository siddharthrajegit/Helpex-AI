import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { deleteDocument, listDocuments, saveDocument, updateDocument } from "./library.js";
import { extractDocument } from "./documents.js";
import { detectSensitiveDocument, isSensitiveFilename } from "./helpers.js";
import { Assistant, ProfileForms, SiteThemes, AiSettings } from "./tools.jsx";
import { defaultModel, getTarget, request } from "./assistant-api.js";
import "./styles.css";

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function pageLabel(count) {
  return count === 1 ? "1 page" : `${count} pages`;
}

function DocumentIcon() {
  return <span className="document-icon" aria-hidden="true"><span /></span>;
}

function DocumentLibrary({ connection }) {
  const fileInput = useRef(null);
  const busy = useRef(false);
  const [documents, setDocuments] = useState([]);
  const [selected, setSelected] = useState(null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftText, setDraftText] = useState("");
  const [pendingOcr, setPendingOcr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState("");
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    listDocuments()
      .then((items) => {
        items.sort((a, b) => b.importedAt - a.importedAt);
        setDocuments(items);
        setSelected(items[0] ?? null);
      })
      .catch(() => setNotice({ error: true, text: "Your saved documents couldn’t be loaded." }))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    setEditing(false);
    setDraftName(selected?.name || "");
    setDraftText(selected?.text || "");
  }, [selected?.id]);

  async function importDocument(event) {
    const file = event.currentTarget.files[0];
    event.currentTarget.value = "";
    if (!file || busy.current) return;

    busy.current = true;
    setNotice(null);
    setPendingOcr(null);
    setProgress("Reading document…");
    try {
      if (isSensitiveFilename(file.name)) {
        throw new Error("Blocked: HELPEX does not import sensitive ID or financial documents (such as Aadhaar, PAN, passport, or bank statements).");
      }
      const { text, pageCount, kind } = await extractDocument(file, (page, total) => {
        setProgress(total > 1 ? `Reading page ${page} of ${total}…` : "Reading document…");
      });
      if (!text) {
        if (kind === "pdf") {
          setPendingOcr(file);
          throw new Error("This PDF has no selectable text. Use OCR with a vision model below, or choose a text-based file.");
        }
        throw new Error("This file contains no readable text.");
      }
      const sensitiveReason = detectSensitiveDocument(text, file.name);
      if (sensitiveReason) {
        throw new Error(`Blocked: ${sensitiveReason} HELPEX does not store or send sensitive ID or financial documents.`);
      }
      const document = {
        id: crypto.randomUUID(),
        name: file.name,
        importedAt: Date.now(),
        pageCount,
        kind,
        text,
      };
      setSelected(document);
      try {
        await saveDocument(document);
        setDocuments((items) => [document, ...items]);
        setNotice({ text: "Text saved on this device." });
      } catch {
        setNotice({ error: true, text: "The text couldn’t be saved. Copy it before closing HELPEX." });
      }
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      busy.current = false;
      setProgress("");
    }
  }

  async function runOcr() {
    if (!pendingOcr || busy.current) return;
    if (isSensitiveFilename(pendingOcr.name)) {
      setPendingOcr(null);
      setNotice({ error: true, text: "Blocked: HELPEX does not run OCR on sensitive ID or financial documents." });
      return;
    }
    if (!connection.token) {
      setNotice({ error: true, text: "Connect OpenRouter in AI settings and pick a vision-capable model first." });
      return;
    }
    if (!window.confirm(`Render up to 5 pages of “${pendingOcr.name}” and send them to OpenRouter for OCR?`)) return;
    busy.current = true;
    setNotice(null);
    setProgress("Rendering pages for OCR…");
    try {
      const { renderPdfImages } = await import("./pdf.js");
      const { images, pageCount, ocrPageCount } = await renderPdfImages(pendingOcr, 5);
      setProgress(`Transcribing ${ocrPageCount} page(s) with AI…`);
      const result = await request("ai/ocr", { images, model: connection.model }, connection.token);
      if (!result.text.trim()) throw new Error("OCR returned no readable text.");
      const sensitiveReason = detectSensitiveDocument(result.text, pendingOcr.name);
      if (sensitiveReason) {
        setPendingOcr(null);
        throw new Error(`Blocked: ${sensitiveReason} OCR text was not saved.`);
      }
      const doc = {
        id: crypto.randomUUID(),
        name: pendingOcr.name,
        importedAt: Date.now(),
        pageCount,
        kind: "pdf-ocr",
        text: result.text.trim(),
      };
      await saveDocument(doc);
      setDocuments((items) => [doc, ...items]);
      setSelected(doc);
      setPendingOcr(null);
      setNotice({
        text: pageCount > ocrPageCount
          ? `OCR saved the first ${ocrPageCount} of ${pageCount} pages.`
          : "OCR text saved on this device.",
      });
    } catch (error) {
      setNotice({ error: true, text: error.message });
    } finally {
      busy.current = false;
      setProgress("");
    }
  }

  async function saveEdits() {
    if (!selected || busy.current) return;
    const name = draftName.trim();
    const text = draftText.trim();
    if (!name || !text) {
      setNotice({ error: true, text: "Document name and text cannot be empty." });
      return;
    }
    busy.current = true;
    setProgress("Saving changes…");
    try {
      const updated = { ...selected, name, text };
      await updateDocument(updated);
      setDocuments((items) => items.map((doc) => doc.id === updated.id ? updated : doc));
      setSelected(updated);
      setEditing(false);
      setNotice({ text: "Changes saved on this device." });
    } catch {
      setNotice({ error: true, text: "Couldn’t save changes. Try again." });
    } finally {
      busy.current = false;
      setProgress("");
    }
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(selected.text);
      setNotice({ text: "Text copied to the clipboard." });
    } catch {
      setNotice({ error: true, text: "Copy failed. Select the text and copy it manually." });
    }
  }

  async function removeDocument() {
    if (busy.current || !window.confirm(`Delete the saved text for “${selected.name}”?`)) return;
    busy.current = true;
    setProgress("Deleting saved text…");
    try {
      await deleteDocument(selected.id);
      const remaining = documents.filter((document) => document.id !== selected.id);
      setDocuments(remaining);
      setSelected(remaining[0] ?? null);
      setNotice({ text: "Saved text deleted." });
    } catch {
      setNotice({ error: true, text: "Couldn’t delete the saved text. Try again." });
    } finally {
      busy.current = false;
      setProgress("");
    }
  }

  const working = loading || Boolean(progress);
  const isSaved = selected && documents.some((document) => document.id === selected.id);
  const filtered = documents.filter((doc) => {
    const q = query.trim().toLowerCase();
    return !q || doc.name.toLowerCase().includes(q) || doc.text.toLowerCase().includes(q);
  });

  return (
    <section>
        <header className="intro">
          <h1>Documents</h1>
          <p>Import PDF, DOCX, TXT, or Markdown files to reuse in Web assistant and Form fill.</p>
        </header>
        <div className="panels">
          <aside className="library" aria-labelledby="library-title">
            <div className="library-heading">
              <h2 id="library-title">Saved documents</h2>
              <span className="count">{documents.length}</span>
            </div>
            <input ref={fileInput} type="file" accept=".pdf,.docx,.txt,.md,application/pdf,text/plain,text/markdown" hidden onChange={importDocument} />
            <button className="button primary" disabled={working} onClick={() => fileInput.current.click()}>
              <span aria-hidden="true">＋</span> Import file
            </button>
            {pendingOcr && (
              <button className="button secondary ocr-button" disabled={working} onClick={runOcr}>
                Run OCR with AI
              </button>
            )}
            <p className="file-hint">PDF, DOCX, TXT, or MD up to 10 MB</p>
            {documents.length > 0 && (
              <input className="doc-search" type="search" placeholder="Search saved documents…" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search saved documents" />
            )}
            {filtered.length > 0 ? (
              <ul className="document-list">
                {filtered.map((document) => (
                  <li key={document.id}>
                    <button
                      className="document-row"
                      aria-current={selected?.id === document.id ? "true" : undefined}
                      disabled={Boolean(progress)}
                      onClick={() => { setSelected(document); setNotice(null); }}
                    >
                      <DocumentIcon />
                      <span>
                        <strong>{document.name}</strong>
                        <small>{dateFormat.format(document.importedAt)}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-library">{loading ? "Loading documents…" : documents.length ? "No matching documents." : "No saved documents yet."}</p>
            )}
          </aside>
          <section className="preview" aria-labelledby="preview-title" aria-busy={Boolean(progress)}>
            <header className="preview-heading">
              <div className="preview-title">
                <h2 id="preview-title">Extracted text</h2>
                {selected && <p>{selected.name} · {pageLabel(selected.pageCount)}</p>}
              </div>
              {selected && (
                <div className="actions">
                  {isSaved && !editing && <button className="button secondary" disabled={working} onClick={() => setEditing(true)}>Edit</button>}
                  {isSaved && <button className="button quiet" disabled={working} onClick={removeDocument}>Delete</button>}
                  {!editing && <button className="button secondary" disabled={working} onClick={copyText}>Copy text</button>}
                </div>
              )}
            </header>
            {selected ? (editing ? (
              <div className="doc-editor stack">
                <label>Name<input value={draftName} maxLength={200} onChange={(event) => setDraftName(event.target.value)} /></label>
                <label>Text<textarea rows={14} value={draftText} onChange={(event) => setDraftText(event.target.value)} /></label>
                <div className="inline-actions">
                  <button className="button command" disabled={working} onClick={saveEdits}>Save changes</button>
                  <button className="button quiet" disabled={working} onClick={() => { setEditing(false); setDraftName(selected.name); setDraftText(selected.text); }}>Cancel</button>
                </div>
              </div>
            ) : (
              <pre className="extracted" tabIndex={0} aria-label="Extracted document text">{selected.text}</pre>
            )) : (
              <div className="empty-preview">
                <span className="empty-icon"><DocumentIcon /></span>
                <h3>Your text will appear here</h3>
                <p>Import a PDF, DOCX, TXT, or Markdown file to get started.</p>
              </div>
            )}
          </section>
        </div>
        <div className="status" role="status">{progress || (!notice?.error && notice?.text) || ""}</div>
        {notice?.error && <div className="status error" role="alert">{notice.text}</div>}
    </section>
  );
}

const tools = [
  ["web", "Web assistant"], ["forms", "Form fill"], ["themes", "Site themes"],
  ["documents", "Documents"], ["settings", "AI settings"],
];

function useTargetPage() {
  const [target, setTarget] = useState(null);
  useEffect(() => {
    let revision = 0;
    function refresh() {
      const current = ++revision;
      getTarget().catch(() => null).then((next) => {
        if (current !== revision) return;
        setTarget((previous) => previous?.tabId === next?.tabId && previous?.url === next?.url && previous?.title === next?.title ? previous : next);
      });
    }
    function onUpdated(_tabId, changes, tab) {
      if (tab.active && (changes.status === "complete" || changes.url || changes.title)) refresh();
    }
    function onMessage(message) {
      if (message?.command === "panel:refresh") refresh();
    }
    refresh();
    chrome.tabs.onActivated.addListener(refresh);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.runtime.onMessage.addListener(onMessage);
    window.addEventListener("focus", refresh);
    return () => {
      revision++;
      chrome.tabs.onActivated.removeListener(refresh);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.runtime.onMessage.removeListener(onMessage);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return target;
}

function App() {
  const [active, setActive] = useState("web");
  const target = useTargetPage();
  const pageKey = target ? `${target.tabId}:${target.url}` : "no-page";
  const currentPage = useRef(pageKey);
  currentPage.current = pageKey;
  const [connection, setConnection] = useState({ model: defaultModel, token: "" });
  const [ready, setReady] = useState(false);
  const [handoff, setHandoff] = useState(null);

  useEffect(() => {
    chrome.storage.local.get("ai-connection").then((result) => {
      if (result["ai-connection"]) setConnection(result["ai-connection"]);
    }).catch(() => {}).finally(() => setReady(true));
  }, []);

  async function saveConnection(next) {
    await chrome.storage.local.set({ "ai-connection": next });
    setConnection(next);
  }

  function openTool(tool, instruction) {
    if (instruction && currentPage.current !== pageKey) return;
    setHandoff(instruction ? { pageKey, instruction } : null);
    setActive(tool);
  }
  const pageInstruction = handoff?.pageKey === pageKey ? handoff.instruction : undefined;

  return (
    <div className="workspace side-workspace">
      <header className="topbar">
        <div className="brand"><span className="brand-mark"><DocumentIcon /></span>HELPEX</div>
        <button className="connection-link" onClick={() => openTool("settings")}>
          <span className={connection.token ? "connected" : ""} aria-hidden="true" />
          {connection.token ? "AI connected" : "Connect AI"}
        </button>
      </header>
      <nav className="tool-nav" aria-label="HELPEX tools">
        {tools.map(([id, name]) => <button key={id} aria-current={active === id ? "page" : undefined} onClick={() => openTool(id)}>{name}</button>)}
      </nav>
      <main className="content assistant-content">
        {active === "documents" && <DocumentLibrary connection={connection} />}
        <div hidden={active !== "web"}><Assistant key={pageKey} connection={connection} target={target} openTool={openTool} active={active === "web"} /></div>
        {active === "forms" && <ProfileForms key={pageKey} connection={connection} target={target} handoff={pageInstruction} />}
        {active === "themes" && <SiteThemes key={pageKey} connection={connection} target={target} handoff={pageInstruction} />}
        {active === "settings" && <AiSettings connection={connection} save={saveConnection} ready={ready} />}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
