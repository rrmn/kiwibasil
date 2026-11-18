"""End-to-end check of a built extension in a real Chromium.

    python3 tests/e2e.py dist

Needs: pip install playwright openpyxl && python3 -m playwright install chromium

Part 1 installs the extension fresh: the dashboard must open by itself, show
the data notice, and the extension must hold exactly the expected permissions.
Part 2 loads a fictional salon (tests/sample-salon.js) with a fake login cookie,
exports the Excel workbook through the real Download button and checks that
every header sits above its own column. It then deletes all stored data.

Chromium runs behind a dead proxy, so no request can reach Mangomint.
"""
import asyncio, base64, json, os, sys, tempfile, time
from pathlib import Path

import openpyxl
from playwright.async_api import async_playwright

DIST = Path(sys.argv[1] if len(sys.argv) > 1 else "dist").resolve()
ROOT = Path(__file__).resolve().parent.parent
SAMPLE = (ROOT / "tests/sample-salon.js").read_text()
EXPECTED_PERMISSIONS = {"alarms", "cookies", "downloads", "scripting", "storage", "webRequest"}
EXPECTED_ORIGINS = {"https://app.mangomint.com/*"}

failures = []

def check(ok, what):
    print(("  ok    " if ok else "  FAIL  ") + what)
    if not ok:
        failures.append(what)

def b64url(obj):
    return base64.urlsafe_b64encode(json.dumps(obj, separators=(",", ":")).encode()).rstrip(b"=").decode()

async def wait_js(page, expr, timeout=20):
    # page.wait_for_function() evaluates strings, which the extension's CSP blocks.
    t = time.time()
    while time.time() - t < timeout:
        try:
            if await page.evaluate(f"() => !!({expr})"):
                return True
        except Exception:
            pass
        await asyncio.sleep(0.25)
    return False

async def launch(p):
    ctx = await p.chromium.launch_persistent_context(
        tempfile.mkdtemp(prefix="kb-e2e-"), channel="chromium", headless=True,
        viewport={"width": 1280, "height": 800},
        args=[
            f"--disable-extensions-except={DIST}", f"--load-extension={DIST}",
            "--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=<-loopback>",
        ],
    )
    errors = []
    def watch(page):
        page.on("console", lambda m: errors.append(f"{page.url}: {m.text}") if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(f"{page.url}: {e}"))
        page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
    ctx.on("page", watch)
    for pg in ctx.pages:
        watch(pg)
    sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker", timeout=15000)
    return ctx, sw, sw.url.split("/")[2], errors

async def find_dashboard(ctx, timeout=10):
    t = time.time()
    while time.time() - t < timeout:
        for pg in ctx.pages:
            if pg.url.endswith("/dashboard/dashboard.html"):
                return pg
        await asyncio.sleep(0.2)
    return None

async def part1(p):
    print("Part 1: fresh install")
    ctx, sw, ext, errors = await launch(p)
    pkg = json.loads((ROOT / "package.json").read_text())
    info = await sw.evaluate("async () => ({ manifest: chrome.runtime.getManifest(), perms: await chrome.permissions.getAll() })")
    check(info["manifest"]["version"] == pkg["version"], f"manifest version {info['manifest']['version']} matches package.json")
    check(set(info["perms"]["permissions"]) == EXPECTED_PERMISSIONS, f"permissions are exactly {sorted(EXPECTED_PERMISSIONS)}")
    check(set(info["perms"]["origins"]) == EXPECTED_ORIGINS, "the only host is app.mangomint.com")

    dash = await find_dashboard(ctx)
    check(dash is not None, "the dashboard opens by itself on first install")
    if dash is None:
        await ctx.close(); return
    check(await wait_js(dash, "document.getElementById('session-badge').textContent === 'Not connected'"), "dashboard shows 'Not connected' without a login")
    check(await dash.is_visible("#data-notice"), "the data notice shows on first run")
    await dash.click("#btn-notice-ok")
    await dash.reload()
    await wait_js(dash, "document.getElementById('session-badge').textContent !== 'Checking…'")
    await asyncio.sleep(0.5)
    check(not await dash.is_visible("#data-notice"), "the data notice stays hidden after 'Got it'")

    pop = await ctx.new_page()
    await pop.goto(f"chrome-extension://{ext}/popup/popup.html")
    check(await wait_js(pop, "document.getElementById('popup-status').textContent.startsWith('Not logged in')"), "popup says 'Not logged in'")
    priv = await ctx.new_page()
    await priv.goto(f"chrome-extension://{ext}/privacy/privacy.html")
    check(await priv.title() == "KiwiBasil privacy policy", "privacy policy page opens")

    await asyncio.sleep(0.5)
    check(not errors, "no console errors" + (f": {errors}" if errors else ""))
    await ctx.close()

