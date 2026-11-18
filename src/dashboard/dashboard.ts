import type { LogEntry, StateSnapshot, SyncJob } from '../types.js';
import {
    EXCEL_SHEETS, RAW_FILES, WINDOWS_FILE,
    downloadSingleFile, downloadZip, downloadExcel, getSheetColumns, displayHeader, type ExportFileName,
} from '../lib/export.js';
import { computeInsights, type Insights } from '../lib/sheets.js';
import {
    getAllAppointments, getAllSales, getServiceCatalog, getCompanyInfo,
} from '../lib/db.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const send = <T = any>(msg: any): Promise<T> => chrome.runtime.sendMessage(msg);
const show = (id: string): void => $(id).classList.remove('hidden');
const hide = (id: string): void => $(id).classList.add('hidden');
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Like send(), but turns {ok:false} into a thrown error so buttons can react. */
async function sendChecked(msg: any): Promise<any> {
    const resp = await send(msg);
    if (!resp?.ok) throw new Error(resp?.error ?? 'Something went wrong.');
    return resp;
}

// ---------------------------------------------------------------------------
// Micro-interactions: toasts, confetti, busy buttons, animated transitions
// ---------------------------------------------------------------------------

function toast(msg: string, kind: 'ok' | 'warn' | 'error' = 'ok'): void {
    const wrap = $('toast-wrap');
    const el = document.createElement('div');
    const colors =
        kind === 'ok' ? 'bg-slate-900 text-white'
            : kind === 'warn' ? 'bg-amber-500 text-white'
                : 'bg-red-500 text-white';
    el.className = `pointer-events-auto animate-toast-in rounded-full px-4 py-2 text-xs font-semibold shadow-lg ${colors}`;
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => {
        el.classList.remove('animate-toast-in');
        el.classList.add('animate-toast-out');
        setTimeout(() => el.remove(), 260);
    }, 3200);
}

function fireConfetti(): void {
    const wrap = $('confetti-wrap');
    const glyphs = ['🥝', '🌿', '✨'];
    const colors = ['#22c55e', '#4ade80', '#2dd4bf', '#fbbf24', '#fb7185'];
    for (let i = 0; i < 28; i++) {
        const p = document.createElement('div');
        const useGlyph = Math.random() < 0.3;
        p.className = 'absolute top-0 animate-confetti-fall';
        p.style.left = `${Math.random() * 100}%`;
        p.style.animationDelay = `${Math.random() * 0.5}s`;
        if (useGlyph) {
            p.textContent = glyphs[Math.floor(Math.random() * glyphs.length)];
            p.style.fontSize = `${14 + Math.random() * 10}px`;
        } else {
            p.style.width = `${6 + Math.random() * 6}px`;
            p.style.height = `${8 + Math.random() * 8}px`;
            p.style.borderRadius = '2px';
            p.style.background = colors[Math.floor(Math.random() * colors.length)];
        }
        wrap.appendChild(p);
        setTimeout(() => p.remove(), 2600);
    }
}

function busyBtn(btn: HTMLButtonElement, label: string): void {
    if (!btn.dataset.label) btn.dataset.label = btn.textContent ?? '';
    btn.textContent = label;
    btn.disabled = true;
}

function unbusyBtn(btn: HTMLButtonElement): void {
    if (btn.dataset.label) btn.textContent = btn.dataset.label;
    delete btn.dataset.label;
    btn.disabled = false;
}

/** Runs an action with a busy label; toasts on failure. Returns success. */
async function withBusy(btn: HTMLButtonElement, label: string, action: () => Promise<void>): Promise<void> {
    busyBtn(btn, label);
    try {
        await action();
    } catch (e: any) {
        toast(e?.message ?? 'Something went wrong.', 'error');
    } finally {
        setTimeout(() => unbusyBtn(btn), 400);
    }
}

// ---------------------------------------------------------------------------
// Step circles (pop on state change)
// ---------------------------------------------------------------------------

const CIRCLE_BASE = 'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full font-bangers text-xl tracking-wide transition-colors duration-300 ';
const CIRCLE_OFF = 'bg-slate-100 text-slate-400';
const CIRCLE_ON = 'bg-brand-500 text-white';
const CIRCLE_DONE = 'bg-brand-100 text-brand-700';

const circleLast: Record<string, string> = {};

