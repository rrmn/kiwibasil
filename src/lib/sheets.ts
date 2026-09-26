import type { CompanyInfo, ServiceCatalog } from '../types.js';

export type Cell = string | number | boolean | null;

export interface Sheet {
    name: string;
    headers: string[];
    rows: Cell[][];
    /** Zero-based column indexes that carry money (Excel gets a currency format). */
    moneyCols?: number[];
}

// ---------------------------------------------------------------------------
// Serialization helpers
// ---------------------------------------------------------------------------

/** jq @csv semantics: strings quoted ("" escape), numbers/booleans bare, null → empty. */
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

/** "start_at_local" → "Start (local)"; "sale_id" → "Sale ID"; "discount_pct" → "Discount %" */
export function friendlyHeader(h: string): string {
    const SPECIAL: Record<string, string> = {
        id: 'ID', ids: 'IDs', uuid: 'UUID', json: 'JSON', pct: '%', mins: 'min',
        at: 'at', url: 'URL', api: 'API',
    };
    const words = h.split('_').map((w) => SPECIAL[w] ?? (w ? w[0].toUpperCase() + w.slice(1) : w));
    return words.join(' ').replace(/ at Local\b/g, ' (local)').replace(/ At Local\b/g, ' (local)');
}

/** Apply a saved column selection (order + subset). Unknown names are ignored. */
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
// jq primitive ports
// ---------------------------------------------------------------------------

/** jq join_values: drop null/'' → tostring → unique (sorted) → "; " */
export function joinValues(arr: any[]): string {
    const seen = new Set<string>();
    for (const v of arr) {
        if (v === null || v === undefined || v === '') continue;
        seen.add(String(v));
    }
    return [...seen].sort().join('; ');
}

/** process.sh uniq_values: order-preserving dedupe. */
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

/** staff_name() from the appointment CSV programs (uses staff.json staffById). */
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

/** Money as a real number rounded to cents — Excel can sum these. */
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
// Closed shape sets — verified against live sale details (2026-09 sample,
// ~5.6k sales). Anything outside these sets is reported, never silently
// swallowed: MangoMint adding a money shape must surface as a warning.
// ---------------------------------------------------------------------------

const KNOWN_LINE_TYPES = new Set(['Service', 'Product', 'GiftCard', 'AccountBalance']);
const KNOWN_PAYMENT_METHODS = new Set(['Other', 'Card', 'Cash', 'GiftCard', 'ClientAccountBalance']);
const KNOWN_TX_TYPES = new Set(['Payment', 'Refund']);

export function findUnknownShapes(salesDetails: any[]): string[] {
    const unknown = new Set<string>();
    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        for (const l of d.lines?.list ?? []) {
            const t = String(l?.type ?? '');
            if (!KNOWN_LINE_TYPES.has(t)) unknown.add(`sale line type "${t}"`);
        }
        for (const p of d.payments?.list ?? []) {
            const m = String(p?.paymentMethod ?? '');
            if (!KNOWN_PAYMENT_METHODS.has(m)) unknown.add(`payment method "${m}"`);
        }
        for (const t of Object.values(d.saleTransactions?.byId ?? {}) as any[]) {
            const tt = String(t?.transactionType ?? '');
            if (!KNOWN_TX_TYPES.has(tt)) unknown.add(`transaction type "${tt}"`);
        }
    }
    return [...unknown].sort();
}

// ---------------------------------------------------------------------------
// Company/location helpers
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

/** UTC instant → YYYY-MM-DD in the location's timezone (fixes date-boundary drift). */
function tzLocalDate(v: any, tz: string | null | undefined): string | null {
    const fallback = dateOnly(v);
    if (typeof v !== 'string' || !tz) return fallback;
    const t = Date.parse(v);
    if (Number.isNaN(t)) return fallback;
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
    } catch {
        return fallback;
    }
}

/** staffId → "Location A; Location B" from companySettings.staffIdsByLocationId. */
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

