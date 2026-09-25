# MangoMint Data Exporter

Chrome extension (MV3) that exports appointments, sales, payments, and a
processed report from MangoMint using your current browser session.

## Build
    npm install
    npm run build

## Install
1. chrome://extensions → enable "Developer mode"
2. "Load unpacked" → select the `dist/` folder
3. Pin the extension (optional)

## Usage
1. Log in to https://app.mangomint.com (keep one MangoMint tab open during sync —
   requests are relayed through the tab so they are genuine same-origin requests).
2. Click the extension icon → "Open Dashboard".
3. Press "Sync All". The job is resumable: if the browser closes, reopen the
   dashboard and press Resume. Failed sale IDs can be retried with one click.
4. Export: "Download everything (.zip)" or individual files.

## Notes
- Only 3 datasets are stored (IndexedDB): staff, appointments, sales details.
  All CSVs are generated on demand at export time.
- Set "Appointments from" / "Sales from" to a recent date for fast incremental
  runs; stored data is merged, never lost.
- No credentials are stored. Auth is derived live from the `mtSession` cookie.
- To invalidate any previously copied cookies/tokens, log out of MangoMint.