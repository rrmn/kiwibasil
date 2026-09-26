import type { StateSnapshot, SyncJob } from '../types.js';
import { EXCEL_SHEETS, downloadExcel } from '../lib/export.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const send = <T = any>(msg: any): Promise<T> => chrome.runtime.sendMessage(msg);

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

function fmtDate(iso: string | null): string {
    if (!iso) return '—';
    const d = new Date(iso + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

async function refresh(): Promise<void> {
    let state: StateSnapshot;
    try {
        state = await send({ type: 'get-state' });
    } catch {
        return;
    }
    if (!state?.ok) return;

    const dot = $('popup-dot');
    const connected = !!state.session && !state.session.expired;
    const companyName = state.company?.companyName ?? null;
    if (!connected) {
        dot.className = 'h-2.5 w-2.5 rounded-full bg-red-400';
        dot.title = 'Not logged in';
        $('popup-status').textContent = 'Not logged in, open app.mangomint.com';
    } else {
        dot.className = 'h-2.5 w-2.5 rounded-full bg-brand-500';
        dot.title = companyName ?? `Account ${state.session!.cid}`;
        const appts = state.dateRange.appointments;
        const sales = state.dateRange.sales;
        const lines: string[] = [];
        if (companyName) lines.push(companyName);
        if (appts.to) lines.push(`${fmtDate(appts.from)} → ${fmtDate(appts.to)} · ${state.counts.appointments.toLocaleString()} appointments`);
        if (sales.to) lines.push(`${fmtDate(sales.from)} → ${fmtDate(sales.to)} · ${state.counts.sales.toLocaleString()} sales`);
        if (state.counts.clients > 0) lines.push(`${state.counts.clients.toLocaleString()} clients`);
        $('popup-status').textContent = lines.length > 0
            ? lines.join('\n')
            : `${companyName ?? `Account ${state.session!.cid}`}, nothing synced yet`;
        $('popup-status').style.whiteSpace = 'pre-line';
    }

    const job = state.job;
    const wrap = $('popup-progress-wrap');
    const bar = $('popup-bar') as HTMLElement;
    const jobEl = $('popup-job');

    if (job && job.status !== 'done') {
        wrap.classList.remove('hidden');
        bar.style.width = `${overallPercent(job)}%`;
        let text = 'Working…';
        if (job.phase === 'appointments') text = `Appointments, person ${Math.min(job.staffIndex + 1, job.staffIds.length)} of ${job.staffIds.length}`;
        else if (job.phase === 'sales-index') text = `Finding sales, ${job.saleIds.length} found`;
        else if (job.phase === 'sales-details') text = `Sale details, ${job.detailIndex} of ${job.detailIds.length}`;
        else if (job.phase === 'clients') text = job.clientsTotal > 0 ? `Clients, ${job.stats.clientsFetched} of ${job.clientsTotal}` : 'Saving client list…';
        else if (job.phase === 'staff') text = 'Reading team list…';
        if (job.status === 'paused') text = `Paused, ${text.toLowerCase()}`;
        if (job.status === 'error') text = job.authBlocked ? 'Login expired, log in again, then continue' : (job.error ?? 'Error');
        jobEl.textContent = text;
    } else {
        wrap.classList.add('hidden');
    }

    const running = job?.status === 'running';
    const resumable = job?.status === 'paused' || job?.status === 'error';
    const pauseBtn = $('btn-pause-resume');
    pauseBtn.classList.toggle('hidden', !running && !resumable);
    pauseBtn.textContent = running ? 'Pause' : 'Continue';
    ($('btn-sync') as HTMLButtonElement).disabled = !connected || running;
}

$('btn-sync').addEventListener('click', () =>
    void send({ type: 'start-sync', steps: { appointments: true, sales: true } }).then(refresh));
$('btn-pause-resume').addEventListener('click', () => {
    const label = $('btn-pause-resume').textContent;
    void send({ type: label === 'Pause' ? 'pause' : 'resume' }).then(refresh);
});
$('btn-open-dash').addEventListener('click', () =>
    void chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/dashboard.html') }));

$('btn-download').addEventListener('click', () => {
    $('popup-msg').textContent = 'Building Excel…';
    void (async () => {
        const saved = (await chrome.storage.local.get('mm-sheet-selection'))['mm-sheet-selection'];
        const ids: string[] = Array.isArray(saved) && saved.length > 0
            ? saved
            : EXCEL_SHEETS.filter((s) => s.defaultSelected).map((s) => s.id);
        await downloadExcel(ids, (m) => { $('popup-msg').textContent = m; });
    })().catch((e) => { $('popup-msg').textContent = `Failed: ${e?.message ?? e}`; });
});

void refresh();
setInterval(refresh, 1000);