/** Names recovered from sale details and appointment provenance (archived staff survive here). */
function recoverStaffNames(salesDetails: any[], appts: any[]): Map<number, string> {
    const recovered = new Map<number, string>();
    for (const rec of salesDetails) {
        const assoc: Record<string, string> = rec?.saleData?.associatedStaffNamesById ?? {};
        for (const [id, name] of Object.entries(assoc)) {
            if (name) recovered.set(Number(id), name);
        }
    }
    for (const a of appts) {
        for (const p of a?.appointmentParts ?? []) {
            if (p?.staffId != null && p?.staffFullName) recovered.set(Number(p.staffId), String(p.staffFullName));
            if (p?.additionalStaffId != null && p?.additionalStaffFullName) recovered.set(Number(p.additionalStaffId), String(p.additionalStaffFullName));
        }
        for (const [i, id] of (a?._fetchedViaStaffIds ?? []).entries()) {
            const nm = (a?._fetchedViaStaffNames ?? [])[i];
            if (id != null && nm) recovered.set(Number(id), String(nm));
        }
    }
    return recovered;
}

// ---------------------------------------------------------------------------
// Locations (authoritative from company settings; stats joined from appointments)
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

// ---------------------------------------------------------------------------
// Staff: union of API profiles + names recovered from sales and appointments
// (this is how archived staff survive — MangoMint stops serving their profile)
// ---------------------------------------------------------------------------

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

    // Archived IDs with no name anywhere: keep them visible (as the bash script did).
    for (const id of archivedIds) {
        if (knownIds.has(id) || recovered.has(id)) continue;
        rows.push([id, null, null, `Staff #${id}`, null, null, null, null, locNames.get(id) ?? null, true, 'id only']);
    }

    rows.sort((a, b) => Number(a[0]) - Number(b[0]));
    sheet.rows = rows;
    return sheet;
}

// ---------------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------------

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
        moneyCols: [9], // total_price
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
        moneyCols: [23], // price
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

// ---------------------------------------------------------------------------
// Sales
// ---------------------------------------------------------------------------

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
        const refunds = txs.filter((t) => t.transactionType === 'Refund');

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
            joinValues(
                lines
                    .flatMap((l) => [l.staffId, l.additionalStaffId])
                    .filter((v) => v != null)
                    .map((id) => assoc[String(id)]),
            ),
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
            refunds.length,
            refunds.length === 0 ? 0 : refunds.reduce((sum, t) => sum + num(t.amount ?? 0), 0),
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
        moneyCols: [7], // amount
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

