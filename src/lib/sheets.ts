import type { CompanyInfo, ServiceCatalog } from '../types.js';
import { todayLocalISO } from './dates.js';

export type Cell = string | number | boolean | null;

export interface Sheet {
    name: string;
    headers: string[];
    rows: Cell[][];
    moneyCols?: number[];
}

// ---------------------------------------------------------------------------
// Serialization helpers
// ---------------------------------------------------------------------------

export function csvEscape(v: Cell): string {
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
    return '"' + v.replace(/"/g, '""') + '"';
}

export function sheetToCsv(sheet: Sheet): string {
    const lines = [sheet.headers.map(csvEscape).join(',')];
    for (const row of sheet.rows) lines.push(row.map(csvEscape).join(','));
    return lines.join('\n') + '\n';
}

export function friendlyHeader(h: string): string {
    const SPECIAL: Record<string, string> = {
        id: 'ID', ids: 'IDs', uuid: 'UUID', json: 'JSON', pct: '%', mins: 'min',
        at: 'at', url: 'URL', api: 'API',
    };
    const words = h.split('_').map((w) => SPECIAL[w] ?? (w ? w[0].toUpperCase() + w.slice(1) : w));
    return words.join(' ').replace(/ at Local\b/g, ' (local)').replace(/ At Local\b/g, ' (local)');
}

export function pickColumns(sheet: Sheet, selected?: string[]): Sheet {
    if (!selected || selected.length === 0) return sheet;
    const idx: number[] = [];
    for (const name of selected) {
        const i = sheet.headers.indexOf(name);
        if (i >= 0) idx.push(i);
    }
    if (idx.length === 0) return sheet;
    const money = new Set(sheet.moneyCols ?? []);
    const remappedMoney = idx.map((old, newPos) => (money.has(old) ? newPos : -1)).filter((i) => i >= 0);
    return {
        name: sheet.name,
        headers: idx.map((i) => sheet.headers[i]),
        rows: sheet.rows.map((r) => idx.map((i) => r[i] ?? null)),
        moneyCols: remappedMoney.length > 0 ? remappedMoney : undefined,
    };
}

// ---------------------------------------------------------------------------
// jq‑style helpers
// ---------------------------------------------------------------------------

export function joinValues(arr: any[]): string {
    const seen = new Set<string>();
    for (const v of arr) {
        if (v === null || v === undefined || v === '') continue;
        seen.add(String(v));
    }
    return [...seen].sort().join('; ');
}

export function uniqStable(arr: any[]): any[] {
    const seen = new Set<any>();
    const out: any[] = [];
    for (const v of arr) {
        if (v === null || v === undefined || v === '') continue;
        if (seen.has(v)) continue;
        seen.add(v);
        out.push(v);
    }
    return out;
}

export function joinedStable(arr: any[]): string {
    return uniqStable(arr).map(String).join('; ');
}

export function fullName(client: any): string {
    return [client?.firstName ?? '', client?.lastName ?? ''].filter((s) => s !== '').join(' ');
}

export function staffNameFromDirectory(id: any, staffById: Record<string, any>): string | null {
    if (id === null || id === undefined) return null;
    const key = String(id);
    const s = staffById?.[key];
    if (s == null) return `Staff #${key}`;
    const name = [s.firstName ?? '', s.lastName ?? ''].filter((x) => x !== '').join(' ');
    return name === '' ? `Staff #${key}` : name;
}

function serviceName(id: any, catalog?: ServiceCatalog | null): string | null {
    if (id === null || id === undefined) return null;
    return catalog?.servicesById?.[String(id)]?.name ?? null;
}

const num = (v: any): number => {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return v;
    if (typeof v === 'string') {
        const n = Number(v);
        return Number.isNaN(n) ? 0 : n;
    }
    return 0;
};

const positive = (v: number) => Math.abs(v);
const moneyNum = (v: any): number => Math.round(num(v) * 100) / 100;
const toNum = (v: any): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isNaN(n) ? null : n;
};
const dateOnly = (v: any): string | null =>
    typeof v === 'string' && v.length >= 10 ? v.slice(0, 10) : null;

const personName = (p: any): string | null => {
    const name = [p?.firstName ?? '', p?.lastName ?? ''].filter((s: string) => s !== '').join(' ');
    return name === '' ? null : name;
};

// ---------------------------------------------------------------------------
// Closed shape sets — verified against live sale details
// ---------------------------------------------------------------------------

const KNOWN_LINE_TYPES = new Set(['Service', 'Product', 'GiftCard', 'AccountBalance']);
const KNOWN_PAYMENT_METHODS = new Set(['Other', 'Card', 'Cash', 'GiftCard', 'ClientAccountBalance']);
const KNOWN_TX_TYPES = new Set(['Payment', 'Refund']);

export function findUnknownShapes(salesDetails: any[]): string[] {
    const unknown = new Set<string>();
    for (const rec of salesDetails) {
        const saleData = rec.saleData ?? {};
        for (const line of saleData.lines?.list ?? []) {
            const lineType = String(line?.type ?? '');
            if (!KNOWN_LINE_TYPES.has(lineType)) unknown.add(`sale line type "${lineType}"`);
        }
        for (const payment of saleData.payments?.list ?? []) {
            const method = String(payment?.paymentMethod ?? '');
            if (!KNOWN_PAYMENT_METHODS.has(method)) unknown.add(`payment method "${method}"`);
        }
        for (const tx of Object.values(saleData.saleTransactions?.byId ?? {}) as Record<string, any>[]) {
            const txType = String(tx?.transactionType ?? '');
            if (!KNOWN_TX_TYPES.has(txType)) unknown.add(`transaction type "${txType}"`);
        }
    }
    return [...unknown].sort();
}

// ---------------------------------------------------------------------------
// Company / Location helpers
// ---------------------------------------------------------------------------

export function companyLocationName(id: any, company?: CompanyInfo | null): string | null {
    if (id === null || id === undefined) return null;
    const loc = company?.locations?.find((l) => l.id === Number(id));
    return loc ? loc.name ?? `Location ${loc.id}` : null;
}

function locationTimezone(id: any, company?: CompanyInfo | null): string | null {
    if (id === null || id === undefined) return company?.timezone ?? null;
    return company?.locations?.find((l) => l.id === Number(id))?.timezone ?? company?.timezone ?? null;
}

function tzLocalDate(v: any, tz: string | null | undefined): string | null {
    const fallback = dateOnly(v);
    if (typeof v !== 'string' || !tz) return fallback;
    const ts = Date.parse(v);
    if (Number.isNaN(ts)) return fallback;
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ts);
    } catch {
        return fallback;
    }
}

function staffLocationNames(company?: CompanyInfo | null): Map<number, string> {
    const out = new Map<number, string>();
    if (!company) return out;
    const nameOf = (id: number): string => company.locations.find((l) => l.id === id)?.name ?? `Location ${id}`;
    const byStaff = new Map<number, string[]>();
    for (const [locId, ids] of Object.entries(company.staffIdsByLocationId ?? {})) {
        for (const sid of ids ?? []) {
            const arr = byStaff.get(Number(sid)) ?? [];
            arr.push(nameOf(Number(locId)));
            byStaff.set(Number(sid), arr);
        }
    }
    for (const [sid, names] of byStaff) out.set(sid, joinValues(names));
    return out;
}

function recoverStaffNames(salesDetails: any[], appts: any[]): Map<number, string> {
    const recovered = new Map<number, string>();
    for (const rec of salesDetails) {
        const assoc: Record<string, string> = rec?.saleData?.associatedStaffNamesById ?? {};
        for (const [id, name] of Object.entries(assoc)) {
            if (name) recovered.set(Number(id), name);
        }
    }
    for (const a of appts) {
        for (const part of a?.appointmentParts ?? []) {
            if (part?.staffId != null && part?.staffFullName) recovered.set(Number(part.staffId), String(part.staffFullName));
            if (part?.additionalStaffId != null && part?.additionalStaffFullName) recovered.set(Number(part.additionalStaffId), String(part.additionalStaffFullName));
        }
        for (const [i, id] of (a?._fetchedViaStaffIds ?? []).entries()) {
            const nm = (a?._fetchedViaStaffNames ?? [])[i];
            if (id != null && nm) recovered.set(Number(id), String(nm));
        }
    }
    return recovered;
}

// ---------------------------------------------------------------------------
// Existing sheets (unchanged, just variable naming consistency)
// ---------------------------------------------------------------------------

export function locationsSheet(appts: any[], company?: CompanyInfo | null): Sheet {
    const sheet: Sheet = {
        name: 'Locations',
        headers: [
            'location_id', 'location_name', 'booking_app_alias', 'address', 'city', 'state', 'zip',
            'country', 'phone', 'email', 'timezone', 'service_tax_pct', 'product_tax_pct', 'virtual',
            'opened_at', 'staff_count', 'phone_numbers', 'appointments', 'first_appointment', 'last_appointment',
        ],
        rows: [],
    };
    const stats = new Map<number, { name: string | null; count: number; first: string | null; last: string | null }>();
    for (const a of appts) {
        if (a?.locationId == null) continue;
        const id = Number(a.locationId);
        let g = stats.get(id);
        if (!g) { g = { name: null, count: 0, first: null, last: null }; stats.set(id, g); }
        g.count += 1;
        const nm = a.locationName ?? a.location?.name ?? null;
        if (nm && !g.name) g.name = nm;
        const day = dateOnly(a.startAtLocal);
        if (day) {
            if (g.first === null || day < g.first) g.first = day;
            if (g.last === null || day > g.last) g.last = day;
        }
    }
    const ids = new Set<number>([...(company?.locations ?? []).map((l) => l.id), ...stats.keys()]);
    const rows: Cell[][] = [];
    for (const id of [...ids].sort((a, b) => a - b)) {
        const loc = company?.locations?.find((l) => l.id === id);
        const st = stats.get(id);
        const staffCount = company?.staffIdsByLocationId?.[String(id)]?.length ?? null;
        const phones = (company?.phoneNumbers ?? [])
            .filter((p) => p.locationIds.includes(id))
            .map((p) => p.number);
        const address = [loc?.addressLine1, loc?.addressLine2].filter((s) => s != null && s !== '').join(', ') || null;
        rows.push([
            id,
            loc?.name ?? st?.name ?? `Location ${id}`,
            loc?.bookingAppAlias ?? null,
            address,
            loc?.city ?? null,
            loc?.state ?? null,
            loc?.zip ?? null,
            loc?.country ?? company?.countryCode ?? null,
            loc?.phone ?? null,
            loc?.email ?? null,
            loc?.timezone ?? null,
            loc?.serviceTaxPct ?? null,
            loc?.productTaxPct ?? null,
            loc ? loc.virtual : null,
            loc?.createdAt ?? null,
            staffCount,
            phones.length > 0 ? joinValues(phones) : null,
            st?.count ?? 0,
            st?.first ?? null,
            st?.last ?? null,
        ]);
    }
    sheet.rows = rows;
    return sheet;
}

