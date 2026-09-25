import { getSession, sessionExpiryDays } from '../lib/auth.js';
import { registerHeaderCapture } from '../lib/headers.js';
import {
    getSettings, saveSettings, getJob, getMeta, setMeta, count, getLearnedHeaders,
    clearAllData, getAppointmentDateRange, getSaleDateRange, getColumnPrefs, saveColumnPrefs,
    getStaff, setStaff, putClients, putAppointmentsMerged, putSale, normalizeAppointmentForStorage,
} from '../lib/db.js';
import { getLogs, clearLogs, log } from '../lib/log.js';
import { apiJson, hasMangomintTab } from '../lib/api.js';
import { todayLocalISO, addDaysISO, daysAgoISO, minISO, maxISO } from '../lib/dates.js';
import { parseBackupFiles } from '../lib/backup.js';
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

const MIN_DATE = '2017-01-01';

/** First-run defaults: last 90 days of history, 30 days ahead / today. */
async function applyDefaultSettings(): Promise<void> {
    const current = await getSettings();
    const legacy = current.appointmentTo === '2030-01-01' || current.saleTo === '2030-01-01';
    if ((await getMeta('defaultsApplied')) && !legacy) return;
    const today = todayLocalISO();
    await saveSettings({
        ...current,
        appointmentFrom: daysAgoISO(89),
        appointmentTo: addDaysISO(today, 30),
        saleFrom: daysAgoISO(89),
        saleTo: today,
        locationIds: current.locationIds?.length ? current.locationIds : [1],
        preferredWindowDays: 366,
        salesWindowDays: 30,
        keepWindowsLog: current.keepWindowsLog ?? false,
        transport: 'auto',
    });
    await setMeta('defaultsApplied', { at: today });
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
    return Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

async function getState(): Promise<StateSnapshot> {
    const [session, settings, job, apptCount, saleCount, clientCount, windowCount, learned, hasTab, apptRange, saleRange, columnPrefs, lastSync] =
        await Promise.all([
            getSession(),
            getSettings(),
            getJob(),
            count('appointments'),
            count('sales'),
            count('clients'),
            count('windows'),
            getLearnedHeaders(),
            hasMangomintTab(),
            getAppointmentDateRange(),
            getSaleDateRange(),
            getColumnPrefs(),
            getMeta('lastSync'),
        ]);
    return {
        ok: true,
        session: session
            ? { ...session, expiresInDays: sessionExpiryDays(session), expired: session.exp * 1000 < Date.now() }
            : null,
        settings,
        job: job ?? null,
        counts: { appointments: apptCount, sales: saleCount, clients: clientCount, windows: windowCount },
        learned: learned ?? null,
        runnerActive: jobs.isRunnerActive(),
        hasTab,
        dateRange: { appointments: apptRange, sales: saleRange },
        columnPrefs,
        lastSync: (lastSync as StateSnapshot['lastSync']) ?? null,
    };
}

function validateRange(from: string, to: string, label: string): void {
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRe.test(from) || !dateRe.test(to)) throw new Error(`${label}: dates must be YYYY-MM-DD.`);
    if (from < MIN_DATE) throw new Error(`${label}: cannot start before 2017 (MangoMint launched in 2017).`);
    if (from > to) throw new Error(`${label}: "from" must not be after "to".`);
}

function validateSettings(s: Partial<Settings>): Settings {
    if (s.appointmentFrom !== undefined || s.appointmentTo !== undefined) {
        validateRange(s.appointmentFrom ?? '', s.appointmentTo ?? '', 'Appointments');
    }
    if (s.saleFrom !== undefined || s.saleTo !== undefined) {
        validateRange(s.saleFrom ?? '', s.saleTo ?? '', 'Sales');
    }
    if (s.locationIds !== undefined && (!Array.isArray(s.locationIds) || s.locationIds.length === 0 || !s.locationIds.every((n) => Number.isInteger(n) && n > 0))) {
        throw new Error('Location IDs must be a comma-separated list of numbers, e.g. 1 or 1, 2.');
    }
    return { ...s } as Settings;
}

async function importBackup(filesPayload: Array<{ name: string; base64: string }>): Promise<any> {
    const files: File[] = filesPayload.map((f) => {
        const bin = atob(f.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new File([bytes], f.name);
    });
    const data = await parseBackupFiles(files);

    let staffImported = false;
    if (data.staff) {
        await setStaff(data.staff);
        staffImported = true;
    }

    const clientRecs = data.clients
        .filter((c) => c && c.id != null)
        .map((c) => ({ ...c, _id: String(c.id) }));
    await putClients(clientRecs);

    const apptRecs = data.appointments
        .map((a) => normalizeAppointmentForStorage(a))
        .filter((a): a is any => a != null);
    await putAppointmentsMerged(apptRecs);

    let salesImported = 0;
    for (const raw of data.sales) {
        const rec = raw && typeof raw === 'object' ? { ...raw } : null;
        if (!rec) continue;
        if (rec._id == null) {
            const saleId = rec.saleData?.sale?.id;
            if (saleId == null) continue;
            rec._id = String(saleId);
        }
        await putSale(rec);
        salesImported++;
    }

    const result = {
        files: data.fileNames.length,
        staff: staffImported,
        clients: clientRecs.length,
        appointments: apptRecs.length,
        sales: salesImported,
    };
    await log(
        'info',
        `Backup imported: ${result.appointments} appointments, ${result.sales} sales, ${result.clients} clients` +
        `${staffImported ? ', staff list' : ''}.`,
    );
    return { ok: true, ...result };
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
            const today = todayLocalISO();
            const tomorrow = addDaysISO(today, 1);
            const current = await getSettings();
            const merged = { ...current, ...validateSettings(msg.settings ?? {}) };
            merged.appointmentFrom = minISO(maxISO(merged.appointmentFrom, MIN_DATE), tomorrow);
            merged.appointmentTo = minISO(maxISO(merged.appointmentTo, MIN_DATE), tomorrow);
            merged.saleFrom = minISO(maxISO(merged.saleFrom, MIN_DATE), today);
            merged.saleTo = minISO(maxISO(merged.saleTo, MIN_DATE), today);
            if (merged.appointmentFrom > merged.appointmentTo) throw new Error('Appointments: "from" must not be after "to".');
            if (merged.saleFrom > merged.saleTo) throw new Error('Sales: "from" must not be after "to".');
            await saveSettings(merged);
            return { ok: true, settings: merged };
        }

        case 'save-column-prefs': {
            const prefs = msg.columnPrefs;
            if (!prefs || typeof prefs !== 'object') throw new Error('columnPrefs must be an object.');
            for (const [k, v] of Object.entries(prefs)) {
                if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) {
                    throw new Error(`columnPrefs["${k}"] must be a list of column names.`);
                }
            }
            await saveColumnPrefs(prefs as Record<string, string[]>);
            return { ok: true };
        }

        case 'import-backup': {
            const files = msg.files;
            if (!Array.isArray(files) || files.length === 0) throw new Error('No files provided.');
            return importBackup(files);
        }

        case 'start-sync':
            await applyDefaultSettings();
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
            await log('info', 'Stored data cleared.');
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

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // Relays between the job engine and any open dashboard.
    if (msg?.type === 'auto-export' || msg?.type === 'kick') {
        try { sendResponse({ ok: true }); } catch { /* ignore */ }
        return false;
    }
    handleMessage(msg)
        .then((resp) => {
            try { sendResponse(resp); } catch { /* port closed */ }
        })
        .catch((e) => {
            try { sendResponse({ ok: false, error: String(e?.message ?? e) }); } catch { /* port closed */ }
        });
    return true; // async response
});