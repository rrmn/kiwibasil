# KiwiBasil: Mangomint Data Export

Chrome extension (MV3) that downloads your Mangomint history (appointments,
sales, payments, tips) as one clean Excel workbook, using your normal browser
login. No passwords, no API keys, nothing uploaded: everything is extracted
and processed locally on your computer.

## Build
Needs Node 18 or newer.

    npm ci
    npm run build        # development build with source maps → dist/
    npm run package      # store build without source maps → release/kiwibasil-<version>.zip
    npm run typecheck

The version lives only in `package.json`. The build copies it into
`dist/manifest.json`, so `npm version patch|minor|major` is the whole bump.
The build also checks the manifest: every file it points to must exist, and
the name and description must fit the store's length limits.

## Test
`tests/e2e.py` loads the built extension into a real Chromium. On a fresh
install it checks that the dashboard opens by itself, that the data notice
shows, and that the extension holds exactly the permissions listed below. It
then loads a made-up salon (`tests/sample-salon.js`), downloads the Excel
workbook through the real button, checks that every header sits above its own
column, and deletes all stored data. Chromium runs behind a dead proxy, so the
test never reaches Mangomint.

    pip install playwright openpyxl && python3 -m playwright install chromium
    python3 tests/e2e.py dist

GitHub Actions runs the build, the typecheck and this test on every push, and
keeps the zip as a build artifact. Pushing a tag like `v1.5.0` also creates a
GitHub release with the zip attached.

## Install
- From the Chrome Web Store, once published. `store/README.md` has everything
  for the submission: listing text, images, privacy answers and permission
  justifications.
- For development: chrome://extensions → enable "Developer mode" → "Load
  unpacked" → select the `dist/` folder.

## Usage
1. On first install the dashboard opens by itself. It explains what KiwiBasil
   reads and stores before anything is synced.
2. Step 1: log in to app.mangomint.com. The page detects it automatically and
   shows your company name, currency and locations (admin accounts).
3. Step 2: press "Start sync". By default it collects the last 90 days plus
   30 days ahead, so the first run is quick. You can close the tab while it
   works; it continues in the background and can be paused and resumed.
4. When the sync finishes, your Excel file downloads automatically. Choose
   which tabs it contains in step 3.

## The Excel workbook
Selected by default:
- READ ME: company info, currency, timezone, and what each tab contains
- Sales Report: one row per appointment or standalone sale (status, revenue,
  tips, refunds, cash received, gift card and store credit redemptions)
- Deposits: deposit payments and how they were applied
- Clients: contact details, visits, cancellations, no-shows, revenue, cash,
  balances and staff
- Gift Cards: value loaded, cash received, redemptions and live balances
- Store Credit: client account balances (top-ups, spent, remaining)
- Tips: tip per staff member per sale, for payroll
- Open Sales: sales that were never closed

Optional: Monthly Summary, Staff Performance, Appointments, Staff, Locations,
Refunds, Sale Items, Appointment Services, Payments, Transactions.

Money columns are real numbers with real currency formatting. Column headers
are matched to columns by name (`FRIENDLY_HEADERS` in `src/lib/export.ts`), so
they stay correct when a user hides columns.

## Permissions
The only install warning is "Read and change your data on
app.mangomint.com". The extension does not ask for `tabs`: host access to
app.mangomint.com is enough to find Mangomint tabs, and other tabs stay
invisible to it.

| Permission | Used for |
|---|---|
| `https://app.mangomint.com/*` | API requests as the logged-in user, the content script, reading the login cookie |
| alarms | one-minute watchdog: resumes a stopped sync, refreshes the toolbar icon |
| cookies | reading the mtSession login cookie, noticing login and logout |
| downloads | saving the workbook, CSV files and backups |
| scripting | adding the bridge script to Mangomint tabs opened before install |
| storage | activity log, tab selection, data notice status, icon state |
| webRequest | learning the web app's x-mt-* version headers (read only) |

## Privacy
Nothing leaves the computer except requests to app.mangomint.com. The privacy
policy is `src/privacy/privacy.html`; it ships inside the extension (linked
from the dashboard) and is uploaded as-is to the website for the store
listing. The first-run data notice in the dashboard says the same in short.
If a release changes what data is read, stored or sent, follow the steps under
"Every new version" in `store/README.md`.

## Toolbar icon
The icon tells you the state at a glance, without opening anything:

| Icon | Meaning |
|---|---|
| grey kiwi | not on a Mangomint tab, nothing happening |
| color kiwi | on Mangomint, connected, nothing synced yet |
| orange lock | log in to Mangomint (or your login expired) |
| blue spinner | syncing (works on every tab, the sync runs in the background) |
| grey pause | sync paused |
| green check | up to date (a short celebration plays when a sync finishes) |
| amber clock | new data may be available |
| red "!" | needs your attention |

Hover the icon for details, e.g. "Syncing 42% · Sale details, 812 of 1,904".

### How icons are made
`scripts/icons.mjs` is the single source of truth for every toolbar pixel.
It builds all states, both sizes (16 px redrawn, never downsampled; 32 px for
HiDPI) and all animation frames from shared geometry, renders them with resvg
and writes `dist/icons/*.png` plus `index.json` (frame counts and timings,
read at runtime). Chrome toolbar icons can only be static images, so the
spinner (15 frames, 1.5 s loop) and the finish celebration (12 frames) are
pre-rendered frames that the service worker cycles via chrome.action.setIcon.

    npm run icons           # PNGs only (also part of npm run build)
    npm run icons:preview   # + SVG sources in assets/toolbar/ + preview/icons.html
    npm run icons:selftest  # magenta palette, for wiring tests

`preview/icons.html` shows every state on light and dark toolbars at true
size and zoomed, with the spinner and celebration running live.
The logo sources (`assets/logo.svg`, `assets/icon-128.svg`) are hand-authored.

### Icon engine rules (learned the hard way)
- Every tab-targeted setIcon carries tabId and is written directly; one writer
  at a time, no queue that can starve static writes behind animation frames.
- Chrome drops per-tab icons on navigation, so the engine re-applies on tab
  updates, tab activation and window focus.
- Manifest defaults are the colored kiwi: any failure shows color, never grey.

## Notes
- Auth is derived live from the mtSession cookie (its jti claim becomes
  x-mt-auth-token-id). Nothing is stored.
- Company details come from /api/v1.1/company-settings/misc and are pruned
  before storage. Non-admin accounts get a warning; everything still works.
- Locations are picked by name in Advanced settings; newly opened locations
  join the sales sync automatically until you hand-pick.
- Sale data shapes are verified against closed sets (line types, payment
  methods, transaction types). If Mangomint ever adds a new money shape, the
  activity log says so explicitly instead of silently miscounting.
- Volatile API headers are learned by watching the real app's traffic, so the
  extension survives Mangomint deploys. Until the first capture, the app
  instance ID is a random one created once per install.
- Bangers and Inter are bundled locally (OFL-licensed; the license files ship
  in `dist/fonts/`). The extension never hotlinks fonts or any other
  third-party resource.
- "Delete all stored data" removes appointments, sales, clients, staff,
  company details, the service catalog and the activity log. Settings and
  column choices stay. It refuses while a sync is running.
- Data lives in IndexedDB. Syncs are incremental and resumable; history can be
  extended back to 2017 (when Mangomint launched) in Advanced settings.
- A backup of the local database (staff.json, company.json plus JSONL files)
  is available under Advanced, but you normally never need it.