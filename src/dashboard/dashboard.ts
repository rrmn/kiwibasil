import type { LogEntry, StateSnapshot, SyncJob } from '../types.js';
import {
    EXCEL_SHEETS, RAW_FILES, WINDOWS_FILE,
    downloadSingleFile, downloadZip, downloadExcel, type ExportFileName,
} from '../lib/export.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const send = <T = any>(msg: any): Promise<T> => chrome.runtime.sendMessage(msg);
const show = (id: string): void => $(id).classList.remove('hidden');
const hide = (id: string): void => $(id).classList.add('hidden');
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const CIRCLE_BASE = 'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-base font-bold ';
const CIRCLE_OFF = 'bg-slate-100 text-slate-400';
const CIRCLE_ON = 'bg-brand-500 text-white';
const CIRCLE_DONE = 'bg-brand-100 text-brand-700';

function setCircle(id: string, state: 'off' | 'on' | 'done'): void {
    const el = $(id);
    el.className = CIRCLE_BASE + (state === 'done' ? CIRCLE_DONE : state === 'on' ? CIRCLE_ON : CIRCLE_OFF);
    el.textContent = state === 'done' ? '✓' : id === 'step1-circle' ? '1' : id === 'step2-circle' ? '2' : '3';
}

function fmtDate(iso: string | undefined): string {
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

// ---------------------------------------------------------------------------
// Overall progress (appointments ≈ 60%, sales-index 10%, sale details 30%)
// ---------------------------------------------------------------------------

function overallPercent(job: SyncJob): number {
    const both = job.steps.appointments && job.steps.sales;
    const staffN = Math.max(1, job.staffIds.length);
    const detN = Math.max(1, job.detailIds.length);
    if (job.status === 'done' || job.phase === 'done') return 100;
    switch (job.phase) {
        case 'staff': return 2;
        case 'appointments': {
            const p = (job.staffIndex / staffN) * 100;
            return both ? Math.round(2 + p * 0.58) : Math.round(2 + p * 0.98);
        }
        case 'sales-index': return both ? 62 : 10;
        case 'sales-details': {
            const p = (job.detailIndex / detN) * 100;
            return both ? Math.round(70 + p * 0.3) : Math.round(15 + p * 0.85);
        }
        default: return 0;
    }
}

// ---------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------

function renderConnect(state: StateSnapshot): void {
    const badge = $('session-badge');
    const connected = !!state.session && !state.session.expired;

    if (connected && state.session) {
        hide('connect-needed');
        show('connect-ok');
        $('connect-account').textContent = `Connected to MangoMint, account ${state.session.cid}`;
        $('connect-sub').textContent = 'You are logged in. Nothing else to do here.';
        badge.textContent = 'Connected';
        badge.className = 'pill bg-brand-100 text-brand-700';
        setCircle('step1-circle', 'done');
    } else {
        show('connect-needed');
        hide('connect-ok');
        $('connect-needed-text').textContent = state.session?.expired
            ? 'Your MangoMint login expired. Log in again, this page will detect it automatically.'
            : 'KiwiBasil uses your normal MangoMint login. No passwords, no API keys. Log in once and this page will detect it automatically.';
        $('connect-sub').textContent = 'Log in with your MangoMint account to continue.';
        badge.textContent = 'Not connected';
        badge.className = 'pill bg-red-100 text-red-700';
        setCircle('step1-circle', 'on');
    }
}

function renderSync(state: StateSnapshot): void {
    const job = state.job;
    const connected = !!state.session && !state.session.expired;

    const boxes = ['sync-idle', 'sync-running', 'sync-paused', 'sync-error', 'sync-done'];
    const showOnly = (id: string) => boxes.forEach((b) => (b === id ? show(b) : hide(b)));

    if (!connected) {
        showOnly('sync-idle');
        ($('btn-sync') as HTMLButtonElement).disabled = true;
        setCircle('step2-circle', 'off');
    } else if (!job) {
        showOnly('sync-idle');
        ($('btn-sync') as HTMLButtonElement).disabled = false;
        setCircle('step2-circle', state.counts.appointments + state.counts.sales > 0 ? 'done' : 'on');
    } else if (job.status === 'running') {
        showOnly('sync-running');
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
        }
        $('sync-title').textContent = title;
        $('sync-detail').textContent = detail;
        $('sync-eta').textContent = eta;
    } else if (job.status === 'paused') {
        showOnly('sync-paused');
        setCircle('step2-circle', 'on');
        $('sync-paused-detail').textContent = `${overallPercent(job)}% done. Continue whenever you are ready.`;
    } else if (job.status === 'error') {
        showOnly('sync-error');
        setCircle('step2-circle', 'on');
        if (job.authBlocked) {
            $('sync-error-msg').textContent = 'Your MangoMint login expired. Log in again, then press "Try again".';
            show('btn-login-again');
        } else {
            $('sync-error-msg').textContent = job.error ?? 'Unknown error.';
            hide('btn-login-again');
        }
    } else if (job.status === 'done') {
        showOnly('sync-done');
        setCircle('step2-circle', 'done');
        $('sync-done-msg').textContent =
            `${state.counts.appointments.toLocaleString()} appointments and ${state.counts.sales.toLocaleString()} sales are saved on this computer.`;
    }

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

// ---- sheet picker -----------------------------------------------------------

const SELECTION_KEY = 'mm-sheet-selection';
let lastSheetSig = '';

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
    const sig = JSON.stringify([state.counts.appointments, state.counts.sales, selection]);
    if (sig === lastSheetSig) return;
    lastSheetSig = sig;

    const list = $('sheet-list');
    list.innerHTML = '';
    for (const s of EXCEL_SHEETS) {
        const rowsSuffix =
            s.id === 'sales-report' ? `, ${state.counts.sales.toLocaleString()} rows`
                : s.id === 'appointments' ? `, ${state.counts.appointments.toLocaleString()} rows`
                    : '';
        const label = document.createElement('label');
        label.className =
            'flex cursor-pointer items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition-all hover:border-brand-400 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50/60';
        label.innerHTML =
            `<input type="checkbox" data-sheet="${s.id}" class="mt-0.5 h-5 w-5 accent-brand-500"${selection.includes(s.id) ? ' checked' : ''} />` +
            `<span class="min-w-0"><span class="block text-sm font-semibold text-slate-900">${esc(s.sheetName)}<span class="font-normal text-slate-400">${rowsSuffix}</span></span>` +
            `<span class="block text-xs text-slate-500">${esc(s.description)}</span></span>`;
        list.appendChild(label);
    }
    list.querySelectorAll('input[data-sheet]').forEach((c) =>
        c.addEventListener('change', () => {
            selection = currentSelection();
            lastSheetSig = '';
            void persistSelection();
        }),
    );
}

