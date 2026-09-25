# KiwiBasil — MangoMint Data Export

Chrome extension (MV3) that downloads your complete MangoMint history —
appointments, sales, payments, tips — as **one clean Excel workbook**, using
your normal browser login. No passwords, no API keys, nothing uploaded:
everything is extracted and processed locally on your computer.

## Build
    npm install
    npm run build        # tsc + tailwind → dist/

## Install
1. chrome://extensions → enable "Developer mode"
2. "Load unpacked" → select the `dist/` folder

## Usage
1. Open the dashboard (extension icon → "Open dashboard").
2. Step 1: log in to app.mangomint.com — the page detects it automatically.
3. Step 2: press "Start sync". First full sync can take a while; you can close
   the tab — it continues in the background and can be paused/resumed.
4. Step 3: choose the tabs you want and press "Download Excel".

## The Excel workbook
- READ ME — what each tab contains
- Sales Report — one row per sale: services, retail, tips, refunds, status
- Appointments — every visit with client, staff, services, price, status
- Tips — per staff member, ready for payroll
- Optional: Sale Items, Appointment Services, Payments, Transactions, Refunds

Raw CSV/JSON files (byte-compatible with the original bash scripts) remain
available under "Advanced".

## Notes
- Auth is derived live from the `mtSession` cookie (its `jti` claim becomes
  `x-mt-auth-token-id`); nothing is stored.
- The extension learns volatile API headers (app version, flags) by watching
  the real app's traffic, so it survives MangoMint deploys.
- Data lives in IndexedDB; syncs are incremental and resumable.