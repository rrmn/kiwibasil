import type { CompanyInfo, LearnedHeaders, ServiceCatalog, Settings, SyncJob } from '../types.js';
import { DEFAULT_SETTINGS } from '../types.js';

const DB_NAME = 'mangomint-exporter';
const DB_VERSION = 3;

const STORES: Record<string, IDBObjectStoreParameters> = {
    meta: {},
    staff: {},
    appointments: { keyPath: '_id' },
    sales: { keyPath: '_id' },
    clients: { keyPath: '_id' },
    windows: { autoIncrement: true },
};

let dbPromise: Promise<IDBDatabase> | null = null;

function deleteDatabase(): Promise<void> {
    return new Promise((resolve) => {
        try {
            const req = indexedDB.deleteDatabase(DB_NAME);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
            req.onblocked = () => resolve(); // best-effort; the retry surfaces a clear error
        } catch {
            resolve();
        }
    });
}

function openOnce(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        let settled = false;
        let req: IDBOpenDBRequest;
        try {
            req = indexedDB.open(DB_NAME, DB_VERSION);
        } catch (e) {
            reject(e);
            return;
        }

        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(
                new Error(
                    'Local database is blocked by another open tab. Close other KiwiBasil tabs/windows and reload this page.',
                ),
            );
        }, 8000);

        req.onupgradeneeded = () => {
            const db = req.result;
            const tx = req.transaction!;
            for (const [name, spec] of Object.entries(STORES)) {
                let recreate = !db.objectStoreNames.contains(name);
                if (!recreate) {
                    // Self-heal: verify the existing store's configuration actually matches.
                    try {
                        const os = tx.objectStore(name);
                        const keyPathMatches = (spec.keyPath ?? null) === (os.keyPath ?? null);
                        const autoIncMatches = (spec.autoIncrement ?? false) === os.autoIncrement;
                        if (!keyPathMatches || !autoIncMatches) recreate = true;
                    } catch {
                        recreate = true;
                    }
                }
                if (recreate) {
                    // Data is a re-syncable local cache — safe to rebuild a malformed store.
                    if (db.objectStoreNames.contains(name)) db.deleteObjectStore(name);
                    db.createObjectStore(name, spec);
                }
            }
        };

        req.onsuccess = () => {
            if (settled) {
                try { req.result.close(); } catch { /* ignore */ }
                return;
            }
            settled = true;
            clearTimeout(timer);
            const db = req.result;
            // Never let this connection block future upgrades from other pages.
            db.onversionchange = () => {
                try { db.close(); } catch { /* ignore */ }
                dbPromise = null;
            };
            resolve(db);
        };

        req.onerror = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(req.error ?? new Error('Failed to open the local database.'));
        };

        req.onblocked = () => {
            // Keep waiting — the timeout above produces a user-actionable error.
        };
    });
}

export function openDb(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    dbPromise = (async () => {
        try {
            return await openOnce();
        } catch {
            // Recovery: the on-disk database is unusable — wipe and recreate it.
            try {
                await deleteDatabase();
                return await openOnce();
            } catch (e2) {
                dbPromise = null;
                throw e2;
            }
        }
    })();
    return dbPromise;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
}

async function store(name: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
    const db = await openDb();
    return db.transaction(name, mode).objectStore(name);
}

// ---- meta ---------------------------------------------------------------
export async function getMeta<T = any>(key: string): Promise<T | undefined> {
    return (await req((await store('meta', 'readonly')).get(key))) as T | undefined;
}
export async function setMeta(key: string, value: any): Promise<void> {
    if (value === undefined) throw new Error(`setMeta('${key}'): value is undefined`);
    await req((await store('meta', 'readwrite')).put(value, key));
}
export async function deleteMeta(key: string): Promise<void> {
    await req((await store('meta', 'readwrite')).delete(key));
}

/** Old settings objects may carry forwardMonths; drop unknown legacy keys. */
function sanitizeSettings(saved: Partial<Settings> | undefined): Settings {
    const clean: any = { ...(saved ?? {}) };
    delete clean.forwardMonths;
    return { ...DEFAULT_SETTINGS, ...clean };
}

export async function getSettings(): Promise<Settings> {
    const saved = await getMeta<Partial<Settings>>('settings');
    return sanitizeSettings(saved);
}
export async function saveSettings(s: Settings): Promise<void> {
    await setMeta('settings', s);
}

export async function getLearnedHeaders(): Promise<LearnedHeaders | undefined> {
    return getMeta<LearnedHeaders>('learnedHeaders');
}