function paymentTelephone(payment: any): any {
    return payment.merchantDisplayName ?? null;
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

// ---------------------------------------------------------------------------
// Refunds (joined across refund objects, refund transactions, payments, sale)
// ---------------------------------------------------------------------------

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
        const txs: any[] = Object.values(d.saleTransactions?.byId ?? {});
        const payments: any[] = d.payments?.list ?? [];
        const paymentById: Record<string, any> = Object.fromEntries(payments.map((p: any) => [String(p.id), p]));

        for (const refund of d.refunds ?? []) {
            const deleted = (refund?.deletedAt ?? refund?.deleteAt ?? null) != null;
            const refundTxs = txs.filter(
                (t) => t.transactionType === 'Refund' && (refund?.id == null || String(t.refundId) === String(refund.id)),
            );
            const txIds = refundTxs.map((t) => t.transactionId).filter((v) => v != null);
            const txMethods = refundTxs.map((t) => t.method ?? t.transactionMethod).filter((v) => v != null && v !== '');
            const txTotal = refundTxs.reduce((sum, t) => sum + positive(num(t.amount)), 0);

            const firstPayment = refundTxs
                .map((t) => (t.salePaymentId != null ? paymentById[String(t.salePaymentId)] : null))
                .find((p) => p != null);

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
// Clients: real directory (from /api/v1/clients) + computed metrics
// ---------------------------------------------------------------------------

export function clientsSheet(
    directory: any[],
    salesDetails: any[],
    appts: any[],
    staffById: Record<string, any>,
): Sheet {
    interface Agg {
        firstVisit: string | null;
        lastVisit: string | null;
        visits: number;
        cancelled: number;
        noShows: number;
        sales: number;
        spent: number;
        tips: number;
        refunded: number;
        lastStaff: Set<string>;
    }

    const aggById = new Map<string, Agg>();
    const ensure = (id: string): Agg => {
        let a = aggById.get(id);
        if (!a) {
            a = { firstVisit: null, lastVisit: null, visits: 0, cancelled: 0, noShows: 0, sales: 0, spent: 0, tips: 0, refunded: 0, lastStaff: new Set() };
            aggById.set(id, a);
        }
        return a;
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        if (s.client?.id == null) continue;
        const a = ensure(String(s.client.id));
        const day = dateOnly(s.saleDate);
        if (day) {
            if (a.firstVisit === null || day < a.firstVisit) a.firstVisit = day;
            if (a.lastVisit === null || day > a.lastVisit) a.lastVisit = day;
        }
        a.sales += 1;
        a.spent += num(s.total);
        a.tips += tipTotal(d);
        a.refunded += refundObjectTotal(d);
        const assoc: Record<string, string> = d.associatedStaffNamesById ?? {};
        for (const n of Object.values(assoc)) if (n) a.lastStaff.add(String(n));
    }

    for (const appt of appts) {
        if (appt.client?.id == null) continue;
        const a = ensure(String(appt.client.id));
        const day = dateOnly(appt.startAtLocal);
        if (day) {
            if (a.firstVisit === null || day < a.firstVisit) a.firstVisit = day;
            if (a.lastVisit === null || day > a.lastVisit) a.lastVisit = day;
        }
        const status = String(appt.workflowStatus ?? '').toLowerCase();
        a.visits += 1;
        if (status.includes('cancel')) a.cancelled += 1;
        if (status.includes('noshow') || status.includes('no_show') || status.includes('no-show')) a.noShows += 1;
        for (const p of appt.appointmentParts ?? []) {
            const nm = p?.staffFullName ?? null;
            if (nm) a.lastStaff.add(String(nm));
        }
    }

    const rows: Cell[][] = [];
    for (const c of directory) {
        if (c?.isDemoData === true) continue;
        const a = aggById.get(String(c.id));
        rows.push([
            c.id ?? null,
            c.firstName ?? null,
            c.lastName ?? null,
            personName(c) ?? null,
            c.email ?? null,
            c.phone ?? null,
            c.altPhone ?? null,
            c.gender ?? null,
            c.source ?? null,
            c.notes ?? null,
            c.socialInstagram ?? null,
            c.socialFacebook ?? null,
            c.defaultServiceProviderId ?? null,
            staffNameFromDirectory(c.defaultServiceProviderId, staffById),
            c.attachmentCount ?? null,
            a?.firstVisit ?? null,
            a?.lastVisit ?? null,
            a?.visits ?? 0,
            a?.cancelled ?? 0,
            a?.noShows ?? 0,
            a?.sales ?? 0,
            moneyNum(a?.spent ?? 0),
            moneyNum(a?.tips ?? 0),
            moneyNum(a?.refunded ?? 0),
            joinValues([...(a?.lastStaff ?? [])]),
        ]);
    }

    rows.sort((x, y) => {
        const lx = String(x[16] ?? '');
        const ly = String(y[16] ?? '');
        if (lx === ly) return Number(x[0]) - Number(y[0]);
        if (lx === '') return 1;
        if (ly === '') return -1;
        return lx < ly ? 1 : -1; // last_visit desc, empty last
    });

    return {
        name: 'Clients',
        headers: [
            'client_id', 'first_name', 'last_name', 'client_name', 'email', 'phone', 'alt_phone',
            'gender', 'source', 'notes', 'instagram', 'facebook', 'default_staff_id', 'default_staff',
            'attachment_count', 'first_visit', 'last_visit', 'appointments', 'cancelled', 'no_shows',
            'sales', 'total_spent', 'total_tips', 'total_refunded', 'staff_names',
        ],
        rows,
        moneyCols: [21, 22, 23],
    };
}

// ---------------------------------------------------------------------------
// Shared sale-math primitives (verified field semantics, see gift card block)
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

/** Cash received when a gift card was sold (line.finalPrice; differs from the
 *  loaded value under promotions). Exact type match — verified live. */
function giftCardCashReceived(line: any): number {
    return num(line.finalPrice ?? line.customPrice ?? line.amount);
}

function refundObjectTotal(d: any): number {
    return (d.refunds ?? [])
        .filter((r: any) => (r.deletedAt ?? r.deleteAt ?? null) == null)
        .reduce((s: number, r: any) => s + num(r.total), 0);
}

function tipTotal(d: any): number {
    return d.gratuities?.gratuityTotal != null
        ? num(d.gratuities.gratuityTotal)
        : (d.gratuities?.list ?? []).reduce((s: number, t: any) => s + num(t.amount), 0);
}

// ---------------------------------------------------------------------------
// Processed report (mangomint-process.sh)
// ---------------------------------------------------------------------------

export function processedSheet(salesDetails: any[], appointments: any[], company?: CompanyInfo | null): Sheet {
    const appointmentsById = new Map<string, any>();
    for (const a of appointments) {
        const id = a.id ?? a._appointmentId;
        if (id != null) appointmentsById.set(String(id), a);
    }

    const sheet: Sheet = {
        name: 'Sales Report',
        headers: [
            'id', 'date_sales', 'date_appointment', 'appointment_status', 'sales_channel', 'client_name',
            'staff_name', 'location_name', 'service_revenue', 'retail_revenue', 'gift_card_sales',
            'account_balance_sales', 'tip_revenue', 'net_revenue', 'gross_revenue', 'payment_total',
            'refunded_total', 'sale_status',
        ],
        rows: [],
        moneyCols: [8, 9, 10, 11, 12, 13, 14, 15, 16],
    };

    for (const rec of salesDetails) {
        const data = rec.saleData ?? {};
        const sale = data.sale ?? {};
        const lines: any[] = data.lines?.list ?? [];
        const assoc: Record<string, string> = data.associatedStaffNamesById ?? {};

        const appointmentIds = uniqStable([
            ...(sale.appointmentIds ?? []),
            ...lines.map((l) => l.appointmentId).filter((v) => v != null),
        ]);

        const appointmentDates = joinedStable(
            appointmentIds
                .map((id) => appointmentsById.get(String(id))?.startAtLocal)
                .filter((v) => v != null)
                .map((s: string) => s.split('T')[0]),
        );
        const appointmentStatus = joinedStable(
            appointmentIds.map((id) => appointmentsById.get(String(id))?.workflowStatus).filter((v) => v != null),
        );

        const txChannels = (data.saleTransactions?.idList ?? [])
            .map((tid: any) => data.saleTransactions?.byId?.[String(tid)]?.channel)
            .filter((v: any) => v != null && v !== '');
        const channelList =
            txChannels.length > 0
                ? txChannels
                : (data.payments?.list ?? []).map((p: any) => p.paymentChannel).filter((v: any) => v != null && v !== '');
        const salesChannel = joinedStable(channelList);

        const saleClientName = fullName(sale.client ?? {});
        const clientName =
            saleClientName !== ''
                ? saleClientName
                : joinedStable(lines.map((l) => l.guestClientFullName).filter((v) => v != null && v !== ''));

        const staffIds = uniqStable(lines.flatMap((l) => [l.staffId, l.additionalStaffId]).filter((v) => v != null));
        const staffNames = joinedStable(staffIds.map((id) => assoc[String(id)] ?? `Staff #${id}`));

        const svc = lines.filter((l) => l.type === 'Service');
        const prd = lines.filter((l) => l.type === 'Product');
        const gift = lines.filter((l) => l.type === 'GiftCard');
        const credit = lines.filter((l) => l.type === 'AccountBalance');
        const serviceRev = svc.length === 0 ? 0 : svc.reduce((s, l) => s + serviceLineRevenue(l), 0);
        const retailRev = prd.length === 0 ? 0 : prd.reduce((s, l) => s + productLineRevenue(l), 0);
        const giftCash = gift.length === 0 ? 0 : gift.reduce((s, l) => s + giftCardCashReceived(l), 0);
        const creditCash = credit.length === 0 ? 0 : credit.reduce((s, l) => s + num(l.topUpAmount), 0);

        const tipRevenue = tipTotal(data);

        // Net revenue is services + retail only: gift card sales and store
        // credit top-ups are liabilities, not earned revenue — listed in
        // their own columns so payment_total still reconciles.
        const netRevenue = serviceRev + retailRev;
        const grossRevenue = netRevenue + tipRevenue;

        const paymentTotal =
            data.payments?.paymentTotal != null
                ? num(data.payments.paymentTotal)
                : (data.payments?.list ?? [])
                    .filter((p: any) => (p.completed ?? false) === true && p.voidedAt == null && p.failedAt == null)
                    .reduce((s: number, p: any) => s + num(p.amount), 0);

        const refundTotal = refundObjectTotal(data);

        const txRefundTotal = Object.values(data.saleTransactions?.byId ?? {})
            .filter((t: any) => t.transactionType === 'Refund')
            .reduce((s: number, t: any) => s + positive(num(t.amount)), 0);

        const refundedTotal = refundTotal !== 0 ? refundTotal : txRefundTotal;

        const saleTotal = num(sale.total);
        const saleStatus =
            sale.voidedAt != null
                ? 'Voided'
                : sale.closedAt == null
                    ? 'Open'
                    : refundedTotal > 0 && saleTotal > 0 && refundedTotal >= saleTotal - 0.005
                        ? 'Fully Refunded'
                        : refundedTotal > 0
                            ? 'Partially Refunded'
                            : (sale.hasUnpaidBalance ?? false) === true
                                ? 'Unpaid Balance'
                                : 'Closed';

        sheet.rows.push([
            sale.id ?? null,
            sale.saleDate ?? null,
            appointmentDates,
            appointmentStatus,
            salesChannel,
            clientName,
            staffNames,
            companyLocationName(sale.locationId, company),
            moneyNum(serviceRev),
            moneyNum(retailRev),
            moneyNum(giftCash),
            moneyNum(creditCash),
            moneyNum(tipRevenue),
            moneyNum(netRevenue),
            moneyNum(grossRevenue),
            moneyNum(paymentTotal),
            moneyNum(refundedTotal),
            saleStatus,
        ]);
    }
    return sheet;
}

// ---------------------------------------------------------------------------
// Gift Cards — verified against live sale details (2026-09 sample):
//   line:    { type:'GiftCard', giftCardId, giftCardNumber, amount, finalPrice,
//              soldByStaffId, ownerClientId, giftCardPromotionName,
//              appliedToGiftCardBalance }
//   payment: { paymentMethod:'GiftCard', giftCardId, giftCardNumber, amount,
//              refundedAmount, completed, voidedAt, failedAt }
//   saleData.associatedGiftCardsById: { [id]: { id, number, balanceAmount,
//              emptyGiftCard, notes, promotionName, ownerClient } }
//   saleData.associatedOwnerClientNamesById: { [clientId]: "Full Name" }
// balanceAmount is the card's CURRENT balance (server state at fetch time):
// the latest association per card is authoritative, no endpoint needed.
// ---------------------------------------------------------------------------

interface GiftCardAgg {
    id: string;
    number: string | null;
    balance: number | null;        // authoritative, from associatedGiftCardsById
    notes: string | null;
    sold: number;                  // value loaded (line.amount)
    received: number;              // cash charged (line.finalPrice)
    promotion: string | null;
    notApplied: boolean;           // a line had appliedToGiftCardBalance === false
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
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        const ownerNames: Record<string, string> = d.associatedOwnerClientNamesById ?? {};
        const staffNames: Record<string, string> = d.associatedStaffNamesById ?? {};

        // 1. Authoritative live balances (present on every sale touching a card).
        for (const [id, card] of Object.entries(d.associatedGiftCardsById ?? {}) as [string, any][]) {
            if (!card || card.id == null) continue;
            const g = ensure(String(card.id));
            if (typeof card.number === 'string' && card.number !== '') g.number = card.number;
            g.balance = num(card.balanceAmount); // current state — last write wins
            if (typeof card.notes === 'string' && card.notes !== '') g.notes = card.notes;
            if (typeof card.promotionName === 'string' && card.promotionName !== '') g.promotion = card.promotionName;
            if (card.ownerClient && typeof card.ownerClient === 'object') {
                const nm = fullName(card.ownerClient);
                if (nm !== '') g.ownerName = nm;
            }
        }

        // 2. Sales (liability created).
        for (const line of d.lines?.list ?? []) {
            if (line?.type !== 'GiftCard') continue;
            const id = line.giftCardId != null ? String(line.giftCardId) : `sale-${s.id ?? '?'}-line-${line.id ?? '?'}`;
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
                g.purchaseSaleId = s.id ?? null;
                g.purchaseDate = s.saleDate ?? null;
                g.locationId = s.locationId ?? null;
                const buyer = fullName(s.client ?? {});
                g.buyer = buyer !== '' ? buyer : null;
            }
            if (g.ownerName == null && line.ownerClientId != null) {
                g.ownerName = ownerNames[String(line.ownerClientId)] ?? clientNameById.get(String(line.ownerClientId)) ?? null;
            }
            touch(g, s.saleDate);
        }

        // 3. Redemptions (liability consumed).
        for (const p of d.payments?.list ?? []) {
            if (p?.paymentMethod !== 'GiftCard') continue;
            if (p.completed !== true || p.voidedAt != null || p.failedAt != null) continue;
            const id = p.giftCardId != null ? String(p.giftCardId) : `payment-${p.id ?? '?'}`;
            const g = ensure(id);
            if (typeof p.giftCardNumber === 'string' && p.giftCardNumber !== '') g.number = p.giftCardNumber;
            g.redeemed += num(p.amount) - num(p.refundedAmount);
            g.redemptions += 1;
            touch(g, s.saleDate);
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
        return rb - ra; // biggest outstanding balance first
    });
    return sheet;
}

