import type { SessionInfo, SyncJob } from '../types.js';
import { apiJson, AuthError } from '../lib/api.js';
import { getSession } from '../lib/auth.js';
import {
    getSettings, getStaff, setStaff, getJob, saveJob, setMeta,
    putAppointmentsMerged, putSale, putClients, addWindowLog,
} from '../lib/db.js';
import { log } from '../lib/log.js';
import { dateToEpoch, epochToDate, addDaysISO } from '../lib/dates.js';
import { refreshCompanyInfo, probeGiftCards } from '../lib/company.js';

const API_APPOINTMENTS = 'https://app.mangomint.com/api/v1/appointments';
const API_STAFF = 'https://app.mangomint.com/api/v1/company-settings/staff';
const API_SALES_LIST = 'https://app.mangomint.com/api/v2/sales';
const API_SALE_DETAIL = 'https://app.mangomint.com/api/v1.1/sales';
const API_CLIENTS = 'https://app.mangomint.com/api/v1/clients';

let runnerActive = false;
let cancelRequested = false;

export function isRunnerActive(): boolean {
    return runnerActive;
}

function newJob(steps: { appointments: boolean; sales: boolean }, s: { appointmentFrom: string; appointmentTo: string; saleFrom: string; saleTo: string; preferredWindowDays: number }): SyncJob {
    return {
        id: crypto.randomUUID(),
        status: 'running',
        startedAt: new Date().toISOString(),
        steps,
        phase: steps.appointments ? 'staff' : 'sales-index',
        appointmentFrom: s.appointmentFrom,
        appointmentTo: s.appointmentTo,
        saleFrom: s.saleFrom,
        saleTo: s.saleTo,
        staffIds: [],
        staffIndex: 0,
        cursorEpoch: dateToEpoch(addDaysISO(s.appointmentTo, 1)),
        preferredDays: s.preferredWindowDays,
        indexCursorEpoch: dateToEpoch(addDaysISO(s.saleTo, 1)),
        indexPage: 1,
        saleIds: [],
        detailIds: [],
        detailIndex: 0,
        clientsPage: 1,
        clientsTotal: 0,
        failedSaleIds: [],
        failedWindows: [],
        stats: { windows: 0, appointmentObjects: 0, salesFetched: 0, clientsFetched: 0 },
        startedAtEpoch: Date.now(),
    };
}

export async function startSync(steps: { appointments: boolean; sales: boolean }): Promise<void> {
    const existing = await getJob();
    if (existing?.status === 'running') throw new Error('A sync is already running.');
    const settings = await getSettings();
    const session = await getSession();
    if (!session) throw new Error('Not logged in. Open app.mangomint.com and sign in first.');
    const job = newJob(steps, settings);
    await saveJob(job);
    const parts: string[] = [];
    if (steps.appointments) parts.push(`appointments ${job.appointmentFrom} to ${job.appointmentTo}`);
    if (steps.sales) parts.push(`sales ${job.saleFrom} to ${job.saleTo}`);
    parts.push('clients');
    await log('info', `Started: collecting ${parts.join(' and ')}.`);
    await kick();
}

export async function pauseJob(): Promise<void> {
    cancelRequested = true;
    const job = await getJob();
    if (job?.status === 'running') {
        job.status = 'paused';
        await saveJob(job);
        await log('info', 'Paused.');
    }
}

export async function resumeJob(): Promise<void> {
    const job = await getJob();
    if (job && (job.status === 'paused' || job.status === 'error')) {
        job.status = 'running';
        job.error = undefined;
        job.authBlocked = undefined;
        await saveJob(job);
        await log('info', 'Continued.');
        await kick();
    }
}

export async function retryFailedSales(): Promise<void> {
    const prev = await getJob();
    const failed = prev?.failedSaleIds ?? [];
    if (failed.length === 0) throw new Error('No failed sales to retry.');
    const settings = await getSettings();
    const job = newJob({ appointments: false, sales: true }, settings);
    job.phase = 'sales-details';
    job.detailIds = [...failed].sort((a, b) => b - a);
    await saveJob(job);
    await log('info', `Trying ${failed.length} failed sale(s) again…`);
    await kick();
}

async function kick(): Promise<void> {
    try {
        await chrome.runtime.sendMessage({ type: 'kick' });
    } catch {
        /* message to self only wakes the worker if it was idle */
    }
    await maybeRun();
}

async function heartbeat(): Promise<void> {
    try { await chrome.storage.local.set({ 'mm-heartbeat': Date.now() }); } catch { /* ignore */ }
}

