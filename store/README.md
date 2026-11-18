# Chrome Web Store submission

This folder holds everything the Chrome Web Store asks for: the text for each field, the images, and the answers for the privacy form. The file you upload comes from `npm run package`.

Developer Dashboard: https://chrome.google.com/webstore/devconsole

## Before the first submission

1. Register as a Chrome Web Store developer. Google charges a one-time registration fee.
2. On the account page, answer the trader question (an EU requirement). If you offer KiwiBasil as part of a business, choose trader. The store then shows your business contact details on the listing.
3. Put the privacy policy online. The page is `src/privacy/privacy.html`, and every build also contains it at `privacy/privacy.html`. The page needs no other files, so you can upload it to your website as it is, for example to `https://kiwibasil.com/privacy`.
4. Choose the support contact the listing will show. The privacy policy tells people to use the contact details on the store page.

## Package

```
npm ci
npm run package
python3 tests/e2e.py dist
```

Upload `release/kiwibasil-<version>.zip` under Package. The zip has no source maps, and the same source always gives the same zip.

## Store listing tab

Name and summary come from the manifest. You can't edit them in the dashboard.

- Name: KiwiBasil: Mangomint Data Export
- Summary: Download your complete Mangomint history (appointments, sales, payments and tips) as one clean Excel workbook.
- Category: Productivity, then the subcategory that fits best, such as Tools.
- Language: English

Description:

```text
KiwiBasil downloads your business history from Mangomint and saves it as one Excel workbook on your computer. KiwiBasil uses the Mangomint login you already have in Chrome. You do not need a password or an API key.

You choose which reports go into the workbook:
- Sales Report: appointments and sales with their status, revenue, tips, refunds and payments
- Clients: contact details, visits, cancellations, no-shows, money spent and balances
- Gift Cards: value loaded, money received, redemptions and current balances
- Store Credit: top-ups, spending, refunds to store credit and remaining balances
- Tips: tips by staff member, for payroll
- Open Sales: sales that were never closed
- Deposits: deposit payments and where they were applied

More reports are available: Monthly Summary, Staff Performance, Appointments, Staff, Locations, Refunds, Sale Items, Appointment Services, Payments and Transactions.

Amounts are real numbers in your currency, so you can add them up, filter them and make charts in Excel, Google Sheets or Numbers.

To start, log in to app.mangomint.com in Chrome. Then click the KiwiBasil icon in the toolbar and start a sync. The first sync collects the last 90 days and the next 30 days. In the settings you can go back as far as 2017. The sync runs in the background, so you can keep working while it runs. When the sync is done, your Excel file downloads.

KiwiBasil talks only to app.mangomint.com, using your login. KiwiBasil stores your data in Chrome on your computer and in the files you download. KiwiBasil sends nothing to its developer or to anyone else. KiwiBasil has no analytics and no ads. You can delete the stored data at any time in the KiwiBasil dashboard. Removing KiwiBasil from Chrome also deletes the stored data.

You need a Mangomint account. KiwiBasil can only see what your account can see. Company settings and locations are only available to admin accounts, so an admin account gives the most complete export.

KiwiBasil is an independent product. It is not made, endorsed or supported by Mangomint, Inc. Mangomint is a trademark of Mangomint, Inc.
```

Images, all in `images/`:

| Dashboard field | File |
|---|---|
| Store icon (128×128) | `store-icon-128.png` |
| Screenshot 1 (1280×800) | `screenshot-1-overview.png` |
| Screenshot 2 | `screenshot-2-tabs.png` |
| Screenshot 3 | `screenshot-3-workbook.png` |
| Screenshot 4 | `screenshot-4-toolbar.png` |
| Screenshot 5 | `screenshot-5-privacy-notice.png` |
| Small promo tile (440×280, required) | `promo-small-440x280.png` |
| Marquee promo tile (1400×560, optional) | `promo-marquee-1400x560.png` |

The screenshots show a made-up salon ("Clover & Comb Studio"). The workbook screenshot uses rows from a real export of that salon.

Homepage URL: add `https://kiwibasil.com` once the site is live. The Excel READ ME tab already points people there.

## Privacy practices tab

Single purpose:

```text
KiwiBasil exports the user's own business data from Mangomint (app.mangomint.com) into an Excel workbook that is built and saved on the user's computer. The data covers appointments, sales, payments, tips, gift cards, store credit, clients, staff and company settings.
```

Permission justifications:

