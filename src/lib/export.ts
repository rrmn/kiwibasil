import { getAllAppointments, getAllSales, getAllWindows, getStaff } from './db.js';
import {
    generateAppointmentsCsv, generateAppointmentPartsCsv, generateSalesCsv,
    generateSaleLinesCsv, generateTransactionsCsv, generatePaymentsCsv,
    generateGratuitiesCsv, generateRefundsCsv, generateProcessedCsv,
} from './csv.js';
import { buildZip, type ZipEntry } from './zip.js';

export const EXPORT_FILES = [
    'mangomint-staff.json',
    'mangomint-appointments.csv',
    'mangomint-appointment-parts.csv',
    'mangomint-appointments.details.jsonl',
    'mangomint-sales.csv',
    'mangomint-sale-lines.csv',
    'mangomint-transactions.csv',
    'mangomint-payments.csv',
    'mangomint-gratuities.csv',
    'mangomint-refunds.csv',
    'mangomint-sale-details.jsonl',
    'mangomint-processed.csv',
] as const;

export const WINDOWS_FILE = 'mangomint-appointments.windows.jsonl';

export type ExportFileName = (typeof EXPORT_FILES)[number] | typeof WINDOWS_FILE;

interface ExportContext {
    staff: any;
    staffById: Record<string, any>;
    appts: any[];
    sales: any[];
    windows: any[];
}

async function loadContext(): Promise<ExportContext> {
    const [staff, appts, sales, windows] = await Promise.all([
        getStaff(),
        getAllAppointments(),
        getAllSales(),
        getAllWindows(),
    ]);
    return { staff, staffById: staff?.staffById ?? {}, appts, sales, windows };
}

const stripInternalId = (rec: any): any => {
    const { _id, ...rest } = rec;
    return rest;
};

export async function buildFile(name: ExportFileName, ctx?: ExportContext): Promise<string> {
    const c = ctx ?? (await loadContext());
    switch (name) {
        case 'mangomint-staff.json':
            return c.staff ? JSON.stringify(c.staff, null, 2) + '\n' : '{}\n';
        case 'mangomint-appointments.csv':
            return generateAppointmentsCsv(c.appts, c.staffById);
        case 'mangomint-appointment-parts.csv':
            return generateAppointmentPartsCsv(c.appts, c.staffById);
        case 'mangomint-appointments.details.jsonl':
            return c.appts.map((r) => JSON.stringify(stripInternalId(r))).join('\n') + (c.appts.length ? '\n' : '');
        case 'mangomint-sales.csv':
            return generateSalesCsv(c.sales);
        case 'mangomint-sale-lines.csv':
            return generateSaleLinesCsv(c.sales);
        case 'mangomint-transactions.csv':
            return generateTransactionsCsv(c.sales);
        case 'mangomint-payments.csv':
            return generatePaymentsCsv(c.sales);
        case 'mangomint-gratuities.csv':
            return generateGratuitiesCsv(c.sales);
        case 'mangomint-refunds.csv':
            return generateRefundsCsv(c.sales);
        case 'mangomint-sale-details.jsonl':
            return c.sales.map((r) => JSON.stringify(stripInternalId(r))).join('\n') + (c.sales.length ? '\n' : '');
        case 'mangomint-processed.csv':
            return generateProcessedCsv(c.sales, c.appts);
        case WINDOWS_FILE:
            return c.windows.map((r) => JSON.stringify(r)).join('\n') + (c.windows.length ? '\n' : '');
        default:
            throw new Error(`Unknown export file: ${name}`);
    }
}

function downloadBlob(blob: Blob, filename: string, saveAs: boolean): void {
    const url = URL.createObjectURL(blob);
    chrome.downloads.download({ url, filename, saveAs }, () => {
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
}

export async function downloadSingleFile(name: ExportFileName): Promise<void> {
    const content = await buildFile(name);
    downloadBlob(new Blob([content], { type: 'text/plain;charset=utf-8' }), name, true);
}

export async function downloadZip(onProgress?: (msg: string) => void): Promise<void> {
    const ctx = await loadContext();
    const enc = new TextEncoder();
    const entries: ZipEntry[] = [];

    const names: ExportFileName[] = [...EXPORT_FILES];
    if (ctx.windows.length > 0) names.push(WINDOWS_FILE);

    for (const name of names) {
        onProgress?.(`Building ${name}…`);
        entries.push({ name, data: enc.encode(await buildFile(name, ctx)) });
    }

    onProgress?.('Compressing…');
    const zip = buildZip(entries);

    const stamp = new Date().toISOString().replace(/[:T]/g, '').slice(0, 14);
    downloadBlob(new Blob([zip.buffer as ArrayBuffer], { type: 'application/zip' }), `mangomint-export-${stamp}.zip`, true);
    onProgress?.('Download started.');
}