export function staffSheet(staffResponse: any, salesDetails: any[], appts: any[], company?: CompanyInfo | null): Sheet {
    const sheet: Sheet = {
        name: 'Staff',
        headers: [
            'staff_id', 'first_name', 'last_name', 'display_name', 'email', 'phone',
            'role', 'location_ids', 'location_names', 'archived', 'source',
        ],
        rows: [],
    };
    const byId: Record<string, any> = staffResponse?.staffById ?? {};
    const activeIds = new Set<number>((staffResponse?.staffIdList ?? []).map(Number));
    const archivedIds = new Set<number>(
        (Object.values(staffResponse?.listMetadata?.archivedStaffIdsByLocationId ?? {}).flat() as any[]).map(Number),
    );
    const locNames = staffLocationNames(company);

    const rows = Object.values(byId).map((s: any): Cell[] => {
        const id = Number(s?.id);
        return [
            s?.id ?? null,
            s?.firstName ?? null,
            s?.lastName ?? null,
            personName(s) ?? `Staff #${s?.id ?? '?'}`,
            s?.email ?? s?.emailAddress ?? null,
            s?.phone ?? s?.phoneNumber ?? s?.mobilePhone ?? null,
            s?.role ?? s?.roleName ?? s?.position ?? null,
            joinValues(s?.locationIds ?? s?.locations ?? []),
            locNames.get(id) ?? null,
            s?.archived != null ? !!s.archived : archivedIds.has(id),
            'profile',
        ];
    });

    const knownIds = new Set<number>([
        ...Object.keys(byId).map(Number),
        ...activeIds,
        ...archivedIds,
    ]);

    const recovered = recoverStaffNames(salesDetails, appts);

    for (const [id, name] of recovered) {
        if (knownIds.has(id)) continue;
        const parts = name.split(' ').filter((x) => x !== '');
        rows.push([
            id,
            parts[0] ?? null,
            parts.length > 1 ? parts.slice(1).join(' ') : null,
            name,
            null,
            null,
            null,
            null,
            locNames.get(id) ?? null,
            true,
            'history',
        ]);
    }

    for (const id of archivedIds) {
        if (knownIds.has(id) || recovered.has(id)) continue;
        rows.push([id, null, null, `Staff #${id}`, null, null, null, null, locNames.get(id) ?? null, true, 'id only']);
    }

    rows.sort((x, y) => Number(x[0]) - Number(y[0]));
    sheet.rows = rows;
    return sheet;
}

export function appointmentsSheet(appts: any[], staffById: Record<string, any>, catalog?: ServiceCatalog | null): Sheet {
    const sheet: Sheet = {
        name: 'Appointments',
        headers: [
            'appointment_id', 'start_at_local', 'end_at_local', 'duration_mins', 'workflow_status',
            'sale_id', 'location_id', 'location_name', 'appointment_group_id', 'total_price', 'part_count',
            'service_ids', 'service_names', 'staff_ids', 'staff_names', 'additional_staff_ids', 'additional_staff_names',
            'resource_ids', 'client_id', 'client_name', 'client_first_name', 'client_last_name',
            'client_email', 'client_phone', 'client_normalized_phone', 'client_source', 'client_notes',
            'is_first_appointment', 'created_at', 'created_by_id', 'created_by_name',
            'updated_at', 'updated_by_id', 'updated_by_name', 'finalized_at', 'finalize_deadline_at',
            'cancelled_at', 'cancellation_type', 'cancelled_by', 'cancelled_by_name',
            'can_modify_appointment', 'appointment_notes',
            'online_booking_first_name', 'online_booking_last_name', 'online_booking_email',
            'online_booking_phone', 'online_booking_normalized_phone',
            'online_booking_booked_for_first_name', 'online_booking_booked_for_last_name',
            'online_booking_address_line1', 'online_booking_address_line2', 'online_booking_address_city',
            'online_booking_address_state', 'online_booking_address_province', 'online_booking_address_zipcode',
            'open_conversation_id', 'self_check_in_clicked_at', 'self_check_in_staff_ready_sent_at',
            'waiting_status_start_at', 'fetched_via_staff_ids', 'fetched_via_staff_names',
        ],
        rows: [],
        moneyCols: [9],
    };

    for (const a of appts) {
        const parts: any[] = a.appointmentParts ?? [];
        const staffIds = uniqStable(parts.map((p) => p.staffId).filter((v) => v != null));
        const additionalStaffIds = uniqStable(parts.map((p) => p.additionalStaffId).filter((v) => v != null));
        const ends = parts.map((p) => p.endAtLocal).filter((v) => v != null);
        const endAtLocal = ends.length === 0 ? null : ends.reduce((m, x) => (x > m ? x : m));
        const duration = parts.length === 0 ? 0 : parts.reduce((s, p) => s + (p.durationInMins ?? 0), 0);

        sheet.rows.push([
            a.id ?? a._appointmentId,
            a.startAtLocal ?? null,
            endAtLocal,
            duration,
            a.workflowStatus ?? null,
            a.saleId ?? null,
            a.locationId ?? null,
            a.locationName ?? a.location?.name ?? null,
            a.appointmentGroupId ?? null,
            a.totalPrice ?? null,
            parts.length,
            joinValues(parts.map((p) => p.serviceId)),
            joinValues(parts.map((p) => serviceName(p.serviceId, catalog))),
            joinValues(staffIds),
            joinValues(staffIds.map((id) => staffNameFromDirectory(id, staffById))),
            joinValues(additionalStaffIds),
            joinValues(additionalStaffIds.map((id) => staffNameFromDirectory(id, staffById))),
            joinValues([...(a.resourceIds ?? []), ...parts.flatMap((p) => p?.resourceIds ?? [])]),
            a.client?.id ?? null,
            fullName(a.client ?? {}),
            a.client?.firstName ?? null,
            a.client?.lastName ?? null,
            a.client?.email ?? null,
            a.client?.phone ?? null,
            a.client?.normalizedPhone ?? null,
            a.client?.source ?? null,
            a.client?.notes ?? null,
            a.isFirstAppointment ?? null,
            a.createdAt ?? null,
            a.createdById ?? null,
            a.createdByFullName ?? null,
            a.updatedAt ?? null,
            a.updatedById ?? null,
            a.updatedByFullName ?? null,
            a.finalizedAt ?? null,
            a.finalizeDeadlineAt ?? null,
            a.cancelledAt ?? null,
            a.cancellationType ?? null,
            a.cancelledBy ?? null,
            a.cancelledByFullName ?? null,
            a.canModifyAppointment ?? null,
            a.notes ?? null,
            a.onlineBookingFirstName ?? null,
            a.onlineBookingLastName ?? null,
            a.onlineBookingEmail ?? null,
            a.onlineBookingPhone ?? null,
            a.onlineBookingNormalizedPhone ?? null,
            a.onlineBookingBookedForFirstName ?? null,
            a.onlineBookingBookedForLastName ?? null,
            a.onlineBookingAddressLine1 ?? null,
            a.onlineBookingAddressLine2 ?? null,
            a.onlineBookingAddressCity ?? null,
            a.onlineBookingAddressState ?? null,
            a.onlineBookingAddressProvince ?? null,
            a.onlineBookingAddressZipcode ?? null,
            a.openConversationId ?? null,
            a.selfCheckInClickedAt ?? null,
            a.selfCheckInStaffReadySentAt ?? null,
            a.waitingStatusStartAt ?? null,
            joinValues(a._fetchedViaStaffIds ?? []),
            joinValues(a._fetchedViaStaffNames ?? []),
        ]);
    }
    return sheet;
}

export function appointmentPartsSheet(appts: any[], staffById: Record<string, any>, catalog?: ServiceCatalog | null): Sheet {
    const sheet: Sheet = {
        name: 'Appointment Services',
        headers: [
            'appointment_id', 'appointment_start_at_local', 'workflow_status', 'sale_id', 'location_id',
            'client_id', 'client_name', 'part_index', 'part_start_at_local', 'part_end_at_local',
            'duration_mins', 'processing_time_duration', 'finishing_time_duration',
            'pre_buffer_duration', 'post_buffer_duration', 'service_id', 'service_name', 'staff_id', 'staff_name',
            'additional_staff_id', 'additional_staff_name', 'staff_requested_type',
            'additional_staff_requested_type', 'price', 'user_adjusted_time', 'resource_ids',
            'service_option_ids', 'service_addon_count', 'service_customization_count',
        ],
        rows: [],
        moneyCols: [23],
    };

    for (const a of appts) {
        const parts: any[] = a.appointmentParts ?? [];
        parts.forEach((part, idx) => {
            sheet.rows.push([
                a.id ?? a._appointmentId,
                a.startAtLocal ?? null,
                a.workflowStatus ?? null,
                a.saleId ?? null,
                a.locationId ?? null,
                a.client?.id ?? null,
                fullName(a.client ?? {}),
                idx + 1,
                part.startAtLocal ?? null,
                part.endAtLocal ?? null,
                part.durationInMins ?? null,
                part.processingTimeDuration ?? null,
                part.finishingTimeDuration ?? null,
                part.preBufferDuration ?? null,
                part.postBufferDuration ?? null,
                part.serviceId ?? null,
                serviceName(part.serviceId, catalog),
                part.staffId ?? null,
                staffNameFromDirectory(part.staffId, staffById),
                part.additionalStaffId ?? null,
                staffNameFromDirectory(part.additionalStaffId, staffById),
                part.staffRequestedType ?? null,
                part.additionalStaffRequestedType ?? null,
                part.price ?? null,
                part.userAdjustedTime ?? null,
                joinValues(part.resourceIds ?? []),
                joinValues(part.serviceOptionIds ?? []),
                (part.serviceAddons ?? []).length,
                (part.serviceCustomizations ?? []).length,
            ]);
        });
    }
    return sheet;
}

