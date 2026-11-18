import type { SessionInfo } from '../types.js';
import { getSettings, getLearnedHeaders } from './db.js';
import { buildHeaders, getInstallInstanceId } from './headers.js';

export class AuthError extends Error {
    status: number;
    constructor(status: number) {
        super(`Authentication failed (HTTP ${status})`);
        this.status = status;
    }
}

export class HttpError extends Error {
    status: number;
    constructor(status: number, body?: string) {
        super(`HTTP ${status}${body ? `: ${body.slice(0, 200)}` : ''}`);
        this.status = status;
    }
}

interface RawResponse {
    ok: boolean;
    status: number;
    text: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function swRequest(url: string, method: string, headers: Record<string, string>, body?: string): Promise<RawResponse> {
    const r = await fetch(url, { method, headers, body, credentials: 'include' });
    return { ok: r.ok, status: r.status, text: await r.text() };
}

async function findMangomintTab(): Promise<number | null> {
    try {
        const tabs = await chrome.tabs.query({ url: 'https://app.mangomint.com/*' });
        if (!tabs.length) return null;
        return (tabs.find((t) => t.active) ?? tabs[0]).id ?? null;
    } catch {
        return null;
    }
}

export async function hasMangomintTab(): Promise<boolean> {
    return (await findMangomintTab()) !== null;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    return Promise.race([
        p,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error('bridge timeout')), ms)),
    ]);
}

/**
 * Relays the request through a content script in a real Mangomint tab, making it
 * a genuine same-origin request (correct Origin/Referer/UA, cookies included).
 * If the tab predates the extension install, the bridge is injected on demand.
 */
async function tabRequest(tabId: number, url: string, method: string, headers: Record<string, string>, body?: string): Promise<RawResponse> {
    const message = { type: 'mm-bridge-request', request: { url, method, headers, body } };
    let resp: any;
    try {
        resp = await withTimeout(chrome.tabs.sendMessage(tabId, message), 60000);
    } catch {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content/bridge.js'] });
        resp = await withTimeout(chrome.tabs.sendMessage(tabId, message), 60000);
    }
    if (resp?.error) throw new Error(resp.error);
    return { ok: !!resp?.ok, status: resp?.status ?? 0, text: resp?.bodyText ?? '' };
}

/**
 * Retry policy mirrors `curl --retry 5 --retry-all-errors --retry-delay 1`
 * with exponential backoff. 401/403 on one transport triggers one attempt on
 * the other before giving up as an AuthError.
 */
export async function apiJson(url: string, method: 'GET' | 'POST', bodyObj: unknown, session: SessionInfo): Promise<any> {
    const settings = await getSettings();
    const learned = (await getLearnedHeaders()) ?? null;
    const fallbackInstanceId = learned?.appInstanceId ? '' : await getInstallInstanceId();
    const headers = buildHeaders(session, learned, bodyObj != null, fallbackInstanceId);
    const body = bodyObj != null ? JSON.stringify(bodyObj) : undefined;

    const delays = [1000, 2000, 4000, 8000, 16000];
    let lastErr: unknown = new Error('Request failed');

    for (let attempt = 0; attempt <= 5; attempt++) {
        const tabId = settings.transport === 'sw' ? null : await findMangomintTab();
        let order: Array<'tab' | 'sw'>;
        if (settings.transport === 'tab') order = tabId != null ? ['tab', 'sw'] : ['sw'];
        else if (settings.transport === 'sw') order = ['sw', 'tab'];
        else order = tabId != null ? ['tab', 'sw'] : ['sw', 'tab'];

        for (const kind of order) {
            let res: RawResponse;
            try {
                res = kind === 'tab'
                    ? await tabRequest(tabId!, url, method, headers, body)
                    : await swRequest(url, method, headers, body);
            } catch (e) {
                lastErr = e;
                continue;
            }
            if (res.status === 401 || res.status === 403) { lastErr = new AuthError(res.status); continue; }
            if (res.status === 429 || res.status >= 500) { lastErr = new HttpError(res.status, res.text); break; }
            if (!res.ok) throw new HttpError(res.status, res.text);
            try {
                return JSON.parse(res.text);
            } catch {
                lastErr = new Error(`Invalid JSON from ${url}`);
                break;
            }
        }
        if (attempt < 5) await sleep(delays[attempt] + Math.random() * 400);
    }
    throw lastErr;
}