function setCircle(id: string, state: 'off' | 'on' | 'done'): void {
    const el = $(id);
    el.className = CIRCLE_BASE + (state === 'done' ? CIRCLE_DONE : state === 'on' ? CIRCLE_ON : CIRCLE_OFF);
    el.textContent = state === 'done' ? '✓' : id === 'step1-circle' ? '1' : id === 'step2-circle' ? '2' : '3';
    if (circleLast[id] !== undefined && circleLast[id] !== state) {
        el.classList.remove('animate-pop');
        void el.offsetWidth; // restart the animation
        el.classList.add('animate-pop');
    }
    circleLast[id] = state;
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function fmtDate(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmtWindow(label: string | undefined): string {
    if (!label) return '';
    const parts = label.split(' → ');
    return parts.length === 2 ? `${fmtDate(parts[0])} → ${fmtDate(parts[1])}` : label;
}

function fmtDuration(ms: number): string {
    const s = Math.max(1, Math.round(ms / 1000));
    if (s < 60) return `${s} sec`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    return `${h} h ${m % 60} min`;
}

function todayISO(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function daysAgoISO(days: number): string {
    const d = new Date(Date.now() - days * 86400000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDaysISO(iso: string, days: number): string {
    const d = new Date(Date.parse(iso + 'T00:00:00Z') + days * 86400000);
    return d.toISOString().slice(0, 10);
}

function minISO(a: string, b: string): string {
    return a < b ? a : b;
}

// ---------------------------------------------------------------------------
// Overall progress (appointments ≈ 55%, sales-index ≈ 5%, sale details ≈ 37%, clients ≈ 3%)
// ---------------------------------------------------------------------------

function overallPercent(job: SyncJob): number {
    const both = job.steps.appointments && job.steps.sales;
    const aOnly = job.steps.appointments && !job.steps.sales;
    const staffN = Math.max(1, job.staffIds.length);
    const detN = Math.max(1, job.detailIds.length);
    const cliN = Math.max(1, job.clientsTotal);
    const cliP = Math.min(1, job.stats.clientsFetched / cliN);
    if (job.status === 'done' || job.phase === 'done') return 100;
    switch (job.phase) {
        case 'staff': return 2;
        case 'appointments': {
            const p = (job.staffIndex / staffN) * 100;
            return both ? Math.round(2 + p * 0.53) : Math.round(2 + p * 0.94);
        }
        case 'sales-index': return both ? 57 : 10;
        case 'sales-details': {
            const p = (job.detailIndex / detN) * 100;
            return both ? Math.round(60 + p * 0.37) : aOnly ? 97 : Math.round(12 + p * 0.84);
        }
        case 'clients': {
            const p = Math.round(cliP * 100);
            return both ? Math.min(99, 97 + Math.round(p * 0.02)) : Math.min(99, 96 + Math.round(p * 0.03));
        }
        default: return 0;
    }
}

// ---------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------

let companyRefreshTried = false;

function renderConnect(state: StateSnapshot): void {
    const badge = $('session-badge');
    const connected = !!state.session && !state.session.expired;
    const c = state.company;

    if (connected && state.session) {
        hide('connect-needed');
        show('connect-ok');
        $('connect-account').textContent = c
            ? `Connected to ${c.companyName}`
            : `Connected to Mangomint, account ${state.session.cid}`;
        $('connect-account-sub').textContent = c
            ? [c.website, c.currencyCode, `${c.locations.length} location${c.locations.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')
            : '';
        $('connect-sub').textContent = 'You are logged in. Nothing else to do here.';
        badge.textContent = c ? c.companyName : 'Connected';
        badge.className = 'pill bg-brand-100 text-brand-700';
        badge.title = c ? `Mangomint account ${c.cid}` : '';
        setCircle('step1-circle', 'done');

        // Stale-while-revalidate: refresh company info at most once per page load.
        if (!companyRefreshTried && !state.companyBlocked && (!c || Date.now() - c.fetchedAt > 24 * 3600_000)) {
            companyRefreshTried = true;
            void send({ type: 'refresh-company' });
        }
    } else {
        show('connect-needed');
        hide('connect-ok');
        $('connect-needed-text').textContent = state.session?.expired
            ? 'Your Mangomint login expired. Log in again, this page will detect it automatically.'
            : 'KiwiBasil uses your normal Mangomint login. No passwords, no API keys. Log in once and this page will detect it automatically.';
        $('connect-sub').textContent = 'Log in with your Mangomint account to continue.';
        badge.textContent = 'Not connected';
        badge.className = 'pill bg-red-100 text-red-700';
        badge.title = '';
        setCircle('step1-circle', 'on');
    }

    $('admin-banner').classList.toggle('hidden', !(connected && state.companyBlocked));
}

// Sync panel switching with animated entrances.
const SYNC_BOXES = ['sync-idle', 'sync-running', 'sync-paused', 'sync-error', 'sync-done'];
let currentSyncBox = '';
let prevJobStatus: string | null = null;

function showSyncBox(id: string): void {
    SYNC_BOXES.forEach((b) => (b === id ? show(b) : hide(b)));
    if (currentSyncBox !== id) {
        currentSyncBox = id;
        const el = $(id);
        el.classList.remove('animate-panel-in');
        void el.offsetWidth;
        el.classList.add('animate-panel-in');
    }
}

function renderSync(state: StateSnapshot): void {
    const job = state.job;
    const connected = !!state.session && !state.session.expired;

    if (!connected) {
        showSyncBox('sync-idle');
        ($('btn-sync') as HTMLButtonElement).disabled = true;
        setCircle('step2-circle', 'off');
    } else if (!job) {
        showSyncBox('sync-idle');
        ($('btn-sync') as HTMLButtonElement).disabled = false;
        setCircle('step2-circle', state.counts.appointments + state.counts.sales > 0 ? 'done' : 'on');
    } else if (job.status === 'running') {
        showSyncBox('sync-running');
        setCircle('step2-circle', 'on');
        const pct = overallPercent(job);
        ($('sync-bar') as HTMLElement).style.width = `${pct}%`;
        $('sync-pct').textContent = `${pct}%`;

        let title = 'Working…';
        let detail = '';
        let eta = '';
        if (job.phase === 'staff') {
            title = 'Reading your team list…';
        } else if (job.phase === 'appointments') {
            title = 'Collecting appointments';
            const who = job.currentStaffName ? `${job.currentStaffName}, ` : '';
            detail = `${who}person ${Math.min(job.staffIndex + 1, job.staffIds.length)} of ${job.staffIds.length}` +
                (job.currentWindowLabel ? `, ${fmtWindow(job.currentWindowLabel)}` : '');
        } else if (job.phase === 'sales-index') {
            title = 'Finding your sales…';
            detail = `${job.saleIds.length} found so far`;
        } else if (job.phase === 'sales-details') {
            title = 'Loading sale details';
            detail = `${job.detailIndex} of ${job.detailIds.length}`;
            const t0 = job.startedAtEpoch ?? Date.parse(job.startedAt);
            const elapsed = Date.now() - t0;
            if (job.detailIndex > 40 && elapsed > 15000) {
                const remaining = (elapsed / job.detailIndex) * (job.detailIds.length - job.detailIndex);
                eta = `About ${fmtDuration(remaining)} left`;
            }
        } else if (job.phase === 'clients') {
            title = 'Saving your client list…';
            detail = job.clientsTotal > 0 ? `${job.stats.clientsFetched} of ${job.clientsTotal}` : '';
        }
        $('sync-title').textContent = title;
        $('sync-detail').textContent = detail;
        $('sync-eta').textContent = eta;
    } else if (job.status === 'paused') {
        showSyncBox('sync-paused');
        setCircle('step2-circle', 'on');
        $('sync-paused-detail').textContent = `${overallPercent(job)}% done. Continue whenever you are ready.`;
    } else if (job.status === 'error') {
        showSyncBox('sync-error');
        setCircle('step2-circle', 'on');
        if (job.authBlocked) {
            $('sync-error-msg').textContent = 'Your Mangomint login expired. Log in again, then press "Try again".';
            show('btn-login-again');
        } else {
            $('sync-error-msg').textContent = job.error ?? 'Unknown error.';
            hide('btn-login-again');
        }
    } else if (job.status === 'done') {
        showSyncBox('sync-done');
        setCircle('step2-circle', 'done');

        // Honest coverage statement: compare stored ranges against today.
        const today = todayISO();
        const ar = state.dateRange.appointments;
        const sr = state.dateRange.sales;
        const apptsCurrent = !job.steps.appointments || (ar.to != null && ar.to >= today);
        const salesCurrent = !job.steps.sales || (sr.to != null && sr.to >= today);
        const lastSyncAt = state.lastSync?.at ? new Date(state.lastSync.at).toLocaleString() : null;

        const box = $('sync-done-box');
        if (apptsCurrent && salesCurrent) {
            box.className = 'flex items-start gap-3 rounded-2xl border border-brand-200 bg-brand-50/70 p-4 transition-colors duration-300';
            $('sync-done-title').textContent = 'Up to date';
            $('sync-done-msg').textContent =
                `${state.counts.appointments.toLocaleString()} appointments, ${state.counts.sales.toLocaleString()} sales and ` +
                `${state.counts.clients.toLocaleString()} clients are saved on this computer` +
                (lastSyncAt ? `, checked ${lastSyncAt}` : '') + '.';
            hide('btn-check-new');
        } else {
            box.className = 'flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 transition-colors duration-300';
            $('sync-done-title').textContent = 'Sync finished';
            const gaps: string[] = [];
            if (!apptsCurrent && ar.to) gaps.push(`appointments coverage ends ${fmtDate(ar.to)}`);
            if (!salesCurrent && sr.to) gaps.push(`sales coverage ends ${fmtDate(sr.to)}`);
            $('sync-done-msg').textContent =
                `${state.counts.appointments.toLocaleString()} appointments, ${state.counts.sales.toLocaleString()} sales and ` +
                `${state.counts.clients.toLocaleString()} clients are saved` +
                (gaps.length > 0 ? `, but ${gaps.join(' and ')}.` : '.');
            show('btn-check-new');
        }
    }

    // Celebrate the moment a running/paused/error job flips to done.
    const status = job?.status ?? null;
    if (status === 'done' && prevJobStatus !== null && prevJobStatus !== 'done') {
        fireConfetti();
    }
    prevJobStatus = status;

    // failures box (visible in any state)
    const failedSales = job?.failedSaleIds ?? [];
    const failedWindows = job?.failedWindows ?? [];
    if (failedSales.length > 0 || failedWindows.length > 0) {
        show('sync-failures');
        $('sync-failures-msg').textContent =
            failedSales.length > 0
                ? `${failedSales.length} sale${failedSales.length === 1 ? '' : 's'} could not be loaded.`
                : 'One day of appointments failed to load.';
        $('sync-failures-list').textContent = [...failedWindows, ...failedSales.map(String)].join('\n');
        $('btn-retry-failed').classList.toggle('hidden', failedSales.length === 0);
    } else {
        hide('sync-failures');
    }

    $('tab-hint').classList.toggle('hidden', state.hasTab || !connected);
}

// ---------------------------------------------------------------------------
// At a glance (insights computed locally from synced data)
// ---------------------------------------------------------------------------

let insightsSig = '';
let currencySymbol = '$';

function fmtMoneyCompact(v: number): string {
    const abs = Math.abs(v);
    if (abs >= 1000) return `${currencySymbol}${(v / 1000).toFixed(1)}k`;
    return `${currencySymbol}${Math.round(v).toLocaleString()}`;
}

function statChip(label: string, value: string, sub: string, amber: boolean, delay: number): string {
    return (
        `<div class="animate-pop-in rounded-2xl border ${amber ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'} p-3.5 transition-all duration-300 hover:-translate-y-1 hover:shadow-soft" style="animation-delay: ${delay}ms">` +
        `<div class="text-[11px] font-medium text-slate-400">${esc(label)}</div>` +
        `<div class="font-bangers text-2xl tracking-wide ${amber ? 'text-amber-600' : 'text-slate-900'}">${esc(value)}</div>` +
        (sub ? `<div class="text-[10px] text-slate-400">${esc(sub)}</div>` : '') +
        `</div>`
    );
}

const DONUT_COLORS = ['#22c55e', '#2dd4bf', '#fb7185', '#fbbf24', '#cbd5e1'];

function renderInsightsDom(ins: Insights, state: StateSnapshot): void {
    // stat strip
    const chips: string[] = [];
    chips.push(statChip('Open sales', String(ins.openSales), ins.openSales > 0 ? 'never closed' : 'nothing outstanding', ins.openSales > 0, 0));
    chips.push(statChip(
        'Gift cards outstanding',
        ins.giftOutstanding != null ? fmtMoneyCompact(ins.giftOutstanding) : '—',
        ins.giftCount > 0 ? `${ins.giftCount} card${ins.giftCount === 1 ? '' : 's'} · live balances` : 'no gift card sales yet',
        false, 70,
    ));
    chips.push(statChip(
        'Locations',
        state.company ? String(state.company.locations.length) : '—',
        state.company ? 'from business settings' : 'sync as admin to load',
        false, 140,
    ));
    const syncedThrough = [state.dateRange.appointments.to, state.dateRange.sales.to].filter(Boolean).sort().pop() ?? null;
    chips.push(statChip('Synced through', syncedThrough ? fmtDate(syncedThrough) : '—', 'newer data needs a sync', false, 210));
    $('stat-strip').innerHTML = chips.join('');

    // bars: revenue by month (grow from zero, staggered)
    const barsRow = $('bars-row');
    const barsLabels = $('bars-labels');
    const months = ins.monthly;
    if (months.length === 0) {
        barsRow.innerHTML = '<div class="text-xs text-slate-400">No sales in the synced range yet.</div>';
        barsLabels.innerHTML = '';
        $('bars-total').textContent = '';
    } else {
        const max = Math.max(...months.map((m) => m.net), 1);
        const total = months.reduce((s, m) => s + m.net, 0);
        $('bars-total').textContent = `${fmtMoneyCompact(total)} total`;
        barsRow.innerHTML = months
            .map((m, i) => {
                const h = Math.max(3, Math.round((m.net / max) * 100));
                const last = i === months.length - 1;
                return (
                    `<div class="flex h-full flex-1 flex-col justify-end">` +
                    `<div data-h="${h}" class="w-full rounded-t-lg transition-[height] duration-700 ease-out ${last ? 'bg-brand-500 shadow-glow' : i >= months.length - 3 ? 'bg-brand-300' : 'bg-brand-200'}" ` +
                    `style="height: 0%; transition-delay: ${i * 70}ms;" title="${esc(m.month)}: ${esc(fmtMoneyCompact(m.net))}"></div></div>`
                );
            })
            .join('');
        requestAnimationFrame(() => requestAnimationFrame(() => {
            barsRow.querySelectorAll<HTMLElement>('[data-h]').forEach((el) => {
                el.style.height = `${el.dataset.h}%`;
            });
        }));
        barsLabels.innerHTML = months
            .map((m) => {
                const label = new Date(`${m.month}-02T00:00:00`).toLocaleDateString(undefined, { month: 'short' });
                return `<span class="flex-1 text-center">${esc(label)}</span>`;
            })
            .join('');
    }

    // donut: sales by category (segments draw in, staggered)
    const donut = $('donut');
    const legend = $('donut-legend');
    const cats = ins.categories;
    const totalCat = cats.reduce((s, c) => s + c.value, 0);
    if (totalCat <= 0) {
        donut.innerHTML = '<circle cx="21" cy="21" r="15.9155" fill="none" stroke="#f1f5f9" stroke-width="5"></circle>';
        legend.innerHTML = '<li class="text-slate-400">No sales yet.</li>';
        $('donut-total').textContent = '—';
    } else {
        const top = cats.slice(0, 4);
        const rest = cats.slice(4);
        const segs = rest.length > 0 ? [...top, { name: 'Other', value: rest.reduce((s, c) => s + c.value, 0) }] : top;
        let cum = 0;
        const circles: string[] = ['<circle cx="21" cy="21" r="15.9155" fill="none" stroke="#f1f5f9" stroke-width="5"></circle>'];
        const legendRows: string[] = [];
        segs.forEach((c, i) => {
            const pct = (c.value / totalCat) * 100;
            const color = DONUT_COLORS[Math.min(i, DONUT_COLORS.length - 1)];
            circles.push(
                `<circle class="donut-seg" style="animation-delay: ${i * 130}ms" cx="21" cy="21" r="15.9155" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" ` +
                `stroke-dasharray="${pct.toFixed(2)} ${(100 - pct).toFixed(2)}" stroke-dashoffset="${(25 - cum).toFixed(2)}"></circle>`,
            );
            legendRows.push(
                `<li class="flex animate-pop-in items-center gap-2" style="animation-delay: ${i * 90}ms"><span class="h-2.5 w-2.5 rounded-full" style="background:${color}"></span>${esc(c.name)} · ${Math.round(pct)}%</li>`,
            );
            cum += pct;
        });
        donut.innerHTML = circles.join('');
        legend.innerHTML = legendRows.join('');
        $('donut-total').textContent = fmtMoneyCompact(totalCat);
    }
}

async function renderInsights(state: StateSnapshot): Promise<void> {
    const has = state.counts.sales + state.counts.appointments > 0;
    $('card-insights').classList.toggle('hidden', !has);
    if (!has) return;
    const sig = JSON.stringify([state.counts, state.lastSync?.at ?? null, state.company?.fetchedAt ?? null]);
    if (sig === insightsSig) return;
    insightsSig = sig;
    try {
        const [sales, appts, catalog, company] = await Promise.all([
            getAllSales(),
            getAllAppointments(),
            getServiceCatalog(),
            getCompanyInfo(),
        ]);
        try {
            const parts = new Intl.NumberFormat(undefined, {
                style: 'currency',
                currency: company?.currencyCode ?? 'USD',
                currencyDisplay: 'narrowSymbol',
            }).formatToParts(0);
            currencySymbol = parts.find((p) => p.type === 'currency')?.value ?? '$';
        } catch { /* keep $ */ }
        renderInsightsDom(computeInsights(sales, appts, catalog ?? null, company ?? null), state);
    } catch {
        /* insights are decorative — never break the page */
    }
}

// ---- sheet picker -----------------------------------------------------------

const SELECTION_KEY = 'mm-sheet-selection';
let lastSheetSig = '';
let columnPrefs: Record<string, string[]> = {};

function currentSelection(): string[] {
    return [...document.querySelectorAll<HTMLInputElement>('input[data-sheet]')]
        .filter((c) => c.checked)
        .map((c) => c.dataset.sheet!)
        .filter(Boolean);
}

async function persistSelection(): Promise<void> {
    await chrome.storage.local.set({ [SELECTION_KEY]: currentSelection() });
}

async function initialSelection(): Promise<string[]> {
    const saved = (await chrome.storage.local.get(SELECTION_KEY))[SELECTION_KEY];
    if (Array.isArray(saved) && saved.length > 0) return saved;
    return EXCEL_SHEETS.filter((s) => s.defaultSelected).map((s) => s.id);
}

let selection: string[] = [];

function renderSheetList(state: StateSnapshot): void {
    const sig = JSON.stringify([state.counts.appointments, state.counts.sales, state.counts.clients, selection, columnPrefs]);
    if (sig === lastSheetSig) return;
    lastSheetSig = sig;

    const list = $('sheet-list');
    list.innerHTML = '';
    for (const s of EXCEL_SHEETS) {
        const rowsSuffix =
            s.id === 'sales-report' ? `, ${state.counts.sales.toLocaleString()} rows`
                : s.id === 'appointments' ? `, ${state.counts.appointments.toLocaleString()} rows`
                    : s.id === 'clients' ? `, ${state.counts.clients.toLocaleString()} rows`
                        : '';
        const label = document.createElement('label');
        label.className =
            'grid cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition-all duration-300 hover:-translate-y-0.5 hover:border-brand-400 hover:shadow-soft has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50/60';
        label.innerHTML =
            `<input type="checkbox" data-sheet="${s.id}" class="h-5 w-5 accent-brand-500"${selection.includes(s.id) ? ' checked' : ''} />` +
            `<span class="min-w-0"><span class="block text-sm font-semibold text-slate-900">${esc(s.sheetName)}<span class="font-normal text-slate-400">${rowsSuffix}</span></span>` +
            `<span class="block text-xs text-slate-500">${esc(s.description)}</span></span>` +
            `<button type="button" class="btn-ghost px-2 text-base leading-none text-slate-400 hover:text-brand-600" data-cols="${s.id}" title="Column settings" aria-label="Column settings for ${esc(s.sheetName)}">⚙</button>`;
        list.appendChild(label);
    }
    list.querySelectorAll('input[data-sheet]').forEach((c) =>
        c.addEventListener('change', () => {
            selection = currentSelection();
            lastSheetSig = '';
            void persistSelection();
        }),
    );
    list.querySelectorAll<HTMLButtonElement>('button[data-cols]').forEach((b) =>
        b.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            void openColumnEditor(b.dataset.cols!);
        }),
    );
}

// ---- column editor ------------------------------------------------------------

let editorSheetId: string | null = null;
let editorCols: string[] = [];
let editorAll: string[] = [];

function renderEditor(): void {
    const list = $('col-list');
    list.innerHTML = '';
    editorAll.forEach((name) => {
        const on = editorCols.includes(name);
        const row = document.createElement('label');
        row.className =
            'flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition ' +
            (on ? 'border-brand-300 bg-brand-50/60' : 'border-slate-200 bg-slate-50 opacity-60 hover:opacity-100');
        row.innerHTML =
            `<input type="checkbox" data-col="${esc(name)}" class="h-4 w-4 accent-brand-500"${on ? ' checked' : ''} />` +
            `<span class="min-w-0 flex-1"><span class="block truncate text-xs font-medium text-slate-800">${esc(editorSheetId ? displayHeader(editorSheetId, name) : name)}</span>` +
            `<span class="block truncate font-mono text-[10px] text-slate-400">${esc(name)}</span></span>`;
        list.appendChild(row);
    });
}

async function openColumnEditor(sheetId: string): Promise<void> {
    const meta = EXCEL_SHEETS.find((s) => s.id === sheetId);
    if (!meta) return;
    editorSheetId = sheetId;
    $('col-modal-title').textContent = `Columns: ${meta.sheetName}`;
    try {
        editorAll = await getSheetColumns(sheetId);
    } catch (e: any) {
        toast(`Could not load columns: ${e?.message ?? e}`, 'error');
        return;
    }
    const saved = columnPrefs[sheetId];
    editorCols = saved && saved.length > 0 ? saved.filter((c) => editorAll.includes(c)) : [...editorAll];
    if (editorCols.length === 0) editorCols = [...editorAll];
    renderEditor();
    const modal = $('col-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    const panel = $('col-modal-panel');
    panel.classList.remove('animate-modal-in');
    void panel.offsetWidth;
    panel.classList.add('animate-modal-in');
}

function closeColumnEditor(): void {
    const modal = $('col-modal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    editorSheetId = null;
}

$('col-modal-close').addEventListener('click', closeColumnEditor);
$('col-modal').addEventListener('click', (e) => {
    if (e.target === $('col-modal')) closeColumnEditor();
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeColumnEditor();
});
$('col-list').addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    const name = t.getAttribute('data-col');
    if (!name) return;
    if (t.checked) {
        if (!editorCols.includes(name)) editorCols.push(name);
        editorCols = editorAll.filter((c) => editorCols.includes(c));
    } else {
        editorCols = editorCols.filter((c) => c !== name);
    }
    renderEditor();
});
$('col-reset').addEventListener('click', () => {
    editorCols = [...editorAll];
    renderEditor();
});
$('col-save').addEventListener('click', () => {
    void (async () => {
        if (!editorSheetId) return;
        if (editorCols.length === 0) {
            toast('Select at least one column.', 'warn');
            return;
        }
        const isDefault = editorCols.length === editorAll.length && editorCols.every((c, i) => c === editorAll[i]);
        const prefs = { ...columnPrefs };
        if (isDefault) delete prefs[editorSheetId];
        else prefs[editorSheetId] = [...editorCols];
        try {
            await sendChecked({ type: 'save-column-prefs', columnPrefs: prefs });
        } catch (e: any) {
            toast(e?.message ?? 'Could not save.', 'error');
            return;
        }
        columnPrefs = prefs;
        lastSheetSig = '';
        closeColumnEditor();
        toast('Column layout saved.');
    })();
});

// ---- raw file buttons ---------------------------------------------------------

function buildRawFileButtons(): void {
    const container = $('export-buttons');
    const names: ExportFileName[] = [...RAW_FILES, WINDOWS_FILE];
    for (const name of names) {
        const btn = document.createElement('button');
        btn.className =
            'rounded-xl border border-slate-200 bg-white px-3 py-2 text-left font-mono text-[11px] text-slate-600 transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-400 hover:text-brand-700';
        btn.textContent = name;
        btn.addEventListener('click', async () => {
            $('export-status').textContent = `Building ${name}…`;
            try {
                await downloadSingleFile(name);
                $('export-status').textContent = '';
                toast(`${name} downloaded.`);
            } catch (e: any) {
                $('export-status').textContent = '';
                toast(`Failed: ${e?.message ?? e}`, 'error');
            }
        });
        container.appendChild(btn);
    }
}

// ---- import backup --------------------------------------------------------------

async function fileToBase64(file: File): Promise<string> {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < buf.length; i += CHUNK) {
        bin += String.fromCharCode(...buf.subarray(i, i + CHUNK));
    }
    return btoa(bin);
}

