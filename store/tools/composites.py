"""Builds the store images from the captures of capture.py: the five 1280x800
screenshots and both promo tiles. The workbook and toolbar images are HTML
pages rendered by Chromium at exact pixel sizes. The workbook rows come from
the real workbook the extension exported for the sample salon.

    python3 store/tools/composites.py . /tmp/kb-shots store/images
"""
import asyncio, html, shutil, sys
from pathlib import Path
import openpyxl
from playwright.async_api import async_playwright

REPO = Path(sys.argv[1]).resolve()
SHOTS = Path(sys.argv[2]).resolve()  # output folder of capture.py
OUT = Path(sys.argv[3])         # store/images
OUT.mkdir(parents=True, exist_ok=True)
FONTS = (REPO / "dist/fonts").as_uri()
ASSETS = (REPO / "assets").as_uri()
SHOT = SHOTS.as_uri()

BASE_CSS = f"""
@font-face {{ font-family: 'Inter'; font-weight: 100 900; src: url('{FONTS}/inter-latin-wght-normal.woff2') format('woff2'); }}
@font-face {{ font-family: 'Bangers'; src: url('{FONTS}/bangers-latin-400-normal.woff2') format('woff2'); }}
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
html, body {{ width: 100%; height: 100%; }}
body {{ font-family: 'Inter', system-ui, sans-serif; color: #1e293b; -webkit-font-smoothing: antialiased; }}
.wordmark {{ font-family: 'Bangers', cursive; letter-spacing: 0.04em; color: #3f9d2b; line-height: 1; }}
"""

def page(body, css=""):
    return f"<!doctype html><html><head><meta charset='utf-8'><style>{BASE_CSS}{css}</style></head><body>{body}</body></html>"

# ---------------------------------------------------------------------------
# Workbook view: rows from the real exported Sales Report
# ---------------------------------------------------------------------------

def workbook_html():
    wb = openpyxl.load_workbook(SHOTS / "sample-export.xlsx")
    ws = wb["Sales Report"]
    rows = list(ws.iter_rows(values_only=True))
    hdr = list(rows[0])
    col = {h: i for i, h in enumerate(hdr)}
    show = ["Appointment date", "Client", "Staff", "Location", "Service revenue", "Retail revenue", "Tips", "Net sales", "Payment methods", "Sale status"]
    money = {"Service revenue", "Retail revenue", "Tips", "Net sales"}
    data = [r for r in rows[1:] if r[col["Sale status"]] == "Closed"][:21]
    widths = {"Appointment date": 132, "Client": 144, "Staff": 128, "Location": 222, "Service revenue": 120, "Retail revenue": 112, "Tips": 86, "Net sales": 100, "Payment methods": 126, "Sale status": 92}
    letters = "ABCDEFGHIJKLMNOP"

    def fmt(h, v):
        if v is None: return ""
        if h in money: return f"${v:,.2f}"
        return str(v)

    head = "<tr><th class='corner'></th>" + "".join(f"<th class='letter' style='width:{widths[h]}px'>{letters[i]}</th>" for i, h in enumerate(show)) + "</tr>"
    head += "<tr><th class='rown'>1</th>" + "".join(f"<td class='hdr'>{html.escape(h)}<span class='filter'>&#9662;</span></td>" for h in show) + "</tr>"
    body = ""
    for n, r in enumerate(data, start=2):
        body += f"<tr><th class='rown'>{n}</th>" + "".join(
            f"<td class='{'num' if h in money else ''}'>{html.escape(fmt(h, r[col[h]]))}</td>" for h in show) + "</tr>"
    tabs = ["READ ME", "Sales Report", "Deposits", "Clients", "Gift Cards", "Store Credit", "Tips", "Open Sales"]
    tabbar = "".join(f"<span class='tab{' on' if t == 'Sales Report' else ''}'>{t}</span>" for t in tabs)
    css = """
    body { background: #e8ebe4; display: flex; align-items: center; justify-content: center; }
    .win { width: 1216px; height: 736px; background: #fff; border: 1px solid #cfd5ca; border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; }
    .title { height: 44px; display: flex; align-items: center; padding: 0 18px; border-bottom: 1px solid #e2e8f0; font-size: 14px; color: #475569; background: #f8faf7; }
    .title b { font-weight: 600; color: #1e293b; margin-right: 10px; }
    .grid { flex: 1; overflow: hidden; }
    table { border-collapse: collapse; table-layout: fixed; font-size: 13px; }
    th.corner, th.letter, th.rown { background: #f1f5f0; color: #64748b; font-weight: 500; border: 1px solid #dfe5da; font-size: 12px; }
    th.letter { height: 24px; }
    th.corner, th.rown { width: 38px; }
    td { height: 27px; padding: 0 8px; border: 1px solid #e5e9e2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    td.num { text-align: right; font-variant-numeric: tabular-nums; }
    td.hdr { background: #22c55e; color: #fff; font-weight: 700; border-color: #1fae53; position: relative; padding-right: 22px; }
    .filter { position: absolute; right: 6px; top: 6px; font-size: 10px; width: 14px; height: 14px; line-height: 13px; text-align: center; background: rgba(255,255,255,0.9); color: #15803d; border-radius: 2px; }
    tr:nth-child(2) { border-bottom: 2px solid #94a3b8; }
    .tabs { height: 38px; border-top: 1px solid #e2e8f0; background: #f8faf7; display: flex; align-items: stretch; padding-left: 38px; font-size: 13px; }
    .tab { padding: 10px 16px 0; color: #64748b; border-right: 1px solid #e2e8f0; }
    .tab.on { background: #fff; color: #15803d; font-weight: 600; border-bottom: 3px solid #22c55e; }
    """
    body_html = f"""<div class='win'>
      <div class='title'><b>KiwiBasil-CloverCombStudio-20261118-2047.xlsx</b></div>
      <div class='grid'><table>{head}{body}</table></div>
      <div class='tabs'>{tabbar}</div>
    </div>"""
    return page(body_html, css)

