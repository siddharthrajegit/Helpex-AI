(() => {
  if (globalThis.helpexPage) return;
  const limit = 200000;
  const ignored = "script, style, noscript, template, nav, footer, [hidden], [aria-hidden='true'], input, textarea, select, button, [contenteditable]";
  const sensitive = /pass(?:word|code)|\botp\b|one.time|captcha|verification code|social security|\bssn\b|government id|passport|aadhar|aadhaar|pan number|driver.?s licen[sc]e|bank|routing number|credit card|debit card|\bcvv\b|\bcvc\b|card number|tax id|date of birth|\bdob\b|security code|pin code/i;
  const fieldsByAutocomplete = {
    name: "name", "given-name": "firstName", "family-name": "lastName", email: "email", tel: "phone",
    url: "website", "address-level2": "location", "address-level1": "state",
    "postal-code": "zip", "country-name": "country", country: "country", organization: "company",
    "organization-title": "role",
  };
  const textTypes = new Set(["text", "email", "tel", "url", "search", "date", "number"]);
  let lastScan;

  function labelFor(element) {
    if (element.type === "radio" || element.type === "checkbox") {
      const fieldset = element.closest("fieldset");
      const legend = fieldset?.querySelector("legend")?.innerText?.trim();
      if (element.type === "radio" && legend) return legend.replace(/\s+/g, " ").slice(0, 200);
    }
    const ids = (element.getAttribute("aria-labelledby") || "").split(/\s+/);
    const ariaLabel = ids.map((id) => document.getElementById(id)?.textContent || "").join(" ").trim();
    return (ariaLabel || element.getAttribute("aria-label") ||
      Array.from(element.labels || []).map((label) => label.innerText).join(" ") ||
      element.placeholder || element.name || element.id).trim().replace(/\s+/g, " ").slice(0, 200);
  }

  function descriptorFor(element, label) {
    const autocomplete = (element.autocomplete || "").split(/\s+/).at(-1);
    return { autocomplete, descriptor: [label, element.name, element.id, autocomplete].join(" ").replace(/[_-]+/g, " ") };
  }

  function isSensitive(element, label) {
    const { autocomplete, descriptor } = descriptorFor(element, label);
    return !label || sensitive.test(descriptor) || /^(?:cc-|one-time-code|current-password|new-password|bday)/.test(autocomplete);
  }

  function matchField(element, label) {
    if (isSensitive(element, label)) return null;
    const { autocomplete, descriptor } = descriptorFor(element, label);
    if (fieldsByAutocomplete[autocomplete]) return fieldsByAutocomplete[autocomplete];
    if (element.type === "email" || /\be ?mail\b/i.test(descriptor)) return "email";
    if (element.type === "tel" || /\b(?:phone|mobile|telephone)\b/i.test(descriptor)) return "phone";
    if (/\b(?:first|given)\s*name\b/i.test(descriptor)) return "firstName";
    if (/\b(?:last|family|sur)\s*name\b/i.test(descriptor) || /\bsurname\b/i.test(descriptor)) return "lastName";
    if (/^(?:your |full |legal )?name\s*[:*]?$/i.test(label)) return "name";
    if (/\blinked\s?in\b/i.test(descriptor)) return "linkedin";
    if (/\bgit\s?hub\b/i.test(descriptor)) return "github";
    if (/\b(?:portfolio|personal website|website)\b/i.test(descriptor) || element.type === "url") return "website";
    if (/\b(?:zip|postal)\s*(?:code)?\b/i.test(descriptor)) return "zip";
    if (/\b(?:state|province|region)\b/i.test(descriptor)) return "state";
    if (/\bcountry\b/i.test(descriptor)) return "country";
    if (/\b(?:location|city)\b/i.test(label)) return "location";
    if (/\b(?:university|college|school|institution)\b/i.test(descriptor)) return "university";
    if (/\b(?:degree|major|field of study|qualification)\b/i.test(descriptor)) return "degree";
    if (/\b(?:current company|company|employer|organization)\b/i.test(descriptor)) return "company";
    if (/\b(?:job title|current title|role|position)\b/i.test(descriptor)) return "role";
    if (/\byears?\s+(?:of\s+)?experience\b/i.test(descriptor)) return "yearsExperience";
    if (/^(?:key |technical )?skills\s*[:*]?$/i.test(label)) return "skills";
    if (/^education\s*[:*]?$/i.test(label)) return "education";
    if (/^(?:work |professional )?experience\s*[:*]?$/i.test(label)) return "experience";
    if (/^projects\s*[:*]?$/i.test(label)) return "projects";
    if (element.type === "checkbox" || element.type === "radio") return "draft";
    if (element.type === "date") return "draft";
    return /\?|\b(?:describe|why|explain|tell us|cover letter|motivation|comments|additional information)\b/i.test(label) ? "draft" : null;
  }

  function isCombobox(element) {
    return element.getAttribute?.("role") === "combobox" &&
      !(element instanceof HTMLInputElement || element instanceof HTMLSelectElement);
  }

  function eligible(element) {
    const supportedControl = element instanceof HTMLTextAreaElement ||
      (element instanceof HTMLSelectElement && !element.multiple) ||
      (element instanceof HTMLInputElement && (textTypes.has(element.type) || element.type === "radio" || element.type === "checkbox")) ||
      isCombobox(element);
    return element.isConnected && !element.matches(":disabled, [readonly], [aria-disabled='true']") &&
      supportedControl &&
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

  function scan(options = {}) {
    const includeFilled = Boolean(options?.includeFilled);
    const scanId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const fields = [];
    const nodes = new Map();
    const seenRadios = new Set();
    let iframeCount = 0;
    for (const frame of document.querySelectorAll("iframe")) {
      try {
        if (!frame.contentDocument) iframeCount += 1;
      } catch {
        iframeCount += 1;
      }
    }
    const candidates = document.querySelectorAll("input, textarea, select, [role='combobox']");
    for (const element of candidates) {
      if (!eligible(element)) continue;
      if (element.type === "radio") {
        const groupName = element.name;
        if (!groupName || seenRadios.has(groupName)) continue;
        const group = Array.from(document.querySelectorAll(`input[type="radio"]`)).filter((radio) => radio.name === groupName && eligible(radio));
        if (!includeFilled && group.some((radio) => radio.checked)) continue;
        seenRadios.add(groupName);
        const label = labelFor(element);
        if (isSensitive(element, label)) continue;
        const kind = matchField(element, label) || "unknown";
        const id = String(fields.length + 1);
        const optionLabels = group.map((radio) => Array.from(radio.labels || []).map((l) => l.innerText.trim()).join(" ") || radio.value).filter(Boolean);
        const field = { id, kind, label: optionLabels.length ? `${label} (${optionLabels.join(" / ")})` : label, inputType: "radio", maxLength: 200, ...(optionLabels.length && { options: optionLabels.slice(0, 20) }) };
        nodes.set(id, { element, group, field, baseLabel: label });
        fields.push(field);
      } else {
        const filled = element.type === "checkbox" ? element.checked : isCombobox(element) ? Boolean(element.textContent?.trim() && element.getAttribute("aria-placeholder") !== element.textContent.trim()) : Boolean(element.value);
        if (!includeFilled && filled) continue;
        const label = labelFor(element);
        if (isSensitive(element, label)) continue;
        const kind = matchField(element, label) || "unknown";
        if (kind === "draft" && element instanceof HTMLSelectElement) continue;
        const id = String(fields.length + 1);
        const inputType = isCombobox(element) ? "combobox" : (element.type || element.tagName.toLowerCase());
        const options = element instanceof HTMLSelectElement
          ? [...element.options].filter((item) => !item.matches(":disabled") && item.value).map((item) => item.label.trim()).filter(Boolean).slice(0, 20)
          : undefined;
        const field = { id, kind, label, inputType, maxLength: element.maxLength >= 0 ? element.maxLength : 10000, ...(options?.length && { options }) };
        nodes.set(id, { element, field, baseLabel: label });
        fields.push(field);
      }
      if (fields.length === 150) break;
    }
    lastScan = { scanId, nodes, url: location.href, includeFilled };
    return { scanId, fields, iframeCount, truncated: fields.length === 150, url: location.href };
  }

  async function fill({ scanId, answers }) {
    if (lastScan?.scanId !== scanId || location.href !== lastScan.url) throw new Error("The form changed. Scan it again before filling.");
    const results = [];
    for (const { id, value } of answers) {
      const entry = lastScan.nodes.get(id);
      if (!entry) { results.push({ id, filled: false }); continue; }
      const { element, group, field, baseLabel } = entry;
      if (typeof value !== "string" || !value.trim()) { results.push({ id, filled: false }); continue; }
      if (field.inputType === "radio" && group) {
        const sought = value.trim().toLowerCase();
        const choice = group.find((radio) => {
          const text = Array.from(radio.labels || []).map((l) => l.innerText.trim()).join(" ");
          return [radio.value, text].some((candidate) => candidate.trim().toLowerCase() === sought);
        });
        if (!choice || !eligible(choice)) { results.push({ id, filled: false }); continue; }
        choice.click();
        choice.dispatchEvent(new Event("change", { bubbles: true }));
        results.push({ id, filled: choice.checked });
        continue;
      }
      if (!eligible(element) || labelFor(element) !== baseLabel || isSensitive(element, baseLabel) ||
          (field.kind !== "unknown" && matchField(element, baseLabel) !== field.kind)) {
        results.push({ id, filled: false });
        continue;
      }
      if (field.inputType === "checkbox") {
        const desired = /^(?:true|yes|1|checked|on)$/i.test(value.trim());
        const rejected = /^(?:false|no|0|unchecked|off)$/i.test(value.trim());
        if (!desired && !rejected) { results.push({ id, filled: false }); continue; }
        if (element.checked !== desired) element.click();
        results.push({ id, filled: element.checked === desired });
        continue;
      }
      if (field.inputType === "combobox") {
        element.click();
        const sought = value.trim().toLowerCase();
        let option;
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const options = Array.from(document.querySelectorAll("[role='option']"));
          option = options.find((opt) => opt.textContent?.trim().toLowerCase() === sought);
          if (option || options.length) break;
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        if (!option) { results.push({ id, filled: false }); continue; }
        option.click();
        results.push({ id, filled: true });
        continue;
      }
      if (!lastScan.includeFilled && element.value) { results.push({ id, filled: false }); continue; }
      if (value.length > (element.maxLength >= 0 ? element.maxLength : 10000)) { results.push({ id, filled: false }); continue; }
      let nextValue = value;
      if (element instanceof HTMLSelectElement) {
        const sought = value.trim().toLowerCase();
        const option = [...element.options].find((item) =>
          !item.matches(":disabled") && item.value && [item.value, item.label].some((text) => text.trim().toLowerCase() === sought),
        );
        if (!option) { results.push({ id, filled: false }); continue; }
        nextValue = option.value;
      }
      const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype :
        element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, nextValue);
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      results.push({ id, filled: element.isConnected && element.value === nextValue });
    }
    return results;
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
