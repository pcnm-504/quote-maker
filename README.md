# Quote Maker (POC)

Installable web app (PWA) for making price quotes by typing or speaking items.
No server: everything is static files, data stays on each phone (IndexedDB),
and item parsing calls the Anthropic API directly with the key entered in Settings
(model `claude-haiku-5-5` by default).

## Host it (any static host, must be HTTPS)
- Netlify: drag this folder onto https://app.netlify.com/drop
- GitHub Pages: put these files in a repo, Settings > Pages > deploy from branch.

## Install on a phone
- Android (Chrome): open the link > menu (⋮) > "Add to Home screen" / "Install app".
- iPhone (Safari): open the link > Share button > "Add to Home Screen".
  Open it from the home-screen icon. On iPhone each install keeps its own data,
  so use the home-screen app, not the Safari tab.

## First run
Settings > paste an Anthropic API key (console.anthropic.com > API keys) > Test key > fill
business details > Save. Add common products (with Gujarati / short names as "other names").

## Files
index.html, css/app.css, js/app.js (screens), js/ai.js (Claude prompt + schema),
js/pdf.js (PDF on device), js/db.js (storage), js/vendor/anthropic.js (official SDK, bundled),
sw.js (offline), manifest.webmanifest, icons/.