export function salesSheet(salesDetails: any[], company?: CompanyInfo | null): Sheet {
    const sheet: Sheet = {
        name: 'Sales',
        headers: [
            'sale_id', 'sale_date', 'created_at', 'updated_at', 'closed_at', 'created_by',
            'created_by_full_name', 'closed_by', 'closed_by_full_name', 'location_id', 'location_name', 'client_id',
            'client_first_name', 'client_last_name', 'client_email', 'client_phone', 'client_source',
            'appointment_ids', 'service_names', 'staff_names', 'sales_channels', 'payment_channels',
            'payment_methods', 'payment_processors', 'payment_other_methods', 'card_brands',
            'subtotal', 'tax_total', 'gratuity_total', 'total', 'payment_total',
            'transaction_sum_total', 'remaining_balance', 'refund_count', 'refund_transaction_total',
            'has_unpaid_balance', 'empty_sale', 'voided_at', 'is_group_sale', 'group_id', 'notes',
        ],
        rows: [],
        moneyCols: [26, 27, 28, 29, 30, 31, 32, 34],
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        const lines: any[] = d.lines?.list ?? [];
        const txs: any[] = Object.values(d.saleTransactions?.byId ?? {});
        const payments: any[] = d.payments?.list ?? [];
        const assoc: Record<string, string> = d.associatedStaffNamesById ?? {};
        const refundTxs = txs.filter((t) => t.transactionType === 'Refund');

        sheet.rows.push([
            s.id ?? null,
            s.saleDate ?? null,
            s.createdAt ?? null,
            s.updatedAt ?? null,
            s.closedAt ?? null,
            s.createdBy ?? null,
            s.createdByFullName ?? null,
            s.closedBy ?? null,
            s.closedByFullName ?? null,
            s.locationId ?? null,
            companyLocationName(s.locationId, company),
            s.client?.id ?? null,
            s.client?.firstName ?? null,
            s.client?.lastName ?? null,
            s.client?.email ?? null,
            s.client?.phone ?? null,
            s.client?.source ?? null,
            joinValues(s.appointmentIds ?? []),
            joinValues(lines.map((l) => l.name)),
            joinValues(lines.flatMap((l) => [l.staffId, l.additionalStaffId]).filter((v) => v != null).map((id) => assoc[String(id)])),
            joinValues(txs.map((t) => t.channel)),
            joinValues(payments.map((p) => p.paymentChannel)),
            joinValues(payments.map((p) => p.paymentMethod)),
            joinValues(txs.map((t) => t.processor)),
            joinValues(txs.map((t) => t.otherSubMethod ?? t.transactionOtherMethod)),
            joinValues(payments.map((p) => p.cardBrand)),
            d.subTotal ?? null,
            s.taxTotal ?? null,
            d.gratuities?.gratuityTotal ?? null,
            s.total ?? null,
            d.payments?.paymentTotal ?? null,
            s.transactionSumTotal ?? null,
            d.remainingBalance ?? null,
            refundTxs.length,
            refundTxs.length === 0 ? 0 : refundTxs.reduce((sum, t) => sum + num(t.amount ?? 0), 0),
            s.hasUnpaidBalance ?? null,
            s.emptySale ?? null,
            s.voidedAt ?? null,
            s.isGroupSale ?? null,
            s.groupId ?? null,
            s.notes ?? null,
        ]);
    }
    return sheet;
}

export function saleLinesSheet(salesDetails: any[]): Sheet {
    const sheet: Sheet = {
        name: 'Sale Items',
        headers: [
            'sale_id', 'sale_date', 'line_id', 'line_uuid', 'line_type', 'appointment_id', 'staff_id',
            'staff_name', 'additional_staff_id', 'additional_staff_name', 'name', 'service_id',
            'product_id', 'price', 'custom_price', 'quantity', 'discount_pct', 'tax_pct', 'offer_id',
            'offer_name', 'offer_discount_pct', 'offer_discount_amount', 'guest_client_full_name',
            'package_credit', 'has_manual_price_override',
        ],
        rows: [],
        moneyCols: [13, 14, 21],
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        const assoc: Record<string, string> = d.associatedStaffNamesById ?? {};
        for (const line of d.lines?.list ?? []) {
            sheet.rows.push([
                s.id ?? null,
                s.saleDate ?? null,
                line.id ?? null,
                line.uuid ?? null,
                line.type ?? null,
                line.appointmentId ?? null,
                line.staffId ?? null,
                line.staffId == null ? null : assoc[String(line.staffId)] ?? null,
                line.additionalStaffId ?? null,
                line.additionalStaffId == null ? null : assoc[String(line.additionalStaffId)] ?? null,
                line.name ?? null,
                line.serviceId ?? null,
                line.productId ?? null,
                line.price ?? null,
                line.customPrice ?? null,
                line.quantity ?? null,
                line.discountPct ?? null,
                line.taxPct ?? null,
                line.offerId ?? null,
                line.offerName ?? null,
                line.offerDiscountPct ?? null,
                line.offerDiscountAmount ?? null,
                line.guestClientFullName ?? null,
                line.packageCredit == null ? null : JSON.stringify(line.packageCredit),
                line.hasManualPriceOverride ?? null,
            ]);
        }
    }
    return sheet;
}

export function transactionsSheet(salesDetails: any[], company?: CompanyInfo | null): Sheet {
    const sheet: Sheet = {
        name: 'Transactions',
        headers: [
            'sale_id', 'sale_date', 'transaction_id', 'sale_payment_id', 'created_at', 'transaction_date_local',
            'transaction_type', 'amount', 'channel', 'processor', 'method', 'other_sub_method', 'transaction_method',
            'transaction_other_method', 'reference', 'refund_id', 'refunded_transaction_id',
            'refunded_transaction_sale_id', 'card_brand', 'card_last4', 'card_present', 'is_deposit',
            'merchant_display_name',
        ],
        rows: [],
        moneyCols: [7],
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        const tz = locationTimezone(s.locationId, company);
        const paymentById: Record<string, any> = Object.fromEntries(
            (d.payments?.list ?? []).map((p: any) => [String(p.id), p]),
        );
        for (const tx of Object.values(d.saleTransactions?.byId ?? {}) as any[]) {
            const payment = tx.salePaymentId == null ? {} : paymentById[String(tx.salePaymentId)] ?? {};
            sheet.rows.push([
                s.id ?? null,
                s.saleDate ?? null,
                tx.transactionId ?? null,
                tx.salePaymentId ?? null,
                tx.createdAt ?? null,
                tzLocalDate(tx.createdAt, tz),
                tx.transactionType ?? null,
                toNum(tx.amount),
                tx.channel ?? null,
                tx.processor ?? null,
                tx.method ?? null,
                tx.otherSubMethod ?? null,
                tx.transactionMethod ?? null,
                tx.transactionOtherMethod ?? null,
                tx.reference ?? null,
                tx.refundId ?? null,
                tx.refundedTransactionId ?? null,
                tx.refundedTransactionSaleId ?? null,
                payment.cardBrand ?? null,
                payment.last4 ?? null,
                payment.cardPresent ?? null,
                payment.isDeposit ?? null,
                payment.merchantDisplayName ?? null,
            ]);
        }
    }
    return sheet;
}

export function paymentsSheet(salesDetails: any[]): Sheet {
    const sheet: Sheet = {
        name: 'Payments',
        headers: [
            'sale_id', 'sale_date', 'payment_id', 'sale_payment_type', 'payment_method', 'payment_channel',
            'amount', 'completed', 'voided_at', 'failed_at', 'failed_error', 'refunded_amount',
            'other_sub_method', 'card_present', 'card_brand', 'card_last4', 'card_exp_month',
            'card_exp_year', 'merchant_display_name', 'client_saved_card_id', 'tip_amount', 'is_deposit',
            'is_zero_dollar_payment', 'mt_status', 'cp_flow_status', 'cash_drawer_name',
        ],
        rows: [],
        moneyCols: [6, 11, 20],
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        for (const payment of d.payments?.list ?? []) {
            sheet.rows.push([
                s.id ?? null,
                s.saleDate ?? null,
                payment.id ?? null,
                payment.salePaymentType ?? null,
                payment.paymentMethod ?? null,
                payment.paymentChannel ?? null,
                toNum(payment.amount),
                payment.completed ?? null,
                payment.voidedAt ?? null,
                payment.failedAt ?? null,
                payment.failedError ?? null,
                toNum(payment.refundedAmount),
                payment.otherSubMethod ?? null,
                payment.cardPresent ?? null,
                payment.cardBrand ?? null,
                payment.last4 ?? null,
                payment.cardExpMonth ?? null,
                payment.cardExpYear ?? null,
                payment.merchantDisplayName ?? null,
                payment.clientSavedCardId ?? null,
                toNum(payment.tipAmount),
                payment.isDeposit ?? null,
                payment.isZeroDollarPayment ?? null,
                payment.mtStatus ?? null,
                payment.cpFlowStatus ?? null,
                payment.cashDrawerName ?? null,
            ]);
        }
    }
    return sheet;
}

export function gratuitiesSheet(salesDetails: any[]): Sheet {
    const sheet: Sheet = {
        name: 'Tips',
        headers: ['sale_id', 'sale_date', 'gratuity_id', 'staff_id', 'staff_name', 'amount'],
        rows: [],
        moneyCols: [5],
    };
    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        const assoc: Record<string, string> = d.associatedStaffNamesById ?? {};
        for (const tip of d.gratuities?.list ?? []) {
            sheet.rows.push([
                s.id ?? null,
                s.saleDate ?? null,
                tip.id ?? null,
                tip.staffId ?? null,
                tip.staffId == null ? null : assoc[String(tip.staffId)] ?? null,
                toNum(tip.amount),
            ]);
        }
    }
    return sheet;
}

