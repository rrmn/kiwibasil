import {
    getAllAppointments, getAllSales, getAllWindows, getStaff, getColumnPrefs,
    getAllClients, getServiceCatalog, getCompanyInfo,
} from './db.js';
import { getSession } from './auth.js';
import { log } from './log.js';
import {
    ledgerSheet, depositsSheet, clientsSheet, appointmentsSheet, appointmentPartsSheet,
    salesSheet, saleLinesSheet, transactionsSheet, paymentsSheet, gratuitiesSheet,
    refundsSheet, staffSheet, locationsSheet, giftCardsSheet, storeCreditSheet,
    openSalesSheet, monthlySummarySheet, staffPerformanceSheet, 
    findUnknownShapes, pickColumns, friendlyHeader, sheetToCsv, type Sheet,
} from './sheets.js';
import { buildXlsx } from './xlsx.js';
import { buildZip, type ZipEntry } from './zip.js';
import type { CompanyInfo, ServiceCatalog } from '../types.js';

// ---------------------------------------------------------------------------
// Excel tab catalog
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
        id: 'ledger', sheetName: 'Sales Report', csvFile: 'mangomint-sales.csv',
        description: 'One row per appointment or standalone sale: status, revenue, cash, redemptions.',
        defaultSelected: true,
    },
    {
        id: 'deposits', sheetName: 'Deposits', csvFile: 'mangomint-deposits.csv',
        description: 'All deposit payments taken, with application details.',
        defaultSelected: true,
    },
    {
        id: 'clients', sheetName: 'Clients', csvFile: 'mangomint-clients.csv',
        description: 'Every client with revenue, cash, store credit, gift card balances.',
        defaultSelected: true,
    },
    {
        id: 'gift-cards', sheetName: 'Gift Cards', csvFile: 'mangomint-gift-cards.csv',
        description: 'Every gift card: value loaded, cash received, redemptions and live balance.',
        defaultSelected: true,
    },
    {
        id: 'store-credit', sheetName: 'Store Credit', csvFile: 'mangomint-store-credit.csv',
        description: 'Client account balances: top-ups, spending, refunds to credit and remaining balance.',
        defaultSelected: true,
    },
    {
        id: 'tips', sheetName: 'Tips', csvFile: 'mangomint-gratuities.csv',
        description: 'Tip per staff member per sale, ready for payroll.',
        defaultSelected: true,
    },
    {
        id: 'open-sales', sheetName: 'Open Sales', csvFile: 'mangomint-open-sales.csv',
        description: 'Sales that were never closed.',
        defaultSelected: true,
    },
    // Optional advanced sheets (not selected by default)
    {
        id: 'monthly-summary', sheetName: 'Monthly Summary', csvFile: 'mangomint-monthly-summary.csv',
        description: 'One row per month: revenue, clients, cancellations, YoY.',
        defaultSelected: false,
    },
    {
        id: 'staff-performance', sheetName: 'Staff Performance', csvFile: 'mangomint-staff-performance.csv',
        description: 'Revenue, gift card sales, tips, refunds and clients per team member.',
        defaultSelected: false,
    },
    {
        id: 'appointments', sheetName: 'Appointments', csvFile: 'mangomint-appointments.csv',
        description: 'Every appointment with client, staff, services, price and status.',
        defaultSelected: false,
    },
    {
        id: 'staff', sheetName: 'Staff', csvFile: 'mangomint-staff.csv',
        description: 'Everyone who ever worked for you, archived included.',
        defaultSelected: false,
    },
    {
        id: 'locations', sheetName: 'Locations', csvFile: 'mangomint-locations.csv',
        description: 'Your locations with address, timezone, taxes and appointment stats.',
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
        description: 'How each sale was paid: card, cash, gift cards, store credit, deposits, failures.',
        defaultSelected: false,
    },
    {
        id: 'transactions', sheetName: 'Transactions', csvFile: 'mangomint-transactions.csv',
        description: 'Raw money movements including refund links (for bookkeepers).',
        defaultSelected: false,
    },
];

