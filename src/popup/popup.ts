import type { StateSnapshot } from '../types.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const send = <T = any>(msg: any): Promise<T> => chrome.runtime.sendMessage(msg);

async function refresh(): Promise<void> {
    let state: StateSnapshot;
    try {
        state = await send({ type: 'get-state' });
    } catch {
        return;
    }
    if (!state?.ok) return;

    const dot = $('session-dot');
    if (!state.session) {
        dot.className = 'dot dot-err';
        dot.title = 'Not logged in';
        $('popup-status').textContent = 'Not logged in — open app.mangomint.com';
    } else {
        dot.className = state.session.expired ? 'dot dot-err' : 'dot dot-ok';
        dot.title = `Account ${state.session.cid}`;
        $('popup-status').textContent = `Account ${state.session.cid} · user ${state.session.uid}`;
    }

    $('popup-counts').textContent =
        `${state.counts.appointments} appointments · ${state.counts.sales} sales`;

    const job = state.job;
    const jobEl = $('popup-job');
    const bar = $('popup-progress') as HTMLElement;
    let pct = 0;
    let text = 'Idle';
    if (job) {
        if (job.phase === 'appointments' && job.staffIds.length > 0) {
            pct = Math.round((job.staffIndex / job.staffIds.length) * 100);
            text = `Appointments: staff ${job.staffIndex}/${job.staffIds.length}`;
        } else if (job.phase === 'sales-index') {
            text = `Sales index: ${job.saleIds.length} IDs found`;
        } else if (job.phase === 'sales-details' && job.detailIds.length > 0) {
            pct = Math.round((job.detailIndex / job.detailIds.length) * 100);
            text = `Sale details: ${job.detailIndex}/${job.detailIds.length}`;
        } else if (job.status === 'done') {
            pct = 100;
            text = 'Done';
        }
        if (job.status === 'error') text = `Error: ${job.error ?? ''}`;
        if (job.status === 'paused') text = `Paused — ${text}`;
    }
    bar.style.width = `${pct}%`;
    jobEl.textContent = text;

    const running = job?.status === 'running';
    const pausable = running;
    const resumable = job?.status === 'paused' || job?.status === 'error';
    const pauseBtn = $('btn-pause-resume');
    pauseBtn.classList.toggle('hidden', !pausable && !resumable);
    pauseBtn.textContent = pausable ? 'Pause' : 'Resume';
    ($('btn-sync') as HTMLButtonElement).disabled = !state.session || running;
}

$('btn-sync').addEventListener('click', () =>
    void send({ type: 'start-sync', steps: { appointments: true, sales: true } }).then(refresh));
$('btn-pause-resume').addEventListener('click', () => {
    const label = $('btn-pause-resume').textContent;
    void send({ type: label === 'Pause' ? 'pause' : 'resume' }).then(refresh);
});
$('btn-open-dash').addEventListener('click', () =>
    void chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/dashboard.html') }));

void refresh();
setInterval(refresh, 1000);