export function refundsSheet(salesDetails: any[]): Sheet {
    const sheet: Sheet = {
        name: 'Refunds',
        headers: [
            'sale_id', 'sale_date', 'client_id', 'client_name', 'refund_id', 'refund_date',
            'refunded_by', 'refund_method', 'refund_amount', 'reason', 'refund_transactions',
            'refund_tx_methods', 'refund_tx_amount', 'card_brand', 'card_last4', 'cash_drawer',
            'deleted', 'item_name', 'item_type', 'item_staff', 'item_quantity', 'item_unit_price',
            'item_discounted_price',
        ],
        rows: [],
        moneyCols: [8, 12, 21, 22],
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        const txs: any[] = Object.values(d.saleTransactions?.byId ?? {}) as any[];
        const payments: any[] = d.payments?.list ?? [];
        const paymentById: Record<string, any> = Object.fromEntries(payments.map((p: any) => [String(p.id), p]));

        for (const refund of d.refunds ?? []) {
            const deleted = (refund?.deletedAt ?? refund?.deleteAt ?? null) != null;
            const refundTxs = txs.filter((t) => t.transactionType === 'Refund' && (refund?.id == null || String(t.refundId) === String(refund.id)));
            const txIds = refundTxs.map((t) => t.transactionId).filter((v) => v != null);
            const txMethods = refundTxs.map((t) => t.method ?? t.transactionMethod).filter((v) => v != null && v !== '');
            const txTotal = refundTxs.reduce((sum, t) => sum + positive(num(t.amount)), 0);

            const firstPayment = refundTxs.map((t) => (t.salePaymentId != null ? paymentById[String(t.salePaymentId)] : null)).find((p) => p != null);

            const base: Cell[] = [
                s.id ?? null,
                s.saleDate ?? null,
                s.client?.id ?? null,
                fullName(s.client ?? {}),
                refund?.id ?? null,
                refund?.createdAt ?? refund?.created_at ?? null,
                refund?.createdByFullName ?? refund?.createdBy ?? null,
                refund?.refundMethod ?? refund?.method ?? null,
                toNum(refund?.total ?? refund?.amount),
                refund?.reason ?? refund?.notes ?? null,
                joinValues(txIds),
                joinValues(txMethods),
                refundTxs.length === 0 ? null : moneyNum(txTotal),
                firstPayment?.cardBrand ?? null,
                firstPayment?.last4 ?? null,
                firstPayment?.cashDrawerName ?? null,
                deleted,
            ];

            const lines: any[] = Array.isArray(refund?.lines) ? refund.lines : [];
            if (lines.length === 0) {
                sheet.rows.push([...base, null, null, null, null, null, null]);
                continue;
            }
            for (const line of lines) {
                sheet.rows.push([
                    ...base,
                    line?.item?.name ?? null,
                    line?.item?.type ?? null,
                    line?.item?.staffFullName ?? null,
                    toNum(line?.quantity),
                    toNum(line?.item?.unitPrice),
                    toNum(line?.item?.discountedPrice),
                ]);
            }
        }
    }
    return sheet;
}

// ---------------------------------------------------------------------------
// Ledger (Sales Report) — one row per appointment or stand‑alone sale
// Includes IDs, resolves staff names from all available data
// ---------------------------------------------------------------------------

function buildStaffNameMap(salesDetails: any[], appts: any[]): Map<number, string> {
    const map = new Map<number, string>();
    for (const rec of salesDetails) {
        const assoc: Record<string, string> = rec?.saleData?.associatedStaffNamesById ?? {};
        for (const [id, name] of Object.entries(assoc)) {
            if (name) map.set(Number(id), name);
        }
    }
    for (const a of appts) {
        for (const part of a?.appointmentParts ?? []) {
            if (part?.staffId != null && part?.staffFullName) map.set(Number(part.staffId), String(part.staffFullName));
            if (part?.additionalStaffId != null && part?.additionalStaffFullName) map.set(Number(part.additionalStaffId), String(part.additionalStaffFullName));
        }
    }
    for (const a of appts) {
        for (let i = 0; i < (a?._fetchedViaStaffIds ?? []).length; i++) {
            const id = a._fetchedViaStaffIds[i];
            const nm = a._fetchedViaStaffNames?.[i];
            if (id != null && nm) map.set(Number(id), String(nm));
        }
    }
    return map;
}

export function ledgerSheet(
    salesDetails: any[],
    appointments: any[],
    company?: CompanyInfo | null
): Sheet {
    const apptById = new Map<string, any>();
    for (const a of appointments) {
        const id = a.id ?? a._appointmentId;
        if (id != null) apptById.set(String(id), a);
    }

    const saleBySaleId = new Map<number, any>();
    for (const rec of salesDetails) {
        const saleId = rec?.saleData?.sale?.id;
        if (saleId != null) saleBySaleId.set(Number(saleId), rec);
    }

    const staffNames = buildStaffNameMap(salesDetails, appointments);

    const rows: Cell[][] = [];
    const seenSaleIds = new Set<number>();

    for (const appointment of appointments) {
        const saleId = appointment.saleId ? Number(appointment.saleId) : null;
        const saleRec = saleId != null ? saleBySaleId.get(saleId) : null;
        const saleData = saleRec?.saleData ?? {};
        const sale = saleData.sale ?? {};
        const lines: any[] = saleData.lines?.list ?? [];
        const assoc: Record<string, string> = saleData.associatedStaffNamesById ?? {};

        const apptDate = dateOnly(appointment.startAtLocal);
        const apptStatus = appointment.workflowStatus ?? null;

        const saleDate = saleRec ? dateOnly(sale.saleDate) : null;
        const saleStatus = saleRec
            ? (sale.voidedAt != null ? 'Voided' :
                sale.closedAt == null ? 'Open' :
                    refundObjectTotal(saleData) > 0 && num(sale.total) > 0 && refundObjectTotal(saleData) >= num(sale.total) - 0.005 ? 'Fully Refunded' :
                        refundObjectTotal(saleData) > 0 ? 'Partially Refunded' :
                            (sale.hasUnpaidBalance ?? false) ? 'Unpaid Balance' : 'Closed')
            : null;

        const clientName = saleRec ? fullName(sale.client ?? {}) : fullName(appointment.client ?? {});
        const clientId = saleRec ? sale.client?.id : appointment.client?.id;

        const locId = saleRec ? sale.locationId : appointment.locationId;
        const locName = companyLocationName(locId, company);

        // Collect staff IDs from sale or appointment parts
        const staffIds: number[] = saleRec
            ? uniqStable(lines.flatMap((l: any) => [l.staffId, l.additionalStaffId]).filter((v: any) => v != null).map(Number))
            : uniqStable((appointment.appointmentParts ?? []).flatMap((p: any) => [p.staffId, p.additionalStaffId]).filter((v: any) => v != null).map(Number));
        const staffNameList = staffIds.map((id) => staffNames.get(id) ?? '').filter(Boolean);
        const staffNamesStr = staffNameList.length > 0 ? joinedStable(staffNameList) : '';
        const staffIdsStr = staffIds.map(String).join('; ');

        const serviceLines = lines.filter((l: any) => l.type === 'Service');
        const retailLines = lines.filter((l: any) => l.type === 'Product');
        const serviceRev = serviceLines.reduce((s: number, l: any) => s + serviceLineRevenue(l), 0);
        const retailRev = retailLines.reduce((s: number, l: any) => s + productLineRevenue(l), 0);
        const tips = tipTotal(saleData);
        const refunds = refundObjectTotal(saleData);
        const netSales = moneyNum(serviceRev + retailRev - refunds);
        const grossSales = moneyNum(serviceRev + retailRev + tips - refunds);

        const payments: any[] = saleData.payments?.list ?? [];
        const completedPayments = payments.filter((p: any) => p.completed === true && p.voidedAt == null && p.failedAt == null);
        const cashReceived = completedPayments
            .filter((p: any) => p.paymentMethod !== 'GiftCard' && p.paymentMethod !== 'ClientAccountBalance')
            .reduce((s: number, p: any) => s + num(p.amount), 0);
        const giftCardRedeemed = completedPayments
            .filter((p: any) => p.paymentMethod === 'GiftCard')
            .reduce((s: number, p: any) => s + num(p.amount), 0);
        const storeCreditRedeemed = completedPayments
            .filter((p: any) => p.paymentMethod === 'ClientAccountBalance')
            .reduce((s: number, p: any) => s + num(p.amount), 0);

        const allTxs: any[] = Object.values(saleData.saleTransactions?.byId ?? {}) as any[];
        const refundTxs = allTxs.filter((tx: any) => tx.transactionType === 'Refund');
        const cashRefunded = refundTxs
            .filter((tx: any) => tx.method !== 'ClientAccountBalance' && tx.method !== 'GiftCard')
            .reduce((s: number, tx: any) => s + positive(num(tx.amount)), 0);
        const netCash = moneyNum(cashReceived - cashRefunded);

        const outstanding = saleRec
            ? (saleData.remainingBalance != null ? num(saleData.remainingBalance) : sale.closedAt == null ? num(sale.total) - num(saleData.payments?.paymentTotal ?? 0) : 0)
            : null;

        // Deposit applied – currently 0 because we don't have complete linkage
        const depositApplied = 0;

        const methods = saleRec ? joinValues(completedPayments.map((p: any) => p.paymentMethod).filter(Boolean)) : null;

        rows.push([
            appointment.id ?? appointment._appointmentId ?? null,
            saleId,
            'appointment',
            apptDate,
            apptStatus,
            saleDate,
            saleStatus || 'No sale',
            clientName || null,
            clientId,
            locId,
            locName,
            staffIdsStr || null,
            staffNamesStr || null,
            moneyNum(serviceRev),
            moneyNum(retailRev),
            moneyNum(tips),
            moneyNum(refunds),
            netSales,
            grossSales,
            moneyNum(cashReceived),
            moneyNum(depositApplied),
            moneyNum(giftCardRedeemed),
            moneyNum(storeCreditRedeemed),
            moneyNum(cashRefunded),
            netCash,
            moneyNum(outstanding ?? 0),
            methods,
            (saleRec ? sale.notes : appointment.notes) ?? null,
        ]);

        if (saleId !== null) seenSaleIds.add(saleId);
    }

    // Standalone sales without appointment
    for (const rec of salesDetails) {
        const saleData = rec.saleData ?? {};
        const sale = saleData.sale ?? {};
        const saleId = sale.id;
        if (saleId == null || seenSaleIds.has(Number(saleId))) continue;

        const lines: any[] = saleData.lines?.list ?? [];
        const assoc: Record<string, string> = saleData.associatedStaffNamesById ?? {};
        const isGiftCardOrTopUp = lines.every((l: any) => l.type === 'GiftCard' || l.type === 'AccountBalance');
        const rowType = isGiftCardOrTopUp ? 'standalone' : 'walk-in';

        const serviceLines = lines.filter((l: any) => l.type === 'Service');
        const retailLines = lines.filter((l: any) => l.type === 'Product');
        const serviceRev = serviceLines.reduce((s: number, l: any) => s + serviceLineRevenue(l), 0);
        const retailRev = retailLines.reduce((s: number, l: any) => s + productLineRevenue(l), 0);
        const tips = tipTotal(saleData);
        const refunds = refundObjectTotal(saleData);
        const netSales = moneyNum(serviceRev + retailRev - refunds);
        const grossSales = moneyNum(serviceRev + retailRev + tips - refunds);

        const payments: any[] = saleData.payments?.list ?? [];
        const completedPayments = payments.filter((p: any) => p.completed === true && p.voidedAt == null && p.failedAt == null);
        const cashReceived = completedPayments
            .filter((p: any) => p.paymentMethod !== 'GiftCard' && p.paymentMethod !== 'ClientAccountBalance')
            .reduce((s: number, p: any) => s + num(p.amount), 0);
        const giftCardRedeemed = completedPayments
            .filter((p: any) => p.paymentMethod === 'GiftCard')
            .reduce((s: number, p: any) => s + num(p.amount), 0);
        const storeCreditRedeemed = completedPayments
            .filter((p: any) => p.paymentMethod === 'ClientAccountBalance')
            .reduce((s: number, p: any) => s + num(p.amount), 0);

        const allTxs: any[] = Object.values(saleData.saleTransactions?.byId ?? {}) as any[];
        const refundTxs = allTxs.filter((tx: any) => tx.transactionType === 'Refund');
        const cashRefunded = refundTxs
            .filter((tx: any) => tx.method !== 'ClientAccountBalance' && tx.method !== 'GiftCard')
            .reduce((s: number, tx: any) => s + positive(num(tx.amount)), 0);
        const netCash = moneyNum(cashReceived - cashRefunded);
        const outstanding = saleData.remainingBalance != null ? num(saleData.remainingBalance) : (sale.closedAt == null ? num(sale.total) - num(saleData.payments?.paymentTotal ?? 0) : 0);
        const methods = joinValues(completedPayments.map((p: any) => p.paymentMethod));

        const staffIds = uniqStable(lines.flatMap((l: any) => [l.staffId, l.additionalStaffId]).filter(Boolean).map(Number));
        const staffNameList = staffIds.map((id) => staffNames.get(id) ?? '').filter(Boolean);
        const staffNamesStr = staffNameList.length > 0 ? joinedStable(staffNameList) : '';
        const staffIdsStr = staffIds.map(String).join('; ');

        rows.push([
            null,
            saleId,
            rowType,
            null,
            null,
            dateOnly(sale.saleDate),
            sale.voidedAt != null ? 'Voided' : sale.closedAt == null ? 'Open' : 'Closed',
            fullName(sale.client ?? {}) || null,
            sale.client?.id ?? null,
            sale.locationId ?? null,
            companyLocationName(sale.locationId, company),
            staffIdsStr || null,
            staffNamesStr || null,
            moneyNum(serviceRev),
            moneyNum(retailRev),
            moneyNum(tips),
            moneyNum(refunds),
            netSales,
            grossSales,
            moneyNum(cashReceived),
            0,
            moneyNum(giftCardRedeemed),
            moneyNum(storeCreditRedeemed),
            moneyNum(cashRefunded),
            netCash,
            moneyNum(outstanding),
            methods,
            sale.notes ?? null,
        ]);
    }

    return {
        name: 'Sales Report',
        headers: [
            'appointment_id', 'sale_id', 'row_type', 'appointment_date', 'appointment_status',
            'sale_date', 'sale_status', 'client_name', 'client_id', 'location_id', 'location_name',
            'staff_ids', 'staff_names',
            'service_revenue', 'retail_revenue', 'tips', 'refunds',
            'net_sales', 'gross_sales',
            'cash_received_new', 'deposit_applied', 'gift_card_redeemed', 'store_credit_redeemed',
            'cash_refunded', 'net_cash', 'outstanding_balance', 'payment_methods', 'notes',
        ],
        rows,
        moneyCols: [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25],
    };
}

