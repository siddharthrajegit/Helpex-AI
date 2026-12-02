import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { deleteDocument, listDocuments, saveDocument } from "./library.js";
import { Assistant, ProfileForms, SiteThemes, AiSettings } from "./tools.jsx";
import { defaultModel, getTarget } from "./assistant-api.js";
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

function DocumentLibrary() {
  const fileInput = useRef(null);
  const busy = useRef(false);
  const [documents, setDocuments] = useState([]);
  const [selected, setSelected] = useState(null);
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

  async function importDocument(event) {
    const file = event.currentTarget.files[0];
    event.currentTarget.value = "";
    if (!file || busy.current) return;

    busy.current = true;
    setNotice(null);
    setProgress("Reading PDF…");
    try {
      const { extractPdf } = await import("./pdf.js");
      const { text, pageCount } = await extractPdf(file, (page, total) => {
        setProgress(`Reading page ${page} of ${total}…`);
      });
      if (!text) {
        throw new Error("This PDF has no selectable text. Choose a text-based PDF.");
      }
      const document = {
        id: crypto.randomUUID(),
        name: file.name,
        importedAt: Date.now(),
        pageCount,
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

  return (
    <section>
        <header className="intro">
          <h1>PDF text extractor</h1>
          <p>Turn a PDF into text you can copy and reuse.</p>
        </header>
        <div className="panels">
          <aside className="library" aria-labelledby="library-title">
            <div className="library-heading">
              <h2 id="library-title">Saved documents</h2>
              <span className="count">{documents.length}</span>
            </div>
            <input ref={fileInput} type="file" accept=".pdf,application/pdf" hidden onChange={importDocument} />
            <button className="button primary" disabled={working} onClick={() => fileInput.current.click()}>
              <span aria-hidden="true">＋</span> Choose PDF
            </button>
            <p className="file-hint">PDF files up to 10 MB</p>
            {documents.length > 0 ? (
              <ul className="document-list">
                {documents.map((document) => (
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
              <p className="empty-library">{loading ? "Loading documents…" : "No saved documents yet."}</p>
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
                  {isSaved && <button className="button quiet" disabled={working} onClick={removeDocument}>Delete</button>}
                  <button className="button secondary" disabled={working} onClick={copyText}>Copy text</button>
                </div>
              )}
            </header>
            {selected ? (
              <pre className="extracted" tabIndex={0} aria-label="Extracted document text">{selected.text}</pre>
            ) : (
              <div className="empty-preview">
                <span className="empty-icon"><DocumentIcon /></span>
                <h3>Your text will appear here</h3>
                <p>Choose a PDF with selectable text to get started.</p>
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
        {active === "documents" && <DocumentLibrary />}
        <div hidden={active !== "web"}><Assistant key={pageKey} connection={connection} target={target} openTool={openTool} /></div>
        {active === "forms" && <ProfileForms key={pageKey} connection={connection} target={target} handoff={pageInstruction} />}
        {active === "themes" && <SiteThemes key={pageKey} connection={connection} target={target} handoff={pageInstruction} />}
        {active === "settings" && <AiSettings connection={connection} save={saveConnection} ready={ready} />}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