$('btn-import-backup').addEventListener('click', () => $('import-file').click());
$('import-file').addEventListener('change', async () => {
    const input = $('import-file') as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length === 0) return;
    $('import-status').textContent = 'Reading files…';
    try {
        const payload = await Promise.all(files.map(async (f) => ({ name: f.name, base64: await fileToBase64(f) })));
        $('import-status').textContent = 'Importing…';
        const resp = await sendChecked({ type: 'import-backup', files: payload });
        const bits: string[] = [];
        if (resp.appointments) bits.push(`${resp.appointments.toLocaleString()} appointments`);
        if (resp.sales) bits.push(`${resp.sales.toLocaleString()} sales`);
        if (resp.clients) bits.push(`${resp.clients.toLocaleString()} clients`);
        if (resp.staff) bits.push('staff list');
        if (resp.company) bits.push('company info');
        $('import-status').textContent = '';
        if (bits.length > 0) toast(`Imported ${bits.join(', ')}.`);
        else toast('Nothing importable found in those files.', 'warn');
        void refresh();
    } catch (e: any) {
        $('import-status').textContent = '';
        toast(`Import failed: ${e?.message ?? e}`, 'error');
    }
});

// ---- settings -----------------------------------------------------------------

let settingsLoaded = false;
let locationPickerSig = '';
let locationCardsActive = false;

