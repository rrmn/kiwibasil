import type { LogEntry, StateSnapshot } from '../types.js';
import { EXPORT_FILES, WINDOWS_FILE, downloadSingleFile, downloadZip, type ExportFileName } from '../lib/export.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

function send<T = any>(msg: any): Promise<T> {
    return chrome.runtime.sendMessage(msg);
}

// ---- export buttons ----------------------------------------------------------

function buildExportButtons(): void {
    const container = $('export-buttons');
    const names: ExportFileName[] = [...EXPORT_FILES, WINDOWS_FILE];
    for (const name of names) {
        const btn = document.createElement('button');
        btn.className = 'btn';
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

// ---- rendering ---------------------------------------------------------------

function renderSession(state: StateSnapshot): void {
    const badge = $('session-badge');
    const authWarning = $('auth-warning');
    if (!state.session) {
        badge.textContent = 'Not logged in';
        badge.className = 'badge badge-err';
        authWarning.classList.remove('hidden');
        return;
    }
    authWarning.classList.add('hidden');
    const s = state.session;
    if (s.expired) {
        badge.textContent = `Session expired — account ${s.cid}`;
        badge.className = 'badge badge-err';
        authWarning.classList.remove('hidden');
    } else if (s.expiresInDays <= 7) {
        badge.textContent = `Account ${s.cid} · user ${s.uid} · expires in ${s.expiresInDays}d`;
        badge.className = 'badge badge-warn';
    } else {
        badge.textContent = `Account ${s.cid} · user ${s.uid} · session ${s.expiresInDays}d left`;
        badge.className = 'badge badge-ok';
    }
}

const PHASE_LABELS: Record<string, string> = {
    staff: 'Loading staff list…',
    appointments: 'Fetching appointments',
    'sales-index': 'Discovering sales',
    'sales-details': 'Fetching sale details',
    done: 'Done',
};

function renderJob(state: StateSnapshot): void {
    const job = state.job;
    const panel = $('job-panel');
    const noJob = $('no-job');

    $('btn-pause').classList.toggle('hidden', job?.status !== 'running');
    $('btn-resume').classList.toggle('hidden', !(job?.status === 'paused' || job?.status === 'error'));

    if (!job) {
        panel.classList.add('hidden');
        noJob.classList.remove('hidden');
        return;
    }
    panel.classList.remove('hidden');
    noJob.classList.add('hidden');

    $('job-phase').textContent = PHASE_LABELS[job.phase] ?? job.phase;
    const statusEl = $('job-status');
    statusEl.textContent = job.status;
    statusEl.className =
        'badge ' + (job.status === 'running' ? '' : job.status === 'done' ? 'badge-ok' : job.status === 'error' ? 'badge-err' : 'badge-muted');

    let pct = 0;
    let detail = '';
    if (job.phase === 'appointments' && job.staffIds.length > 0) {
        pct = Math.round((job.staffIndex / job.staffIds.length) * 100);
        detail = `Staff ${job.staffIndex + (job.status === 'done' ? 0 : 1)}/${job.staffIds.length}` +
            (job.currentStaffName ? ` · ${job.currentStaffName}` : '') +
            (job.currentWindowLabel ? ` · ${job.currentWindowLabel}` : '');
    } else if (job.phase === 'sales-index') {
        detail = `Window ${job.currentWindowLabel ?? ''} · ${job.saleIds.length} sale IDs collected`;
    } else if (job.phase === 'sales-details' && job.detailIds.length > 0) {
        pct = Math.round((job.detailIndex / job.detailIds.length) * 100);
        detail = job.currentWindowLabel ?? `${job.detailIndex}/${job.detailIds.length}`;
    } else if (job.status === 'done') {
        pct = 100;
        detail = 'Sync complete.';
    }

    ($('progress-bar') as HTMLElement).style.width = `${pct}%`;
    $('job-detail').textContent = detail;
    $('job-stats').textContent =
        `Windows fetched: ${job.stats.windows} · Appointment objects: ${job.stats.appointmentObjects} · ` +
        `Sales fetched: ${job.stats.salesFetched}`;

    const errEl = $('job-error');
    if (job.error) {
        errEl.textContent = job.error;
        errEl.classList.remove('hidden');
    } else {
        errEl.classList.add('hidden');
    }

    // Failures
    const failedWindows = job.failedWindows ?? [];
    const failedSales = job.failedSaleIds ?? [];
    $('failures-card').classList.toggle('hidden', failedWindows.length === 0 && failedSales.length === 0);
    $('failed-windows-wrap').classList.toggle('hidden', failedWindows.length === 0);
    $('failed-windows-list').textContent = failedWindows.join('\n');
    $('failed-sales-wrap').classList.toggle('hidden', failedSales.length === 0);
    $('failed-sales-list').textContent = failedSales.join('\n');
}

function renderCounts(state: StateSnapshot): void {
    $('counts-line').textContent =
        `Stored: ${state.counts.appointments} appointments · ${state.counts.sales} sales` +
        (state.counts.windows > 0 ? ` · ${state.counts.windows} raw windows` : '');
    const l = state.learned;
    $('learned-info').textContent = l?.capturedAt
        ? `Live API headers captured ${new Date(l.capturedAt).toLocaleString()} (app version ${l.appVersion ?? 'n/a'}).`
        : 'No live API headers captured yet — browse the MangoMint app once so the extension can learn them.';
}

function renderLogs(logs: LogEntry[]): void {
    const view = $('log-view');
    view.innerHTML = logs
        .map((l) => {
            const time = l.ts.replace('T', ' ').slice(0, 19);
            const cls = l.level === 'error' ? 'error' : l.level === 'warn' ? 'warn' : '';
            const esc = l.msg.replace(/&/g, '&amp;').replace(/</g, '&lt;');
            return `<span class="${cls}">[${time}] ${esc}</span>`;
        })
        .join('\n');
    view.scrollTop = view.scrollHeight;
}

// ---- settings ----------------------------------------------------------------

let settingsLoaded = false;
function fillSettings(state: StateSnapshot): void {
    if (settingsLoaded) return;
    settingsLoaded = true;
    const s = state.settings;
    ($('set-appt-from') as HTMLInputElement).value = s.appointmentFrom;
    ($('set-sale-from') as HTMLInputElement).value = s.saleFrom;
    ($('set-locations') as HTMLInputElement).value = s.locationIds.join(', ');
    ($('set-forward-months') as HTMLInputElement).value = String(s.forwardMonths);
    ($('set-window-days') as HTMLInputElement).value = String(s.preferredWindowDays);
    ($('set-sales-window-days') as HTMLInputElement).value = String(s.salesWindowDays);
    ($('set-keep-windows') as HTMLInputElement).checked = s.keepWindowsLog;
    ($('set-transport') as HTMLSelectElement).value = s.transport;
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
            preferredWindowDays: Number(($('set-window-days') as HTMLInputElement).value),
            salesWindowDays: Number(($('set-sales-window-days') as HTMLInputElement).value),
            keepWindowsLog: ($('set-keep-windows') as HTMLInputElement).checked,
            transport: ($('set-transport') as HTMLSelectElement).value,
        },
    });
    $('settings-saved').textContent = resp?.ok ? 'Saved.' : `Error: ${resp?.error ?? 'unknown'}`;
    setTimeout(() => { $('settings-saved').textContent = ''; }, 3000);
}

