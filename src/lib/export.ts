import {
    getAllAppointments, getAllSales, getAllWindows, getStaff, getColumnPrefs,
    getAllClients, getServiceCatalog,
} from './db.js';
import { getSession } from './auth.js';
import {
    appointmentsSheet, appointmentPartsSheet, salesSheet, saleLinesSheet, transactionsSheet,
    paymentsSheet, gratuitiesSheet, refundsSheet, processedSheet, staffSheet, clientsSheet,
    locationsSheet, sheetToCsv, friendlyHeader, pickColumns, type Sheet,
} from './sheets.js';
import { buildXlsx } from './xlsx.js';
import { buildZip, type ZipEntry } from './zip.js';
import type { ServiceCatalog } from '../types.js';

// ---------------------------------------------------------------------------
// Excel tab catalog (friendly layer)
// ---------------------------------------------------------------------------

export interface SheetMeta {
    id: string;
    sheetName: string;
    csvFile: string;
    description: string;
    defaultSelected: boolean;
}

export const EXCEL_SHEETS: SheetMeta[] = [
    {
        id: 'sales-report', sheetName: 'Sales Report', csvFile: 'mangomint-processed.csv',
        description: 'One row per sale: services, retail, tips, refunds and status, linked to appointments.',
        defaultSelected: true,
    },
    {
        id: 'appointments', sheetName: 'Appointments', csvFile: 'mangomint-appointments.csv',
        description: 'Every appointment with client, staff, services, price and status.',
        defaultSelected: true,
    },
    {
        id: 'clients', sheetName: 'Clients', csvFile: 'mangomint-clients.csv',
        description: 'Every client: contact info, notes, first and last visit, spend, tips, refunds.',
        defaultSelected: true,
    },
    {
        id: 'staff', sheetName: 'Staff', csvFile: 'mangomint-staff.csv',
        description: 'Everyone who ever worked for you, including archived profiles recovered from history.',
        defaultSelected: true,
    },
    {
        id: 'tips', sheetName: 'Tips', csvFile: 'mangomint-gratuities.csv',
        description: 'Tip per staff member per sale, ready for payroll.',
        defaultSelected: true,
    },
    {
        id: 'locations', sheetName: 'Locations', csvFile: 'mangomint-locations.csv',
        description: 'Your locations with names, recovered from appointment data.',
        defaultSelected: false,
    },
    {
        id: 'refunds', sheetName: 'Refunds', csvFile: 'mangomint-refunds.csv',
        description: 'Every refund with client, date, amount, method and refunded items.',
        defaultSelected: false,
    },
    {
        id: 'sale-items', sheetName: 'Sale Items', csvFile: 'mangomint-sale-lines.csv',
        description: 'Every service and product sold, with discounts and offers.',
        defaultSelected: false,
    },
    {
        id: 'appointment-services', sheetName: 'Appointment Services', csvFile: 'mangomint-appointment-parts.csv',
        description: 'Each service inside an appointment (durations, staff, price).',
        defaultSelected: false,
    },
    {
        id: 'payments', sheetName: 'Payments', csvFile: 'mangomint-payments.csv',
        description: 'How each sale was paid: card, cash, deposits, failures.',
        defaultSelected: false,
    },
    {
        id: 'transactions', sheetName: 'Transactions', csvFile: 'mangomint-transactions.csv',
        description: 'Raw money movements including refund links (for bookkeepers).',
        defaultSelected: false,
    },
];

/** Hand-written friendly headers; others use friendlyHeader(). */
const FRIENDLY_HEADERS: Record<string, string[]> = {
    'sales-report': [
        'Sale ID', 'Sale date', 'Appointment date', 'Appointment status', 'Sales channel', 'Client',
        'Staff', 'Service revenue', 'Retail revenue', 'Tips', 'Net revenue', 'Gross revenue',
        'Paid', 'Refunded', 'Status',
    ],
};

// ---------------------------------------------------------------------------
// Raw backup files (the actual database; everything else is regenerable)
// ---------------------------------------------------------------------------

export const RAW_FILES = [
    'mangomint-staff.json',
    'mangomint-clients.jsonl',
    'mangomint-appointments.details.jsonl',
    'mangomint-sale-details.jsonl',
] as const;

