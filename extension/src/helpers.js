export function routeInstruction(text, hasPage) {
  if (/\b(?:which|best|suggest|recommend|compare)\b.*\b(?:resumes?|cvs?)\b/i.test(text)) return "compare";
  if (/\bresearch\b.*\b(?:company|employer|organization|org|startup|firm|role)\b/i.test(text)) return "research";
  if (/^\s*(?:please\s+)?(?:fill|complete|scan|autofill|draft)\b.*\b(?:form|application|fields?|answers?)\b/i.test(text) ||
      /\b(?:fill|complete|autofill)\b.*\b(?:form|application)\b/i.test(text)) return "forms";
  if (/^\s*(?:please\s+)?(?:make|turn|switch|change|use|apply|customize|set|dim|brighten)\b.*\b(?:dark|light|theme|palette|colors?|colours?|contrast|background|sidebar|eyes|readable|night)\b/i.test(text)) return "themes";
  if (/^\s*(?:please\s+)?summari[sz]e\b/i.test(text)) return "summarize";
  if (/^\s*(?:please\s+)?explain\b/i.test(text)) return "explain";
  if (/^\s*(?:please\s+)?translate\b/i.test(text)) return "translate";
  if (/^\s*(?:please\s+)?(?:extract|list|find)\b/i.test(text)) return "extract";
  return hasPage ? "ask" : "chat";
}

const sensitiveFilenamePattern = /(?:^|[^a-z0-9])(?:aadhaa?r|uidai|pan[\s_-]?card|passport|voter[\s_-]?id|driver.?s?[\s_-]?licen[sc]e|driving[\s_-]?licen[sc]e|ssn|social[\s_-]?security|bank[\s_-]?statement|credit[\s_-]?card|debit[\s_-]?card|tax[\s_-]?return|form[\s_-]?16|w-?2)(?=$|[^a-z0-9])/i;
const sensitiveTextPattern = /\b(?:unique identification authority of india|uidai|income tax department|permanent account number|passport\s*(?:no|number)|social security\s*(?:no|number)|routing number|ifsc\s*code|cvv\b|cvc\b)\b/i;

// Returns a short reason string if a document looks like a sensitive ID/financial doc, or null.
export function detectSensitiveDocument(text = "", name = "") {
  if (sensitiveFilenamePattern.test(name)) return "Looks like an ID or financial document (by filename).";
  if (sensitiveTextPattern.test(text)) return "Contains government ID or banking identifiers.";
  if (/\baadhaa?r\b/i.test(text) && /\b\d{4}\s?\d{4}\s?\d{4}\b/.test(text)) return "Contains an Aadhaar number.";
  if (/\bpan\b/i.test(text) && /\b[A-Z]{5}\d{4}[A-Z]\b/.test(text)) return "Contains a PAN number.";
  return null;
}

export function isSensitiveFilename(name = "") {
  return sensitiveFilenamePattern.test(name);
}

function luminance(hex) {
  const rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((value) => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

export function contrastWarnings(theme) {
  if (!theme) return [];
  const pairs = [
    ["text", "background"], ["text", "surface"],
    ["link", "background"], ["link", "surface"],
  ];
  return pairs.flatMap(([fg, bg]) => {
    const [hi, lo] = [luminance(theme[fg]), luminance(theme[bg])].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    return ratio < 4.5 ? [`${fg} on ${bg} (${ratio.toFixed(1)}:1)`] : [];
  });
}

export function profileValue(profile, field) {
  const parts = (profile.name || "").trim().split(/\s+/);
  if (field === "firstName") return parts[0] || "";
  if (field === "lastName") return parts.length > 1 ? parts.at(-1) : "";
  return profile[field] || "";
}

export function parseSseBuffer(buffer) {
  const chunks = buffer.split(/\r?\n\r?\n/);
  const rest = chunks.pop() ?? "";
  const events = [];
  for (const chunk of chunks) {
    let event = "message";
    const dataLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) continue;
    try {
      events.push({ event, data: JSON.parse(dataLines.join("\n")) });
    } catch {
      // Ignore malformed SSE event chunks rather than crashing the stream.
    }
  }
  return { events, rest };
}

function splitTableRow(line) {
  return line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
}

export function parseMarkdownBlocks(text) {
  const blocks = [];
  const segments = text.split(/(```[\s\S]*?```)/g);
  for (const segment of segments) {
    if (segment.startsWith("```") && segment.endsWith("```") && segment.length >= 6) {
      const code = segment.slice(3, -3).replace(/^[^\n]*\n/, "").replace(/\n$/, "");
      blocks.push({ type: "code", content: code });
      continue;
    }
    const lines = segment.split(/\r?\n/);
    let i = 0;
    while (i < lines.length) {
      const raw = lines[i];
      const line = raw.trim();
      if (!line) { i++; continue; }
      const heading = line.match(/^(#{1,6})\s+(.+)$/);
      if (heading) {
        blocks.push({ type: "heading", text: heading[2] });
        i++;
        continue;
      }
      if (line.startsWith(">")) {
        const quote = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          quote.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        blocks.push({ type: "blockquote", text: quote.join(" ") });
        continue;
      }
      if (line.includes("|") && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]+\|?$/.test(lines[i + 1].trim())) {
        const headers = splitTableRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().includes("|")) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        blocks.push({ type: "table", headers, rows });
        continue;
      }
      const listMatch = raw.match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
      if (listMatch) {
        const ordered = /^\d+\./.test(listMatch[2]);
        const items = [];
        while (i < lines.length) {
          const item = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
          if (!item) break;
          items.push({ depth: Math.min(3, Math.floor(item[1].length / 2)), text: item[3] });
          i++;
        }
        blocks.push({ type: "list", ordered, items });
        continue;
      }
      const para = [];
      while (i < lines.length) {
        const current = lines[i];
        const trimmed = current.trim();
        if (!trimmed || /^(?:#{1,6}\s+|>)/.test(trimmed) || /^\s*(?:[-*]|\d+\.)\s+/.test(current)) break;
        if (trimmed.includes("|") && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]+\|?$/.test(lines[i + 1].trim())) break;
        para.push(trimmed);
        i++;
      }
      blocks.push({ type: "paragraph", text: para.join(" ") });
    }
  }
  return blocks;
}

export function isNewerVersion(current, latest) {
  const parse = (value) => String(value || "").trim().replace(/^v/i, "").split(".").map((part) => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  const a = parse(current);
  const b = parse(latest);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (bv > av) return true;
    if (bv < av) return false;
  }
  return false;
}

export function extractDocxXmlText(xml) {
  const decode = (value) => value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'");
  const paragraphs = xml.split(/<\/w:p>/i);
  const lines = [];
  for (const para of paragraphs) {
    const runs = [];
    for (const match of para.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/gi)) {
      if (match[1] !== undefined) runs.push(decode(match[1]));
      else if (/w:tab/i.test(match[0])) runs.push("\t");
      else runs.push("\n");
    }
    const line = runs.join("").trim();
    if (line) lines.push(line);
  }
  return lines.join("\n\n");
}