// ---------------------------------------------------------------------------
// Deposits sheet — all deposit payments with their sales
// ---------------------------------------------------------------------------

export function depositsSheet(salesDetails: any[]): Sheet {
    const depositSales = salesDetails.filter((rec) => {
        return (rec.saleData?.payments?.list ?? []).some((p: any) => p.isDeposit === true);
    });

    const sheet: Sheet = {
        name: 'Deposits',
        headers: [
            'sale_id', 'sale_date', 'client_name', 'client_id', 'location', 'payment_id',
            'deposit_amount', 'payment_method', 'notes',
        ],
        rows: [],
        moneyCols: [6],
    };

    for (const rec of depositSales) {
        const saleData = rec.saleData ?? {};
        const sale = saleData.sale ?? {};
        const payments: any[] = saleData.payments?.list ?? [];
        const depositPayments = payments.filter((p: any) => p.isDeposit === true);

        for (const payment of depositPayments) {
            sheet.rows.push([
                sale.id,
                dateOnly(sale.saleDate),
                fullName(sale.client ?? {}),
                sale.client?.id ?? null,
                companyLocationName(sale.locationId),
                payment.id,
                moneyNum(payment.amount),
                payment.paymentMethod,
                sale.notes,
            ]);
        }
    }
    return sheet;
}

// ---------------------------------------------------------------------------
// Clients – now includes future commitments, deposits, balances
// ---------------------------------------------------------------------------

