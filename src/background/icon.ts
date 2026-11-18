// Toolbar icon engine — direct-write design.
//
// Rules baked in:
//   • Every setIcon for a tab carries tabId and is written directly, never
//     through a queue that can starve static writes behind animation frames.
//   • Chrome DROPS per-tab icons on navigation. We re-apply on tab updates,
//     tab activation and window focus — always.
//   • One writer at a time (iconMutex): parallel setIcon batches race.
//   • Manifest defaults are the COLORED kiwi, so any failure shows color,
//     never the grey "dead" icon.

import type { SyncJob } from '../types.js';
import { getJob, count, getAppointmentDateRange, getSaleDateRange, getCompanyInfo } from '../lib/db.js';
import { getSession } from '../lib/auth.js';
import { todayLocalISO } from '../lib/dates.js';
import { overallPercent, phaseLabel } from '../lib/progress.js';

type IconState = 'inactive' | 'ready' | 'disconnected' | 'syncing' | 'paused' | 'synced' | 'stale' | 'error';
type Pair = { 16: ImageData; 32: ImageData };

interface IconIndex {
    syncFrames: number;
    syncFrameMs: number;
    celebrateFrames: number;
    celebrateFrameMs: number;
}

interface Facts {
    job: SyncJob | null;
    connected: boolean;
    hasData: boolean;
    current: boolean;
    company: string | null;
}

const MM_PREFIX = 'https://app.mangomint.com/';
const OVERRIDES_KEY = 'mm-icon-overrides';
const WATCHDOG = 'mm-watchdog';

const isMM = (url?: string): boolean => typeof url === 'string' && url.startsWith(MM_PREFIX);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** One writer at a time. */
let iconMutex: Promise<void> = Promise.resolve();
function withIconLock<T>(fn: () => Promise<T>): Promise<T> {
    const p = iconMutex.then(fn, fn);
    iconMutex = p.then(() => undefined, () => undefined);
    return p;
}

// ---------------------------------------------------------------------------
// Tab bookkeeping
// ---------------------------------------------------------------------------

const mmTabs = new Set<number>();
const overridden = new Set<number>(); // tabs carrying a per-tab icon (persisted per browser session)
const lastTabIcon = new Map<number, string>();
const lastTabTitle = new Map<number, string>();
let lastGlobalIcon = '';
let lastGlobalTitle = '';

async function persistOverrides(): Promise<void> {
    try { await chrome.storage.session.set({ [OVERRIDES_KEY]: [...overridden] }); } catch { /* ignore */ }
}