// ---------------------------------------------------------------------------
// Store Credit (client account balances) — verified against live sale details:
//   line:    { type:'AccountBalance', clientAccountBalanceId, topUpAmount,
//              soldByStaffId, appliedToClientAccountBalanceRow }
//   payment: { paymentMethod:'ClientAccountBalance', amount, refundedAmount }
//   refund:  transaction { transactionType:'Refund', method:'ClientAccountBalance' }
// Payments carry no account id, so aggregation is per client (the sale's
// client). Remaining balance is derived, and labeled as such.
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
        for (const line of d.lines?.list ?? []) {
            if (line?.type !== 'AccountBalance') continue;
            const a = ensure(cid);
            a.toppedUp += num(line.topUpAmount);
            a.topUpCount += 1;
            if (line.appliedToClientAccountBalanceRow === false) a.reviewFlags += 1;
            touched = true;
        }
        for (const p of d.payments?.list ?? []) {
            if (p?.paymentMethod !== 'ClientAccountBalance') continue;
            if (p.completed !== true || p.voidedAt != null || p.failedAt != null) continue;
            ensure(cid).consumed += num(p.amount) - num(p.refundedAmount);
            touched = true;
        }
        for (const t of Object.values(d.saleTransactions?.byId ?? {}) as any[]) {
            if (t?.transactionType !== 'Refund') continue;
            if (t.method !== 'ClientAccountBalance' && t.transactionMethod !== 'ClientAccountBalance') continue;
            ensure(cid).refundsToCredit += positive(num(t.amount));
            touched = true;
        }
        if (touched) {
            const a = ensure(cid);
            if (a.name == null) {
                const nm = fullName(s.client ?? {});
                if (nm !== '') a.name = nm;
            }
            touch(a, s.saleDate);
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
    sheet.rows.sort((x, y) => Number(y[6]) - Number(x[6])); // biggest balance first
    return sheet;
}