function renderLocationPicker(state: StateSnapshot): void {
    const sig = JSON.stringify([state.company?.fetchedAt ?? null, state.settings.locationIds, state.newLocations]);
    if (sig === locationPickerSig) return;
    locationPickerSig = sig;

    const cards = $('location-cards');
    const input = $('set-locations');
    const hint = $('location-names-hint');
    const newHint = $('location-new-hint');
    const company = state.company;

    if (state.newLocations.length > 0) {
        newHint.textContent = `New location${state.newLocations.length === 1 ? '' : 's'} not included in the sales sync: ${state.newLocations.join(', ')}. Tick above to include.`;
        newHint.classList.remove('hidden');
        newHint.classList.add('block');
    } else {
        newHint.classList.add('hidden');
        newHint.classList.remove('block');
    }

    if (!company || company.locations.length === 0) {
        locationCardsActive = false;
        cards.innerHTML = '';
        input.classList.remove('hidden');
        hint.textContent = 'Location names appear here after the first sync.';
        void (async () => {
            try {
                const appts = await getAllAppointments();
                const names = new Map<string, string | null>();
                for (const a of appts) {
                    if (a?.locationId == null) continue;
                    const key = String(a.locationId);
                    if (!names.has(key)) names.set(key, a.locationName ?? a.location?.name ?? null);
                    else if (names.get(key) == null) names.set(key, a.locationName ?? a.location?.name ?? null);
                }
                if (names.size > 0) {
                    hint.textContent = 'Your locations: ' +
                        [...names.entries()].sort((x, y) => Number(x[0]) - Number(y[0])).map(([id, n]) => `${id}${n ? ` = "${n}"` : ''}`).join(', ');
                }
            } catch { /* non-critical */ }
        })();
        return;
    }

    locationCardsActive = true;
    input.classList.add('hidden');
    hint.textContent = 'From your Mangomint business settings. New locations are added automatically until you change this.';
    cards.innerHTML = '';

    const selected = new Set(state.settings.locationIds);
    const renderCard = (id: number, name: string, sub: string, closed: boolean): void => {
        const label = document.createElement('label');
        label.className =
            'flex cursor-pointer items-start gap-3 rounded-2xl border border-slate-200 bg-white p-3 transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-400 hover:shadow-soft has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50/60';
        label.innerHTML =
            `<input type="checkbox" data-location="${id}" class="mt-0.5 h-4 w-4 accent-brand-500"${selected.has(id) ? ' checked' : ''} />` +
            `<span class="min-w-0 flex-1">` +
            `<span class="block text-xs font-semibold text-slate-900">${esc(name)}${closed ? ' <span class="font-normal text-amber-600">(closed)</span>' : ''}</span>` +
            (sub ? `<span class="block text-[11px] font-normal text-slate-400">${esc(sub)}</span>` : '') +
            `</span>`;
        cards.appendChild(label);
    };

    for (const loc of company.locations) {
        const sub = [
            [loc.addressLine1, loc.city, loc.state].filter(Boolean).join(', '),
            loc.timezone,
        ].filter(Boolean).join(' · ');
        renderCard(loc.id, loc.name ?? `Location ${loc.id}`, sub, false);
    }
    // Selected IDs that are no longer in business settings (closed locations) stay visible and checked.
    for (const id of state.settings.locationIds) {
        if (company.locations.some((l) => l.id === id)) continue;
        renderCard(id, `Location ${id}`, 'No longer in your Mangomint business settings. History is still synced.', true);
    }
}