// ---- polling -----------------------------------------------------------------

async function refresh(): Promise<void> {
    let state: StateSnapshot;
    try {
        state = await send({ type: 'get-state' });
    } catch {
        return;
    }
    if (!state?.ok) return;
    renderSession(state);
    renderJob(state);
    renderCounts(state);
    fillSettings(state);
    $('tab-warning').classList.toggle('hidden', state.hasTab);
    $('btn-sync-all').toggleAttribute('disabled', !state.session || state.job?.status === 'running');
    $('btn-sync-appts').toggleAttribute('disabled', !state.session || state.job?.status === 'running');
    $('btn-sync-sales').toggleAttribute('disabled', !state.session || state.job?.status === 'running');
}

async function refreshLogs(): Promise<void> {
    try {
        const resp = await send({ type: 'get-logs' });
        if (resp?.ok) renderLogs(resp.logs);
    } catch { /* ignore */ }
}

// ---- wiring ------------------------------------------------------------------

function startSyncFromCheckboxes(): void {
    const appointments = ($('chk-appointments') as HTMLInputElement).checked;
    const sales = ($('chk-sales') as HTMLInputElement).checked;
    if (!appointments && !sales) return;
    void send({ type: 'start-sync', steps: { appointments, sales } }).then(refresh);
}

$('btn-sync-all').addEventListener('click', startSyncFromCheckboxes);
$('btn-sync-appts').addEventListener('click', () => void send({ type: 'start-sync', steps: { appointments: true, sales: false } }).then(refresh));
$('btn-sync-sales').addEventListener('click', () => void send({ type: 'start-sync', steps: { appointments: false, sales: true } }).then(refresh));
$('btn-pause').addEventListener('click', () => void send({ type: 'pause' }).then(refresh));
$('btn-resume').addEventListener('click', () => void send({ type: 'resume' }).then(refresh));
$('btn-retry-failed').addEventListener('click', () => void send({ type: 'retry-failed' }).then(refresh));
$('btn-save-settings').addEventListener('click', () => void saveSettings());
$('btn-clear-logs').addEventListener('click', () => void send({ type: 'clear-logs' }).then(refreshLogs));
$('btn-clear-data').addEventListener('click', () => {
    if (confirm('Delete ALL stored appointments, sales and staff data? This cannot be undone.')) {
        void send({ type: 'clear-data' }).then(refresh);
    }
});
$('btn-export-zip').addEventListener('click', () => {
    $('export-status').textContent = 'Starting export…';
    void downloadZip((msg) => { $('export-status').textContent = msg; });
});

buildExportButtons();
void refresh();
void refreshLogs();
setInterval(refresh, 800);
setInterval(refreshLogs, 1500);