// Hand-written friendly headers, keyed by raw column name. Columns not listed
// here fall back to friendlyHeader(). Keying by name (not position) keeps every
// header above its own column, also after the user hides columns.
const FRIENDLY_HEADERS: Record<string, Record<string, string>> = {
    'ledger': {
        appointment_id: 'Appointment ID',
        sale_id: 'Sale ID',
        row_type: 'Row type',
        appointment_date: 'Appointment date',
        appointment_status: 'Appointment status',
        sale_date: 'Sale date',
        sale_status: 'Sale status',
        client_name: 'Client',
        client_id: 'Client ID',
        location_id: 'Location ID',
        location_name: 'Location',
        staff_ids: 'Staff IDs',
        staff_names: 'Staff',
        service_revenue: 'Service revenue',
        retail_revenue: 'Retail revenue',
        tips: 'Tips',
        refunds: 'Refunds',
        net_sales: 'Net sales',
        gross_sales: 'Gross sales',
        cash_received_new: 'Cash received',
        deposit_applied: 'Deposit applied',
        gift_card_redeemed: 'Gift card redeemed',
        store_credit_redeemed: 'Store credit redeemed',
        cash_refunded: 'Cash refunded',
        net_cash: 'Net cash',
        outstanding_balance: 'Outstanding balance',
        payment_methods: 'Payment methods',
        notes: 'Notes',
    },
    'clients': {
        client_id: 'Client ID',
        first_name: 'First name',
        last_name: 'Last name',
        client_name: 'Client name',
        email: 'Email',
        phone: 'Phone',
        first_completed_appointment: 'First completed appointment',
        last_completed_appointment: 'Last completed appointment',
        future_appointments: 'Future appointments',
        future_appointment_value: 'Future appointment value',
        completed_appointments: 'Completed appointments',
        cancelled: 'Cancelled',
        no_shows: 'No-shows',
        total_sales: 'Total sales',
        service_revenue: 'Service revenue',
        retail_revenue: 'Retail revenue',
        tips: 'Tips',
        refunds: 'Refunds',
        net_sales: 'Net sales',
        gross_sales: 'Gross sales',
        cash_received: 'Cash received',
        deposits_collected: 'Deposits collected',
        cash_refunded: 'Cash refunded',
        net_cash: 'Net cash',
        outstanding_balance: 'Outstanding balance',
        store_credit_balance: 'Store credit balance',
        gift_card_balance: 'Gift card balance',
        staff_names: 'Staff names',
    },
};

/** The header Excel shows for a raw column of a tab. */
export function displayHeader(sheetId: string, rawColumn: string): string {
    return FRIENDLY_HEADERS[sheetId]?.[rawColumn] ?? friendlyHeader(rawColumn);
}

export const RAW_FILES = [
    'mangomint-staff.json',
    'mangomint-company.json',
    'mangomint-clients.jsonl',
    'mangomint-appointments.details.jsonl',
    'mangomint-sale-details.jsonl',
] as const;

export const WINDOWS_FILE = 'mangomint-appointments.windows.jsonl';

export type ExportFileName = (typeof RAW_FILES)[number] | typeof WINDOWS_FILE;

// ---------------------------------------------------------------------------
// Export context
// ---------------------------------------------------------------------------

interface ExportContext {
    staff: any;
    staffById: Record<string, any>;
    appts: any[];
    sales: any[];
    clients: any[];
    catalog: ServiceCatalog | null;
    company: CompanyInfo | null;
    windows: any[];
}

async function loadContext(): Promise<ExportContext> {
    const [staff, appts, sales, clients, catalog, company, windows] = await Promise.all([
        getStaff(),
        getAllAppointments(),
        getAllSales(),
        getAllClients(),
        getServiceCatalog(),
        getCompanyInfo(),
        getAllWindows(),
    ]);
    return {
        staff,
        staffById: staff?.staffById ?? {},
        appts,
        sales,
        clients,
        catalog: catalog ?? null,
        company: company ?? null,
        windows,
    };
}

