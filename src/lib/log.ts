import type { LogEntry } from '../types.js';

const KEY = 'mm-log';
const MAX = 400;

export async function log(level: LogEntry['level'], msg: string): Promise<void> {
    try {
        const entry: LogEntry = { ts: new Date().toISOString(), level, msg };
        const cur: LogEntry[] = (await chrome.storage.local.get(KEY))[KEY] ?? [];
        cur.push(entry);
        if (cur.length > MAX) cur.splice(0, cur.length - MAX);
        await chrome.storage.local.set({ [KEY]: cur });
    } catch {
        /* logging must never break a job */
    }
}

export async function getLogs(): Promise<LogEntry[]> {
    return (await chrome.storage.local.get(KEY))[KEY] ?? [];
}

export async function clearLogs(): Promise<void> {
    await chrome.storage.local.remove(KEY);
}