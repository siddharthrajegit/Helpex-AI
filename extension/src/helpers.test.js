import assert from "node:assert/strict";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import { extractDocument } from "./documents.js";
import { makeCss, validTheme } from "../public/theme.js";
import {
  contrastWarnings,
  detectSensitiveDocument,
  extractDocxXmlText,
  isNewerVersion,
  isSensitiveFilename,
  parseMarkdownBlocks,
  parseSseBuffer,
  profileValue,
  routeInstruction,
} from "./helpers.js";

function makeZipBuffer(entryName, content) {
  const nameBuf = Buffer.from(entryName, "utf8");
  const raw = Buffer.from(content, "utf8");
  const payload = zlib.deflateRawSync(raw);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(payload.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(payload.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + nameBuf.length, 12);
  eocd.writeUInt32LE(local.length + nameBuf.length + payload.length, 16);

  return Buffer.concat([local, nameBuf, payload, central, nameBuf, eocd]);
}

describe("extension helpers", () => {
  it("routes common user intents with regex fallback", () => {
    assert.equal(routeInstruction("Summarize this article", true), "summarize");
    assert.equal(routeInstruction("Fill out this job application form", true), "forms");
    assert.equal(routeInstruction("Make this site easier on my eyes", true), "themes");
    assert.equal(routeInstruction("What is the price?", true), "ask");
    assert.equal(routeInstruction("What is TCP?", false), "chat");
    assert.equal(routeInstruction("Which resume should I upload for this job?", true), "compare");
    assert.equal(routeInstruction("Research this company before applying", true), "research");
  });

  it("detects sensitive ID and financial documents without flagging normal resumes", () => {
    assert.ok(isSensitiveFilename("aadhaar_card.pdf"));
    assert.ok(isSensitiveFilename("my-pan-card.pdf"));
    assert.equal(isSensitiveFilename("software_engineer_resume.pdf"), false);
    assert.equal(isSensitiveFilename("company_resume.pdf"), false);
    assert.ok(detectSensitiveDocument("Unique Identification Authority of India 1234 5678 9012", "scan.pdf"));
    assert.ok(detectSensitiveDocument("PAN: ABCDE1234F", "doc.pdf"));
    assert.equal(detectSensitiveDocument("Ada Lovelace | ada@example.com | +91 9876543210 | React, Node.js | Built distributed systems", "resume.pdf"), null);
  });

  it("checks WCAG contrast ratios for themes", () => {
    assert.deepEqual(
      contrastWarnings({ background: "#111b18", surface: "#1c2a26", text: "#edf5ef", link: "#9fe8c8", border: "#476057" }),
      [],
    );
    const bad = contrastWarnings({ background: "#777777", surface: "#707070", text: "#888888", link: "#999999", border: "#666666" });
    assert.equal(bad.length, 4);
  });

  it("validates and builds CSS for both palette and smart-invert themes", () => {
    const palette = { background: "#0d1117", surface: "#161b22", text: "#e6edf3", link: "#79c0ff", border: "#30363d" };
    assert.equal(validTheme(palette), true);
    assert.equal(validTheme({ ...palette, invert: true }), true);
    assert.equal(validTheme({ ...palette, invert: "yes" }), false);
    assert.match(makeCss(palette), /background: #0d1117/);
    const invertCss = makeCss({ ...palette, invert: true });
    assert.match(invertCss, /invert\(1\) hue-rotate\(180deg\)/);
    assert.match(invertCss, /img, video, canvas/);
  });

  it("maps profile fields including split first and last names", () => {
    const profile = { name: "Ada Byron Lovelace", country: "UK", yearsExperience: "5" };
    assert.equal(profileValue(profile, "firstName"), "Ada");
    assert.equal(profileValue(profile, "lastName"), "Lovelace");
    assert.equal(profileValue(profile, "country"), "UK");
    assert.equal(profileValue(profile, "yearsExperience"), "5");
    assert.equal(profileValue(profile, "missing"), "");
  });

  it("parses SSE chunks cleanly across partial boundaries", () => {
    const first = parseSseBuffer('event: delta\ndata: {"text":"Hi"}\n\nevent: delta\ndata: {"te');
    assert.equal(first.events.length, 1);
    assert.deepEqual(first.events[0], { event: "delta", data: { text: "Hi" } });

    const second = parseSseBuffer(`${first.rest}xt":" there"}\n\nevent: done\ndata: {}\n\n`);
    assert.equal(second.events.length, 2);
    assert.deepEqual(second.events[0], { event: "delta", data: { text: " there" } });
    assert.equal(second.events[1].event, "done");
  });

  it("parses markdown blocks including tables, blockquotes, nested lists, and code", () => {
    const md = [
      "# Title",
      "",
      "> Quoted note",
      "",
      "| Key | Value |",
      "| --- | --- |",
      "| A | 1 |",
      "",
      "- Item 1",
      "  - Nested",
      "",
      "```js",
      "const a = 1;",
      "```",
    ].join("\n");
    const blocks = parseMarkdownBlocks(md);
    assert.deepEqual(blocks.map((b) => b.type), ["heading", "blockquote", "table", "list", "code"]);
    assert.equal(blocks[2].rows[0][1], "1");
    assert.equal(blocks[3].items[1].depth, 1);
    assert.equal(blocks[4].content, "const a = 1;");
  });

  it("extracts readable text and decodes XML entities from DOCX XML", () => {
    const xml = '<w:body><w:p><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p><w:p><w:r><w:t>Line 2 &lt;ok&gt;</w:t></w:r></w:p></w:body>';
    assert.equal(extractDocxXmlText(xml), "Hello & welcome\n\nLine 2 <ok>");
  });

  it("compares semver strings accurately for update checks", () => {
    assert.equal(isNewerVersion("0.2.0", "0.3.0"), true);
    assert.equal(isNewerVersion("0.2.0", "v0.10.0"), true);
    assert.equal(isNewerVersion("0.3.0", "0.3.0"), false);
    assert.equal(isNewerVersion("0.3.1", "0.3.0"), false);
    assert.equal(isNewerVersion("1.0", "1.0.1"), true);
  });

  it("extracts text from a real deflated DOCX ZIP archive", async () => {
    const xml = '<w:document><w:body><w:p><w:r><w:t>Resume PDF &amp; DOCX</w:t></w:r></w:p></w:body></w:document>';
    const bytes = makeZipBuffer("word/document.xml", xml);
    const fakeFile = {
      name: "resume.docx",
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: bytes.byteLength,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
    const result = await extractDocument(fakeFile);
    assert.equal(result.kind, "docx");
    assert.equal(result.text, "Resume PDF & DOCX");
  });
});