function buildSheet(id: string, ctx: ExportContext): Sheet {
    switch (id) {
        case 'ledger': return ledgerSheet(ctx.sales, ctx.appts, ctx.company);
        case 'deposits': return depositsSheet(ctx.sales);
        case 'clients': return clientsSheet(ctx.clients, ctx.sales, ctx.appts, ctx.staffById);
        case 'monthly-summary': return monthlySummarySheet(ctx.sales, ctx.appts);
        case 'staff-performance': return staffPerformanceSheet(ctx.staff, ctx.sales, ctx.appts, ctx.company);
        case 'appointments': return appointmentsSheet(ctx.appts, ctx.staffById, ctx.catalog);
        case 'appointment-services': return appointmentPartsSheet(ctx.appts, ctx.staffById, ctx.catalog);
        case 'sales': return salesSheet(ctx.sales, ctx.company);
        case 'sale-items': return saleLinesSheet(ctx.sales);
        case 'transactions': return transactionsSheet(ctx.sales, ctx.company);
        case 'payments': return paymentsSheet(ctx.sales);
        case 'tips': return gratuitiesSheet(ctx.sales);
        case 'refunds': return refundsSheet(ctx.sales);
        case 'staff': return staffSheet(ctx.staff, ctx.sales, ctx.appts, ctx.company);
        case 'locations': return locationsSheet(ctx.appts, ctx.company);
        case 'gift-cards': return giftCardsSheet(ctx.sales, ctx.clients, ctx.company);
        case 'store-credit': return storeCreditSheet(ctx.sales, ctx.clients);
        case 'open-sales': return openSalesSheet(ctx.sales, ctx.company);
        default: throw new Error(`Unknown sheet: ${id}`);
    }
}

export async function getSheetColumns(sheetId: string): Promise<string[]> {
    const ctx = await loadContext();
    return buildSheet(sheetId, ctx).headers;
}

// ---------------------------------------------------------------------------
// Raw files
// ---------------------------------------------------------------------------

const stripInternalId = (rec: any): any => {
    const { _id, ...rest } = rec;
    return rest;
};

const jsonl = (rows: any[], strip: boolean): string =>
    rows.map((r) => JSON.stringify(strip ? stripInternalId(r) : r)).join('\n') + (rows.length ? '\n' : '');

