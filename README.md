# KiwiBasil: MangoMint Data Export

Chrome extension (MV3) that downloads your MangoMint history (appointments,
sales, payments, tips) as one clean Excel workbook, using your normal browser
login. No passwords, no API keys, nothing uploaded: everything is extracted
and processed locally on your computer.

## Build
    npm install
    npm run build        # tsc + tailwind → dist/

## Install
1. chrome://extensions → enable "Developer mode"
2. "Load unpacked" → select the `dist/` folder

## Usage
1. Open the dashboard (extension icon → "Open dashboard").
2. Step 1: log in to app.mangomint.com. The page detects it automatically.
3. Step 2: press "Start sync". By default it collects the last 90 days plus
   30 days ahead, so the first run is quick. You can close the tab while it
   works; it continues in the background and can be paused and resumed.
4. When the sync finishes, your Excel file downloads automatically. Choose
   which tabs it contains in step 3.

## The Excel workbook
- READ ME: what each tab contains
- Sales Report: one row per sale (services, retail, tips, refunds, status)
- Appointments: every visit with client, staff, services, price, status
- Tips: per staff member, ready for payroll
- Optional: Refunds, Sale Items, Appointment Services, Payments, Transactions

## Notes
- Auth is derived live from the mtSession cookie (its jti claim becomes
  x-mt-auth-token-id). Nothing is stored.
- Volatile API headers are learned by watching the real app's traffic, so the
  extension survives MangoMint deploys.
- Data lives in IndexedDB. Syncs are incremental and resumable; history can be
  extended back to 2017 (when MangoMint launched) in Advanced settings.
- A backup of the local database (staff.json plus two JSONL files) is available
  under Advanced, but you normally never need it.