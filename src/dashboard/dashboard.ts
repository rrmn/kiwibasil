import type { LogEntry, StateSnapshot, SyncJob } from '../types.js';
import {
    EXCEL_SHEETS, RAW_FILES, WINDOWS_FILE,
    downloadSingleFile, downloadZip, downloadExcel, getSheetColumns, type ExportFileName,
} from '../lib/export.js';
import { friendlyHeader } from '../lib/sheets.js';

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
        } else if (job.phase === 'clients') {
            title = 'Saving your client list…';
            detail = job.clientsTotal > 0 ? `${job.stats.clientsFetched} of ${job.clientsTotal}` : '';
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

        // Honest coverage statement: compare stored ranges against today.
        const today = todayISO();
        const ar = state.dateRange.appointments;
        const sr = state.dateRange.sales;
        const apptsCurrent = !job.steps.appointments || (ar.to != null && ar.to >= today);
        const salesCurrent = !job.steps.sales || (sr.to != null && sr.to >= today);
        const lastSyncAt = state.lastSync?.at ? new Date(state.lastSync.at).toLocaleString() : null;

        const box = $('sync-done-box');
        if (apptsCurrent && salesCurrent) {
            box.className = 'flex items-start gap-3 rounded-2xl border border-brand-200 bg-brand-50/70 p-4';
            $('sync-done-title').textContent = 'Up to date';
            $('sync-done-msg').textContent =
                `${state.counts.appointments.toLocaleString()} appointments, ${state.counts.sales.toLocaleString()} sales and ` +
                `${state.counts.clients.toLocaleString()} clients are saved on this computer` +
                (lastSyncAt ? `, checked ${lastSyncAt}` : '') + '.';
            hide('btn-check-new');
        } else {
            box.className = 'flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4';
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
            'grid cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition-all hover:border-brand-400 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50/60';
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
            `<span class="min-w-0 flex-1"><span class="block truncate text-xs font-medium text-slate-800">${esc(friendlyHeader(name))}</span>` +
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
        $('export-status').textContent = `Failed: ${e?.message ?? e}`;
        return;
    }
    const saved = columnPrefs[sheetId];
    editorCols = saved && saved.length > 0 ? saved.filter((c) => editorAll.includes(c)) : [...editorAll];
    if (editorCols.length === 0) editorCols = [...editorAll];
    renderEditor();
    const modal = $('col-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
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
            alert('Select at least one column.');
            return;
        }
        const isDefault = editorCols.length === editorAll.length && editorCols.every((c, i) => c === editorAll[i]);
        const prefs = { ...columnPrefs };
        if (isDefault) delete prefs[editorSheetId];
        else prefs[editorSheetId] = [...editorCols];
        const resp = await send({ type: 'save-column-prefs', columnPrefs: prefs });
        if (!resp?.ok) {
            alert(resp?.error ?? 'Could not save.');
            return;
        }
        columnPrefs = prefs;
        lastSheetSig = '';
        closeColumnEditor();
        $('export-status').textContent = 'Column layout saved.';
        setTimeout(() => { $('export-status').textContent = ''; }, 2500);
    })();
});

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
        const resp = await send({ type: 'import-backup', files: payload });
        if (!resp?.ok) throw new Error(resp?.error ?? 'Import failed.');
        const bits: string[] = [];
        if (resp.appointments) bits.push(`${resp.appointments.toLocaleString()} appointments`);
        if (resp.sales) bits.push(`${resp.sales.toLocaleString()} sales`);
        if (resp.clients) bits.push(`${resp.clients.toLocaleString()} clients`);
        if (resp.staff) bits.push('staff list');
        $('import-status').textContent = bits.length > 0 ? `Imported ${bits.join(', ')}.` : 'Nothing importable found in those files.';
        void refresh();
    } catch (e: any) {
        $('import-status').textContent = `Import failed: ${e?.message ?? e}`;
    }
});

// ---- settings -----------------------------------------------------------------

let settingsLoaded = false;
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
    // Location names hint (recomputed as data grows).
    void import('../lib/export.js').then(async ({ }) => {
        try {
            const { getAllAppointments } = await import('../lib/db.js');
            const appts = await getAllAppointments();
            const names = new Map<string, string | null>();
            for (const a of appts) {
                if (a?.locationId == null) continue;
                const key = String(a.locationId);
                if (!names.has(key)) names.set(key, a.locationName ?? a.location?.name ?? null);
                else if (names.get(key) == null) names.set(key, a.locationName ?? a.location?.name ?? null);
            }
            const hint = $('location-names-hint');
            if (names.size > 0) {
                hint.textContent = 'Your locations: ' +
                    [...names.entries()].sort((x, y) => Number(x[0]) - Number(y[0])).map(([id, n]) => `${id}${n ? ` = "${n}"` : ''}`).join(', ');
            } else {
                hint.textContent = 'Location names appear here after the first sync.';
            }
        } catch { /* non-critical */ }
    });
}

async function saveSettings(): Promise<void> {
    const locationIds = ($('set-locations') as HTMLInputElement).value
        .split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0);
    const resp = await send({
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
    $('settings-saved').textContent = resp?.ok ? 'Saved.' : `Error: ${resp?.error ?? 'unknown'}`;
    setTimeout(() => { $('settings-saved').textContent = ''; }, 3000);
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
    columnPrefs = state.columnPrefs ?? {};
    renderSheetList(state);
    fillSettings(state);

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

$('btn-check-new').addEventListener('click', () => {
    void (async () => {
        const state: StateSnapshot = await send({ type: 'get-state' });
        const today = todayISO();
        const fromAppt = state.dateRange.appointments.to ?? daysAgoISO(7);
        const fromSale = state.dateRange.sales.to ?? daysAgoISO(7);
        await send({
            type: 'save-settings',
            settings: {
                appointmentFrom: fromAppt,
                appointmentTo: addDaysISO(today, 30),
                saleFrom: fromSale,
                saleTo: today,
            },
        });
        await send({ type: 'start-sync', steps: { appointments: true, sales: true } });
        void refresh();
    })();
});

$('preset-90').addEventListener('click', () => setRanges(daysAgoISO(89), addDaysISO(todayISO(), 30), todayISO()));
$('preset-year').addEventListener('click', () => setRanges(daysAgoISO(365), addDaysISO(todayISO(), 30), todayISO()));
$('preset-all').addEventListener('click', () => setRanges('2017-01-01', addDaysISO(todayISO(), 30), todayISO()));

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