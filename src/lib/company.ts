import type { CompanyInfo, CompanyLocation, GiftCardRecord, GiftCardsCatalog, SessionInfo } from '../types.js';
import { apiJson, AuthError } from './api.js';
import { getSettings, saveSettings, getMeta, setMeta, deleteMeta } from './db.js';
import { log } from './log.js';

const API_MISC = 'https://app.mangomint.com/api/v1.1/company-settings/misc';

// Recon candidates for a gift-card list endpoint (R1). Probed at most once a
// week; all failures are silent and we fall back to derived gift-card data.
const GIFTCARD_CANDIDATES = [
    'https://app.mangomint.com/api/v1/gift-cards',
    'https://app.mangomint.com/api/v1.1/gift-cards',
];
const PROBE_TTL_MS = 7 * 86400_000;

function str(v: any): string | null {
    return typeof v === 'string' && v !== '' ? v : null;
}

function toLocation(raw: any): CompanyLocation | null {
    if (!raw || raw.id == null) return null;
    return {
        id: Number(raw.id),
        name: str(raw.name),
        bookingAppAlias: str(raw.bookingAppAlias),
        addressLine1: str(raw.address?.addressLine1),
        addressLine2: str(raw.address?.addressLine2),
        city: str(raw.address?.addressCity),
        state: str(raw.address?.addressState),
        zip: str(raw.address?.addressZipcode),
        country: null, // filled by caller from companyAddressCountryCode
        phone: str(raw.contactInformation?.contactPhone),
        email: str(raw.contactInformation?.contactEmail),
        timezone: str(raw.timezoneIdStr),
        serviceTaxPct: raw.taxRates?.defaultServiceTaxPct != null ? String(raw.taxRates.defaultServiceTaxPct) : null,
        productTaxPct: raw.taxRates?.defaultProductTaxPct != null ? String(raw.taxRates.defaultProductTaxPct) : null,
        virtual: raw.virtual === true,
        createdAt: str(raw.createdAt),
    };
}

/** Prunes the giant SettingsPageResponseAdmin down to what exports need. */
export function pruneCompanyResponse(resp: any, cid: number): CompanyInfo | null {
    const cs = resp?.companySettings;
    if (!cs || typeof cs.companyName !== 'string' || cs.companyName === '') return null;

    const byLoc =
        cs.businessDetailsLocations?.businessDetailsByLocationId ??
        cs.businessDetails?.businessDetailsByLocationId ??
        {};
    const locations = Object.values(byLoc)
        .map(toLocation)
        .filter((l): l is CompanyLocation => l != null)
        .sort((a, b) => a.id - b.id);
    for (const l of locations) l.country = str(cs.companyAddressCountryCode);

    const features: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(cs.features ?? {})) {
        if (typeof v === 'boolean') features[k] = v;
    }

    const staffIdsByLocationId: Record<string, number[]> = {};
    for (const [locId, ids] of Object.entries(resp?.staffIdsByLocationId ?? {})) {
        if (Array.isArray(ids)) staffIdsByLocationId[String(locId)] = ids.map(Number).filter(Number.isFinite);
    }

    const phoneNumbers = (Array.isArray(cs.phoneNumbersWithLocations) ? cs.phoneNumbersWithLocations : [])
        .filter((p: any) => p && typeof p.number === 'string')
        .map((p: any) => ({
            number: p.number as string,
            tollFree: p.tollFree === true,
            locationIds: (Array.isArray(p.locations) ? p.locations : []).map((l: any) => Number(l?.id)).filter(Number.isFinite),
        }));

    return {
        cid,
        companyName: cs.companyName,
        website: str(cs.website),
        countryCode: str(cs.companyAddressCountryCode),
        currencyCode: str(cs.businessDetailsV2?.currencyCode) ?? str(cs.currencyCode),
        timezone: str(cs.calendarSettings?.companyTimezoneIdStr),
        locations,
        staffIdsByLocationId,
        phoneNumbers,
        features,
        otherPaymentSubMethods: (Array.isArray(cs.otherPaymentSubMethods) ? cs.otherPaymentSubMethods : []).map(String),
        saleTipPercents: (Array.isArray(cs.saleTipPercents) ? cs.saleTipPercents : []).map(String),
        fetchedAt: Date.now(),
    };
}

/**
 * Loads company info. Non-admin accounts get a 403 (or an unexpected shape):
 * that is a warn, not a failure — the flag is stored and prior data kept.
 */
