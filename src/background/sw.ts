import { getSession, sessionExpiryDays } from '../lib/auth.js';
import { registerHeaderCapture } from '../lib/headers.js';
import { getSettings, saveSettings, getJob, count, getLearnedHeaders, clearAllData } from '../lib/db.js';
import { getLogs, clearLogs, log } from '../lib/log.js';
import { apiJson, hasMangomintTab } from '../lib/api.js';
import * as jobs from './jobs.js';
import type { Settings, StateSnapshot } from '../types.js';

registerHeaderCapture();

const WATCHDOG = 'mm-watchdog';
chrome.alarms.create(WATCHDOG, { periodInMinutes: 1 });

/** Fire-and-forget resume, but never an uncaught rejection. */
const resumeSafely = (): void => {
    void jobs.maybeRun().catch((e) => {
        void log('error', `Background resume failed: ${String((e as Error)?.message ?? e)}`);
    });
};

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === WATCHDOG) resumeSafely();
});
chrome.runtime.onStartup.addListener(resumeSafely);
chrome.runtime.onInstalled.addListener(resumeSafely);
// If the SW was killed mid-job, resume immediately on next wake.
resumeSafely();

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
    return Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

async function getState(): Promise<StateSnapshot> {
    const [session, settings, job, apptCount, saleCount, windowCount, learned, hasTab] = await Promise.all([
        getSession(),
        getSettings(),
        getJob(),
        count('appointments'),
        count('sales'),
        count('windows'),
        getLearnedHeaders(),
        hasMangomintTab(),
    ]);
    return {
        ok: true,
        session: session
            ? { ...session, expiresInDays: sessionExpiryDays(session), expired: session.exp * 1000 < Date.now() }
            : null,
        settings,
        job: job ?? null,
        counts: { appointments: apptCount, sales: saleCount, windows: windowCount },
        learned: learned ?? null,
        runnerActive: jobs.isRunnerActive(),
        hasTab,
    };
}

function validateSettings(s: Partial<Settings>): Settings {
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    if (s.appointmentFrom !== undefined && !dateRe.test(s.appointmentFrom)) throw new Error('appointmentFrom must be YYYY-MM-DD');
    if (s.saleFrom !== undefined && !dateRe.test(s.saleFrom)) throw new Error('saleFrom must be YYYY-MM-DD');
    if (s.forwardMonths !== undefined && (!Number.isInteger(s.forwardMonths) || s.forwardMonths < 0 || s.forwardMonths > 24)) {
        throw new Error('forwardMonths must be an integer 0..24');
    }
    if (s.preferredWindowDays !== undefined && (!Number.isInteger(s.preferredWindowDays) || s.preferredWindowDays < 1 || s.preferredWindowDays > 366)) {
        throw new Error('preferredWindowDays must be an integer 1..366');
    }
    if (s.salesWindowDays !== undefined && (!Number.isInteger(s.salesWindowDays) || s.salesWindowDays < 1 || s.salesWindowDays > 62)) {
        throw new Error('salesWindowDays must be an integer 1..62');
    }
    if (s.locationIds !== undefined && (!Array.isArray(s.locationIds) || s.locationIds.length === 0 || !s.locationIds.every((n) => Number.isInteger(n) && n > 0))) {
        throw new Error('locationIds must be a non-empty list of positive integers');
    }
    if (s.transport !== undefined && !['auto', 'tab', 'sw'].includes(s.transport)) throw new Error('invalid transport');
    return { ...s } as Settings;
}

async function handleMessage(msg: any): Promise<any> {
    switch (msg?.type) {
        case 'get-state':
            // Never let a stuck database leave the dashboard hanging on "Checking…".
            return withTimeout(
                getState(),
                10000,
                {
                    ok: false,
                    error:
                        'The local database is not responding. Close other KiwiBasil tabs/windows, reload the extension at chrome://extensions, then refresh this page.',
                } as unknown as StateSnapshot,
            );

        case 'get-logs':
            return { ok: true, logs: await getLogs() };

        case 'clear-logs':
            await clearLogs();
            return { ok: true };

        case 'save-settings': {
            const current = await getSettings();
            const merged = { ...current, ...validateSettings(msg.settings ?? {}) };
            await saveSettings(merged);
            await log('info', 'Settings saved.');
            return { ok: true, settings: merged };
        }

        case 'start-sync':
            await jobs.startSync({ appointments: !!msg.steps?.appointments, sales: !!msg.steps?.sales });
            return { ok: true };

        case 'pause':
            await jobs.pauseJob();
            return { ok: true };

        case 'resume':
            await jobs.resumeJob();
            return { ok: true };

        case 'retry-failed':
            await jobs.retryFailedSales();
            return { ok: true };

        case 'clear-data':
            await clearAllData();
            await log('info', 'All stored data cleared.');
            return { ok: true };

        case 'test-connection': {
            const session = await getSession();
            if (!session) return { ok: false, error: 'Not logged in.' };
            const resp = await apiJson('https://app.mangomint.com/api/v1/company-settings/staff', 'POST', { includeProducts: true }, session);
            const active = (resp.staffIdList ?? []).length;
            const archived = new Set(
                Object.values(resp.listMetadata?.archivedStaffIdsByLocationId ?? {}).flat() as any[],
            ).size;
            return { ok: true, active, archived };
        }

        default:
            return { ok: false, error: `Unknown message type: ${msg?.type}` };
    }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    handleMessage(msg)
        .then((resp) => {
            try { sendResponse(resp); } catch { /* port closed */ }
        })
        .catch((e) => {
            try { sendResponse({ ok: false, error: String(e?.message ?? e) }); } catch { /* port closed */ }
        });
    return true; // async response
});