import { makeCss, validTheme } from "./theme.js";

const savedPrefix = "theme:";
const tabPrefix = "tab-theme:";
let queue = Promise.resolve();

chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => {
    console.warn("HELPEX could not open its side panel:", error.message);
  });
  chrome.runtime.sendMessage({ command: "panel:refresh" }).catch(() => {});
});

function enqueue(operation) {
  const pending = queue.then(operation);
  queue = pending.catch(() => {});
  return pending;
}

async function changeCss(tabId, previous, next) {
  const target = { tabId };
  const previousCss = previous && makeCss(previous);
  const nextCss = next && makeCss(next);
  if (nextCss === previousCss) return;
  if (nextCss) await chrome.scripting.insertCSS({ target, css: nextCss, origin: "USER" });
  if (previousCss) await chrome.scripting.removeCSS({ target, css: previousCss, origin: "USER" });
}

async function changeTheme({ command, tabId, url, theme, remember }) {
  if (!Number.isInteger(tabId) || !/^https?:\/\//.test(url ?? "")) throw new Error("Open HELPEX from a website first.");
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active || tab.url !== url) throw new Error("The active page changed. Try again on the current page.");
  const origin = new URL(url).origin;
  const savedKey = savedPrefix + origin;
  const tabKey = tabPrefix + tabId;
  const entries = await chrome.storage.session.get(tabKey);
  const current = entries[tabKey];
  const { active = null, history = [] } = current?.origin === origin ? current : {};
  const wasRemembered = Boolean((await chrome.storage.local.get(savedKey))[savedKey]);

  if (command === "theme:state" || (command === "theme:undo" && !history.length)) {
    return { active, canUndo: history.length > 0, remembered: wasRemembered };
  }
  if (command === "theme:apply" && !validTheme(theme)) throw new Error("The theme contains invalid colors.");
  if (command === "theme:apply" && remember && !await chrome.permissions.contains({ origins: [origin + "/*"] })) {
    throw new Error("Allow site access to remember this theme.");
  }

  const next = command === "theme:apply" ? theme : command === "theme:undo" ? history.at(-1) : null;
  const nextHistory = command === "theme:apply" ? [...history, active].slice(-10) : command === "theme:undo" ? history.slice(0, -1) : [];
  const remembered = Boolean(next && (command === "theme:apply" ? remember : wasRemembered));
  await changeCss(tabId, active, next);
  await chrome.storage.session.set({ [tabKey]: { origin, active: next, history: nextHistory } });
  if (remembered) await chrome.storage.local.set({ [savedKey]: next });
  else await chrome.storage.local.remove(savedKey);
  return { active: next, canUndo: nextHistory.length > 0, remembered };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL("index.html"))) return;
  if (!["theme:state", "theme:apply", "theme:undo", "theme:reset", "theme:list", "theme:forget"].includes(message?.command)) return;
  enqueue(async () => {
    if (message.command === "theme:list") {
      const entries = await chrome.storage.local.get(null);
      return Object.keys(entries).filter((key) => key.startsWith(savedPrefix)).map((key) => key.slice(savedPrefix.length)).sort();
    }
    if (message.command === "theme:forget") {
      if (!/^https?:\/\//.test(message.origin)) throw new Error("Invalid website.");
      await chrome.storage.local.remove(savedPrefix + new URL(message.origin).origin);
      return true;
    }
    return changeTheme(message);
  }).then((data) => respond({ data }), (error) => respond({ error: error.message }));
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  const tabKey = tabPrefix + tabId;
  if (change.status === "loading") {
    enqueue(() => chrome.storage.session.remove(tabKey)).catch(() => {});
    return;
  }
  if (change.status !== "complete") return;
  enqueue(async () => {
    if (!/^https?:\/\//.test(tab.url ?? "")) {
      await chrome.storage.session.remove(tabKey);
      return;
    }
    const origin = new URL(tab.url).origin;
    const key = savedPrefix + origin;
    const theme = (await chrome.storage.local.get(key))[key];
    if (!validTheme(theme) || !await chrome.permissions.contains({ origins: [origin + "/*"] })) return;
    const current = (await chrome.storage.session.get(tabKey))[tabKey];
    if (current?.origin === origin && current.active) return;
    await changeCss(tabId, null, theme);
    await chrome.storage.session.set({ [tabKey]: { origin, active: theme, history: [] } });
  }).catch(() => {});
});
chrome.tabs.onRemoved.addListener((tabId) => {
  enqueue(() => chrome.storage.session.remove(tabPrefix + tabId)).catch(() => {});
});
