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
    saleFrom: string;             // YYYY-MM-DD
    locationIds: number[];
    forwardMonths: number;        // how far past today the appointment calendar is scanned
    preferredWindowDays: number;  // starting appointment window size (internal, 366)
    salesWindowDays: number;      // sales index window (internal, 30)
    keepWindowsLog: boolean;      // debug: keep raw appointment window responses
    transport: TransportMode;
}

export const DEFAULT_SETTINGS: Settings = {
    appointmentFrom: '2017-01-01',
    saleFrom: '2017-01-01',
    locationIds: [1],
    forwardMonths: 1,
    preferredWindowDays: 366,
    salesWindowDays: 30,
    keepWindowsLog: false,
    transport: 'auto',
};

export type JobPhase = 'staff' | 'appointments' | 'sales-index' | 'sales-details' | 'done';
export type JobStatus = 'running' | 'paused' | 'done' | 'error';

export interface SyncJob {
    id: string;
    status: JobStatus;
    error?: string;
    authBlocked?: boolean;
    startedAt: string;
    steps: { appointments: boolean; sales: boolean };
    phase: JobPhase;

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

    failedSaleIds: number[];
    failedWindows: string[];
    stats: { windows: number; appointmentObjects: number; salesFetched: number };

    // bookkeeping for the auto-export that follows each successful run
    startedAtEpoch?: number;
    endedAtEpoch?: number;
}

export interface LogEntry {
    ts: string;
    level: 'info' | 'warn' | 'error';
    msg: string;
}

export interface StateSnapshot {
    ok: true;
    session: (SessionInfo & { expiresInDays: number; expired: boolean }) | null;
    settings: Settings;
    job: SyncJob | null;
    counts: { appointments: number; sales: number; windows: number };
    learned: LearnedHeaders | null;
    runnerActive: boolean;
    hasTab: boolean;
}