// ---- raw file buttons ---------------------------------------------------------

function buildRawFileButtons(): void {
    const container = $('export-buttons');
    const names: ExportFileName[] = [...RAW_FILES, WINDOWS_FILE];
    for (const name of names) {
        const btn = document.createElement('button');
        btn.className =
            'rounded-xl border border-slate-200 bg-white px-3 py-2 text-left font-mono text-[11px] text-slate-600 transition hover:border-brand-400 hover:text-brand-700';
        btn.textContent = name;
        btn.addEventListener('click', async () => {
            $('export-status').textContent = `Building ${name}…`;
            try {
                await downloadSingleFile(name);
                $('export-status').textContent = `${name} downloaded.`;
            } catch (e: any) {
                $('export-status').textContent = `Failed: ${e?.message ?? e}`;
            }
        });
        container.appendChild(btn);
    }
}

// ---- settings -----------------------------------------------------------------

let settingsLoaded = false;
function fillSettings(state: StateSnapshot): void {
    if (settingsLoaded) return;
    settingsLoaded = true;
    const s = state.settings;
    ($('set-appt-from') as HTMLInputElement).value = s.appointmentFrom;
    ($('set-sale-from') as HTMLInputElement).value = s.saleFrom;
    ($('set-locations') as HTMLInputElement).value = s.locationIds.join(', ');
    ($('set-forward-months') as HTMLInputElement).value = String(s.forwardMonths);
    ($('set-keep-windows') as HTMLInputElement).checked = s.keepWindowsLog;
}