/** Watchdog entry point (alarm + SW startup). Resumes a crashed/killed runner. */
export async function maybeRun(): Promise<void> {
    if (runnerActive) return;
    const job = await getJob();
    if (job?.status !== 'running') return;
    runnerActive = true;
    cancelRequested = false;
    try {
        for (; ;) {
            const j = await getJob();
            if (!j || j.status !== 'running') break;
            if (cancelRequested) {
                j.status = 'paused';
                await saveJob(j);
                break;
            }
            await heartbeat();
            const wasPhase = j.phase;
            try {
                await doUnit(j);
            } catch (e) {
                if (e instanceof AuthError) {
                    j.status = 'error';
                    j.authBlocked = true;
                    j.error = 'Your MangoMint login expired.';
                } else {
                    j.status = 'error';
                    j.error = String((e as Error)?.message ?? e);
                }
                await log('error', `Needs attention: ${j.error}`);
                await saveJob(j);
                break;
            }
            // doUnit() may complete the job by setting phase = 'done' (and status =
            // 'done'). Check the phase: j.status is narrowed to 'running' above, so
            // comparing it against 'done' would not compile.
            if (j.phase === 'done') {
                await onJobFinished(j);
            } else if (wasPhase !== j.phase) {
                await onPhaseChanged(j);
            }
            // Guarded save: honor a pause that happened while the unit was running.
            const current = await getJob();
            if (current && current.status !== 'running') break;
            await saveJob(j);
            if (j.status !== 'running') { await saveJob(j); break; }
            await new Promise((r) => setTimeout(r, 80));
        }
    } finally {
        runnerActive = false;
    }
}

async function onPhaseChanged(j: SyncJob): Promise<void> {
    if (j.phase === 'sales-index') {
        await log('info', 'Appointments collected. Finding your sales…');
    } else if (j.phase === 'sales-details') {
        await log('info', `Found ${j.detailIds.length} sales in this time range. Loading details…`);
    } else if (j.phase === 'clients') {
        await log('info', 'Saving your client list…');
    }
}

async function onJobFinished(j: SyncJob): Promise<void> {
    j.endedAtEpoch = Date.now();
    await setMeta('lastSync', { at: new Date().toISOString(), steps: j.steps });
    const parts: string[] = [];
    if (j.steps.appointments) parts.push('appointments');
    if (j.steps.sales) parts.push(`sales (this range: ${j.stats.salesFetched})`);
    parts.push(`${j.stats.clientsFetched} clients`);
    await log('info', `Finished: ${parts.join(' and ')} collected.`);
    if (j.failedSaleIds.length > 0) {
        await log('warn', `${j.failedSaleIds.length} sale(s) could not be loaded: ${j.failedSaleIds.join(', ')}.`);
    }
    // Tell any open dashboard to build and download the Excel workbook.
    try {
        await chrome.runtime.sendMessage({ type: 'auto-export', jobId: j.id });
    } catch {
        /* no dashboard open: the user can download manually anytime */
    }
}

// ---------------------------------------------------------------------------
// Phase units
// ---------------------------------------------------------------------------

async function requireSession(): Promise<SessionInfo> {
    const session = await getSession();
    if (!session) throw new AuthError(0);
    return session;
}

async function doUnit(job: SyncJob): Promise<void> {
    const session = await requireSession();
    switch (job.phase) {
        case 'staff': return unitStaff(job, session);
        case 'appointments': return unitAppointments(job, session);
        case 'sales-index': return unitSalesIndex(job, session);
        case 'sales-details': return unitSaleDetails(job, session);
        case 'clients': return unitClients(job, session);
        case 'done':
            job.status = 'done';
            return;
    }
}

function advanceAfterAppointments(job: SyncJob): void {
    if (job.steps.sales) {
        job.phase = 'sales-index';
    } else {
        job.phase = 'clients';
    }
}

// ---- staff -----------------------------------------------------------------