function fillSettings(state: StateSnapshot): void {
    const s = state.settings;
    if (!settingsLoaded) {
        settingsLoaded = true;
        ($('set-appt-from') as HTMLInputElement).value = s.appointmentFrom;
        ($('set-appt-to') as HTMLInputElement).value = s.appointmentTo;
        ($('set-sale-from') as HTMLInputElement).value = s.saleFrom;
        ($('set-sale-to') as HTMLInputElement).value = s.saleTo;
        ($('set-locations') as HTMLInputElement).value = s.locationIds.join(', ');
        ($('set-keep-windows') as HTMLInputElement).checked = s.keepWindowsLog;
    }
    renderLocationPicker(state);
}

async function saveSettings(): Promise<void> {
    let locationIds: number[];
    if (locationCardsActive) {
        locationIds = [...document.querySelectorAll<HTMLInputElement>('input[data-location]')]
            .filter((c) => c.checked)
            .map((c) => Number(c.dataset.location))
            .filter((n) => Number.isInteger(n) && n > 0);
        if (locationIds.length === 0) {
            toast('Select at least one location.', 'warn');
            return;
        }
    } else {
        locationIds = ($('set-locations') as HTMLInputElement).value
            .split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0);
    }
    const btn = $('btn-save-settings') as HTMLButtonElement;
    await withBusy(btn, 'Saving…', async () => {
        const resp = await sendChecked({
            type: 'save-settings',
            settings: {
                appointmentFrom: ($('set-appt-from') as HTMLInputElement).value,
                appointmentTo: ($('set-appt-to') as HTMLInputElement).value,
                saleFrom: ($('set-sale-from') as HTMLInputElement).value,
                saleTo: ($('set-sale-to') as HTMLInputElement).value,
                locationIds,
                keepWindowsLog: ($('set-keep-windows') as HTMLInputElement).checked,
            },
        });
        locationPickerSig = ''; // re-render cards with the new selection
        if (resp.warning) {
            $('settings-saved').textContent = `Note: ${resp.warning}`;
            setTimeout(() => { $('settings-saved').textContent = ''; }, 6000);
            toast('Settings saved, with a note.', 'warn');
        } else {
            toast('Settings saved.');
        }
    });
}

