import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const siteDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.dirname(siteDir);
const extensionDir = path.join(projectDir, "extension", "dist");
const manifestPath = path.join(extensionDir, "manifest.json");

if (!existsSync(manifestPath)) {
  throw new Error(
    "Build the extension first (`npm --prefix extension ci && npm --prefix extension run build`) before building the site.",
  );
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const hostPermissions = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [];
const usesLocalBackend = hostPermissions.includes("http://127.0.0.1/*");
const usesHttpsBackend = hostPermissions.some((entry) => entry.startsWith("https://"));
if (!usesLocalBackend && !usesHttpsBackend) {
  throw new Error("The extension manifest must declare an HTTP localhost or HTTPS AI backend host permission.");
}

const outputDir = path.join(siteDir, "dist");
const downloadsDir = path.join(outputDir, "downloads");
rmSync(outputDir, { recursive: true, force: true });
mkdirSync(downloadsDir, { recursive: true });

let html = readFileSync(path.join(siteDir, "index.html"), "utf8")
  .replaceAll("{{VERSION}}", String(manifest.version))
  .replaceAll("{{CHROME_VERSION}}", String(manifest.minimum_chrome_version));
if (!usesLocalBackend) {
  html = html.replace(
    /<details class="ai-guide">[\s\S]*?<\/details>/,
    '<p class="helper">This build connects directly to the configured HTTPS HELPEX AI backend. Open <strong>AI settings</strong> in the side panel and connect your OpenRouter account.</p>',
  );
}
writeFileSync(path.join(outputDir, "index.html"), html, "utf8");

for (const asset of ["styles.css", "site.js"]) {
  copyFileSync(path.join(siteDir, asset), path.join(outputDir, asset));
}
for (const script of ["update.ps1", "update.sh"]) {
  copyFileSync(path.join(siteDir, script), path.join(downloadsDir, script));
}
copyFileSync(path.join(extensionDir, "icons", "helpex-128.png"), path.join(outputDir, "icon.png"));
writeFileSync(
  path.join(outputDir, "version.json"),
  JSON.stringify({
    version: String(manifest.version),
    chromeVersion: String(manifest.minimum_chrome_version),
    chromeZip: "./downloads/helpex-chrome.zip",
    localAiZip: usesLocalBackend ? "./downloads/helpex-local-ai.zip" : null,
  }, null, 2) + "\n",
  "utf8",
);

const crc32Table = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buffer) {
  if (typeof zlib.crc32 === "function") {
    return zlib.crc32(buffer) >>> 0;
  }
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crc32Table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function collectFiles(rootDir, currentDir = rootDir) {
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(rootDir, fullPath));
    } else if (entry.isFile()) {
      const archivePath = path.relative(rootDir, fullPath).split(path.sep).join("/");
      files.push({ fullPath, archivePath });
    }
  }
  return files;
}

/**
 * Write a standard PKZIP archive from an explicit list of `{ fullPath, archivePath }` entries.
 * Uses pure Node zlib so builds work identically on Windows, macOS, and Linux (including Vercel).
 */
function writeZip(destinationPath, entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { fullPath, archivePath } of entries) {
    const raw = readFileSync(fullPath);
    const stat = statSync(fullPath);
    const { dosTime, dosDate } = toDosDateTime(stat.mtime);
    const crc = computeCrc32(raw);

    const deflated = raw.length > 0 ? zlib.deflateRawSync(raw) : raw;
    const useDeflate = raw.length > 0 && deflated.length < raw.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : raw;
    const nameBuf = Buffer.from(archivePath, "utf8");

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  writeFileSync(destinationPath, Buffer.concat([...localParts, centralDir, eocd]));
}

writeZip(path.join(downloadsDir, "helpex-chrome.zip"), collectFiles(extensionDir));

if (usesLocalBackend) {
  const backendFiles = [
    ...["package.json", "package-lock.json", "server.js", ".env.example"].map(
      (fileName) => ({
        fullPath: path.join(projectDir, "backend", fileName),
        archivePath: fileName,
      }),
    ),
    ...["update.ps1", "update.sh"].map((fileName) => ({
      fullPath: path.join(siteDir, fileName),
      archivePath: fileName,
    })),
  ];
  writeZip(path.join(downloadsDir, "helpex-local-ai.zip"), backendFiles);
}

console.log(`Beta site is ready at ${outputDir}`);
