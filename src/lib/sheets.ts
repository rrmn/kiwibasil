import type { ServiceCatalog } from '../types.js';

export type Cell = string | number | boolean | null;

export interface Sheet {
    name: string;
    headers: string[];
    rows: Cell[][];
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
    return {
        name: sheet.name,
        headers: idx.map((i) => sheet.headers[i]),
        rows: sheet.rows.map((r) => idx.map((i) => r[i] ?? null)),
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
// Locations (names recovered from synced appointments)
// ---------------------------------------------------------------------------

export function locationsSheet(appts: any[]): Sheet {
    const sheet: Sheet = {
        name: 'Locations',
        headers: ['location_id', 'location_name', 'appointments', 'first_appointment', 'last_appointment'],
        rows: [],
    };
    const byId = new Map<string, { name: string | null; count: number; first: string | null; last: string | null }>();
    for (const a of appts) {
        if (a?.locationId == null) continue;
        const key = String(a.locationId);
        let g = byId.get(key);
        if (!g) { g = { name: null, count: 0, first: null, last: null }; byId.set(key, g); }
        g.count += 1;
        const nm = a.locationName ?? a.location?.name ?? null;
        if (nm && !g.name) g.name = nm;
        const day = dateOnly(a.startAtLocal);
        if (day) {
            if (g.first === null || day < g.first) g.first = day;
            if (g.last === null || day > g.last) g.last = day;
        }
    }
    for (const [id, g] of [...byId.entries()].sort((x, y) => Number(x[0]) - Number(y[0]))) {
        sheet.rows.push([Number(id), g.name ?? `Location ${id}`, g.count, g.first, g.last]);
    }
    return sheet;
}

// ---------------------------------------------------------------------------
// Staff: union of API profiles + names recovered from sales and appointments
// (this is how archived staff survive — MangoMint stops serving their profile)
// ---------------------------------------------------------------------------

export function staffSheet(staffResponse: any, salesDetails: any[], appts: any[]): Sheet {
    const sheet: Sheet = {
        name: 'Staff',
        headers: [
            'staff_id', 'first_name', 'last_name', 'display_name', 'email', 'phone',
            'role', 'location_ids', 'archived', 'source',
        ],
        rows: [],
    };
    const byId: Record<string, any> = staffResponse?.staffById ?? {};
    const activeIds = new Set<number>((staffResponse?.staffIdList ?? []).map(Number));
    const archivedIds = new Set<number>(
        (Object.values(staffResponse?.listMetadata?.archivedStaffIdsByLocationId ?? {}).flat() as any[]).map(Number),
    );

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
            s?.archived != null ? !!s.archived : archivedIds.has(id),
            'profile',
        ];
    });

    const knownIds = new Set<number>([
        ...Object.keys(byId).map(Number),
        ...activeIds,
        ...archivedIds,
    ]);

    // Names recovered from sale details.
    const recovered = new Map<number, string>();
    for (const rec of salesDetails) {
        const assoc: Record<string, string> = rec?.saleData?.associatedStaffNamesById ?? {};
        for (const [id, name] of Object.entries(assoc)) {
            if (name) recovered.set(Number(id), name);
        }
    }
    // And from appointment parts (these rows also carry the staff id itself).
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
            true,
            'history',
        ]);
    }

    // Archived IDs with no name anywhere: keep them visible (as the bash script did).
    for (const id of archivedIds) {
        if (knownIds.has(id) || recovered.has(id)) continue;
        rows.push([id, null, null, `Staff #${id}`, null, null, null, null, true, 'id only']);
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

export function salesSheet(salesDetails: any[]): Sheet {
    const sheet: Sheet = {
        name: 'Sales',
        headers: [
            'sale_id', 'sale_date', 'created_at', 'updated_at', 'closed_at', 'created_by',
            'created_by_full_name', 'closed_by', 'closed_by_full_name', 'location_id', 'client_id',
            'client_first_name', 'client_last_name', 'client_email', 'client_phone', 'client_source',
            'appointment_ids', 'service_names', 'staff_names', 'sales_channels', 'payment_channels',
            'payment_methods', 'payment_processors', 'payment_other_methods', 'card_brands',
            'subtotal', 'tax_total', 'gratuity_total', 'total', 'payment_total',
            'transaction_sum_total', 'remaining_balance', 'refund_count', 'refund_transaction_total',
            'has_unpaid_balance', 'empty_sale', 'voided_at', 'is_group_sale', 'group_id', 'notes',
        ],
        rows: [],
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

export function transactionsSheet(salesDetails: any[]): Sheet {
    const sheet: Sheet = {
        name: 'Transactions',
        headers: [
            'sale_id', 'sale_date', 'transaction_id', 'sale_payment_id', 'created_at', 'transaction_type',
            'amount', 'channel', 'processor', 'method', 'other_sub_method', 'transaction_method',
            'transaction_other_method', 'reference', 'refund_id', 'refunded_transaction_id',
            'refunded_transaction_sale_id', 'card_brand', 'card_last4', 'card_present', 'is_deposit',
            'merchant_display_name',
        ],
        rows: [],
    };

    for (const rec of salesDetails) {
        const d = rec.saleData ?? {};
        const s = d.sale ?? {};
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
        a.tips += d.gratuities?.gratuityTotal != null
            ? num(d.gratuities.gratuityTotal)
            : (d.gratuities?.list ?? []).reduce((sum: number, t: any) => sum + num(t.amount), 0);
        a.refunded += (d.refunds ?? [])
            .filter((r: any) => (r.deletedAt ?? r.deleteAt ?? null) == null)
            .reduce((sum: number, r: any) => sum + num(r.total), 0);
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
    };
}

// ---------------------------------------------------------------------------
// Processed report (mangomint-process.sh)
// ---------------------------------------------------------------------------

function serviceRevenue(line: any): number {
    const base = num(line.customPrice ?? line.price ?? 0);
    let v: number;
    if (line.offerDiscountAmount != null) v = base - num(line.offerDiscountAmount);
    else if (line.offerDiscountPct != null) v = base * (1 - num(line.offerDiscountPct) / 100);
    else if (line.discountPct != null) v = base * (1 - num(line.discountPct) / 100);
    else v = base;
    return v < 0 ? 0 : v;
}

function productRevenue(line: any): number {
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

export function processedSheet(salesDetails: any[], appointments: any[]): Sheet {
    const appointmentsById = new Map<string, any>();
    for (const a of appointments) {
        const id = a.id ?? a._appointmentId;
        if (id != null) appointmentsById.set(String(id), a);
    }

    const sheet: Sheet = {
        name: 'Sales Report',
        headers: [
            'id', 'date_sales', 'date_appointment', 'appointment_status', 'sales_channel', 'client_name',
            'staff_name', 'service_revenue', 'retail_revenue', 'tip_revenue', 'net_revenue',
            'gross_revenue', 'payment_total', 'refunded_total', 'sale_status',
        ],
        rows: [],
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
        const serviceRev = svc.length === 0 ? 0 : svc.reduce((s, l) => s + serviceRevenue(l), 0);
        const retailRev = prd.length === 0 ? 0 : prd.reduce((s, l) => s + productRevenue(l), 0);

        const tipRevenue =
            data.gratuities?.gratuityTotal != null
                ? num(data.gratuities.gratuityTotal)
                : (data.gratuities?.list ?? []).reduce((s: number, t: any) => s + num(t.amount), 0);

        const netRevenue = serviceRev + retailRev;
        const grossRevenue = netRevenue + tipRevenue;

        const paymentTotal =
            data.payments?.paymentTotal != null
                ? num(data.payments.paymentTotal)
                : (data.payments?.list ?? [])
                    .filter((p: any) => (p.completed ?? false) === true && p.voidedAt == null && p.failedAt == null)
                    .reduce((s: number, p: any) => s + num(p.amount), 0);

        const refundObjectTotal = (data.refunds ?? [])
            .filter((r: any) => (r.deletedAt ?? r.deleteAt ?? null) == null)
            .reduce((s: number, r: any) => s + num(r.total), 0);

        const txRefundTotal = Object.values(data.saleTransactions?.byId ?? {})
            .filter((t: any) => t.transactionType === 'Refund')
            .reduce((s: number, t: any) => s + positive(num(t.amount)), 0);

        const refundedTotal = refundObjectTotal !== 0 ? refundObjectTotal : txRefundTotal;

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
            moneyNum(serviceRev),
            moneyNum(retailRev),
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