async function unitStaff(job: SyncJob, session: SessionInfo): Promise<void> {
    await log('info', 'Reading your team list…');
    const resp = await apiJson(API_STAFF, 'POST', { includeProducts: true }, session);

    const valid =
        resp && typeof resp === 'object' &&
        resp.staffById && typeof resp.staffById === 'object' &&
        Array.isArray(resp.staffIdList) &&
        resp.listMetadata && typeof resp.listMetadata === 'object';
    if (!valid) throw new Error('MangoMint returned an unexpected staff list.');

    await setStaff(resp);

    const active: number[] = resp.staffIdList ?? [];
    const archived: number[] = Object.values(resp.listMetadata?.archivedStaffIdsByLocationId ?? {}).flat() as number[];
    const staffIds = [...new Set([...active, ...archived].map(Number))].sort((a, b) => a - b);

    job.staffIds = staffIds;
    job.staffIndex = 0;
    const settings = await getSettings();
    job.cursorEpoch = dateToEpoch(addDaysISO(job.appointmentTo, 1));
    job.preferredDays = settings.preferredWindowDays;
    job.phase = 'appointments';

    await log('info', `Found ${active.length} current and ${new Set(archived).size} former team members.`);

    // Company details (locations, currency, taxes, timezones). Non-admins get a
    // warn, never a failure; 401 still stops the sync because the staff call
    // above would be failing too on the next window.
    let companyFeatures: Record<string, boolean> | undefined;
    try {
        const r = await refreshCompanyInfo(session);
        if (r.blocked) {
            await log('warn', 'This MangoMint account is not an admin, so company details, locations and taxes could not be loaded. Exports still work.');
        } else if (r.info) {
            companyFeatures = r.info.features;
            await log('info', `Company: ${r.info.companyName}, ${r.info.locations.length} location(s), ${r.info.currencyCode ?? 'currency unknown'}.`);
        }
    } catch (e) {
        if (e instanceof AuthError && e.status === 401) throw e;
        await log('warn', `Company details could not be loaded (${String((e as Error)?.message ?? e)}). Exports still work.`);
    }

    try {
        await probeGiftCards(session, companyFeatures);
    } catch (e) {
        if (e instanceof AuthError && e.status === 401) throw e;
        /* gift card recon is best-effort */
    }
}

// ---- appointments -------------------------------------------------------------

function validAppointmentResponse(resp: any, staffId: number): boolean {
    return !!(
        resp &&
        resp.appointments && typeof resp.appointments === 'object' &&
        resp.appointments.byId && typeof resp.appointments.byId === 'object' &&
        resp.appointments.idsByDay && typeof resp.appointments.idsByDay === 'object' &&
        resp.calendarObjects && typeof resp.calendarObjects === 'object' &&
        resp.calendarObjects.appointmentsById && typeof resp.calendarObjects.appointmentsById === 'object' &&
        resp.calendarObjects.calendarObjectsByDay && typeof resp.calendarObjects.calendarObjectsByDay === 'object' &&
        (Number(resp.objectId) === staffId || Number(resp.serviceProviderId) === staffId)
    );
}

function extractAppointments(resp: any, ctx: { staffId: number; staffName: string; startDate: string; endDate: string }): any[] {
    const entries: Array<{ id: string; source: string; value: any }> = [];
    for (const [k, v] of Object.entries(resp.appointments?.byId ?? {})) {
        entries.push({ id: k, source: 'appointments.byId', value: v });
    }
    for (const [k, v] of Object.entries(resp.calendarObjects?.appointmentsById ?? {})) {
        entries.push({ id: k, source: 'calendarObjects.appointmentsById', value: v });
    }

    const byId = new Map<string, { sources: string[]; merged: any }>();
    for (const e of entries) {
        const key = String(e.id);
        let g = byId.get(key);
        if (!g) { g = { sources: [], merged: {} }; byId.set(key, g); }
        g.sources.push(e.source);
        if (e.value && typeof e.value === 'object') g.merged = { ...g.merged, ...e.value };
    }

    const out: any[] = [];
    for (const [id, g] of byId) {
        const numeric = Number(id);
        out.push({
            ...g.merged,
            _id: id,
            _appointmentId: Number.isFinite(numeric) ? numeric : id,
            _apiSources: [...new Set(g.sources)],
            _fetchedViaStaffIds: [ctx.staffId],
            _fetchedViaStaffNames: [ctx.staffName],
            _fetchStartDates: [ctx.startDate],
            _fetchEndDatesInclusive: [ctx.endDate],
        });
    }
    return out;
}