async def part2(p):
    print("Part 2: sample salon, export, delete")
    ctx, sw, ext, errors = await launch(p)
    exp = int(time.time()) + 30 * 86400
    jwt = ".".join([b64url({"alg": "HS256"}), b64url({"uid": 7, "cid": 48213, "jti": "sample-session", "exp": exp}), "sig"])
    await ctx.add_cookies([{"name": "mtSession", "value": jwt, "domain": "app.mangomint.com", "path": "/",
                            "secure": True, "httpOnly": True, "sameSite": "Lax", "expires": exp}])
    dash = await find_dashboard(ctx) or await ctx.new_page()
    if not dash.url.endswith("/dashboard/dashboard.html"):
        await dash.goto(f"chrome-extension://{ext}/dashboard/dashboard.html")
    counts = await dash.evaluate(SAMPLE, {"seedNotice": True})
    print(f"  seeded {counts}")
    await dash.reload()
    check(await wait_js(dash, "document.getElementById('sync-done-title').textContent === 'Up to date'"), "dashboard shows 'Up to date'")
    check(await wait_js(dash, "document.getElementById('session-badge').textContent === 'Clover & Comb Studio'"), "dashboard shows the company name")
    check(await wait_js(dash, "document.querySelectorAll('#bars-row [data-h]').length > 0"), "revenue chart renders")

    dl_dir = tempfile.mkdtemp(prefix="kb-dl-")
    cdp = await ctx.new_cdp_session(dash)
    await cdp.send("Browser.setDownloadBehavior", {"behavior": "allow", "downloadPath": dl_dir})
    await dash.click("#btn-download-excel")
    xlsx = None
    t = time.time()
    while time.time() - t < 60 and xlsx is None:
        done = [f for f in os.listdir(dl_dir) if f.endswith(".xlsx")]
        xlsx = os.path.join(dl_dir, done[0]) if done else None
        await asyncio.sleep(0.5)
    check(xlsx is not None, "Download Excel saves a workbook")
    if xlsx:
        await asyncio.sleep(1)
        check_workbook(xlsx)

    # Delete all stored data, then make sure nothing from the salon is left.
    await dash.evaluate("document.getElementById('advanced-card').open = true")
    await dash.click("#btn-clear-data")  # the confirm() dialog is accepted by the handler above
    check(await wait_js(dash, "document.getElementById('session-badge').textContent === 'Connected'"), "after deleting, the company name is gone")
    left = await dash.evaluate("""async () => {
        const db = await import('/lib/db.js');
        const logs = (await chrome.storage.local.get('mm-log'))['mm-log'] ?? [];
        return {
            appointments: await db.count('appointments'), sales: await db.count('sales'), clients: await db.count('clients'),
            company: (await db.getCompanyInfo()) ?? null, catalog: (await db.getServiceCatalog()) ?? null,
            staff: (await db.getStaff()) ?? null, job: (await db.getJob()) ?? null,
            logs: logs.map((l) => l.msg),
        };
    }""")
    check(left["appointments"] == left["sales"] == left["clients"] == 0, "appointments, sales and clients are deleted")
    check(left["company"] is None and left["catalog"] is None and left["staff"] is None and left["job"] is None, "company details, services, staff and the sync job are deleted")
    check(left["logs"] == ["Stored data cleared."], f"the activity log is cleared (left: {left['logs']})")

    await asyncio.sleep(0.5)
    check(not errors, "no console errors" + (f": {errors}" if errors else ""))
    await ctx.close()

def check_workbook(path):
    wb = openpyxl.load_workbook(path)
    for name in ["READ ME", "Sales Report", "Deposits", "Clients", "Gift Cards", "Store Credit", "Tips", "Open Sales"]:
        check(name in wb.sheetnames, f"workbook has the '{name}' tab")

    def columns(sheet):
        rows = list(wb[sheet].iter_rows(values_only=True))
        headers = list(rows[0])
        check(all(len(r) == len(headers) for r in rows), f"{sheet}: every row has one value per header")
        found = {h: [r[i] for r in rows[1:]] for i, h in enumerate(headers)}

        class Columns(dict):
            def __missing__(self, key):
                check(False, f"{sheet}: column '{key}' exists")
                return [object()]  # makes the content check below fail too
        return Columns(found)

    staff = {"Ava Nguyen", "Marcus Bell", "Priya Shah", "Lena Fischer", "Tomás Rivera"}
    sr = columns("Sales Report")
    check(all(v is None or isinstance(v, int) for v in sr["Client ID"]), "Sales Report: 'Client ID' holds client IDs")
    check(all(v is None or str(v).startswith("Clover & Comb") for v in sr["Location"]), "Sales Report: 'Location' holds location names")
    check(all(v is None or set(str(v).split("; ")) <= staff for v in sr["Staff"]), "Sales Report: 'Staff' holds staff names")
    check(all(isinstance(v, (int, float)) for v in sr["Net sales"]), "Sales Report: 'Net sales' holds amounts")

    cl = columns("Clients")
    check(all(v is None or "@" in str(v) for v in cl["Email"]), "Clients: 'Email' holds email addresses")
    check(all(isinstance(v, (int, float)) for v in cl["Future appointment value"]), "Clients: 'Future appointment value' holds amounts")
    check(all(isinstance(v, (int, float)) for v in cl["Completed appointments"]), "Clients: 'Completed appointments' holds counts")
    check(all(v is None or set(str(v).split("; ")) <= staff for v in cl["Staff names"]), "Clients: 'Staff names' holds staff names")

async def main():
    if not (DIST / "manifest.json").exists():
        sys.exit(f"{DIST}/manifest.json not found. Run npm run build first.")
    async with async_playwright() as p:
        await part1(p)
        await part2(p)
    print(f"\n{'All checks passed.' if not failures else f'{len(failures)} check(s) failed.'}")
    sys.exit(1 if failures else 0)

asyncio.run(main())