| Permission | Justification |
|---|---|
| alarms | Wakes the background worker once a minute. A sync that Chrome stopped in the background continues from where it stopped, and the toolbar icon switches to "new data may be available" when a new day starts. |
| cookies | Reads the Mangomint login cookie (mtSession) on app.mangomint.com. KiwiBasil takes the account ID from the cookie and sends its requests as the logged-in user. KiwiBasil also watches that one cookie, so it notices a login or logout right away. KiwiBasil reads no cookies from other sites and does not store the cookie. |
| downloads | Saves the Excel workbook, CSV files and backup ZIP files that the user asks for to the Downloads folder. This includes the automatic download of the workbook when a sync finishes. Backup files open a Save dialog. |
| scripting | Adds KiwiBasil's own packaged script (content/bridge.js) to app.mangomint.com tabs that were already open when the extension was installed, so the sync can send its requests from the user's Mangomint tab. KiwiBasil adds no other code and uses this only on app.mangomint.com. |
| storage | Keeps the activity log, the chosen Excel tabs, the data notice status and a sync progress timestamp in chrome.storage.local, and the toolbar icon state in chrome.storage.session. The synced business data is kept in IndexedDB on the user's computer. |
| webRequest | Reads the request headers of the Mangomint web app's own calls to app.mangomint.com/api, to learn three technical values: app version, feature flags and app instance ID. KiwiBasil sends the same values with its requests, so its requests keep working after Mangomint updates its web app. KiwiBasil does not block, change or record any request. |
| Host permission `https://app.mangomint.com/*` | KiwiBasil requests the user's appointments, sales, clients, staff and company settings from Mangomint as the logged-in user. The same host is needed to read the login cookie, to run the content script in Mangomint tabs and to read the web app's request headers. KiwiBasil requests no other hosts. |

Remote code: choose "No, I am not using remote code".

```text
All JavaScript is part of the package. Fonts and images are bundled too. KiwiBasil does not load or run code from the internet.
```

Data usage. Tick these types:

- Personally identifiable information: client and staff names, client email addresses and phone numbers
- Financial and payment information: sales, payments, card brand and last 4 digits, tips, refunds, gift card and store credit balances
- Authentication information: the Mangomint login cookie, read to send requests as the user
- Website content: the business data KiwiBasil reads from app.mangomint.com

All of this data stays on the user's computer. These answers still list it, so that the form matches the notice in the extension and the privacy policy. Google asks that the answers on this form agree with the privacy policy.

Tick all three certifications. They are all true for KiwiBasil: no selling or transfer of user data, no use for anything other than the single purpose, and no use for creditworthiness or lending.

Privacy policy URL: the address where you published `privacy.html`.

## Distribution tab

- Payments: free
- Visibility: start with Unlisted. Install KiwiBasil from the store link, run one full sync with your own account, then switch to Public.
- Regions: all regions

## Test instructions for the reviewer

```text
KiwiBasil needs a Mangomint business account at app.mangomint.com. Without one, the dashboard still opens on install and shows the login step and the data notice. KiwiBasil sends no requests until the user is logged in at app.mangomint.com.
```

If you have a Mangomint demo account, add its login details here as well. Reviewers can then test a full sync.

## After the store version is installed

The store version has a different extension ID than the unpacked build from `dist/`, and Chrome keeps the data of each one apart. Data you synced in the unpacked build does not appear in the store version. To move the data, open the unpacked build's dashboard, choose Advanced, then Download backup (ZIP). In the store version, choose Restore a backup and pick that ZIP.

## Every new version

1. Raise the version with `npm version patch` (or `minor` or `major`). The build copies the version from `package.json` into the manifest.
2. Run `npm run package` and `python3 tests/e2e.py dist`.
3. Upload the new zip under Package and submit it for review.
4. If the new version reads more data, stores data somewhere new or sends data anywhere new, the store policy requires telling users. Update the notice in `src/dashboard/dashboard.html` and the privacy policy with a new date. Raise `DATA_NOTICE_VERSION` in `src/dashboard/dashboard.ts` so every user sees the notice again. Then update the answers on the Privacy practices tab.

## Making the images again

The tools need Python with Playwright and openpyxl:

```
pip install playwright openpyxl
python3 -m playwright install chromium
npm run build
python3 store/tools/capture.py dist /tmp/kb-shots
python3 store/tools/composites.py . /tmp/kb-shots store/images
```

`capture.py` runs the real extension with the sample salon from `tests/sample-salon.js` and takes the screenshots. Chromium runs behind a dead proxy, so nothing reaches Mangomint. `composites.py` builds the workbook image, the toolbar image and the promo tiles from those captures.