export function clientsSheet(
    directory: any[],
    salesDetails: any[],
    appts: any[],
    staffById: Record<string, any>
): Sheet {
    const clientNameById = new Map<string, string>();
    for (const c of directory) {
        if (c?.id != null) clientNameById.set(String(c.id), fullName(c));
    }

    interface Agg {
        firstVisit: string | null;
        lastVisit: string | null;
        futureAppts: number;
        completedAppts: number;
        cancelled: number;
        noShows: number;
        totalSalesCount: number;
        serviceRevenue: number;
        retailRevenue: number;
        tips: number;
        refunds: number;
        cashReceived: number;
        cashRefunded: number;
        outstanding: number;
        storeCreditTopUps: number;
        storeCreditConsumed: number;
        storeCreditRefundsToCredit: number;
        giftCardBalance: number | null;
        depositsCollected: number;
        futureAppointmentValue: number;
        lastStaff: Set<string>;
    }

    const aggById = new Map<string, Agg>();
    const ensure = (id: string): Agg => {
        let a = aggById.get(id);
        if (!a) {
            a = {
                firstVisit: null, lastVisit: null, futureAppts: 0, completedAppts: 0, cancelled: 0, noShows: 0,
                totalSalesCount: 0, serviceRevenue: 0, retailRevenue: 0, tips: 0, refunds: 0,
                cashReceived: 0, cashRefunded: 0, outstanding: 0,
                storeCreditTopUps: 0, storeCreditConsumed: 0, storeCreditRefundsToCredit: 0,
                giftCardBalance: null, depositsCollected: 0, futureAppointmentValue: 0, lastStaff: new Set()
            };
            aggById.set(id, a);
        }
        return a;
    };

    const today = todayLocalISO();

    for (const a of appts) {
        if (a.client?.id == null) continue;
        const cid = String(a.client.id);
        const agg = ensure(cid);
        const day = dateOnly(a.startAtLocal);
        const isFuture = day && day > today;

        if (isFuture) {
            agg.futureAppts += 1;
            agg.futureAppointmentValue += num(a.totalPrice ?? 0);
        } else {
            const status = String(a.workflowStatus ?? '').toLowerCase();
            if (status.includes('cancel')) agg.cancelled += 1;
            else if (status.includes('noshow')) agg.noShows += 1;
            else {
                agg.completedAppts += 1;
                if (day) {
                    if (agg.firstVisit === null || day < agg.firstVisit) agg.firstVisit = day;
                    if (agg.lastVisit === null || day > agg.lastVisit) agg.lastVisit = day;
                }
            }
        }
        for (const part of a.appointmentParts ?? []) {
            const nm = part?.staffFullName ?? null;
            if (nm) agg.lastStaff.add(String(nm));
        }
    }

    for (const rec of salesDetails) {
        const saleData = rec.saleData ?? {};
        const sale = saleData.sale ?? {};
        if (sale.client?.id == null) continue;
        const cid = String(sale.client.id);
        const agg = ensure(cid);
        agg.totalSalesCount += 1;

        const lines: any[] = saleData.lines?.list ?? [];
        const assoc: Record<string, string> = saleData.associatedStaffNamesById ?? {};

        const svcRev = lines.filter((l: any) => l.type === 'Service').reduce((s: number, l: any) => s + serviceLineRevenue(l), 0);
        const prdRev = lines.filter((l: any) => l.type === 'Product').reduce((s: number, l: any) => s + productLineRevenue(l), 0);
        const tip = tipTotal(saleData);
        const ref = refundObjectTotal(saleData);
        agg.serviceRevenue += svcRev;
        agg.retailRevenue += prdRev;
        agg.tips += tip;
        agg.refunds += ref;

        const payments: any[] = saleData.payments?.list ?? [];
        const completed = payments.filter((p: any) => p.completed === true && p.voidedAt == null && p.failedAt == null);

        // Cash received (excluding GC/SC)
        agg.cashReceived += completed
            .filter((p: any) => p.paymentMethod !== 'GiftCard' && p.paymentMethod !== 'ClientAccountBalance')
            .reduce((s: number, p: any) => s + num(p.amount), 0);

        // Deposits collected
        agg.depositsCollected += completed
            .filter((p: any) => p.isDeposit === true)
            .reduce((s: number, p: any) => s + num(p.amount), 0);

        // Cash refunds
        const allTxs: any[] = Object.values(saleData.saleTransactions?.byId ?? {}) as any[];
        const refundTxs = allTxs.filter((tx: any) => tx.transactionType === 'Refund');
        agg.cashRefunded += refundTxs
            .filter((tx: any) => tx.method !== 'ClientAccountBalance' && tx.method !== 'GiftCard')
            .reduce((s: number, tx: any) => s + positive(num(tx.amount)), 0);

        // Outstanding balance
        agg.outstanding += saleData.remainingBalance != null ? num(saleData.remainingBalance) : (sale.closedAt == null ? num(sale.total) - num(saleData.payments?.paymentTotal ?? 0) : 0);

        // Store credit
        for (const line of lines) {
            if (line.type === 'AccountBalance') {
                agg.storeCreditTopUps += num(line.topUpAmount);
            }
        }
        for (const payment of completed) {
            if (payment.paymentMethod === 'ClientAccountBalance') {
                agg.storeCreditConsumed += num(payment.amount) - num(payment.refundedAmount);
            }
        }
        for (const tx of refundTxs) {
            if (tx.method === 'ClientAccountBalance' || tx.transactionMethod === 'ClientAccountBalance') {
                const linkedPayment = tx.salePaymentId != null ? completed.find((p: any) => String(p.id) === String(tx.salePaymentId)) : null;
                if (linkedPayment) {
                    // already netted via payment.refundedAmount above
                    agg.storeCreditConsumed -= num(tx.amount);
                } else {
                    agg.storeCreditRefundsToCredit += positive(num(tx.amount));
                }
            }
        }

        for (const id of uniqStable(lines.flatMap((l: any) => [l.staffId, l.additionalStaffId]).filter(Boolean))) {
            const nm = assoc[String(id)] ?? null;
            if (nm) agg.lastStaff.add(String(nm));
        }
    }

    // Gift card balances per owner
    const giftCardBalancesByOwner = new Map<string, number>();
    for (const rec of salesDetails) {
        const saleData = rec.saleData ?? {};
        for (const [id, card] of Object.entries(saleData.associatedGiftCardsById ?? {}) as [string, any][]) {
            if (card?.ownerClient?.id != null) {
                const ownerCid = String(card.ownerClient.id);
                const bal = num(card.balanceAmount);
                if (bal > 0) {
                    giftCardBalancesByOwner.set(ownerCid, (giftCardBalancesByOwner.get(ownerCid) ?? 0) + bal);
                }
            }
        }
    }

    const rows: Cell[][] = [];
    for (const c of directory) {
        if (c?.isDemoData === true) continue;
        const cid = String(c.id);
        const agg = aggById.get(cid);
        if (!agg && !giftCardBalancesByOwner.has(cid) && !clientNameById.has(cid)) continue;

        const name = clientNameById.get(cid) ?? '';
        const storeCreditBalance = agg ? moneyNum(agg.storeCreditTopUps + agg.storeCreditRefundsToCredit - agg.storeCreditConsumed) : null;
        const gcBalance = giftCardBalancesByOwner.has(cid) ? moneyNum(giftCardBalancesByOwner.get(cid)!) : null;

        rows.push([
            c.id,
            c.firstName ?? null,
            c.lastName ?? null,
            name || null,
            c.email ?? null,
            c.phone ?? null,
            agg?.firstVisit ?? null,
            agg?.lastVisit ?? null,
            agg?.futureAppts ?? 0,
            moneyNum(agg?.futureAppointmentValue ?? 0),
            agg?.completedAppts ?? 0,
            agg?.cancelled ?? 0,
            agg?.noShows ?? 0,
            agg?.totalSalesCount ?? 0,
            moneyNum(agg?.serviceRevenue ?? 0),
            moneyNum(agg?.retailRevenue ?? 0),
            moneyNum(agg?.tips ?? 0),
            moneyNum(agg?.refunds ?? 0),
            moneyNum((agg?.serviceRevenue ?? 0) + (agg?.retailRevenue ?? 0) - (agg?.refunds ?? 0)),
            moneyNum((agg?.serviceRevenue ?? 0) + (agg?.retailRevenue ?? 0) + (agg?.tips ?? 0) - (agg?.refunds ?? 0)),
            moneyNum(agg?.cashReceived ?? 0),
            moneyNum(agg?.depositsCollected ?? 0),
            moneyNum(agg?.cashRefunded ?? 0),
            moneyNum((agg?.cashReceived ?? 0) - (agg?.cashRefunded ?? 0)),
            moneyNum(agg?.outstanding ?? 0),
            storeCreditBalance,
            gcBalance,
            joinedStable([...(agg?.lastStaff ?? [])]),
        ]);
    }

    rows.sort((x, y) => {
        const ly = String(x[7] ?? '');
        const ry = String(y[7] ?? '');
        if (ly === ry) return Number(x[0]) - Number(y[0]);
        if (ly === '') return 1;
        if (ry === '') return -1;
        return ly < ry ? 1 : -1;
    });

    return {
        name: 'Clients',
        headers: [
            'client_id', 'first_name', 'last_name', 'client_name', 'email', 'phone',
            'first_completed_appointment', 'last_completed_appointment',
            'future_appointments', 'future_appointment_value',
            'completed_appointments', 'cancelled', 'no_shows',
            'total_sales',
            'service_revenue', 'retail_revenue', 'tips', 'refunds',
            'net_sales', 'gross_sales',
            'cash_received', 'deposits_collected', 'cash_refunded', 'net_cash',
            'outstanding_balance',
            'store_credit_balance', 'gift_card_balance',
            'staff_names',
        ],
        rows,
        moneyCols: [9, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26],
    };
}

// ---------------------------------------------------------------------------
// Gift Cards (unchanged)
// ---------------------------------------------------------------------------

interface GiftCardAgg {
    id: string;
    number: string | null;
    balance: number | null;
    notes: string | null;
    sold: number;
    received: number;
    promotion: string | null;
    notApplied: boolean;
    redeemed: number;
    redemptions: number;
    purchaseSaleId: any;
    purchaseDate: string | null;
    locationId: any;
    buyer: string | null;
    ownerName: string | null;
    sellerName: string | null;
    lastActivity: string | null;
}

export function aggregateGiftCards(salesDetails: any[], clients?: any[]): GiftCardAgg[] {
    const clientNameById = new Map<string, string>();
    for (const c of clients ?? []) {
        if (c?.id == null) continue;
        const nm = personName(c);
        if (nm) clientNameById.set(String(c.id), nm);
    }

    const byId = new Map<string, GiftCardAgg>();
    const ensure = (id: string): GiftCardAgg => {
        let g = byId.get(id);
        if (!g) {
            g = {
                id, number: null, balance: null, notes: null, sold: 0, received: 0,
                promotion: null, notApplied: false, redeemed: 0, redemptions: 0,
                purchaseSaleId: null, purchaseDate: null, locationId: null,
                buyer: null, ownerName: null, sellerName: null, lastActivity: null,
            };
            byId.set(id, g);
        }
        return g;
    };
    const touch = (g: GiftCardAgg, when: any): void => {
        const d = dateOnly(when);
        if (d && (g.lastActivity === null || d > g.lastActivity)) g.lastActivity = d;
    };

    for (const rec of salesDetails) {
        const saleData = rec.saleData ?? {};
        const sale = saleData.sale ?? {};
        const ownerNames: Record<string, string> = saleData.associatedOwnerClientNamesById ?? {};
        const staffNames: Record<string, string> = saleData.associatedStaffNamesById ?? {};

        for (const [id, card] of Object.entries(saleData.associatedGiftCardsById ?? {}) as [string, any][]) {
            if (!card || card.id == null) continue;
            const g = ensure(String(card.id));
            if (typeof card.number === 'string' && card.number !== '') g.number = card.number;
            g.balance = num(card.balanceAmount);
            if (typeof card.notes === 'string' && card.notes !== '') g.notes = card.notes;
            if (typeof card.promotionName === 'string' && card.promotionName !== '') g.promotion = card.promotionName;
            if (card.ownerClient && typeof card.ownerClient === 'object') {
                const nm = fullName(card.ownerClient);
                if (nm !== '') g.ownerName = nm;
            }
        }

        for (const line of saleData.lines?.list ?? []) {
            if (line?.type !== 'GiftCard') continue;
            const id = line.giftCardId != null ? String(line.giftCardId) : `sale-${sale.id ?? '?'}-line-${line.id ?? '?'}`;
            const g = ensure(id);
            if (typeof line.giftCardNumber === 'string' && line.giftCardNumber !== '') g.number = line.giftCardNumber;
            g.sold += num(line.amount);
            g.received += giftCardCashReceived(line);
            if (typeof line.giftCardPromotionName === 'string' && line.giftCardPromotionName !== '') g.promotion = line.giftCardPromotionName;
            if (line.appliedToGiftCardBalance === false) g.notApplied = true;
            if (g.sellerName == null && line.soldByStaffId != null) {
                g.sellerName = staffNames[String(line.soldByStaffId)] ?? null;
            }
            if (g.purchaseSaleId == null) {
                g.purchaseSaleId = sale.id ?? null;
                g.purchaseDate = sale.saleDate ?? null;
                g.locationId = sale.locationId ?? null;
                const buyer = fullName(sale.client ?? {});
                g.buyer = buyer !== '' ? buyer : null;
            }
            if (g.ownerName == null && line.ownerClientId != null) {
                g.ownerName = ownerNames[String(line.ownerClientId)] ?? clientNameById.get(String(line.ownerClientId)) ?? null;
            }
            touch(g, sale.saleDate);
        }

        for (const payment of saleData.payments?.list ?? []) {
            if (payment?.paymentMethod !== 'GiftCard') continue;
            if (payment.completed !== true || payment.voidedAt != null || payment.failedAt != null) continue;
            const id = payment.giftCardId != null ? String(payment.giftCardId) : `payment-${payment.id ?? '?'}`;
            const g = ensure(id);
            if (typeof payment.giftCardNumber === 'string' && payment.giftCardNumber !== '') g.number = payment.giftCardNumber;
            g.redeemed += num(payment.amount) - num(payment.refundedAmount);
            g.redemptions += 1;
            touch(g, sale.saleDate);
        }
    }
    return [...byId.values()];
}

