# KiwiBasil: MangoMint Data Export

Chrome extension (MV3) that downloads your MangoMint history (appointments,
sales, payments, tips) as one clean Excel workbook, using your normal browser
login. No passwords, no API keys, nothing uploaded: everything is extracted
and processed locally on your computer.

## Build
    npm install
    npm run build        # tsc + tailwind + fonts → dist/

## Install
1. chrome://extensions → enable "Developer mode"
2. "Load unpacked" → select the `dist/` folder

## Usage
1. Open the dashboard (extension icon → "Open dashboard").
2. Step 1: log in to app.mangomint.com. The page detects it automatically and
   shows your company name, currency and locations (admin accounts).
3. Step 2: press "Start sync". By default it collects the last 90 days plus
   30 days ahead, so the first run is quick. You can close the tab while it
   works; it continues in the background and can be paused and resumed.
4. When the sync finishes, your Excel file downloads automatically. Choose
   which tabs it contains in step 3.

## The Excel workbook
- READ ME: company info, currency, timezone, and what each tab contains
- Sales Report: one row per sale (services, retail, gift cards, store credit,
  tips, refunds, status)
- Monthly Summary: revenue, clients and cancellations per month, with YoY
- Staff Performance: payroll-ready per-provider totals incl. gift card sales,
  archived staff included
- Appointments, Clients, Staff, Tips
- Gift Cards: value loaded, cash received, redemptions and live balances
  (balances come from MangoMint's own per-sale gift card associations)
- Store Credit: client account balances per client (top-ups, spent, remaining)
- Open Sales: sales that were never closed, oldest first
- Optional: Locations, Refunds, Sale Items, Appointment Services, Payments,
  Transactions (with location-local dates)
- Money columns are real numbers with real currency formatting.
- Gift card sales and store credit top-ups are liabilities: they are listed in
  their own columns and never counted as service or retail revenue.

## Notes
- Auth is derived live from the mtSession cookie (its jti claim becomes
  x-mt-auth-token-id). Nothing is stored.
- Company details (name, locations with addresses/timezones/taxes, currency,
  feature flags) come from /api/v1.1/company-settings/misc and are pruned
  before storage. Non-admin accounts get a warning; everything still works.
- Locations are picked by name in Advanced settings; newly opened locations
  join the sales sync automatically until you hand-pick.
- Sale data shapes are verified against closed sets (line types, payment
  methods, transaction types). If MangoMint ever adds a new money shape, the
  activity log says so explicitly instead of silently miscounting.
- Volatile API headers are learned by watching the real app's traffic, so the
  extension survives MangoMint deploys.
- Bangers and Inter are bundled locally (OFL-licensed). The extension never
  hotlinks fonts or any other third-party resource.
- Data lives in IndexedDB. Syncs are incremental and resumable; history can be
  extended back to 2017 (when MangoMint launched) in Advanced settings.
- A backup of the local database (staff.json, company.json plus JSONL files)
  is available under Advanced, but you normally never need it.