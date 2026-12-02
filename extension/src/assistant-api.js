export const defaultModel = "openrouter/free";
export const apiOrigin = __HELPEX_API__;

export async function request(path, payload, token) {
  let response;
  try {
    response = await fetch(apiOrigin + "/api/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token && { Authorization: "Bearer " + token }),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(230000),
    });
  } catch {
    throw new Error("HELPEX could not reach its AI backend. Check that it’s running and try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "The AI backend returned an unreadable response.");
  return data;
}

export async function connectOAuth() {
  const { url, state } = await request("connection/start", {});
  const callbackUrl = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  const callback = callbackUrl && new URL(callbackUrl);
  if (!callback || callback.origin !== new URL(chrome.identity.getRedirectURL()).origin || callback.pathname !== "/openrouter" ||
      callback.searchParams.get("state") !== state || !callback.searchParams.get("code")) {
    throw new Error("OpenRouter authorization was cancelled or could not be verified.");
  }
  return request("connection/finish", { state, code: callback.searchParams.get("code") });
}

export async function getTarget() {
  const [info] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!info || !/^https?:\/\//.test(info.url ?? "") || new URL(info.url).origin === apiOrigin) return null;
  return { tabId: info.id, url: info.url, title: info.title || new URL(info.url).hostname };
}

export async function runPage(target, method, payload) {
  if (!target) throw new Error("Click the HELPEX toolbar icon on the webpage you want to use.");
  try {
    const tab = await chrome.tabs.get(target.tabId);
    if (!tab.active || tab.url !== target.url) throw new Error("The active webpage changed.");
    await chrome.scripting.executeScript({ target: { tabId: target.tabId }, files: ["page.js"] });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: target.tabId },
      func: (expected, operation, args) => {
        if (location.href !== expected) return { error: "The webpage changed. Scan it again." };
        try {
          return { data: globalThis.helpexPage[operation](args) };
        } catch (error) {
          return { error: error.message };
        }
      },
      args: [target.url, method, payload ?? null],
    });
    if (result?.error) throw new Error(result.error);
    return result.data;
  } catch (error) {
    if (error.message.includes("form changed")) throw error;
    throw new Error("HELPEX can’t access this page now. Click the HELPEX toolbar icon on the page and try again.");
  }
}

export async function themeCommand(command, target, data) {
  const response = await chrome.runtime.sendMessage({ command: "theme:" + command, ...target, ...data });
  if (response?.error) throw new Error(response.error);
  return response?.data;
}