export const WINDOWS_FILE = 'mangomint-appointments.windows.jsonl';

export type ExportFileName = (typeof RAW_FILES)[number] | typeof WINDOWS_FILE;

// ---------------------------------------------------------------------------
// Data loading + sheet builders
// ---------------------------------------------------------------------------

interface ExportContext {
    staff: any;
    staffById: Record<string, any>;
    appts: any[];
    sales: any[];
    clients: any[];
    catalog: ServiceCatalog | null;
    windows: any[];
}

async function loadContext(): Promise<ExportContext> {
    const [staff, appts, sales, clients, catalog, windows] = await Promise.all([
        getStaff(),
        getAllAppointments(),
        getAllSales(),
        getAllClients(),
        getServiceCatalog(),
        getAllWindows(),
    ]);
    return { staff, staffById: staff?.staffById ?? {}, appts, sales, clients, catalog: catalog ?? null, windows };
}

function buildSheet(id: string, ctx: ExportContext): Sheet {
    switch (id) {
        case 'sales-report': return processedSheet(ctx.sales, ctx.appts);
        case 'appointments': return appointmentsSheet(ctx.appts, ctx.staffById, ctx.catalog);
        case 'clients': return clientsSheet(ctx.clients, ctx.sales, ctx.appts, ctx.staffById);
        case 'staff': return staffSheet(ctx.staff, ctx.sales, ctx.appts);
        case 'tips': return gratuitiesSheet(ctx.sales);
        case 'locations': return locationsSheet(ctx.appts);
        case 'refunds': return refundsSheet(ctx.sales);
        case 'sale-items': return saleLinesSheet(ctx.sales);
        case 'appointment-services': return appointmentPartsSheet(ctx.appts, ctx.staffById, ctx.catalog);
        case 'payments': return paymentsSheet(ctx.sales);
        case 'transactions': return transactionsSheet(ctx.sales);
        default: throw new Error(`Unknown sheet: ${id}`);
    }
}

/** Default (full) column list for a tab, for the column editor. */
export async function getSheetColumns(sheetId: string): Promise<string[]> {
    const ctx = await loadContext();
    return buildSheet(sheetId, ctx).headers;
}

const stripInternalId = (rec: any): any => {
    const { _id, ...rest } = rec;
    return rest;
};

const jsonl = (rows: any[], strip: boolean): string =>
    rows.map((r) => JSON.stringify(strip ? stripInternalId(r) : r)).join('\n') + (rows.length ? '\n' : '');

// ---------------------------------------------------------------------------
// Single raw files (backup copies of the local database)
// ---------------------------------------------------------------------------

