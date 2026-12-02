(() => {
  if (globalThis.helpexPage) return;
  const limit = 50000;
  const ignored = "script, style, noscript, template, nav, footer, [hidden], [aria-hidden='true'], input, textarea, select, button, [contenteditable]";
  const sensitive = /pass(?:word|code)|\botp\b|one.time|captcha|verification code|social security|\bssn\b|government id|passport|aadhar|aadhaar|pan number|driver.?s licen[sc]e|bank|routing number|credit card|debit card|\bcvv\b|\bcvc\b|card number|tax id|date of birth|\bdob\b|security code|pin code/i;
  const fieldsByAutocomplete = {
    name: "name", "given-name": "firstName", "family-name": "lastName", email: "email", tel: "phone",
    url: "website", "address-level2": "location",
  };
  const textTypes = new Set(["text", "email", "tel", "url", "search"]);
  let lastScan;

  function labelFor(element) {
    const ids = (element.getAttribute("aria-labelledby") || "").split(/\s+/);
    const ariaLabel = ids.map((id) => document.getElementById(id)?.textContent || "").join(" ").trim();
    return (ariaLabel || element.getAttribute("aria-label") ||
      Array.from(element.labels || []).map((label) => label.innerText).join(" ") ||
      element.placeholder || element.name || element.id).trim().replace(/\s+/g, " ").slice(0, 200);
  }

  function matchField(element, label) {
    const autocomplete = (element.autocomplete || "").split(/\s+/).at(-1);
    const descriptor = [label, element.name, element.id, autocomplete].join(" ").replace(/[_-]+/g, " ");
    if (!label || sensitive.test(descriptor) || /^(?:cc-|one-time-code|current-password|new-password|bday)/.test(autocomplete)) return null;
    if (fieldsByAutocomplete[autocomplete]) return fieldsByAutocomplete[autocomplete];
    if (element.type === "email" || /\be ?mail\b/i.test(descriptor)) return "email";
    if (element.type === "tel" || /\b(?:phone|mobile|telephone)\b/i.test(descriptor)) return "phone";
    if (/\b(?:first|given)\s*name\b/i.test(descriptor)) return "firstName";
    if (/\b(?:last|family|sur)\s*name\b/i.test(descriptor) || /\bsurname\b/i.test(descriptor)) return "lastName";
    if (/^(?:your |full |legal )?name\s*[:*]?$/i.test(label)) return "name";
    if (/\blinked\s?in\b/i.test(descriptor)) return "linkedin";
    if (/\bgit\s?hub\b/i.test(descriptor)) return "github";
    if (/\b(?:portfolio|personal website|website)\b/i.test(descriptor) || element.type === "url") return "website";
    if (/\b(?:location|city)\b/i.test(label)) return "location";
    if (/^(?:key |technical )?skills\s*[:*]?$/i.test(label)) return "skills";
    if (/^education\s*[:*]?$/i.test(label)) return "education";
    if (/^(?:work |professional )?experience\s*[:*]?$/i.test(label)) return "experience";
    if (/^projects\s*[:*]?$/i.test(label)) return "projects";
    return /\?|\b(?:describe|why|explain|tell us|cover letter|motivation|comments|additional information)\b/i.test(label) ? "draft" : null;
  }

  function eligible(element) {
    return element.isConnected && !element.matches(":disabled, [readonly], [aria-disabled='true']") &&
      (element instanceof HTMLTextAreaElement || (element instanceof HTMLSelectElement && !element.multiple) || textTypes.has(element.type)) &&
      !element.closest("[hidden], [inert], [aria-hidden='true']") &&
      element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }

  function inspect() {
    const root = document.querySelector("main, [role='main'], article") || document.body;
    const copy = root.cloneNode(true);
    copy.querySelectorAll(ignored).forEach((node) => node.remove());
    copy.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,blockquote,section,article,tr,br,div").forEach((node) => node.after("\n"));
    const text = copy.textContent.replace(/[^\S\n]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    const selection = window.getSelection()?.toString().trim() || "";
    return { text: text.slice(0, limit), truncated: text.length > limit, selection: selection.slice(0, 8000), title: document.title.slice(0, 500), url: location.href };
  }

  function scan() {
    const scanId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const fields = [];
    const nodes = new Map();
    for (const element of document.querySelectorAll("input, textarea, select")) {
      if (!eligible(element) || element.value) continue;
      const label = labelFor(element);
      const kind = matchField(element, label);
      if (!kind || (kind === "draft" && element instanceof HTMLSelectElement)) continue;
      const id = String(fields.length + 1);
      const field = { id, kind, label, maxLength: element.maxLength >= 0 ? element.maxLength : 10000 };
      nodes.set(id, { element, field });
      fields.push(field);
      if (fields.length === 80) break;
    }
    lastScan = { scanId, nodes, url: location.href };
    return { scanId, fields, url: location.href };
  }

  function fill({ scanId, answers }) {
    if (lastScan?.scanId !== scanId || location.href !== lastScan.url) throw new Error("The form changed. Scan it again before filling.");
    return answers.map(({ id, value }) => {
      const entry = lastScan.nodes.get(id);
      if (!entry) return { id, filled: false };
      const { element, field } = entry;
      if (!eligible(element) || element.value || labelFor(element) !== field.label ||
        matchField(element, field.label) !== field.kind || typeof value !== "string" ||
        !value.trim() || value.length > (element.maxLength >= 0 ? element.maxLength : 10000)) return { id, filled: false };
      let nextValue = value;
      if (element instanceof HTMLSelectElement) {
        const sought = value.trim().toLowerCase();
        const option = [...element.options].find((item) =>
          !item.matches(":disabled") && item.value && [item.value, item.label].some((text) => text.trim().toLowerCase() === sought),
        );
        if (!option) return { id, filled: false };
        nextValue = option.value;
      }
      const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype :
        element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, nextValue);
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      return { id, filled: element.isConnected && element.value === nextValue };
    });
  }

  function colors() {
    const defaults = { background: "#ffffff", surface: "#f3f5f4", text: "#182d28", link: "#1f604f", border: "#d7e1d8" };
    const main = document.querySelector("main, article, [role='main']") || document.body;
    const values = {
      background: getComputedStyle(document.body).backgroundColor,
      surface: getComputedStyle(main).backgroundColor,
      text: getComputedStyle(document.body).color,
      link: document.querySelector("a") && getComputedStyle(document.querySelector("a")).color,
      border: getComputedStyle(main).borderTopColor,
    };
    for (const [key, value] of Object.entries(values)) {
      const match = value?.match?.(/^rgb\((\d+), (\d+), (\d+)\)$/);
      if (match) defaults[key] = "#" + match.slice(1).map((channel) => Number(channel).toString(16).padStart(2, "0")).join("");
    }
    return defaults;
  }

  globalThis.helpexPage = { inspect, scan, fill, colors };
})();
