import type { LearnedHeaders, Settings, SyncJob } from '../types.js';
import { DEFAULT_SETTINGS } from '../types.js';

const DB_NAME = 'mangomint-exporter';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
            if (!db.objectStoreNames.contains('staff')) db.createObjectStore('staff');
            if (!db.objectStoreNames.contains('appointments')) db.createObjectStore('appointments', { keyPath: '_id' });
            if (!db.objectStoreNames.contains('sales')) db.createObjectStore('sales', { keyPath: '_id' });
            if (!db.objectStoreNames.contains('windows')) db.createObjectStore('windows', { autoIncrement: true });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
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
    await req((await store('meta', 'readwrite')).put(value, key));
}
export async function deleteMeta(key: string): Promise<void> {
    await req((await store('meta', 'readwrite')).delete(key));
}

export async function getSettings(): Promise<Settings> {
    const saved = await getMeta<Partial<Settings>>('settings');
    return { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
}
export async function saveSettings(s: Settings): Promise<void> {
    await setMeta('settings', s);
}

export async function getLearnedHeaders(): Promise<LearnedHeaders | undefined> {
    return getMeta<LearnedHeaders>('learnedHeaders');
}

export async function getJob(): Promise<SyncJob | undefined> {
    return getMeta<SyncJob>('job');
}
export async function saveJob(job: SyncJob): Promise<void> {
    await setMeta('job', job);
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
            const g = os.get(rec._id);
            g.onsuccess = () => {
                os.put(mergeAppointment(g.result, rec));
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

export async function getAllAppointments(): Promise<any[]> {
    const all = await req((await store('appointments', 'readonly')).getAll());
    // Stable descending sort by startAtLocal, missing values last (matches jq sort_by+reverse).
    all.sort((a: any, b: any) => {
        const x = a.startAtLocal ?? '';
        const y = b.startAtLocal ?? '';
        return x === y ? 0 : x < y ? 1 : -1;
    });
    return all;
}

// ---- sales ---------------------------------------------------------------
export async function putSale(rec: any): Promise<void> {
    await req((await store('sales', 'readwrite')).put(rec));
}

export async function getAllSales(): Promise<any[]> {
    const all = await req((await store('sales', 'readonly')).getAll());
    all.sort((a: any, b: any) => {
        const x = a.saleData?.sale?.saleDate ?? '';
        const y = b.saleData?.sale?.saleDate ?? '';
        return x === y ? 0 : x < y ? 1 : -1;
    });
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
export async function count(storeName: 'appointments' | 'sales' | 'windows'): Promise<number> {
    return req((await store(storeName, 'readonly')).count());
}

export async function clearAllData(): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['appointments', 'sales', 'staff', 'windows'], 'readwrite');
        for (const n of ['appointments', 'sales', 'staff', 'windows']) tx.objectStore(n).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
    await deleteMeta('job');
}