// ---------------------------------------------------------------------------
// Open Sales: never closed — who, what, how much is still owed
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
    const today = Date.now();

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
                    .reduce((sum: number, p: any) => sum + num(p.amount), 0);
        const dayTs = Date.parse(String(s.saleDate ?? '').slice(0, 10));
        const ageDays = Number.isNaN(dayTs) ? null : Math.max(0, Math.floor((today - dayTs) / 86400000));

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

    sheet.rows.sort((a, b) => String(a[1] ?? '').localeCompare(String(b[1] ?? ''))); // oldest first
    return sheet;
}

// ---------------------------------------------------------------------------
// Monthly Summary: one row per month, plus year-over-year
// ---------------------------------------------------------------------------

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
    const ensure = (m: string): M => {
        let g = byMonth.get(m);
        if (!g) {
            g = { sales: 0, service: 0, retail: 0, gift: 0, storeCredit: 0, tips: 0, refunds: 0, totalSum: 0, clients: new Set(), completed: 0, cancellations: 0 };
            byMonth.set(m, g);
        }
        return g;
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        const month = dateOnly(s.saleDate)?.slice(0, 7);
        if (!month) continue;
        const g = ensure(month);
        const lines: any[] = d.lines?.list ?? [];
        g.sales += 1;
        g.totalSum += num(s.total);
        if (s.client?.id != null) g.clients.add(String(s.client.id));
        for (const l of lines) {
            if (l.type === 'Service') g.service += serviceLineRevenue(l);
            else if (l.type === 'Product') g.retail += productLineRevenue(l);
            else if (l.type === 'GiftCard') g.gift += giftCardCashReceived(l);
            else if (l.type === 'AccountBalance') g.storeCredit += num(l.topUpAmount);
        }
        g.tips += tipTotal(d);
        g.refunds += refundObjectTotal(d);
    }

    for (const a of appts) {
        const month = dateOnly(a?.startAtLocal)?.slice(0, 7);
        if (!month) continue;
        const g = ensure(month);
        const st = String(a.workflowStatus ?? '').toLowerCase();
        if (st.includes('cancel') || st.includes('noshow') || st.includes('no_show') || st.includes('no-show')) g.cancellations += 1;
        else g.completed += 1;
    }

    const netByMonth = new Map<string, number>();
    for (const [m, g] of byMonth) netByMonth.set(m, g.service + g.retail);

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

    for (const month of [...byMonth.keys()].sort()) {
        const g = byMonth.get(month)!;
        const [y, mm] = month.split('-').map(Number);
        const prev = netByMonth.get(`${y - 1}-${String(mm).padStart(2, '0')}`) ?? null;
        const net = g.service + g.retail;
        sheet.rows.push([
            month,
            g.sales,
            moneyNum(g.service),
            moneyNum(g.retail),
            moneyNum(g.gift),
            moneyNum(g.storeCredit),
            moneyNum(g.tips),
            moneyNum(g.refunds),
            moneyNum(net),
            g.sales > 0 ? moneyNum(g.totalSum / g.sales) : null,
            g.clients.size,
            g.completed,
            g.cancellations,
            prev != null ? moneyNum(prev) : null,
            prev != null && prev !== 0 ? Math.round(((net - prev) / prev) * 1000) / 10 : null,
        ]);
    }
    return sheet;
}

