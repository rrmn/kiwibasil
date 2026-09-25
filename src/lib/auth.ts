import type { SessionInfo } from '../types.js';

function base64UrlDecode(input: string): string {
    let s = input.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4 !== 0) s += '=';
    const bin = atob(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
}

/**
 * Reads the mtSession cookie and decodes the JWT payload.
 * The JWT's `jti` claim is exactly what the web app sends as
 * `x-mt-auth-token-id`; `cid` is the company id used in URL paths.
 */
export async function getSession(): Promise<SessionInfo | null> {
    let cookie: chrome.cookies.Cookie | null;
    try {
        cookie = await chrome.cookies.get({ url: 'https://app.mangomint.com', name: 'mtSession' });
    } catch {
        return null;
    }
    if (!cookie?.value) return null;
    const parts = cookie.value.split('.');
    if (parts.length !== 3) return null;
    try {
        const payload = JSON.parse(base64UrlDecode(parts[1]));
        if (typeof payload.uid !== 'number' || typeof payload.cid !== 'number' || typeof payload.jti !== 'string') {
            return null;
        }
        return { uid: payload.uid, cid: payload.cid, jti: payload.jti, exp: payload.exp ?? 0 };
    } catch {
        return null;
    }
}

export function sessionExpiryDays(session: SessionInfo): number {
    return Math.floor((session.exp * 1000 - Date.now()) / 86400000);
}