"""Captures the real extension UI for the store images, using the fictional
salon in tests/sample-salon.js. Chromium runs behind a dead proxy, so nothing
reaches Mangomint.

    python3 store/tools/capture.py dist /tmp/kb-shots

Writes overview.png, tabs.png, first-run.png, popup@2x.png and
sample-export.xlsx (the workbook from the real Download button).
"""
import asyncio, base64, json, os, shutil, sys, tempfile, time
from pathlib import Path
from playwright.async_api import async_playwright

DIST = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]); OUT.mkdir(parents=True, exist_ok=True)
SAMPLE = (Path(__file__).resolve().parents[2] / "tests/sample-salon.js").read_text()

def b64url(o):
    return base64.urlsafe_b64encode(json.dumps(o, separators=(",", ":")).encode()).rstrip(b"=").decode()

async def wait_js(page, expr, timeout=20):
    t = time.time()
    while time.time() - t < timeout:
        try:
            if await page.evaluate(f"() => !!({expr})"): return
        except Exception: pass
        await asyncio.sleep(0.25)
    raise TimeoutError(expr)

async def launch(p):
    ctx = await p.chromium.launch_persistent_context(
        tempfile.mkdtemp(), channel="chromium", headless=True,
        viewport={"width": 1280, "height": 800}, device_scale_factor=1,
        args=[f"--disable-extensions-except={DIST}", f"--load-extension={DIST}",
              "--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=<-loopback>"])
    sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker", timeout=15000)
    await asyncio.sleep(1.5)
    dash = next(pg for pg in ctx.pages if "dashboard" in pg.url)
    return ctx, sw.url.split("/")[2], dash

async def main():
    async with async_playwright() as p:
        # First run: not logged in, data notice visible.
        ctx, ext, dash = await launch(p)
        await dash.reload()
        await wait_js(dash, "document.getElementById('session-badge').textContent === 'Not connected'")
        await asyncio.sleep(2.5)
        await dash.screenshot(path=str(OUT / "first-run.png"))
        await ctx.close()

        # Synced sample salon.
        ctx, ext, dash = await launch(p)
        exp = int(time.time()) + 30 * 86400
        jwt = ".".join([b64url({"alg": "HS256"}), b64url({"uid": 7, "cid": 48213, "jti": "sample-session", "exp": exp}), "sig"])
        await ctx.add_cookies([{"name": "mtSession", "value": jwt, "domain": "app.mangomint.com", "path": "/",
                                "secure": True, "httpOnly": True, "sameSite": "Lax", "expires": exp}])
        await dash.evaluate(SAMPLE, {"seedNotice": True})
        await dash.reload()
        await wait_js(dash, "document.getElementById('sync-done-title').textContent === 'Up to date'")
        await wait_js(dash, "document.querySelectorAll('#bars-row [data-h]').length > 0")
        top = await dash.evaluate("document.getElementById('card-sync').getBoundingClientRect().top + window.scrollY")
        await dash.evaluate(f"window.scrollTo(0, {top} - 88)")
        await asyncio.sleep(3)
        await dash.screenshot(path=str(OUT / "overview.png"))

        top = await dash.evaluate("document.getElementById('card-download').getBoundingClientRect().top + window.scrollY")
        await dash.evaluate(f"window.scrollTo(0, {top} - 88)")
        await asyncio.sleep(1.2)
        await dash.screenshot(path=str(OUT / "tabs.png"))

        dl = tempfile.mkdtemp()
        cdp = await ctx.new_cdp_session(dash)
        await cdp.send("Browser.setDownloadBehavior", {"behavior": "allow", "downloadPath": dl})
        await dash.click("#btn-download-excel")
        t = time.time()
        while time.time() - t < 60 and not any(f.endswith(".xlsx") for f in os.listdir(dl)):
            await asyncio.sleep(0.5)
        await asyncio.sleep(1)
        shutil.copy(next(os.path.join(dl, f) for f in os.listdir(dl) if f.endswith(".xlsx")), OUT / "sample-export.xlsx")

        # Popup at 2x (CSS zoom) for the toolbar image.
        pop = await ctx.new_page()
        await pop.set_viewport_size({"width": 640, "height": 900})
        await pop.goto(f"chrome-extension://{ext}/popup/popup.html")
        await wait_js(pop, "document.getElementById('popup-status').textContent !== 'Checking…'")
        await pop.evaluate("document.documentElement.style.zoom = '2'")
        await asyncio.sleep(1.2)
        h = await pop.evaluate("Math.ceil(document.body.getBoundingClientRect().height)")
        await pop.screenshot(path=str(OUT / "popup@2x.png"), clip={"x": 0, "y": 0, "width": 640, "height": h})
        await ctx.close()
    print(f"Captured → {OUT}")

asyncio.run(main())