export async function getCompanyInfo(): Promise<CompanyInfo | undefined> {
    return getMeta<CompanyInfo>('companyInfo');
}
export async function saveCompanyInfo(info: CompanyInfo): Promise<void> {
    await setMeta('companyInfo', info);
}

export async function getJob(): Promise<SyncJob | undefined> {
    return getMeta<SyncJob>('job');
}
export async function saveJob(job: SyncJob): Promise<void> {
    await setMeta('job', job);
}

export async function getColumnPrefs(): Promise<Record<string, string[]>> {
    return (await getMeta<Record<string, string[]>>('columnPrefs')) ?? {};
}
export async function saveColumnPrefs(prefs: Record<string, string[]>): Promise<void> {
    await setMeta('columnPrefs', prefs);
}

export async function getServiceCatalog(): Promise<ServiceCatalog | undefined> {
    return getMeta<ServiceCatalog>('serviceCatalog');
}
export async function saveServiceCatalog(catalog: ServiceCatalog): Promise<void> {
    await setMeta('serviceCatalog', catalog);
}

// ---- staff ---------------------------------------------------------------
export async function getStaff(): Promise<any | undefined> {
    return req((await store('staff', 'readonly')).get('current'));
}
export async function setStaff(staffResponse: any): Promise<void> {
    await req((await store('staff', 'readwrite')).put(staffResponse, 'current'));
}

// ---- appointments ----------------------------------------------------------
const uniqStrSorted = (a: string[]): string[] => [...new Set(a)].sort();
const uniqNumSorted = (a: number[]): number[] => [...new Set(a)].sort((x, y) => x - y);

/** Mirrors the jq dedup reduce: shallow merge (new wins) + unioned provenance arrays. */
export function mergeAppointment(oldRec: any, inc: any): any {
    if (!oldRec) return inc;
    const merged = { ...oldRec, ...inc };
    merged._apiSources = uniqStrSorted([...(oldRec._apiSources ?? []), ...(inc._apiSources ?? [])]);
    merged._fetchedViaStaffIds = uniqNumSorted([...(oldRec._fetchedViaStaffIds ?? []), ...(inc._fetchedViaStaffIds ?? [])]);
    merged._fetchedViaStaffNames = uniqStrSorted([...(oldRec._fetchedViaStaffNames ?? []), ...(inc._fetchedViaStaffNames ?? [])]);
    merged._fetchStartDates = uniqStrSorted([...(oldRec._fetchStartDates ?? []), ...(inc._fetchStartDates ?? [])]);
    merged._fetchEndDatesInclusive = uniqStrSorted([...(oldRec._fetchEndDatesInclusive ?? []), ...(inc._fetchEndDatesInclusive ?? [])]);
    return merged;
}

/** Normalizes a backup/legacy record for storage: ensures _id and provenance arrays. */
export function normalizeAppointmentForStorage(raw: any): any | null {
    if (!raw || typeof raw !== 'object') return null;
    const id = raw._appointmentId ?? raw.id ?? raw._id;
    if (id == null) return null;
    const rec = { ...raw };
    rec._id = String(id);
    rec._appointmentId = raw._appointmentId ?? (Number.isFinite(Number(id)) ? Number(id) : id);
    rec._apiSources = Array.isArray(rec._apiSources) ? rec._apiSources : [];
    rec._fetchedViaStaffIds = Array.isArray(rec._fetchedViaStaffIds)
        ? rec._fetchedViaStaffIds
        : rec._fetchedViaStaffId != null ? [rec._fetchedViaStaffId] : [];
    rec._fetchedViaStaffNames = Array.isArray(rec._fetchedViaStaffNames)
        ? rec._fetchedViaStaffNames
        : rec._fetchedViaStaffName != null ? [rec._fetchedViaStaffName] : [];
    rec._fetchStartDates = Array.isArray(rec._fetchStartDates)
        ? rec._fetchStartDates
        : rec._fetchStartDate != null ? [rec._fetchStartDate] : [];
    rec._fetchEndDatesInclusive = Array.isArray(rec._fetchEndDatesInclusive)
        ? rec._fetchEndDatesInclusive
        : rec._fetchEndDateInclusive != null ? [rec._fetchEndDateInclusive] : [];
    delete rec._fetchedViaStaffId;
    delete rec._fetchedViaStaffName;
    delete rec._fetchStartDate;
    delete rec._fetchEndDateInclusive;
    return rec;
}