export function giftCardsSheet(salesDetails: any[], clients: any[], company?: CompanyInfo | null): Sheet {
    const sheet: Sheet = {
        name: 'Gift Cards',
        headers: [
            'card_id', 'card_number', 'purchase_sale_id', 'purchase_date', 'location', 'buyer',
            'owner', 'seller', 'value_loaded', 'cash_received', 'amount_redeemed', 'balance',
            'redemptions', 'promotion', 'last_activity', 'status', 'notes', 'balance_source',
        ],
        rows: [],
        moneyCols: [8, 9, 10, 11],
    };

    for (const g of aggregateGiftCards(salesDetails, clients)) {
        const remaining = g.balance ?? (g.sold > 0 || g.redeemed > 0 ? moneyNum(g.sold - g.redeemed) : null);
        let status: string;
        if (g.notApplied) status = 'Review: sale not applied to balance';
        else if (remaining == null) status = 'Unknown';
        else if (remaining > 0.005) status = g.redeemed > 0 ? 'Partially Redeemed' : 'Outstanding';
        else status = 'Fully Redeemed';

        sheet.rows.push([
            g.id,
            g.number,
            g.purchaseSaleId,
            g.purchaseDate,
            companyLocationName(g.locationId, company),
            g.buyer,
            g.ownerName,
            g.sellerName,
            g.sold > 0 ? moneyNum(g.sold) : null,
            g.received > 0 ? moneyNum(g.received) : null,
            g.redeemed !== 0 ? moneyNum(g.redeemed) : null,
            remaining != null ? moneyNum(remaining) : null,
            g.redemptions > 0 ? g.redemptions : null,
            g.promotion,
            g.lastActivity,
            status,
            g.notes,
            g.balance != null ? 'live' : remaining != null ? 'derived' : null,
        ]);
    }

    sheet.rows.sort((a, b) => {
        const ra = a[11] == null ? -1 : Number(a[11]);
        const rb = b[11] == null ? -1 : Number(b[11]);
        return rb - ra;
    });
    return sheet;
}

// ---------------------------------------------------------------------------
// Store Credit (unchanged)
// ---------------------------------------------------------------------------

export function storeCreditSheet(salesDetails: any[], clients: any[]): Sheet {
    const clientNameById = new Map<string, string>();
    for (const c of clients ?? []) {
        if (c?.id == null) continue;
        const nm = personName(c);
        if (nm) clientNameById.set(String(c.id), nm);
    }

    interface Agg {
        name: string | null;
        toppedUp: number;
        topUpCount: number;
        consumed: number;
        refundsToCredit: number;
        reviewFlags: number;
        lastActivity: string | null;
    }
    const byClient = new Map<string, Agg>();
    const ensure = (id: string): Agg => {
        let a = byClient.get(id);
        if (!a) {
            a = { name: clientNameById.get(id) ?? null, toppedUp: 0, topUpCount: 0, consumed: 0, refundsToCredit: 0, reviewFlags: 0, lastActivity: null };
            byClient.set(id, a);
        }
        return a;
    };
    const touch = (a: Agg, when: any): void => {
        const d = dateOnly(when);
        if (d && (a.lastActivity === null || d > a.lastActivity)) a.lastActivity = d;
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        if (s.client?.id == null) continue;
        const cid = String(s.client.id);

        let touched = false;

        // Top‑ups
        for (const line of d.lines?.list ?? []) {
            if (line?.type !== 'AccountBalance') continue;
            const a = ensure(cid);
            a.toppedUp += num(line.topUpAmount);
            a.topUpCount += 1;
            if (line.appliedToClientAccountBalanceRow === false) a.reviewFlags += 1;
            touched = true;
        }

        const payments: any[] = d.payments?.list ?? [];
        const completedPayments = payments.filter(
            (p: any) => p.paymentMethod === 'ClientAccountBalance' &&
                p.completed === true &&
                p.voidedAt == null &&
                p.failedAt == null,
        );
        for (const p of completedPayments) {
            ensure(cid).consumed += num(p.amount) - num(p.refundedAmount);
            touched = true;
        }

        const allTxs: any[] = Object.values(d.saleTransactions?.byId ?? {});
        const refundTxs = allTxs.filter((t: any) =>
            t.transactionType === 'Refund' &&
            (t.method === 'ClientAccountBalance' || t.transactionMethod === 'ClientAccountBalance'),
        );
        for (const tx of refundTxs) {
            const linked = tx.salePaymentId != null
                ? completedPayments.find((p: any) => String(p.id) === String(tx.salePaymentId))
                : null;
            if (linked) {
                ensure(cid).consumed -= num(tx.amount);
            } else {
                ensure(cid).refundsToCredit += positive(num(tx.amount));
            }
            touched = true;
        }

        if (touched) {
            const a = ensure(cid);
            if (a.name == null) {
                const nm = fullName(s.client ?? {});
                if (nm !== '') a.name = nm;
            }
            a.lastActivity = dateOnly(s.saleDate) ?? a.lastActivity;
        }
    }


    const sheet: Sheet = {
        name: 'Store Credit',
        headers: [
            'client_id', 'client_name', 'topped_up', 'top_up_count', 'consumed',
            'refunds_to_credit', 'derived_remaining', 'last_activity', 'review_flags',
        ],
        rows: [],
        moneyCols: [2, 4, 5, 6],
    };
    for (const [cid, a] of byClient) {
        sheet.rows.push([
            Number(cid),
            a.name,
            moneyNum(a.toppedUp),
            a.topUpCount,
            moneyNum(a.consumed),
            moneyNum(a.refundsToCredit),
            moneyNum(a.toppedUp + a.refundsToCredit - a.consumed),
            a.lastActivity,
            a.reviewFlags > 0 ? a.reviewFlags : null,
        ]);
    }
    sheet.rows.sort((x, y) => Number(y[6]) - Number(x[6]));
    return sheet;
}

// ---------------------------------------------------------------------------
// Open Sales, Monthly Summary, Staff Performance (unchanged)
// ---------------------------------------------------------------------------

export function openSalesSheet(salesDetails: any[], company?: CompanyInfo | null): Sheet {
    const sheet: Sheet = {
        name: 'Open Sales',
        headers: [
            'sale_id', 'sale_date', 'age_days', 'location_name', 'client_name', 'staff_names',
            'items', 'total', 'paid', 'remaining_balance', 'empty_sale', 'notes',
        ],
        rows: [],
        moneyCols: [7, 8, 9],
    };
    const now = Date.now();

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        if (s.closedAt != null) continue;
        const lines: any[] = d.lines?.list ?? [];
        const assoc: Record<string, string> = d.associatedStaffNamesById ?? {};
        const staffIds = uniqStable(lines.flatMap((l) => [l.staffId, l.additionalStaffId]).filter((v) => v != null));
        const paid =
            d.payments?.paymentTotal != null
                ? num(d.payments.paymentTotal)
                : (d.payments?.list ?? [])
                    .filter((p: any) => (p.completed ?? false) === true && p.voidedAt == null && p.failedAt == null)
                    .reduce((s: number, p: any) => s + num(p.amount), 0);
        const dayTs = Date.parse(String(s.saleDate ?? '').slice(0, 10));
        const ageDays = Number.isNaN(dayTs) ? null : Math.max(0, Math.floor((now - dayTs) / 86400000));

        sheet.rows.push([
            s.id ?? null,
            s.saleDate ?? null,
            ageDays,
            companyLocationName(s.locationId, company),
            fullName(s.client ?? {}) || null,
            joinedStable(staffIds.map((id) => assoc[String(id)] ?? `Staff #${id}`)),
            joinedStable(lines.map((l) => l.name ?? (l.type === 'GiftCard' ? `Gift card ${l.giftCardNumber ?? ''}`.trim() : l.type === 'AccountBalance' ? 'Store credit top-up' : null)).filter((v) => v != null && v !== '')),
            toNum(s.total),
            moneyNum(paid),
            d.remainingBalance != null ? toNum(d.remainingBalance) : moneyNum(num(s.total) - paid),
            s.emptySale ?? null,
            s.notes ?? null,
        ]);
    }

    sheet.rows.sort((a, b) => String(a[1] ?? '').localeCompare(String(b[1] ?? '')));
    return sheet;
}

export function monthlySummarySheet(salesDetails: any[], appts: any[]): Sheet {
    interface M {
        sales: number;
        service: number;
        retail: number;
        gift: number;
        storeCredit: number;
        tips: number;
        refunds: number;
        totalSum: number;
        clients: Set<string>;
        completed: number;
        cancellations: number;
    }
    const byMonth = new Map<string, M>();
    const ensure = (mk: string): M => {
        let e = byMonth.get(mk);
        if (!e) {
            e = { sales: 0, service: 0, retail: 0, gift: 0, storeCredit: 0, tips: 0, refunds: 0, totalSum: 0, clients: new Set(), completed: 0, cancellations: 0 };
            byMonth.set(mk, e);
        }
        return e;
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        const monthKey = dateOnly(s.saleDate)?.slice(0, 7);
        if (!monthKey) continue;
        const e = ensure(monthKey);
        const lines: any[] = d.lines?.list ?? [];
        e.sales += 1;
        e.totalSum += num(s.total);
        if (s.client?.id != null) e.clients.add(String(s.client.id));
        for (const l of lines) {
            if (l.type === 'Service') e.service += serviceLineRevenue(l);
            else if (l.type === 'Product') e.retail += productLineRevenue(l);
            else if (l.type === 'GiftCard') e.gift += giftCardCashReceived(l);
            else if (l.type === 'AccountBalance') e.storeCredit += num(l.topUpAmount);
        }
        e.tips += tipTotal(d);
        e.refunds += refundObjectTotal(d);
    }

    for (const a of appts) {
        const monthKey = dateOnly(a?.startAtLocal)?.slice(0, 7);
        if (!monthKey) continue;
        const e = ensure(monthKey);
        const st = String(a.workflowStatus ?? '').toLowerCase();
        if (st.includes('cancel') || st.includes('noshow') || st.includes('no_show') || st.includes('no-show')) e.cancellations += 1;
        else e.completed += 1;
    }

    const netByMonth = new Map<string, number>();
    for (const [mk, e] of byMonth) netByMonth.set(mk, e.service + e.retail);

    const sheet: Sheet = {
        name: 'Monthly Summary',
        headers: [
            'month', 'sales_count', 'service_revenue', 'retail_revenue', 'gift_card_sales',
            'store_credit_sales', 'tips', 'refunds', 'net_revenue', 'avg_ticket', 'unique_clients',
            'completed_appointments', 'cancellations', 'net_same_month_last_year', 'yoy_pct',
        ],
        rows: [],
        moneyCols: [2, 3, 4, 5, 6, 7, 8, 9, 13],
    };

    for (const mk of [...byMonth.keys()].sort()) {
        const e = byMonth.get(mk)!;
        const [y, mm] = mk.split('-').map(Number);
        const prev = netByMonth.get(`${y - 1}-${String(mm).padStart(2, '0')}`) ?? null;
        const net = e.service + e.retail;
        sheet.rows.push([
            mk,
            e.sales,
            moneyNum(e.service),
            moneyNum(e.retail),
            moneyNum(e.gift),
            moneyNum(e.storeCredit),
            moneyNum(e.tips),
            moneyNum(e.refunds),
            moneyNum(net),
            e.sales > 0 ? moneyNum(e.totalSum / e.sales) : null,
            e.clients.size,
            e.completed,
            e.cancellations,
            prev != null ? moneyNum(prev) : null,
            prev != null && prev !== 0 ? Math.round(((net - prev) / prev) * 1000) / 10 : null,
        ]);
    }
    return sheet;
}

