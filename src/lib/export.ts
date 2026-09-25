import { getAllAppointments, getAllSales, getAllWindows, getStaff } from './db.js';
import { getSession } from './auth.js';
import {
    appointmentsSheet, appointmentPartsSheet, salesSheet, saleLinesSheet, transactionsSheet,
    paymentsSheet, gratuitiesSheet, refundsSheet, processedSheet,
    sheetToCsv, friendlyHeader, type Sheet,
} from './sheets.js';
import { buildXlsx } from './xlsx.js';
import { buildZip, type ZipEntry } from './zip.js';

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
        description: 'One row per sale — services, retail, tips, refunds and status, linked to appointments.',
        defaultSelected: true,
    },
    {
        id: 'appointments', sheetName: 'Appointments', csvFile: 'mangomint-appointments.csv',
        description: 'Every appointment with client, staff, services, price and status.',
        defaultSelected: true,
    },
    {
        id: 'tips', sheetName: 'Tips', csvFile: 'mangomint-gratuities.csv',
        description: 'Tip per staff member per sale — ready for payroll.',
        defaultSelected: true,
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
        description: 'How each sale was paid — card, cash, deposits, failures.',
        defaultSelected: false,
    },
    {
        id: 'transactions', sheetName: 'Transactions', csvFile: 'mangomint-transactions.csv',
        description: 'Raw money movements including refund links (for bookkeepers).',
        defaultSelected: false,
    },
    {
        id: 'refunds', sheetName: 'Refunds', csvFile: 'mangomint-refunds.csv',
        description: 'Refund records (raw JSON detail).',
        defaultSelected: false,
    },
];

/** Hand-written friendly headers for the main tab; others use friendlyHeader(). */
const FRIENDLY_HEADERS: Record<string, string[]> = {
    'sales-report': [
        'Sale ID', 'Sale date', 'Appointment date', 'Appointment status', 'Sales channel', 'Client',
        'Staff', 'Service revenue', 'Retail revenue', 'Tips', 'Net revenue', 'Gross revenue',
        'Paid', 'Refunded', 'Status',
    ],
};

// ---------------------------------------------------------------------------
// Raw file catalog (advanced / developer parity with the bash scripts)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Data loading + sheet builders
// ---------------------------------------------------------------------------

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

function buildSheet(id: string, ctx: ExportContext): Sheet {
    switch (id) {
        case 'sales-report': return processedSheet(ctx.sales, ctx.appts);
        case 'appointments': return appointmentsSheet(ctx.appts, ctx.staffById);
        case 'tips': return gratuitiesSheet(ctx.sales);
        case 'sale-items': return saleLinesSheet(ctx.sales);
        case 'appointment-services': return appointmentPartsSheet(ctx.appts, ctx.staffById);
        case 'payments': return paymentsSheet(ctx.sales);
        case 'transactions': return transactionsSheet(ctx.sales);
        case 'refunds': return refundsSheet(ctx.sales);
        default: throw new Error(`Unknown sheet: ${id}`);
    }
}

const stripInternalId = (rec: any): any => {
    const { _id, ...rest } = rec;
    return rest;
};

const jsonl = (rows: any[], strip: boolean): string =>
    rows.map((r) => JSON.stringify(strip ? stripInternalId(r) : r)).join('\n') + (rows.length ? '\n' : '');

// ---------------------------------------------------------------------------
// Single raw files (advanced exports — same names/content as the bash scripts)
// ---------------------------------------------------------------------------

export async function buildFile(name: ExportFileName, ctx?: ExportContext): Promise<string> {
    const c = ctx ?? (await loadContext());
    switch (name) {
        case 'mangomint-staff.json':
            return c.staff ? JSON.stringify(c.staff, null, 2) + '\n' : '{}\n';
        case 'mangomint-appointments.csv':
            return sheetToCsv(appointmentsSheet(c.appts, c.staffById));
        case 'mangomint-appointment-parts.csv':
            return sheetToCsv(appointmentPartsSheet(c.appts, c.staffById));
        case 'mangomint-appointments.details.jsonl':
            return jsonl(c.appts, true);
        case 'mangomint-sales.csv':
            return sheetToCsv(salesSheet(c.sales));
        case 'mangomint-sale-lines.csv':
            return sheetToCsv(saleLinesSheet(c.sales));
        case 'mangomint-transactions.csv':
            return sheetToCsv(transactionsSheet(c.sales));
        case 'mangomint-payments.csv':
            return sheetToCsv(paymentsSheet(c.sales));
        case 'mangomint-gratuities.csv':
            return sheetToCsv(gratuitiesSheet(c.sales));
        case 'mangomint-refunds.csv':
            return sheetToCsv(refundsSheet(c.sales));
        case 'mangomint-sale-details.jsonl':
            return jsonl(c.sales, true);
        case 'mangomint-processed.csv':
            return sheetToCsv(processedSheet(c.sales, c.appts));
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

/** The product: one clean Excel workbook with the tabs the user selected. */
export async function downloadExcel(selectedIds: string[], onProgress?: (msg: string) => void): Promise<void> {
    const ctx = await loadContext();
    const session = await getSession();

    const metas = EXCEL_SHEETS.filter((s) => selectedIds.includes(s.id));
    if (metas.length === 0) throw new Error('Select at least one tab.');

    const sheets: Sheet[] = [];
    for (const meta of metas) {
        onProgress?.(`Building "${meta.sheetName}"…`);
        const sheet = buildSheet(meta.id, ctx);
        const friendly = FRIENDLY_HEADERS[meta.id];
        sheets.push({
            name: meta.sheetName,
            headers: friendly ?? sheet.headers.map(friendlyHeader),
            rows: sheet.rows,
        });
    }

    const readme: Sheet = {
        name: 'READ ME',
        headers: ['KiwiBasil — MangoMint export', ''],
        rows: [
            ['Generated', new Date().toLocaleString()],
            ['MangoMint account', session ? String(session.cid) : 'unknown'],
            ['Sales in this file', ctx.sales.length],
            ['Appointments in this file', ctx.appts.length],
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
        true,
    );
    onProgress?.('Done — check your downloads.');
}

/** Advanced: everything as raw CSV/JSON files in one ZIP (plus the full Excel workbook). */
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

    onProgress?.('Adding Excel workbook…');
    const sheets: Sheet[] = [
        {
            name: 'READ ME',
            headers: ['KiwiBasil — MangoMint export', ''],
            rows: [
                ['Generated', new Date().toLocaleString()],
                ['Sales in this file', ctx.sales.length],
                ['Appointments in this file', ctx.appts.length],
                ['', ''],
                ['Tab', 'What is inside'],
                ...EXCEL_SHEETS.map((m) => [m.sheetName, m.description] as [string, string]),
            ],
        },
        ...EXCEL_SHEETS.map((m) => {
            const s = buildSheet(m.id, ctx);
            const friendly = FRIENDLY_HEADERS[m.id];
            return { name: m.sheetName, headers: friendly ?? s.headers.map(friendlyHeader), rows: s.rows };
        }),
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