export async function buildFile(name: ExportFileName, ctx?: ExportContext): Promise<string> {
    const c = ctx ?? (await loadContext());
    switch (name) {
        case 'mangomint-staff.json':
            return c.staff ? JSON.stringify(c.staff, null, 2) + '\n' : '{}\n';
        case 'mangomint-clients.jsonl':
            return jsonl(c.clients, true);
        case 'mangomint-appointments.details.jsonl':
            return jsonl(c.appts, true);
        case 'mangomint-sale-details.jsonl':
            return jsonl(c.sales, true);
        case WINDOWS_FILE:
            return jsonl(c.windows, false);
        default:
            throw new Error(`Unknown export file: ${name}`);
    }
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

function downloadBlob(blob: Blob, filename: string, saveAs: boolean): void {
    const url = URL.createObjectURL(blob);
    chrome.downloads.download({ url, filename, saveAs }, () => {
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
}

function stamp(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export async function downloadSingleFile(name: ExportFileName): Promise<void> {
    const content = await buildFile(name);
    downloadBlob(new Blob([content], { type: 'text/plain;charset=utf-8' }), name, true);
}

function displaySheet(meta: SheetMeta, ctx: ExportContext, prefs: Record<string, string[]>): Sheet {
    const raw = pickColumns(buildSheet(meta.id, ctx), prefs[meta.id]);
    const friendly = FRIENDLY_HEADERS[meta.id];
    return {
        name: meta.sheetName,
        headers: friendly ?? raw.headers.map(friendlyHeader),
        rows: raw.rows,
    };
}

/** The product: one clean Excel workbook with the tabs the user selected. */
export async function downloadExcel(selectedIds: string[], onProgress?: (msg: string) => void): Promise<void> {
    const ctx = await loadContext();
    const prefs = await getColumnPrefs();
    const session = await getSession();

    const metas = EXCEL_SHEETS.filter((s) => selectedIds.includes(s.id));
    if (metas.length === 0) throw new Error('Select at least one tab.');

    const sheets: Sheet[] = [];
    for (const meta of metas) {
        onProgress?.(`Building "${meta.sheetName}"…`);
        sheets.push(displaySheet(meta, ctx, prefs));
    }

    const readme: Sheet = {
        name: 'READ ME',
        headers: ['KiwiBasil: MangoMint export', ''],
        rows: [
            ['Generated', new Date().toLocaleString()],
            ['MangoMint account', session ? String(session.cid) : 'unknown'],
            ['Sales in this file', ctx.sales.length],
            ['Appointments in this file', ctx.appts.length],
            ['Clients in this file', ctx.clients.length],
            ['', ''],
            ['Tab', 'What is inside'],
            ...metas.map((m) => [m.sheetName, m.description] as [string, string]),
            ['', ''],
            ['Privacy', 'All data was extracted and processed locally on this computer. Nothing was uploaded.'],
            ['KiwiBasil', 'kiwibasil.com'],
        ],
    };

    onProgress?.('Creating Excel file…');
    const xlsx = buildXlsx([readme, ...sheets]);
    downloadBlob(
        new Blob([xlsx.buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        `KiwiBasil-MangoMint-${stamp()}.xlsx`,
        false,
    );
    onProgress?.('Done. Check your downloads.');
}

/** Advanced: backup of the local database plus the full Excel workbook. */
export async function downloadZip(onProgress?: (msg: string) => void): Promise<void> {
    const ctx = await loadContext();
    const prefs = await getColumnPrefs();
    const enc = new TextEncoder();
    const entries: ZipEntry[] = [];

    const names: ExportFileName[] = [...RAW_FILES];
    if (ctx.windows.length > 0) names.push(WINDOWS_FILE);

    for (const name of names) {
        onProgress?.(`Building ${name}…`);
        entries.push({ name, data: enc.encode(await buildFile(name, ctx)) });
    }

    onProgress?.('Adding Excel workbook…');
    const sheets: Sheet[] = [
        {
            name: 'READ ME',
            headers: ['KiwiBasil: MangoMint export', ''],
            rows: [
                ['Generated', new Date().toLocaleString()],
                ['Sales in this file', ctx.sales.length],
                ['Appointments in this file', ctx.appts.length],
                ['Clients in this file', ctx.clients.length],
                ['', ''],
                ['Tab', 'What is inside'],
                ...EXCEL_SHEETS.map((m) => [m.sheetName, m.description] as [string, string]),
            ],
        },
        ...EXCEL_SHEETS.map((m) => displaySheet(m, ctx, prefs)),
    ];
    entries.push({ name: `KiwiBasil-MangoMint-${stamp()}.xlsx`, data: buildXlsx(sheets) });

    onProgress?.('Compressing…');
    const zip = buildZip(entries);
    downloadBlob(
        new Blob([zip.buffer as ArrayBuffer], { type: 'application/zip' }),
        `mangomint-export-${stamp()}.zip`,
        true,
    );
    onProgress?.('Download started.');
}

/** CSV export honors the same column layout as the Excel tab. */
export async function downloadSheetCsv(sheetId: string): Promise<void> {
    const ctx = await loadContext();
    const prefs = await getColumnPrefs();
    const meta = EXCEL_SHEETS.find((s) => s.id === sheetId);
    if (!meta) throw new Error(`Unknown tab: ${sheetId}`);
    const raw = pickColumns(buildSheet(sheetId, ctx), prefs[sheetId]);
    downloadBlob(new Blob([sheetToCsv(raw)], { type: 'text/csv;charset=utf-8' }), meta.csvFile, true);
}