export function staffPerformanceSheet(staffResponse: any, salesDetails: any[], appts: any[], company?: CompanyInfo | null): Sheet {
    const byId: Record<string, any> = staffResponse?.staffById ?? {};
    const archivedIds = new Set<number>(
        (Object.values(staffResponse?.listMetadata?.archivedStaffIdsByLocationId ?? {}).flat() as any[]).map(Number),
    );
    const recovered = recoverStaffNames(salesDetails, appts);
    const locNames = staffLocationNames(company);

    interface Agg {
        name: string;
        archived: boolean;
        servicesDone: number;
        serviceRev: number;
        retailRev: number;
        giftCardSales: number;
        tips: number;
        refunds: number;
        clients: Set<string>;
        first: string | null;
        last: string | null;
    }
    const aggById = new Map<number, Agg>();
    const nameFor = (id: number): string => {
        const s = byId[String(id)];
        const nm = s ? [s.firstName ?? '', s.lastName ?? ''].filter((x: string) => x !== '').join(' ') : recovered.get(id);
        return nm && nm !== '' ? nm : `Staff #${id}`;
    };
    const ensure = (id: number): Agg => {
        let ag = aggById.get(id);
        if (!ag) {
            ag = { name: nameFor(id), archived: archivedIds.has(id) || (byId[String(id)]?.archived === true), servicesDone: 0, serviceRev: 0, retailRev: 0, giftCardSales: 0, tips: 0, refunds: 0, clients: new Set(), first: null, last: null };
            aggById.set(id, ag);
        }
        return ag;
    };
    const touch = (ag: Agg, when: any): void => {
        const d = dateOnly(when);
        if (!d) return;
        if (ag.first === null || d < ag.first) ag.first = d;
        if (ag.last === null || d > ag.last) ag.last = d;
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        for (const l of d.lines?.list ?? []) {
            if (l.type === 'GiftCard') {
                if (l.soldByStaffId != null) {
                    const ag = ensure(Number(l.soldByStaffId));
                    ag.giftCardSales += giftCardCashReceived(l);
                    touch(ag, s.saleDate);
                }
                continue;
            }
            if (l.staffId == null) continue;
            const ag = ensure(Number(l.staffId));
            if (l.type === 'Service') ag.serviceRev += serviceLineRevenue(l);
            else if (l.type === 'Product') ag.retailRev += productLineRevenue(l);
            if (s.client?.id != null) ag.clients.add(String(s.client.id));
            touch(ag, s.saleDate);
        }
        for (const t of d.gratuities?.list ?? []) {
            if (t.staffId == null) continue;
            ensure(Number(t.staffId)).tips += num(t.amount);
        }
        const nameToId = new Map<number, string>();
        for (const [id, ag] of aggById) nameToId.set(id, ag.name.toLowerCase());
        for (const refund of d.refunds ?? []) {
            if ((refund?.deletedAt ?? refund?.deleteAt ?? null) != null) continue;
            for (const line of Array.isArray(refund?.lines) ? refund.lines : []) {
                const nm = String(line?.item?.staffFullName ?? '').toLowerCase();
                if (nm === '') continue;
                let target: number | null = null;
                for (const [id, known] of nameToId) if (known === nm) { target = id; break; }
                if (target == null) {
                    for (const [id, recoveredName] of recovered) {
                        if (recoveredName.toLowerCase() === nm) { target = id; break; }
                    }
                }
                if (target == null) continue;
                const amount = num(line?.total ?? line?.amount ?? (num(line?.item?.discountedPrice ?? line?.item?.unitPrice) * (num(line?.quantity) || 1)));
                ensure(target).refunds += amount;
            }
        }
    }

    for (const a of appts) {
        for (const p of a?.appointmentParts ?? []) {
            if (p?.staffId == null) continue;
            const ag = ensure(Number(p.staffId));
            ag.servicesDone += 1;
            if (a.client?.id != null) ag.clients.add(String(a.client.id));
            touch(ag, a.startAtLocal);
        }
    }

    const sheet: Sheet = {
        name: 'Staff Performance',
        headers: [
            'staff_id', 'name', 'archived', 'locations', 'services_done', 'service_revenue',
            'retail_revenue', 'gift_card_sales', 'tips', 'refunds', 'unique_clients',
            'first_activity', 'last_activity',
        ],
        rows: [],
        moneyCols: [5, 6, 7, 8, 9],
    };
    for (const [id, ag] of aggById) {
        sheet.rows.push([
            id,
            ag.name,
            ag.archived,
            locNames.get(id) ?? null,
            ag.servicesDone,
            moneyNum(ag.serviceRev),
            moneyNum(ag.retailRev),
            moneyNum(ag.giftCardSales),
            moneyNum(ag.tips),
            moneyNum(ag.refunds),
            ag.clients.size,
            ag.first,
            ag.last,
        ]);
    }
    sheet.rows.sort((x, y) => Number(y[5]) - Number(x[5]));
    return sheet;
}

// ---------------------------------------------------------------------------
// Dashboard insights (unchanged)
// ---------------------------------------------------------------------------

export interface Insights {
    monthly: Array<{ month: string; net: number }>;
    categories: Array<{ name: string; value: number }>;
    openSales: number;
    giftOutstanding: number | null;
    giftCount: number;
}

export function computeInsights(
    salesDetails: any[],
    appts: any[],
    catalog?: ServiceCatalog | null,
    company?: CompanyInfo | null,
): Insights {
    // Future appointments add months with no sales yet: chart up to this month only.
    const now = new Date();
    const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const monthlyRows = monthlySummarySheet(salesDetails, appts).rows.filter((r) => String(r[0]) <= thisMonth);
    const monthly = monthlyRows.slice(-6).map((r) => ({ month: String(r[0]), net: Number(r[8]) || 0 }));

    const catByName = new Map<string, number>();
    const add = (name: string, v: number): void => {
        if (v <= 0) return;
        catByName.set(name, (catByName.get(name) ?? 0) + v);
    };
    let openSales = 0;
    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        if (s.closedAt == null) openSales += 1;
        for (const l of d.lines?.list ?? []) {
            if (l.type === 'Service') {
                const catId = catalog?.servicesById?.[String(l.serviceId)]?.serviceCategoryId;
                const catName = catId != null ? catalog?.serviceCategoriesById?.[String(catId)]?.name : null;
                add(catName ?? 'Services', serviceLineRevenue(l));
            } else if (l.type === 'Product') {
                add('Retail', productLineRevenue(l));
            } else if (l.type === 'GiftCard') {
                add('Gift cards', giftCardCashReceived(l));
            } else if (l.type === 'AccountBalance') {
                add('Store credit', num(l.topUpAmount));
            }
        }
        add('Tips', tipTotal(d));
    }
    const categories = [...catByName.entries()]
        .map(([name, value]) => ({ name, value: moneyNum(value) }))
        .sort((a, b) => b.value - a.value);

    const cards = aggregateGiftCards(salesDetails);
    let giftOutstanding: number | null = null;
    if (cards.length > 0) {
        giftOutstanding = moneyNum(
            cards.reduce((sum, g) => sum + (g.balance ?? Math.max(0, g.sold - g.redeemed)), 0),
        );
    }

    return { monthly, categories, openSales, giftOutstanding, giftCount: cards.length };
}

// ---------------------------------------------------------------------------
// Shared revenue helpers
// ---------------------------------------------------------------------------

export function serviceLineRevenue(line: any): number {
    const base = num(line.customPrice ?? line.price ?? 0);
    let v: number;
    if (line.offerDiscountAmount != null) v = base - num(line.offerDiscountAmount);
    else if (line.offerDiscountPct != null) v = base * (1 - num(line.offerDiscountPct) / 100);
    else if (line.discountPct != null) v = base * (1 - num(line.discountPct) / 100);
    else v = base;
    return v < 0 ? 0 : v;
}

export function productLineRevenue(line: any): number {
    if (line.totalPrice != null) return num(line.totalPrice);
    const unitPrice = num(line.customUnitPrice ?? line.unitPrice ?? 0);
    const quantity = num(line.quantity ?? 1);
    const base = unitPrice * quantity;
    let v: number;
    if (line.offerDiscountAmount != null) v = base - num(line.offerDiscountAmount);
    else if (line.offerDiscountPct != null) v = base * (1 - num(line.offerDiscountPct) / 100);
    else if (line.discountPct != null) v = base * (1 - num(line.discountPct) / 100);
    else v = base;
    return v < 0 ? 0 : v;
}

function giftCardCashReceived(line: any): number {
    return num(line.finalPrice ?? line.customPrice ?? line.amount);
}

function refundObjectTotal(saleData: any): number {
    return (saleData.refunds ?? [])
        .filter((r: any) => (r.deletedAt ?? r.deleteAt ?? null) == null)
        .reduce((s: number, r: any) => s + num(r.total), 0);
}

function tipTotal(saleData: any): number {
    return saleData.gratuities?.gratuityTotal != null
        ? num(saleData.gratuities.gratuityTotal)
        : (saleData.gratuities?.list ?? []).reduce((s: number, t: any) => s + num(t.amount), 0);
}