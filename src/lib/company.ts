import type { CompanyInfo, CompanyLocation, SessionInfo } from '../types.js';
import { apiJson, AuthError } from './api.js';
import { getSettings, saveSettings, setMeta, deleteMeta } from './db.js';
import { log } from './log.js';

const API_MISC = 'https://app.mangomint.com/api/v1.1/company-settings/misc';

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