async function unitAppointments(job: SyncJob, session: SessionInfo): Promise<void> {
    const settings = await getSettings();
    const staffIds = job.staffIds;
    if (job.staffIndex >= staffIds.length) {
        job.currentStaffName = undefined;
        job.currentWindowLabel = undefined;
        advanceAfterAppointments(job);
        return;
    }

    const staffId = staffIds[job.staffIndex];
    const staff = await getStaff();
    const rec = staff?.staffById?.[String(staffId)];
    const staffName = rec
        ? [rec.firstName, rec.lastName].filter((x: string) => x && x !== '').join(' ') || `Staff #${staffId}`
        : `Former staff #${staffId}`;

    const startEpoch = dateToEpoch(job.appointmentFrom);
    if (job.cursorEpoch <= startEpoch) {
        job.staffIndex++;
        job.cursorEpoch = dateToEpoch(addDaysISO(job.appointmentTo, 1));
        job.preferredDays = settings.preferredWindowDays;
        return;
    }

    job.currentStaffName = staffName;

    const remainingDays = Math.ceil((job.cursorEpoch - startEpoch) / 86400);
    let windowDays = Math.min(job.preferredDays, remainingDays);

    // Adaptive window-halving loop — exact port of the bash inner loop.
    let resp: any = null;
    let startDate = '';
    let requestedLastDate = '';
    let windowStartEpoch = 0;

    for (; ;) {
        windowStartEpoch = job.cursorEpoch - windowDays * 86400;
        startDate = epochToDate(windowStartEpoch);
        requestedLastDate = epochToDate(job.cursorEpoch - 86400);
        job.currentWindowLabel = `${startDate} → ${requestedLastDate}`;

        const payload = {
            startDate,
            numDays: windowDays,
            objectId: staffId,
            objectType: 'Staff',
            showAllAppointments: false,
            forceIncludeAppointmentId: null,
        };

        let candidate: any = null;
        try {
            candidate = await apiJson(API_APPOINTMENTS, 'POST', payload, session);
        } catch (e) {
            if (e instanceof AuthError) throw e;
            candidate = null; // any transport/HTTP failure → treat as invalid response → halve
        }

        if (candidate && validAppointmentResponse(candidate, staffId)) {
            const days = Object.keys(candidate.appointments.idsByDay).sort();
            if (
                days.length === windowDays &&
                days[0] === startDate &&
                days[days.length - 1] === requestedLastDate
            ) {
                const listed = new Set<string>();
                for (const arr of Object.values(candidate.appointments.idsByDay as Record<string, any[]>)) {
                    for (const id of arr) listed.add(String(id));
                }
                const objects = new Set<string>([
                    ...Object.keys(candidate.appointments.byId ?? {}),
                    ...Object.keys(candidate.calendarObjects?.appointmentsById ?? {}),
                ].map(String));
                let subset = true;
                for (const id of listed) if (!objects.has(id)) { subset = false; break; }
                if (subset) { resp = candidate; break; }
            }
        }

        if (windowDays === 1) {
            const failedWindow = `${staffId},${startDate}`;
            job.failedWindows = [...(job.failedWindows ?? []), failedWindow];
            job.status = 'error';
            job.error =
                `MangoMint did not answer for ${staffName} on ${startDate}. Nothing was skipped. Press "Try again" to continue.`;
            await log('error', job.error);
            return;
        }

        const next = Math.max(1, Math.floor(windowDays / 2));
        windowDays = next;
        job.preferredDays = next;
        await heartbeat();
    }

    const records = extractAppointments(resp, { staffId, staffName, startDate, endDate: requestedLastDate });
    await putAppointmentsMerged(records);

    if (settings.keepWindowsLog) {
        await addWindowLog({
            ...resp,
            _fetch: {
                requestedStaffId: staffId,
                requestedStaffName: staffName,
                requestedStartDate: startDate,
                requestedEndDateInclusive: requestedLastDate,
                requestedNumDays: windowDays,
            },
        });
    }

    const objectCount = new Set([
        ...Object.keys(resp.appointments?.byId ?? {}),
        ...Object.keys(resp.calendarObjects?.appointmentsById ?? {}),
    ].map(String)).size;

    job.stats.windows++;
    job.stats.appointmentObjects += objectCount;
    job.cursorEpoch = windowStartEpoch;
}

// ---- sales index -------------------------------------------------------------

