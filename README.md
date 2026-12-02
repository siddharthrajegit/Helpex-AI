# HELPEX

HELPEX is a Chrome extension for webpage analysis, résumé-assisted form filling, and website themes. It keeps PDF text, profiles, and saved themes in your Chrome profile. It uses your OpenRouter account for AI requests.

## Run locally

Use Node.js 22.13+ on the Node 22 release line, or Node.js 24+.

Start the backend in one terminal.

```shell
cd backend
npm ci
npm start
```

Keep it running while using AI. The default API URL is `http://127.0.0.1:8787`. Configure `HELPEX_SESSION_SECRET` using `.env.example` if you want AI connections to survive a backend restart. Without it, the local server creates a fresh key on each start.

Build the extension in another terminal, starting from the repository root.

```shell
cd extension
npm ci
npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `extension/dist` folder.
3. Open a regular website and click **HELPEX** in Chrome’s **Extensions** menu. The side panel opens next to the current page, so you can see themes and form changes as they’re applied. When changing sites, click the toolbar icon on the new page if HELPEX needs access.
4. Open **AI settings** and click **Connect OpenRouter**, or enter an OpenRouter API key under **Use an existing OpenRouter key**. The user’s account provides the quota and pays for any paid usage. The default model is `openrouter/free`. Private AI tasks can require a different model with an eligible privacy setting.

## Use HELPEX

- **Web assistant** can summarize, explain, translate, extract details, and answer questions about the current page. In **Auto**, try “Summarize this page, then scan the form” or “Make this site dark.” Choose **General chat** to ask a question without sending page text.
- **Documents** imports text-based PDFs up to 10 MB. The original file stays where it was. Use **Copy text** to reuse the extracted text. Image-only scans require OCR, and protected PDFs need an unlocked copy. Columns and visual formatting can be lost.
- **Form fill** can use a manually entered profile or extract profile fields using a saved résumé. On a form page, click **Scan form**, review the proposed values, select the fields you approve, and click **Fill approved fields**. AI drafts for open-ended questions require approval to share the listed profile sections and page context. HELPEX skips sensitive fields and filled fields. File uploads, cross-origin frames, and many custom widgets need manual input. Submit the form yourself.
- **Site themes** supports presets and custom palettes generated from an instruction. Preview a palette, then apply, undo, or reset it. Select **Remember this theme on this site** and grant the requested site permission to restore it on later visits.

PDF extraction, manual profile matching, and theme presets work without the AI backend. AI requests run through the HELPEX backend and OpenRouter. The backend uses an encrypted, expiring connection token. It does not persist documents, profiles, themes, or provider keys in a database. Disconnecting clears the token on this device. A connected key can also be revoked from the OpenRouter account.

## Deploy the backend

On Render or another Node host, configure `backend` as the service root, `npm ci` as the build command, and `npm start` as the start command. Use Node 22.13+ and set `NODE_ENV=production`, `HELPEX_SESSION_SECRET` (32 random bytes in base64), and `HELPEX_EXTENSION_IDS` (comma-separated Chrome extension IDs). The service health endpoint is `/api/health`.

Set `VITE_API_URL` to the deployed HTTPS backend URL before building the extension. For unpacked builds shared across machines, set `HELPEX_EXTENSION_PUBLIC_KEY` to your stable Chrome extension public key before building, so the packaged ID matches the backend allowlist. Package the contents of `extension/dist` for distribution. Chrome Web Store submission and hosting are separate steps.

For development, `npm run dev` rebuilds the bundle when source files change. Refresh HELPEX on `chrome://extensions` after a rebuild and reopen it from the target page.

## Beta download page

To build the extension for the local backend and package the download site from the project root (cross-platform, Node.js 22.13+):

```shell
npm --prefix extension ci
npm run build:site
python -m http.server 4173 --bind 127.0.0.1 --directory site/dist
```

(On Windows PowerShell, `pwsh -File site/build.ps1` also builds `site/dist` once `extension/dist` has been built.)

Open [http://127.0.0.1:4173](http://127.0.0.1:4173) with the server running. The generated site includes `helpex-chrome.zip` and an optional `helpex-local-ai.zip` with the local AI server.

### Deploy the beta page on Vercel

`vercel.json` is configured at the repository root so Vercel installs `extension/` dependencies, builds the extension and site (`npm run build:site`), and publishes `site/dist`.

1. Push the repository to GitHub and import it in Vercel, leaving **Root Directory** at the repository root (`.`).
2. Leave the build settings on their defaults from `vercel.json` (or run `npx vercel --prod` from the repository root).