export async function putAppointmentsMerged(recs: any[]): Promise<void> {
    if (recs.length === 0) return;
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('appointments', 'readwrite');
        const os = tx.objectStore('appointments');
        let i = 0;
        const step = (): void => {
            if (i >= recs.length) return;
            const rec = recs[i++];
            if (rec?._id == null) {
                reject(new Error('Appointment record is missing its internal ID (_id).'));
                return;
            }
            const g = os.get(rec._id);
            g.onsuccess = () => {
                try {
                    os.put(mergeAppointment(g.result, rec));
                } catch (e) {
                    reject(e);
                    return;
                }
                step();
            };
            g.onerror = () => reject(g.error);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
        step();
    });
}

function sortAppointmentsDesc(all: any[]): any[] {
    all.sort((a: any, b: any) => {
        const x = a.startAtLocal ?? '';
        const y = b.startAtLocal ?? '';
        return x === y ? 0 : x < y ? 1 : -1;
    });
    return all;
}

export async function getAllAppointments(): Promise<any[]> {
    const all = await req((await store('appointments', 'readonly')).getAll());
    return sortAppointmentsDesc(all);
}

export async function getAppointmentDateRange(): Promise<{ from: string | null; to: string | null }> {
    const all = await req((await store('appointments', 'readonly')).getAll());
    let min: string | null = null;
    let max: string | null = null;
    for (const a of all) {
        const d = typeof a.startAtLocal === 'string' && a.startAtLocal.length >= 10 ? a.startAtLocal.slice(0, 10) : null;
        if (!d) continue;
        if (min === null || d < min) min = d;
        if (max === null || d > max) max = d;
    }
    return { from: min, to: max };
}

// ---- sales ---------------------------------------------------------------
export async function putSale(rec: any): Promise<void> {
    if (rec?._id == null) throw new Error('Sale record is missing its internal ID (_id).');
    await req((await store('sales', 'readwrite')).put(rec));
}

function sortSalesDesc(all: any[]): any[] {
    all.sort((a: any, b: any) => {
        const x = a.saleData?.sale?.saleDate ?? '';
        const y = b.saleData?.sale?.saleDate ?? '';
        return x === y ? 0 : x < y ? 1 : -1;
    });
    return all;
}

export async function getAllSales(): Promise<any[]> {
    const all = await req((await store('sales', 'readonly')).getAll());
    return sortSalesDesc(all);
}

export async function getSaleDateRange(): Promise<{ from: string | null; to: string | null }> {
    const all = await req((await store('sales', 'readonly')).getAll());
    let min: string | null = null;
    let max: string | null = null;
    for (const rec of all) {
        const d = typeof rec?.saleData?.sale?.saleDate === 'string' && rec.saleData.sale.saleDate.length >= 10
            ? rec.saleData.sale.saleDate.slice(0, 10)
            : null;
        if (!d) continue;
        if (min === null || d < min) min = d;
        if (max === null || d > max) max = d;
    }
    return { from: min, to: max };
}

// ---- clients directory ------------------------------------------------------
export async function putClients(recs: any[]): Promise<void> {
    if (recs.length === 0) return;
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('clients', 'readwrite');
        const os = tx.objectStore('clients');
        for (const rec of recs) os.put(rec);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
}

export async function getAllClients(): Promise<any[]> {
    const all = await req((await store('clients', 'readonly')).getAll());
    all.sort((a: any, b: any) => Number(a.id) - Number(b.id));
    return all;
}

// ---- windows audit log ----------------------------------------------------
export async function addWindowLog(rec: any): Promise<void> {
    await req((await store('windows', 'readwrite')).add(rec));
}
export async function getAllWindows(): Promise<any[]> {
    return req((await store('windows', 'readonly')).getAll());
}

// ---- misc ------------------------------------------------------------------
export async function count(storeName: 'appointments' | 'sales' | 'clients' | 'windows'): Promise<number> {
    return req((await store(storeName, 'readonly')).count());
}

/** Meta keys that hold business data (as opposed to settings and UI preferences). */
const BUSINESS_META_KEYS = ['job', 'companyInfo', 'serviceCatalog', 'lastSync', 'companyBlocked', 'newLocations'];

/**
 * Deletes every stored record that came from Mangomint: appointments, sales,
 * clients, staff, raw responses, company details and the service catalog.
 * Settings (date ranges, location IDs) and column preferences are kept.
 */
export async function clearAllData(): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['appointments', 'sales', 'clients', 'staff', 'windows'], 'readwrite');
        for (const n of ['appointments', 'sales', 'clients', 'staff', 'windows']) tx.objectStore(n).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
    for (const key of BUSINESS_META_KEYS) await deleteMeta(key);
}