async function unitSalesIndex(job: SyncJob, session: SessionInfo): Promise<void> {
    const settings = await getSettings();
    const startEpoch = dateToEpoch(job.saleFrom);

    if (job.indexCursorEpoch <= startEpoch) {
        const unique = [...new Set(job.saleIds)].sort((a, b) => b - a);
        job.detailIds = unique;
        job.detailIndex = 0;
        job.phase = 'sales-details';
        return;
    }

    const remainingDays = Math.ceil((job.indexCursorEpoch - startEpoch) / 86400);
    const wd = Math.min(settings.salesWindowDays, remainingDays);
    const windowStartEpoch = job.indexCursorEpoch - wd * 86400;
    const windowStartDate = epochToDate(windowStartEpoch);
    const windowEndDate = epochToDate(job.indexCursorEpoch);
    job.currentWindowLabel = `${windowStartDate} → ${windowEndDate} (page ${job.indexPage})`;

    const payload = {
        page: job.indexPage,
        initialLoad: job.indexPage === 1,
        viewSettings: {
            locationIds: settings.locationIds,
            saleDateStart: windowStartDate,
            saleDateEndExclusive: windowEndDate,
            staffId: null,
            saleId: null,
            status: null,
            fromAmount: null,
            toAmount: null,
            paymentChannel: null,
            paymentProcessor: null,
            paymentMethod: null,
            otherSubMethod: null,
            clientId: null,
        },
        search: null,
    };

    const resp = await apiJson(API_SALES_LIST, 'POST', payload, session);

    const valid =
        resp && Array.isArray(resp.idList) &&
        resp.byId && typeof resp.byId === 'object' &&
        typeof resp.noMoreData === 'boolean';
    if (!valid) throw new Error('MangoMint returned an unexpected sales list.');

    for (const listId of resp.idList as any[]) {
        const saleId = resp.byId[String(listId)]?.saleId;
        if (saleId != null) job.saleIds.push(Number(saleId));
    }

    if (resp.noMoreData === true) {
        job.indexCursorEpoch = windowStartEpoch;
        job.indexPage = 1;
    } else {
        job.indexPage++;
    }
}

// ---- sales details -----------------------------------------------------------

async function unitSaleDetails(job: SyncJob, session: SessionInfo): Promise<void> {
    // Retry failed sales in-place so the progress denominator never lies.
    if (job.detailIndex >= job.detailIds.length) {
        if (job.failedSaleIds.length > 0) {
            job.detailIds = [...job.failedSaleIds];
            job.failedSaleIds = [];
            job.detailIndex = 0;
            return;
        }
        job.phase = 'clients';
        job.clientsPage = 1;
        job.currentStaffName = undefined;
        job.currentWindowLabel = undefined;
        return;
    }

    const saleId = job.detailIds[job.detailIndex];
    job.currentWindowLabel = `Sale ${saleId} (${job.detailIndex + 1}/${job.detailIds.length})`;

    try {
        const detail = await apiJson(`${API_SALE_DETAIL}/${saleId}`, 'GET', null, session);
        if (detail?.saleData?.sale?.id == null) throw new Error('unexpected sale response');
        detail._id = String(detail.saleData.sale.id);
        await putSale(detail);
        job.stats.salesFetched++;
    } catch (e) {
        if (e instanceof AuthError) throw e;
        job.failedSaleIds.push(saleId);
    }
    job.detailIndex++;
}

// ---- clients directory -----------------------------------------------------------

async function unitClients(job: SyncJob, session: SessionInfo): Promise<void> {
    job.currentWindowLabel = job.clientsTotal > 0
        ? `${job.stats.clientsFetched} of ${job.clientsTotal}`
        : 'loading…';

    const payload = {
        initialLoad: job.clientsPage === 1,
        page: job.clientsPage,
        search: null,
        viewSettings: {
            lastAppointmentDaysAgo: null,
            includeClientsWithNoAppts: true,
            futureAppointmentScheduled: null,
            serviceProviderId: null,
            apptStaffId: null,
            createdAtStart: null,
            createdAtEndExclusive: null,
            firstApptStart: null,
            firstApptEndExclusive: null,
            showDeletedClients: true,
            apptStart: null,
            apptEndExclusive: null,
            serviceId: null,
            serviceCategoryId: null,
            referredBy: null,
            gender: null,
            tag: null,
            locationId: null,
        },
    };

    const resp = await apiJson(API_CLIENTS, 'POST', payload, session);

    const valid =
        resp && Array.isArray(resp.idList) &&
        resp.byId && typeof resp.byId === 'object' &&
        typeof resp.noMoreData === 'boolean';
    if (!valid) throw new Error('MangoMint returned an unexpected client list.');

    if (job.clientsPage === 1) {
        job.clientsTotal = Number(resp.listMetadata?.clientCount) || 0;
        // The first page carries the full service catalog (including deleted
        // services): keep it so exports can resolve service names.
        const services = resp.listMetadata?.services;
        if (services?.servicesById) {
            await setMeta('serviceCatalog', {
                servicesById: services.servicesById,
                serviceCategoriesById: services.serviceCategoriesById ?? {},
                fetchedAt: Date.now(),
            });
        }
    }

    const recs = Object.values(resp.byId as Record<string, any>).map((c) => ({ ...c, _id: String(c.id) }));
    await putClients(recs);
    job.stats.clientsFetched += recs.length;

    if (resp.noMoreData === true) {
        job.phase = 'done';
        job.status = 'done';
        job.currentWindowLabel = undefined;
        return;
    }
    job.clientsPage++;
}