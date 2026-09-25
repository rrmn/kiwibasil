export interface SessionInfo {
    uid: number;
    cid: number;
    jti: string;
    exp: number; // unix seconds
}

export interface LearnedHeaders {
    appVersion?: string;
    apiVersionFlags?: string;
    appInstanceId?: string;
    capturedAt?: number;
}

export type TransportMode = 'auto' | 'tab' | 'sw';

export interface Settings {
    appointmentFrom: string;      // YYYY-MM-DD
    appointmentTo: string;        // YYYY-MM-DD (inclusive)
    saleFrom: string;             // YYYY-MM-DD
    saleTo: string;               // YYYY-MM-DD (inclusive)
    locationIds: number[];
    preferredWindowDays: number;  // internal, 366
    salesWindowDays: number;      // internal, 30
    keepWindowsLog: boolean;      // debug: keep raw appointment window responses
    transport: TransportMode;
}

export const DEFAULT_SETTINGS: Settings = {
    appointmentFrom: '2017-01-01',
    appointmentTo: '2030-01-01',
    saleFrom: '2017-01-01',
    saleTo: '2030-01-01',
    locationIds: [1],
    preferredWindowDays: 366,
    salesWindowDays: 30,
    keepWindowsLog: false,
    transport: 'auto',
};

export type JobPhase = 'staff' | 'appointments' | 'sales-index' | 'sales-details' | 'clients' | 'done';
export type JobStatus = 'running' | 'paused' | 'done' | 'error';

export interface SyncJob {
    id: string;
    status: JobStatus;
    error?: string;
    authBlocked?: boolean;
    startedAt: string;
    steps: { appointments: boolean; sales: boolean };
    phase: JobPhase;

    // ranges for this run (copied from settings at start; never read back)
    appointmentFrom: string;
    appointmentTo: string;   // inclusive
    saleFrom: string;
    saleTo: string;          // inclusive

    // staff / appointments
    staffIds: number[];
    staffIndex: number;
    cursorEpoch: number;
    preferredDays: number;
    currentStaffName?: string;
    currentWindowLabel?: string;

    // sales index
    indexCursorEpoch: number;
    indexPage: number;
    saleIds: number[];

    // sales details
    detailIds: number[];
    detailIndex: number;

    // clients directory (always fetched, no date range)
    clientsPage: number;
    clientsTotal: number;

    failedSaleIds: number[];
    failedWindows: string[];
    stats: { windows: number; appointmentObjects: number; salesFetched: number; clientsFetched: number };

    // bookkeeping for the auto-export that follows each successful run
    startedAtEpoch?: number;
    endedAtEpoch?: number;
}

export interface LogEntry {
    ts: string;
    level: 'info' | 'warn' | 'error';
    msg: string;
}

export interface ServiceCatalog {
    servicesById: Record<string, { id: number; name: string; deleted?: boolean; serviceCategoryId?: number | null }>;
    serviceCategoriesById: Record<string, { id: number; name: string; deleted?: boolean }>;
    fetchedAt: number;
}

export interface StateSnapshot {
    ok: true;
    session: (SessionInfo & { expiresInDays: number; expired: boolean }) | null;
    settings: Settings;
    job: SyncJob | null;
    counts: { appointments: number; sales: number; clients: number; windows: number };
    learned: LearnedHeaders | null;
    runnerActive: boolean;
    hasTab: boolean;
    dateRange: { appointments: { from: string | null; to: string | null }; sales: { from: string | null; to: string | null } };
    columnPrefs: Record<string, string[]>;
    lastSync: { at: string; steps: { appointments: boolean; sales: boolean } } | null;
}