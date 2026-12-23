import { extractDocxXmlText } from "./helpers.js";

const maxFileSize = 10 * 1024 * 1024;

async function inflateRaw(bytes) {
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const outputPromise = new Response(stream.readable).arrayBuffer();
  await writer.write(bytes);
  await writer.close();
  return new Uint8Array(await outputPromise);
}

async function readZipEntry(buffer, targetName) {
  const view = new DataView(buffer);
  let eocd = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("This DOCX file appears to be corrupted.");
  const total = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  for (let i = 0; i < total; i += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    if (offset + 46 > buffer.byteLength) throw new Error("This DOCX file appears to be corrupted.");
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    if (offset + 46 + nameLen > buffer.byteLength) throw new Error("This DOCX file appears to be corrupted.");
    const name = decoder.decode(new Uint8Array(buffer, offset + 46, nameLen));
    if (name === targetName) {
      if (localOffset + 30 > buffer.byteLength) throw new Error("This DOCX file appears to be corrupted.");
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLen + localExtraLen;
      if (start + compressedSize > buffer.byteLength) throw new Error("This DOCX file appears to be corrupted.");
      const raw = new Uint8Array(buffer, start, compressedSize);
      if (method === 0) return decoder.decode(raw);
      if (method === 8) return decoder.decode(await inflateRaw(raw));
      throw new Error("This DOCX uses an unsupported compression method.");
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error("This DOCX file has no readable document body.");
}

export async function extractDocument(file, onProgress) {
  if (!file.size || file.size > maxFileSize) {
    throw new Error("Choose a file between 1 byte and 10 MB.");
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".pdf") || file.type === "application/pdf") {
    const { extractPdf } = await import("./pdf.js");
    return { ...(await extractPdf(file, onProgress)), kind: "pdf" };
  }
  if (lower.endsWith(".txt") || lower.endsWith(".md") || file.type === "text/plain" || file.type === "text/markdown") {
    onProgress?.(1, 1);
    const text = (await file.text()).trim();
    return { text, pageCount: 1, kind: lower.endsWith(".md") ? "md" : "txt" };
  }
  if (lower.endsWith(".docx") || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    onProgress?.(1, 1);
    const xml = await readZipEntry(await file.arrayBuffer(), "word/document.xml");
    return { text: extractDocxXmlText(xml), pageCount: 1, kind: "docx" };
  }
  throw new Error("Choose a PDF, DOCX, TXT, or Markdown file.");
}