// ---------------------------------------------------------------------------
// Staff Performance: payroll-ready, archived staff included by construction
// (revenue attributed to the primary staff member on each line)
// ---------------------------------------------------------------------------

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
        let a = aggById.get(id);
        if (!a) {
            a = { name: nameFor(id), archived: archivedIds.has(id) || (byId[String(id)]?.archived === true), servicesDone: 0, serviceRev: 0, retailRev: 0, giftCardSales: 0, tips: 0, refunds: 0, clients: new Set(), first: null, last: null };
            aggById.set(id, a);
        }
        return a;
    };
    const touch = (a: Agg, when: any): void => {
        const d = dateOnly(when);
        if (!d) return;
        if (a.first === null || d < a.first) a.first = d;
        if (a.last === null || d > a.last) a.last = d;
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
        for (const l of d.lines?.list ?? []) {
            if (l.type === 'GiftCard') {
                // Gift card sales credit the seller, not a service provider.
                if (l.soldByStaffId != null) {
                    const a = ensure(Number(l.soldByStaffId));
                    a.giftCardSales += giftCardCashReceived(l);
                    touch(a, s.saleDate);
                }
                continue;
            }
            if (l.staffId == null) continue;
            const a = ensure(Number(l.staffId));
            if (l.type === 'Service') a.serviceRev += serviceLineRevenue(l);
            else if (l.type === 'Product') a.retailRev += productLineRevenue(l);
            if (s.client?.id != null) a.clients.add(String(s.client.id));
            touch(a, s.saleDate);
        }
        for (const t of d.gratuities?.list ?? []) {
            if (t.staffId == null) continue;
            ensure(Number(t.staffId)).tips += num(t.amount);
        }
        const nameToId = new Map<number, string>();
        for (const [id, a] of aggById) nameToId.set(id, a.name.toLowerCase());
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
            const g = ensure(Number(p.staffId));
            g.servicesDone += 1;
            if (a.client?.id != null) g.clients.add(String(a.client.id));
            touch(g, a.startAtLocal);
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
    for (const [id, a] of aggById) {
        sheet.rows.push([
            id,
            a.name,
            a.archived,
            locNames.get(id) ?? null,
            a.servicesDone,
            moneyNum(a.serviceRev),
            moneyNum(a.retailRev),
            moneyNum(a.giftCardSales),
            moneyNum(a.tips),
            moneyNum(a.refunds),
            a.clients.size,
            a.first,
            a.last,
        ]);
    }
    sheet.rows.sort((x, y) => Number(y[5]) - Number(x[5])); // service revenue desc
    return sheet;
}

// ---------------------------------------------------------------------------
// Dashboard insights (computed locally from synced data)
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
    const monthlyRows = monthlySummarySheet(salesDetails, appts).rows;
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