function setRanges(fromISO: string, apptTo: string, saleTo: string): void {
    ($('set-appt-from') as HTMLInputElement).value = fromISO;
    ($('set-appt-to') as HTMLInputElement).value = apptTo;
    ($('set-sale-from') as HTMLInputElement).value = fromISO;
    ($('set-sale-to') as HTMLInputElement).value = saleTo;
}

// ---- logs -----------------------------------------------------------------------

function renderLogs(logs: LogEntry[]): void {
    const view = $('log-view');
    view.innerHTML = logs
        .map((l) => {
            const time = l.ts.replace('T', ' ').slice(0, 19);
            const cls = l.level === 'error' ? 'text-red-400' : l.level === 'warn' ? 'text-amber-300' : '';
            return `<span class="${cls}">[${time}] ${esc(l.msg)}</span>`;
        })
        .join('\n');
    view.scrollTop = view.scrollHeight;
}

// ---- data notice ------------------------------------------------------------------
//
// Chrome Web Store policy: tell users what data the extension handles, and tell
// them again whenever that changes. If a release starts reading new data or
// sends it somewhere new, update the notice text in dashboard.html, the privacy
// policy, and bump DATA_NOTICE_VERSION so every user sees the notice again.

const DATA_NOTICE_VERSION = 1;
const NOTICE_KEY = 'mm-data-notice-seen';