export async function buildFile(name: ExportFileName, ctx?: ExportContext): Promise<string> {
    const c = ctx ?? (await loadContext());
    switch (name) {
        case 'mangomint-staff.json':
            return c.staff ? JSON.stringify(c.staff, null, 2) + '\n' : '{}\n';
        case 'mangomint-company.json':
            return c.company ? JSON.stringify(c.company, null, 2) + '\n' : '{}\n';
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

function companySlug(company: CompanyInfo | null): string {
    const slug = (company?.companyName ?? '').replace(/[^a-z0-9]+/gi, '').slice(0, 24);
    return slug || 'Mangomint';
}

export async function downloadSingleFile(name: ExportFileName): Promise<void> {
    const content = await buildFile(name);
    downloadBlob(new Blob([content], { type: 'text/plain;charset=utf-8' }), name, true);
}

function displaySheet(meta: SheetMeta, ctx: ExportContext, prefs: Record<string, string[]>): Sheet {
    const raw = pickColumns(buildSheet(meta.id, ctx), prefs[meta.id]);
    return {
        name: meta.sheetName,
        headers: raw.headers.map((h) => displayHeader(meta.id, h)),
        rows: raw.rows,
        moneyCols: raw.moneyCols,
    };
}

function readmeRows(ctx: ExportContext, sessionCid: string, metas: SheetMeta[]): (string | number)[][] {
    const c = ctx.company;
    const rows: (string | number)[][] = [
        ['Generated', new Date().toLocaleString()],
        ['Company', c?.companyName ?? 'unknown'],
        ['Website', c?.website ?? ''],
        ['Mangomint account', sessionCid],
        ['Currency', c?.currencyCode ?? ''],
        ['Company timezone', c?.timezone ?? ''],
        ['Locations', c ? c.locations.map((l) => l.name ?? `Location ${l.id}`).join('; ') : ''],
        ['Sales in this file', ctx.sales.length],
        ['Appointments in this file', ctx.appts.length],
        ['Clients in this file', ctx.clients.length],
    ];
    if (c) {
        if (c.otherPaymentSubMethods.length > 0) rows.push(['Other payment methods in use', c.otherPaymentSubMethods.join('; ')]);
        if (c.saleTipPercents.length > 0) rows.push(['Tip presets', c.saleTipPercents.map((p) => `${p}%`).join(', ')]);
        if (c.features.enableBalanceTrackedGiftCards === false) rows.push(['Gift cards', 'Balance-tracked gift cards are disabled for this account.']);
    }
    rows.push(
        ['', ''],
        ['Notes', 'All amounts are in the currency above. Appointment times are local to each location.'],
        ['Notes', 'Gift card sales and store credit top-ups are liabilities, not earned revenue. They appear in their own columns and never count as service or retail revenue.'],
        ['Notes', 'Gift card "value loaded" can exceed "cash received" when a promotion was applied. Balances are live from Mangomint at sync time.'],
        ['Notes', 'Store credit "derived remaining" = top-ups + refunds to credit − spent, computed from synced sales.'],
        ['', ''],
        ['Tab', 'What is inside'],
        ...metas.map((m) => [m.sheetName, m.description] as [string, string]),
        ['', ''],
        ['Privacy', 'All data was extracted and processed locally on this computer. Nothing was uploaded.'],
        ['KiwiBasil', 'kiwibasil.com'],
    );
    return rows;
}

async function warnUnknownShapes(ctx: ExportContext): Promise<void> {
    const unknown = findUnknownShapes(ctx.sales);
    if (unknown.length > 0) {
        await log('warn', `Mangomint has new data shapes: ${unknown.join(', ')}. Tell KiwiBasil, exports may be incomplete for those.`);
    }
}

export async function downloadExcel(selectedIds: string[], onProgress?: (msg: string) => void): Promise<void> {
    const ctx = await loadContext();
    const prefs = await getColumnPrefs();
    const session = await getSession();
    await warnUnknownShapes(ctx);

    const metas = EXCEL_SHEETS.filter((s) => selectedIds.includes(s.id));
    if (metas.length === 0) throw new Error('Select at least one tab.');

    const sheets: Sheet[] = [];
    for (const meta of metas) {
        onProgress?.(`Building "${meta.sheetName}"…`);
        sheets.push(displaySheet(meta, ctx, prefs));
    }

    const readme: Sheet = {
        name: 'READ ME',
        headers: ['KiwiBasil: Mangomint export', ''],
        rows: readmeRows(ctx, session ? String(session.cid) : 'unknown', metas),
    };

    onProgress?.('Creating Excel file…');
    const xlsx = buildXlsx([readme, ...sheets], { currencyCode: ctx.company?.currencyCode ?? null });
    downloadBlob(
        new Blob([xlsx.buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        `KiwiBasil-${companySlug(ctx.company)}-${stamp()}.xlsx`,
        false,
    );
    onProgress?.('Done. Check your downloads.');
}

export async function downloadZip(onProgress?: (msg: string) => void): Promise<void> {
    const ctx = await loadContext();
    const prefs = await getColumnPrefs();
    const session = await getSession();
    await warnUnknownShapes(ctx);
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
            headers: ['KiwiBasil: Mangomint export', ''],
            rows: readmeRows(ctx, session ? String(session.cid) : 'unknown', [...EXCEL_SHEETS]),
        },
        ...EXCEL_SHEETS.map((m) => displaySheet(m, ctx, prefs)),
    ];
    entries.push({
        name: `KiwiBasil-${companySlug(ctx.company)}-${stamp()}.xlsx`,
        data: buildXlsx(sheets, { currencyCode: ctx.company?.currencyCode ?? null }),
    });

    onProgress?.('Compressing…');
    const zip = buildZip(entries);
    downloadBlob(
        new Blob([zip.buffer as ArrayBuffer], { type: 'application/zip' }),
        `mangomint-export-${stamp()}.zip`,
        true,
    );
    onProgress?.('Download started.');
}

export async function downloadSheetCsv(sheetId: string): Promise<void> {
    const ctx = await loadContext();
    const prefs = await getColumnPrefs();
    const meta = EXCEL_SHEETS.find((s) => s.id === sheetId);
    if (!meta) throw new Error(`Unknown tab: ${sheetId}`);
    const raw = pickColumns(buildSheet(sheetId, ctx), prefs[sheetId]);
    downloadBlob(new Blob([sheetToCsv(raw)], { type: 'text/csv;charset=utf-8' }), meta.csvFile, true);
}