// Runs inside app.mangomint.com pages. Relays fetch requests from the service
// worker so they execute as genuine same-origin requests (real Origin/Referer,
// real User-Agent, session cookies attached automatically).
chrome.runtime.onMessage.addListener((msg: any, _sender, sendResponse) => {
    if (msg?.type !== 'mm-bridge-request') return;
    (async () => {
        try {
            const req = msg.request;
            const r = await fetch(req.url, {
                method: req.method,
                headers: req.headers,
                body: req.body,
                credentials: 'same-origin',
            });
            const text = await r.text();
            sendResponse({ ok: r.ok, status: r.status, bodyText: text });
        } catch (e: any) {
            sendResponse({ ok: false, status: 0, error: String(e?.message ?? e) });
        }
    })();
    return true; // async response
});