async function initDataNotice(): Promise<void> {
    let seen = 0;
    try {
        seen = Number((await chrome.storage.local.get(NOTICE_KEY))[NOTICE_KEY]) || 0;
    } catch { /* show the notice */ }
    $('data-notice').classList.toggle('hidden', seen >= DATA_NOTICE_VERSION);
}

async function acknowledgeDataNotice(): Promise<void> {
    hide('data-notice');
    try { await chrome.storage.local.set({ [NOTICE_KEY]: DATA_NOTICE_VERSION }); } catch { /* ignore */ }
}

$('btn-notice-ok').addEventListener('click', () => void acknowledgeDataNotice());

// ---- auto-export ----------------------------------------------------------------

let lastAutoExportedJob: string | null = null;

async function maybeAutoExport(job: SyncJob | null): Promise<void> {
    if (!job || job.status !== 'done' || !job.endedAtEpoch) return;
    if (Date.now() - job.endedAtEpoch > 10 * 60 * 1000) return;
    if (lastAutoExportedJob === job.id) return;
    lastAutoExportedJob = job.id;
    if (selection.length === 0) return;
    $('export-status').textContent = 'Sync finished. Building your Excel file…';
    try {
        await downloadExcel(selection, (m) => { $('export-status').textContent = m; });
        $('export-status').textContent = '';
        toast('Your Excel file is downloading. 🥝');
    } catch (e: any) {
        $('export-status').textContent = '';
        toast(`Export failed: ${e?.message ?? e}`, 'error');
    }
}

chrome.runtime.onMessage.addListener((msg: any) => {
    if (msg?.type === 'auto-export') {
        lastAutoExportedJob = null; // let the state poll confirm the finished job
        void refresh();
    }
});

// ---- polling ----------------------------------------------------------------------

function render(state: StateSnapshot): void {
    renderConnect(state);
    renderSync(state);
    columnPrefs = state.columnPrefs ?? {};
    renderSheetList(state);
    fillSettings(state);
    void renderInsights(state);

    const hasData = state.counts.appointments + state.counts.sales + state.counts.clients > 0;
    setCircle('step3-circle', hasData ? 'on' : 'off');
    ($('btn-download-excel') as HTMLButtonElement).disabled = !hasData;

    void maybeAutoExport(state.job);
}

let stateFailures = 0;
async function refresh(): Promise<void> {
    let state: any = null;
    try {
        state = await send({ type: 'get-state' });
    } catch {
        state = null;
    }
    if (!state?.ok) {
        stateFailures++;
        if (stateFailures >= 3) {
            const badge = $('session-badge');
            badge.textContent = 'Connection problem';
            badge.className = 'pill bg-red-100 text-red-700';
            $('connect-sub').textContent =
                (state?.error ? String(state.error) + ' ' : '') +
                'KiwiBasil’s background worker is not responding. Close any other KiwiBasil tabs, reload the extension at chrome://extensions, then refresh this page.';
        }
        return;
    }
    stateFailures = 0;
    render(state as StateSnapshot);
}

