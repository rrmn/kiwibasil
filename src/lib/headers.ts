import type { LearnedHeaders, SessionInfo } from '../types.js';
import { getLearnedHeaders, setMeta } from './db.js';

// Fallbacks copied from the bash scripts (mangomint.sh — the newer capture).
// Live values captured from the app's own traffic always take precedence,
// so these only matter before the user has browsed the app with the
// extension installed.
export const FALLBACK_APP_VERSION = 'a7bdc84e7e408fc26aeba73f5cfbc0d5d4a1cb1b';
export const FALLBACK_API_FLAGS =
    'SeatPricingAware,ManualPaymentReversalAware,TXBackedRefundAware,AdditionalPayrollAccountPricingAware,' +
    'FormSaveAndContinue,SubscriptionCreditsAware,OffersAware,SaleLineUuidAware,ClientAccountBalanceMembershipAware,' +
    'RefundsInSaleList,GroupBookingAware,CreateEmptySaleSrcAware,RefundsAware,WebChatAware,SaleFeesAware,' +
    'BookableByAgentInternalAware,GroupServicesAware,GuidanceValidationErrorsAware';
export const FALLBACK_APP_INSTANCE_ID = '3195b06f-5179-4c33-9671-94ee23c0847a';

export function buildHeaders(session: SessionInfo, learned: LearnedHeaders | null, jsonBody: boolean): Record<string, string> {
    const h: Record<string, string> = {
        'accept': 'application/json',
        'cache-control': 'no-cache',
        'pragma': 'no-cache',
        'x-mt-auth-token-id': session.jti,
        'x-mt-app-version': learned?.appVersion || FALLBACK_APP_VERSION,
        'x-mt-api-version-flags': learned?.apiVersionFlags || FALLBACK_API_FLAGS,
        'x-mt-app-instance-id': learned?.appInstanceId || FALLBACK_APP_INSTANCE_ID,
    };
    if (jsonBody) h['content-type'] = 'application/json';
    return h;
}

/** Passive observer: learns the volatile x-mt-* headers from the real app's traffic. */
export function registerHeaderCapture(): void {
    chrome.webRequest.onBeforeSendHeaders.addListener(
        (details) => {
            const headers = details.requestHeaders ?? [];
            const pick = (name: string): string | undefined =>
                headers.find((h) => h.name.toLowerCase() === name)?.value ?? undefined;
            const appVersion = pick('x-mt-app-version');
            const apiVersionFlags = pick('x-mt-api-version-flags');
            const appInstanceId = pick('x-mt-app-instance-id');
            if (!appVersion && !apiVersionFlags && !appInstanceId) return;
            void (async () => {
                const current = (await getLearnedHeaders()) ?? {};
                const merged: LearnedHeaders = {
                    appVersion: appVersion || current.appVersion,
                    apiVersionFlags: apiVersionFlags || current.apiVersionFlags,
                    appInstanceId: appInstanceId || current.appInstanceId,
                    capturedAt: Date.now(),
                };
                await setMeta('learnedHeaders', merged);
            })().catch(() => {
                /* header capture is best-effort — never surface as an uncaught error */
            });
        },
        { urls: ['https://app.mangomint.com/api/*'] },
        ['requestHeaders'],
    );
}