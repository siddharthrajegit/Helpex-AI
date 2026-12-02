import { createRequire } from "node:module";
import { cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { defineConfig, loadEnv } from "vite";

const require = createRequire(import.meta.url);
const pdfPackage = path.dirname(require.resolve("pdfjs-dist/package.json"));

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ""), ...process.env };
  const api = new URL(env.VITE_API_URL || "http://127.0.0.1:8787");
  if (api.protocol !== "https:" && !(api.protocol === "http:" && api.hostname === "127.0.0.1")) {
    throw new Error("VITE_API_URL must use HTTPS or http://127.0.0.1 for local development.");
  }
  return {
    base: "./",
    esbuild: { jsx: "automatic" },
    define: { __HELPEX_API__: JSON.stringify(api.origin) },
    plugins: [{
      name: "package-extension",
      async writeBundle({ dir }) {
        const manifest = JSON.parse(await readFile("public/manifest.json", "utf8"));
        manifest.host_permissions = [`${api.protocol}//${api.hostname}/*`];
        manifest.content_security_policy.extension_pages = `script-src 'self'; object-src 'none'; connect-src 'self' ${api.origin}; worker-src 'self';`;
        if (env.HELPEX_EXTENSION_PUBLIC_KEY) manifest.key = env.HELPEX_EXTENSION_PUBLIC_KEY;
        await Promise.all(
          [
            writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n"),
            ...["cmaps", "standard_fonts", "LICENSE"].map((resource) =>
              cp(path.join(pdfPackage, resource), path.join(dir, "pdf", resource), { recursive: true }),
            ),
          ],
        );
      },
    }],
  };
});