async function refreshLogs(): Promise<void> {
    try {
        const resp = await send({ type: 'get-logs' });
        if (resp?.ok) renderLogs(resp.logs);
    } catch { /* ignore */ }
}

// ---- wiring --------------------------------------------------------------------------

$('btn-sync').addEventListener('click', () =>
    void withBusy($('btn-sync') as HTMLButtonElement, 'Starting…', async () => {
        await sendChecked({ type: 'start-sync', steps: { appointments: true, sales: true } });
        void acknowledgeDataNotice(); // the notice sits above this button
        toast('Sync started.');
        await refresh();
    }));
$('btn-sync-appts').addEventListener('click', () =>
    void withBusy($('btn-sync') as HTMLButtonElement, 'Starting…', async () => {
        await sendChecked({ type: 'start-sync', steps: { appointments: true, sales: false } });
        toast('Sync started, appointments only.');
        await refresh();
    }));
$('btn-sync-sales').addEventListener('click', () =>
    void withBusy($('btn-sync') as HTMLButtonElement, 'Starting…', async () => {
        await sendChecked({ type: 'start-sync', steps: { appointments: false, sales: true } });
        toast('Sync started, sales only.');
        await refresh();
    }));
$('btn-pause').addEventListener('click', () =>
    void withBusy($('btn-pause') as HTMLButtonElement, 'Pausing…', async () => {
        await sendChecked({ type: 'pause' });
        await refresh();
    }));
$('btn-resume').addEventListener('click', () =>
    void withBusy($('btn-resume') as HTMLButtonElement, 'Continuing…', async () => {
        await sendChecked({ type: 'resume' });
        await refresh();
    }));
$('btn-retry').addEventListener('click', () =>
    void withBusy($('btn-retry') as HTMLButtonElement, 'Trying again…', async () => {
        await sendChecked({ type: 'resume' });
        await refresh();
    }));
$('btn-retry-failed').addEventListener('click', () =>
    void withBusy($('btn-retry-failed') as HTMLButtonElement, 'Trying again…', async () => {
        await sendChecked({ type: 'retry-failed' });
        await refresh();
    }));
$('btn-save-settings').addEventListener('click', () => void saveSettings());
$('btn-clear-logs').addEventListener('click', () =>
    void sendChecked({ type: 'clear-logs' }).then(() => {
        toast('Log cleared.');
        return refreshLogs();
    }).catch(() => { /* ignore */ }));
$('btn-clear-data').addEventListener('click', () => {
    if (confirm('Delete the local copy of all appointments, sales, clients and company details? You can sync again afterwards.')) {
        void withBusy($('btn-clear-data') as HTMLButtonElement, 'Deleting…', async () => {
            await sendChecked({ type: 'clear-data' });
            toast('Local data deleted.');
            await refresh();
        });
    }
});

$('btn-check-new').addEventListener('click', () => {
    void withBusy($('btn-check-new') as HTMLButtonElement, 'Checking…', async () => {
        const state: StateSnapshot = await sendChecked({ type: 'get-state' });
        const today = todayISO();
        const apptTo = addDaysISO(today, 30);
        // The store may already reach past today+30 (legacy wide syncs, far-ahead
        // bookings): never send from > to.
        const fromAppt = minISO(state.dateRange.appointments.to ?? daysAgoISO(7), apptTo);
        const fromSale = minISO(state.dateRange.sales.to ?? daysAgoISO(7), today);
        await sendChecked({
            type: 'save-settings',
            settings: {
                appointmentFrom: fromAppt,
                appointmentTo: apptTo,
                saleFrom: fromSale,
                saleTo: today,
            },
        });
        await sendChecked({ type: 'start-sync', steps: { appointments: true, sales: true } });
        toast('Checking for new data…');
        await refresh();
    });
});

$('preset-90').addEventListener('click', () => setRanges(daysAgoISO(89), addDaysISO(todayISO(), 30), todayISO()));
$('preset-year').addEventListener('click', () => setRanges(daysAgoISO(365), addDaysISO(todayISO(), 30), todayISO()));
$('preset-all').addEventListener('click', () => setRanges('2017-01-01', addDaysISO(todayISO(), 30), todayISO()));

let exporting = false;
$('btn-download-excel').addEventListener('click', () => {
    if (exporting) return;
    exporting = true;
    const btn = $('btn-download-excel') as HTMLButtonElement;
    busyBtn(btn, 'Building your Excel…');
    $('export-status').textContent = 'Starting…';
    void downloadExcel(selection, (msg) => { $('export-status').textContent = msg; })
        .then(() => {
            $('export-status').textContent = '';
            toast('Your Excel file is downloading. 🥝');
        })
        .catch((e) => {
            $('export-status').textContent = '';
            toast(`Failed: ${e?.message ?? e}`, 'error');
        })
        .finally(() => {
            exporting = false;
            unbusyBtn(btn);
        });
});

$('btn-export-zip').addEventListener('click', () => {
    const btn = $('btn-export-zip') as HTMLButtonElement;
    busyBtn(btn, 'Building backup…');
    $('export-status').textContent = 'Starting backup…';
    void downloadZip((msg) => { $('export-status').textContent = msg; })
        .then(() => {
            $('export-status').textContent = '';
            toast('Backup ZIP downloaded.');
        })
        .catch((e) => {
            $('export-status').textContent = '';
            toast(`Failed: ${e?.message ?? e}`, 'error');
        })
        .finally(() => unbusyBtn(btn));
});

buildRawFileButtons();
void initDataNotice();
void initialSelection().then((sel) => { selection = sel; lastSheetSig = ''; void refresh(); });
void refresh();
void refreshLogs();
setInterval(refresh, 800);
setInterval(refreshLogs, 1500);