# ---------------------------------------------------------------------------
# Toolbar view: popup plus the icon states
# ---------------------------------------------------------------------------

def toolbar_html():
    states = [
        ("inactive-32.svg", "Grey kiwi", "Not on a Mangomint tab"),
        ("ready-32.svg", "Kiwi", "Connected, nothing synced yet"),
        ("syncing-32.svg", "Blue spinner", "Syncing in the background, on any tab"),
        ("synced-32.svg", "Green check", "Up to date"),
        ("stale-32.svg", "Amber clock", "New data may be available"),
        ("disconnected-32.svg", "Orange lock", "Log in to Mangomint"),
    ]
    rows = "".join(
        f"<li><img src='{ASSETS}/toolbar/{f}'><span><span class='name'>{n}</span><span class='what'>{w}</span></span></li>"
        for f, n, w in states)
    css = """
    body { background: #f3f6ef; }
    .wrap { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 96px; }
    .left { width: 440px; }
    .lead { font-size: 26px; line-height: 1.35; color: #1e293b; margin-bottom: 30px; }
    ul { list-style: none; display: grid; gap: 18px; }
    li { display: flex; align-items: center; gap: 18px; }
    li img { width: 48px; height: 48px; flex: none; background: #fff; border-radius: 12px; padding: 6px; border: 1px solid #dfe5da; }
    .name { display: block; font-size: 15px; color: #64748b; }
    .what { display: block; font-size: 18px; color: #1e293b; }
    .popup { width: 384px; border-radius: 14px; overflow: hidden; border: 1px solid #d5dccf; background: #fff; }
    .popup img { display: block; width: 384px; }
    """
    body = f"""<div class='wrap'>
      <div class='left'><p class='lead'>The toolbar icon shows where your sync stands. Click it to sync or download without opening the dashboard.</p><ul>{rows}</ul></div>
      <div class='popup'><img src='{SHOT}/popup@2x.png'></div>
    </div>"""
    return page(body, css)

# ---------------------------------------------------------------------------
# Promo tiles
# ---------------------------------------------------------------------------

def promo_small_html():
    css = """
    body { background: #f3f6ef; display: flex; align-items: center; justify-content: center; }
    .box { display: flex; flex-direction: column; align-items: center; text-align: center; }
    img { width: 104px; height: 104px; margin-bottom: 14px; }
    .wordmark { font-size: 50px; }
    p { margin-top: 10px; font-size: 19px; color: #334155; }
    """
    return page(f"<div class='box'><img src='{ASSETS}/logo.svg'><div class='wordmark'>KiwiBasil</div><p>Your Mangomint history in one Excel file</p></div>", css)

def promo_marquee_html():
    css = """
    body { background: #f3f6ef; }
    .left { position: absolute; left: 96px; top: 0; bottom: 0; width: 470px; display: flex; flex-direction: column; justify-content: center; }
    .brand { display: flex; align-items: center; gap: 20px; }
    .brand img { width: 96px; height: 96px; }
    .wordmark { font-size: 64px; }
    p { margin-top: 26px; font-size: 26px; line-height: 1.4; color: #334155; }
    .shot { position: absolute; right: 72px; top: 64px; width: 720px; height: 432px; border-radius: 14px; overflow: hidden; border: 1px solid #d5dccf; background: #fff; }
    .shot img { display: block; width: 1100px; margin: -252px 0 0 -190px; }
    """
    body = f"""<div class='left'><div class='brand'><img src='{ASSETS}/logo.svg'><div class='wordmark'>KiwiBasil</div></div>
      <p>Appointments, sales, tips, gift cards and clients from Mangomint, in one Excel workbook built on your computer.</p></div>
      <div class='shot'><img src='{SHOT}/overview.png'></div>"""
    return page(body, css)

JOBS = [
    ("screenshot-3-workbook.png", workbook_html, 1280, 800),
    ("screenshot-4-toolbar.png", toolbar_html, 1280, 800),
    ("promo-small-440x280.png", promo_small_html, 440, 280),
    ("promo-marquee-1400x560.png", promo_marquee_html, 1400, 560),
]

COPIES = [
    ("overview.png", "screenshot-1-overview.png"),
    ("tabs.png", "screenshot-2-tabs.png"),
    ("first-run.png", "screenshot-5-privacy-notice.png"),
]

async def main():
    for src, dst in COPIES:
        shutil.copy(SHOTS / src, OUT / dst)
    shutil.copy(REPO / "dist/icons/icon-128.png", OUT / "store-icon-128.png")
    tmp = Path(__file__).resolve().parent / ".render"; tmp.mkdir(exist_ok=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        for name, fn, w, h in JOBS:
            src = tmp / (name + ".html")
            src.write_text(fn())
            pg = await browser.new_page(viewport={"width": w, "height": h}, device_scale_factor=1)
            await pg.goto(src.as_uri())
            await pg.evaluate("document.fonts.ready")
            await asyncio.sleep(0.4)
            await pg.screenshot(path=str(OUT / name))
            await pg.close()
            print("wrote", name)
        await browser.close()
    shutil.rmtree(tmp)

asyncio.run(main())