export async function refreshCompanyInfo(session: SessionInfo): Promise<{ info?: CompanyInfo; blocked?: boolean }> {
    let resp: any;
    try {
        resp = await apiJson(API_MISC, 'GET', null, session);
    } catch (e) {
        if (e instanceof AuthError && e.status === 403) {
            await setMeta('companyBlocked', { at: Date.now() });
            return { blocked: true };
        }
        throw e; // 401 and transport errors are the caller's problem
    }
    const info = pruneCompanyResponse(resp, session.cid);
    if (!info) {
        await setMeta('companyBlocked', { at: Date.now() });
        return { blocked: true };
    }
    await deleteMeta('companyBlocked');
    await setMeta('companyInfo', info);
    await autoIncludeLocations(info);
    return { info };
}

/** Until the user hand-picks locations, newly opened ones join the sales sync automatically. */
async function autoIncludeLocations(info: CompanyInfo): Promise<void> {
    const settings = await getSettings();
    const known = info.locations.map((l) => l.id);
    const missing = known.filter((id) => !settings.locationIds.includes(id));
    if (missing.length === 0) {
        await deleteMeta('newLocations');
        return;
    }
    const names = missing.map((id) => info.locations.find((l) => l.id === id)?.name ?? `Location ${id}`);
    if (!settings.locationsCustomized) {
        settings.locationIds = [...new Set([...settings.locationIds, ...missing])].sort((a, b) => a - b);
        await saveSettings(settings);
        await log('info', `New location${missing.length > 1 ? 's' : ''} added to your sales sync: ${names.join(', ')}.`);
        await deleteMeta('newLocations');
    } else {
        await setMeta('newLocations', names);
        await log('warn', `New location${missing.length > 1 ? 's' : ''} found but not included in the sales sync: ${names.join(', ')}.`);
    }
}

function normalizeGiftCards(resp: any): GiftCardRecord[] | null {
    let list: any[] | null = null;
    if (Array.isArray(resp)) list = resp;
    else if (Array.isArray(resp?.idList) && resp?.byId && typeof resp.byId === 'object') list = resp.idList.map((id: any) => resp.byId[String(id)]).filter(Boolean);
    else if (Array.isArray(resp?.giftCards)) list = resp.giftCards;
    else if (resp?.giftCards?.byId && typeof resp.giftCards.byId === 'object') list = Object.values(resp.giftCards.byId);
    if (!list) return null;
    const cards: GiftCardRecord[] = [];
    for (const c of list) {
        if (!c || typeof c !== 'object') continue;
        const id = c.id ?? c.giftCardId ?? c.number ?? c.cardNumber;
        if (id == null) continue;
        const numOrNull = (v: any): number | null => {
            const n = Number(v);
            return v == null || v === '' || Number.isNaN(n) ? null : n;
        };
        cards.push({
            id: String(id),
            number: str(c.number) ?? str(c.cardNumber) ?? str(c.code),
            balance: numOrNull(c.balance ?? c.remainingBalance ?? c.currentBalance),
            initialAmount: numOrNull(c.initialAmount ?? c.amount ?? c.value),
            status: str(c.status),
        });
    }
    return cards;
}

/** Best-effort recon for a gift-card list endpoint. Never breaks a sync. */
export async function probeGiftCards(session: SessionInfo, features?: Record<string, boolean>): Promise<void> {
    if (features && features.enableBalanceTrackedGiftCards === false) return;
    const last = await getMeta<{ at: number }>('giftCardsProbe');
    if (last && Date.now() - last.at < PROBE_TTL_MS) return;
    await setMeta('giftCardsProbe', { at: Date.now() });
    for (const url of GIFTCARD_CANDIDATES) {
        try {
            const resp = await apiJson(url, 'GET', null, session);
            const cards = normalizeGiftCards(resp);
            if (cards) {
                const catalog: GiftCardsCatalog = { cards, endpoint: url, fetchedAt: Date.now() };
                await setMeta('giftCardsCatalog', catalog);
                await log('info', `Gift card list found: ${cards.length} card(s) with live balances.`);
                return;
            }
        } catch (e) {
            if (e instanceof AuthError && e.status === 401) throw e;
            // 403/404/network: try the next candidate
        }
    }
    // No endpoint: derived mode (from sale lines and payments) stays in charge.
    await deleteMeta('giftCardsCatalog');
}