async function saveSettings(): Promise<void> {
    const locationIds = ($('set-locations') as HTMLInputElement).value
        .split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0);
    const resp = await send({
        type: 'save-settings',
        settings: {
            appointmentFrom: ($('set-appt-from') as HTMLInputElement).value,
            saleFrom: ($('set-sale-from') as HTMLInputElement).value,
            locationIds,
            forwardMonths: Number(($('set-forward-months') as HTMLInputElement).value),
            keepWindowsLog: ($('set-keep-windows') as HTMLInputElement).checked,
        },
    });
    $('settings-saved').textContent = resp?.ok ? 'Saved.' : `Error: ${resp?.error ?? 'unknown'}`;
    setTimeout(() => { $('settings-saved').textContent = ''; }, 3000);
}

function setFromDates(iso: string): void {
    ($('set-appt-from') as HTMLInputElement).value = iso;
    ($('set-sale-from') as HTMLInputElement).value = iso;
}

function daysAgoISO(days: number): string {
    const d = new Date(Date.now() - days * 86400000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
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
    } catch (e: any) {
        $('export-status').textContent = `Export failed: ${e?.message ?? e}`;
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
    renderSheetList(state);
    fillSettings(state);

    const hasData = state.counts.appointments + state.counts.sales > 0;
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

$('btn-sync').addEventListener('click', () => void send({ type: 'start-sync', steps: { appointments: true, sales: true } }).then(refresh));
$('btn-sync-appts').addEventListener('click', () => void send({ type: 'start-sync', steps: { appointments: true, sales: false } }).then(refresh));
$('btn-sync-sales').addEventListener('click', () => void send({ type: 'start-sync', steps: { appointments: false, sales: true } }).then(refresh));
$('btn-pause').addEventListener('click', () => void send({ type: 'pause' }).then(refresh));
$('btn-resume').addEventListener('click', () => void send({ type: 'resume' }).then(refresh));
$('btn-retry').addEventListener('click', () => void send({ type: 'resume' }).then(refresh));
$('btn-retry-failed').addEventListener('click', () => void send({ type: 'retry-failed' }).then(refresh));
$('btn-save-settings').addEventListener('click', () => void saveSettings());
$('btn-clear-logs').addEventListener('click', () => void send({ type: 'clear-logs' }).then(refreshLogs));
$('btn-clear-data').addEventListener('click', () => {
    if (confirm('Delete the local copy of all appointments and sales? You can sync again afterwards.')) {
        void send({ type: 'clear-data' }).then(refresh);
    }
});

$('preset-90').addEventListener('click', () => setFromDates(daysAgoISO(89)));
$('preset-year').addEventListener('click', () => setFromDates(daysAgoISO(365)));
$('preset-all').addEventListener('click', () => setFromDates('2017-01-01'));

let exporting = false;
$('btn-download-excel').addEventListener('click', () => {
    if (exporting) return;
    exporting = true;
    ($('btn-download-excel') as HTMLButtonElement).disabled = true;
    $('export-status').textContent = 'Starting…';
    void downloadExcel(selection, (msg) => { $('export-status').textContent = msg; })
        .catch((e) => { $('export-status').textContent = `Failed: ${e?.message ?? e}`; })
        .finally(() => {
            exporting = false;
            ($('btn-download-excel') as HTMLButtonElement).disabled = false;
        });
});

$('btn-export-zip').addEventListener('click', () => {
    $('export-status').textContent = 'Starting backup…';
    void downloadZip((msg) => { $('export-status').textContent = msg; })
        .catch((e) => { $('export-status').textContent = `Failed: ${e?.message ?? e}`; });
});

buildRawFileButtons();
void initialSelection().then((sel) => { selection = sel; lastSheetSig = ''; void refresh(); });
void refresh();
void refreshLogs();
setInterval(refresh, 800);
setInterval(refreshLogs, 1500);