function forgetTab(tabId: number): void {
    mmTabs.delete(tabId);
    overridden.delete(tabId);
    lastTabIcon.delete(tabId);
    lastTabTitle.delete(tabId);
    void persistOverrides();
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

let indexPromise: Promise<IconIndex> | null = null;
function getIndex(): Promise<IconIndex> {
    indexPromise ??= fetch(chrome.runtime.getURL('icons/index.json')).then((r) => r.json() as Promise<IconIndex>);
    return indexPromise;
}

async function loadImageData(file: string): Promise<ImageData> {
    const resp = await fetch(chrome.runtime.getURL(`icons/${file}`));
    const bitmap = await createImageBitmap(await resp.blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d context unavailable');
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
}

const frameCache = new Map<string, Promise<Pair>>();
function loadFrame(kind: 'syncing' | 'celebrate', i: number): Promise<Pair> {
    const key = `${kind}-${i}`;
    let p = frameCache.get(key);
    if (!p) {
        p = Promise.all([loadImageData(`${kind}-16-${i}.png`), loadImageData(`${kind}-32-${i}.png`)])
            .then(([a, b]) => ({ 16: a, 32: b }));
        frameCache.set(key, p);
        p.catch(() => frameCache.delete(key));
    }
    return p;
}

const staticPath = (s: IconState): { 16: string; 32: string } => ({ 16: `icons/${s}-16.png`, 32: `icons/${s}-32.png` });

// ---------------------------------------------------------------------------
// Facts → state
// ---------------------------------------------------------------------------

let coverage: { apptTo: string | null; saleTo: string | null } | null = null;
let coverageDirty = true;

async function gatherFacts(): Promise<Facts> {
    const [job, companyInfo] = await Promise.all([getJob(), getCompanyInfo()]);
    const company = companyInfo?.companyName ?? null;
    if (job?.status === 'running') {
        // Hot path while syncing: nothing else influences the icon.
        return { job, connected: true, hasData: true, current: true, company };
    }
    const session = await getSession();
    const connected = !!session && session.exp * 1000 > Date.now();
    const [appts, sales] = await Promise.all([count('appointments'), count('sales')]);
    const hasData = appts + sales > 0;
    let current = false;
    if (hasData) {
        if (coverageDirty || !coverage) {
            const [ar, sr] = await Promise.all([getAppointmentDateRange(), getSaleDateRange()]);
            coverage = { apptTo: ar.to, saleTo: sr.to };
            coverageDirty = false;
        }
        // Same honesty rule as the dashboard's "Up to date" box.
        const today = todayLocalISO();
        const need = job?.steps ?? { appointments: true, sales: true };
        const apptOk = !need.appointments || (coverage.apptTo != null && coverage.apptTo >= today);
        const saleOk = !need.sales || (coverage.saleTo != null && coverage.saleTo >= today);
        current = apptOk && saleOk;
    }
    return { job: job ?? null, connected, hasData, current, company };
}

function resolve(f: Facts, onMM: boolean): IconState {
    const j = f.job;
    if (j?.status === 'running') return 'syncing';
    if (j?.status === 'error') return j.authBlocked ? 'disconnected' : 'error';
    if (j?.status === 'paused') return 'paused';
    if (j?.status === 'done' && (j.failedSaleIds?.length ?? 0) > 0) return 'error';
    if (!onMM) return 'inactive';
    if (!f.connected) return 'disconnected';
    if (!f.hasData) return 'ready';
    return f.current ? 'synced' : 'stale';
}

function titleFor(s: IconState, f: Facts): string {
    const co = f.company ? ` · ${f.company}` : '';
    const j = f.job;
    switch (s) {
        case 'syncing':
            return j ? `KiwiBasil · Syncing ${overallPercent(j)}% · ${phaseLabel(j)}` : 'KiwiBasil · Syncing';
        case 'paused':
            return j ? `KiwiBasil · Paused at ${overallPercent(j)}% · Click to continue` : 'KiwiBasil · Paused';
        case 'disconnected':
            return j?.authBlocked
                ? 'KiwiBasil · Your Mangomint login expired. Log in, then continue'
                : 'KiwiBasil · Log in to Mangomint to connect';
        case 'error': {
            const failed = j?.failedSaleIds?.length ?? 0;
            return failed > 0
                ? `KiwiBasil · ${failed} sale${failed === 1 ? '' : 's'} could not be loaded · Click to retry`
                : 'KiwiBasil · Needs your attention · Click for details';
        }
        case 'ready':
            return `KiwiBasil${co} · Connected, ready for your first sync`;
        case 'synced':
            return `KiwiBasil${co} · Up to date`;
        case 'stale':
            return `KiwiBasil${co} · New data may be available · Click to check`;
        case 'inactive':
        default:
            if (f.hasData) return f.current ? `KiwiBasil${co} · Up to date` : `KiwiBasil${co} · Open Mangomint to check for new data`;
            return 'KiwiBasil · Open app.mangomint.com to get started';
    }
}

// ---------------------------------------------------------------------------
// Painting (all under the icon lock)
// ---------------------------------------------------------------------------

async function applyTitles(g: IconState, m: IconState, f: Facts): Promise<void> {
    const tg = titleFor(g, f);
    const tm = titleFor(m, f);
    const calls: Promise<unknown>[] = [];
    if (tg !== lastGlobalTitle) {
        lastGlobalTitle = tg;
        calls.push(chrome.action.setTitle({ title: tg }).catch(() => { lastGlobalTitle = ''; }));
    }
    for (const tabId of overridden) {
        const t = mmTabs.has(tabId) ? tm : tg;
        if (lastTabTitle.get(tabId) === t) continue;
        lastTabTitle.set(tabId, t);
        calls.push(chrome.action.setTitle({ tabId, title: t }).catch(() => forgetTab(tabId)));
    }
    await Promise.all(calls);
}

async function applyStatic(g: IconState, m: IconState): Promise<void> {
    const calls: Promise<unknown>[] = [];
    if (lastGlobalIcon !== g) {
        lastGlobalIcon = g;
        calls.push(chrome.action.setIcon({ path: staticPath(g) }).catch(() => { lastGlobalIcon = ''; }));
    }
    for (const tabId of overridden) {
        const s = mmTabs.has(tabId) ? m : g;
        if (lastTabIcon.get(tabId) === s) continue;
        lastTabIcon.set(tabId, s);
        calls.push(chrome.action.setIcon({ tabId, path: staticPath(s) }).catch(() => forgetTab(tabId)));
    }
    await Promise.all(calls);
}

/** One animation frame to every layer that could be visible. */
async function paint(pair: Pair): Promise<void> {
    const calls: Promise<unknown>[] = [chrome.action.setIcon({ imageData: pair }).catch(() => undefined)];
    for (const tabId of overridden) {
        calls.push(chrome.action.setIcon({ tabId, imageData: pair }).catch(() => forgetTab(tabId)));
    }
    await Promise.all(calls);
    lastGlobalIcon = '';
    lastTabIcon.clear();
}

// ---------------------------------------------------------------------------
// Animations
// ---------------------------------------------------------------------------

let spin: { frame: number; timer?: ReturnType<typeof setTimeout>; celebrateOnWrap: boolean } | null = null;
let celebrating = false;

async function startSpin(): Promise<void> {
    if (spin || celebrating) return;
    spin = { frame: 0, celebrateOnWrap: false };
    try {
        const idx = await getIndex();
        // Preload the whole loop first so the first rotation is as smooth as the rest.
        await Promise.all(Array.from({ length: idx.syncFrames }, (_, i) => loadFrame('syncing', i)));
    } catch {
        spin = null;
        return;
    }
    void spinTick();
}

async function spinTick(): Promise<void> {
    const s = spin;
    if (!s) return;
    const idx = await getIndex();
    await withIconLock(async () => paint(await loadFrame('syncing', s.frame)));
    if (spin !== s) return;
    const wrapped = s.frame === idx.syncFrames - 1;
    s.frame = (s.frame + 1) % idx.syncFrames;
    if (wrapped && s.celebrateOnWrap) {
        // The celebration starts exactly where the spinner loop begins → seamless.
        spin = null;
        void celebrate();
        return;
    }
    if (s.frame % 10 === 0) scheduleRefresh(0); // safety net: catch done/pause/error promptly
    s.timer = setTimeout(() => void spinTick(), idx.syncFrameMs);
}

function stopSpin(): void {
    if (spin?.timer) clearTimeout(spin.timer);
    spin = null;
}

async function celebrate(): Promise<void> {
    celebrating = true;
    stopSpin();
    try {
        const idx = await getIndex();
        const frames = await Promise.all(Array.from({ length: idx.celebrateFrames }, (_, i) => loadFrame('celebrate', i)));
        for (const fr of frames) {
            await withIconLock(() => paint(fr));
            await sleep(idx.celebrateFrameMs);
        }
    } catch {
        /* celebration is decorative */
    } finally {
        celebrating = false;
        scheduleRefresh(0);
    }
}

// ---------------------------------------------------------------------------
// Refresh loop
// ---------------------------------------------------------------------------

let prevStatus: string | null | undefined;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let refreshing = false;
let refreshAgain = false;

function scheduleRefresh(ms = 150): void {
    if (refreshTimer !== undefined) return;
    refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        void refresh();
    }, ms);
}

async function refresh(): Promise<void> {
    if (refreshing) { refreshAgain = true; return; }
    refreshing = true;
    try {
        do {
            refreshAgain = false;
            await refreshOnce();
        } while (refreshAgain);
    } catch {
        /* the icon must never break the extension */
    } finally {
        refreshing = false;
    }
}

async function refreshOnce(): Promise<void> {
    const facts = await gatherFacts();
    const status = facts.job?.status ?? null;
    const justFinished =
        prevStatus === 'running' && status === 'done' && (facts.job?.failedSaleIds?.length ?? 0) === 0;
    if (prevStatus === 'running' && status !== 'running') coverageDirty = true;
    prevStatus = status;

    const g = resolve(facts, false);
    const m = resolve(facts, true);
    await applyTitles(g, m, facts);

    if (celebrating) return;
    if (justFinished) {
        if (spin) spin.celebrateOnWrap = true;
        else void celebrate();
        return;
    }
    if (g === 'syncing') {
        if (!spin) void startSpin();
        return;
    }
    if (spin?.celebrateOnWrap) return;
    if (spin) stopSpin();
    await withIconLock(() => applyStatic(g, m));
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

async function boot(): Promise<void> {
    try {
        const saved = (await chrome.storage.session.get(OVERRIDES_KEY))[OVERRIDES_KEY];
        if (Array.isArray(saved)) for (const id of saved) if (Number.isInteger(id)) overridden.add(id);
    } catch { /* ignore */ }
    try {
        const tabs = await chrome.tabs.query({ url: `${MM_PREFIX}*` });
        for (const t of tabs) {
            if (t.id == null) continue;
            mmTabs.add(t.id);
            overridden.add(t.id);
        }
        const alive = new Set((await chrome.tabs.query({})).map((t) => t.id));
        for (const id of [...overridden]) if (!alive.has(id)) overridden.delete(id);
        await persistOverrides();
    } catch { /* ignore */ }
    try { prevStatus = (await getJob())?.status ?? null; } catch { prevStatus = null; }
    await refresh();
}

/** Force-paint every layer (used after navigation/activation/focus resets). */
async function repaintAll(): Promise<void> {
    lastGlobalIcon = '';
    lastGlobalTitle = '';
    lastTabIcon.clear();
    lastTabTitle.clear();
    await refresh();
}

export function initIcons(): void {
    // The job runner already writes these on every unit and every phase/status
    // change, so the icon follows the sync without touching the job engine.
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if ('mm-log' in changes) coverageDirty = true;
        if ('mm-heartbeat' in changes || 'mm-log' in changes) scheduleRefresh();
    });

    // Log in / log out reacts instantly.
    chrome.cookies.onChanged.addListener((info) => {
        if (info.cookie.name === 'mtSession' && info.cookie.domain.includes('mangomint.com')) scheduleRefresh(0);
    });

    // Chrome drops per-tab icons on navigation: re-apply aggressively.
    chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
        if (info.url === undefined && info.status === undefined) return;
        if (isMM(tab.url)) {
            if (!mmTabs.has(tabId) || !overridden.has(tabId)) {
                mmTabs.add(tabId);
                overridden.add(tabId);
                void persistOverrides();
            }
        } else if (mmTabs.has(tabId)) {
            mmTabs.delete(tabId);
        }
        if (info.status === 'loading' || info.url !== undefined || info.status === 'complete') {
            lastTabIcon.delete(tabId);
            lastTabTitle.delete(tabId);
            scheduleRefresh(0);
        }
    });

    chrome.tabs.onActivated.addListener(() => {
        // Switching tabs can surface a stale icon; re-assert current state.
        void repaintAll();
    });

    chrome.windows.onFocusChanged.addListener((windowId) => {
        if (windowId !== chrome.windows.WINDOW_ID_NONE) void repaintAll();
    });

    chrome.tabs.onRemoved.addListener((tabId) => forgetTab(tabId));

    // Minute tick: "stale" flips as days pass; also recovers after SW restarts.
    chrome.alarms.onAlarm.addListener((alarm) => {
        if (alarm.name === WATCHDOG) scheduleRefresh(0);
    });

    void boot();
}