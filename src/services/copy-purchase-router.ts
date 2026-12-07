import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
// Transport-level routing covers proposal-ID buys and parameter buys alike.
// No trade rule, proposal price, stake calculation, or settlement is changed.
export const createCopyPurchaseRouter = (token: string, loginid: string) => {
    if (!token || !loginid) return null;
    const markerKey = premiumDerivKey(`copy_trading_sharing:${loginid}`);
    const routeKey = premiumDerivKey(`copy_trading_purchase_route:${loginid}`);
    let memoryMarker: string | null = null;
    let memoryRegistration: string | null = null;
    let uncertainPurchase: Error | null = null;
    let copyUnavailableUntil = 0;
    const readRegistration = () => {
        try {
            return localStorage.getItem(routeKey) ?? sessionStorage.getItem(routeKey) ?? memoryRegistration;
        } catch {
            return memoryRegistration;
        }
    };
    const readMarker = () => {
        try {
            return localStorage.getItem(markerKey) ?? sessionStorage.getItem(markerKey) ?? memoryMarker;
        } catch {
            return memoryMarker;
        }
    };
    const saveMarker = (enabled: boolean, registered?: boolean) => {
        memoryMarker = String(enabled);
        if (registered !== undefined) memoryRegistration = String(registered);
        try {
            localStorage.setItem(markerKey, String(enabled));
            sessionStorage.setItem(markerKey, String(enabled));
            if (registered !== undefined) {
                localStorage.setItem(routeKey, String(registered));
                sessionStorage.setItem(routeKey, String(registered));
            }
        } catch {
            /* Non-secret optimization only. */
        }
    };
    const call = async (action: string, extra: Record<string, unknown> = {}) => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), action === 'shared_status' ? 3000 : 12000);
        try {
            const response = await fetch('/api/copy-trading', {
                method: 'POST',
                signal: controller.signal,
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ action, loginid, ...extra }),
                keepalive: true,
            });
            const data = await response.json();
            if (!response.ok)
                throw Object.assign(
                    new Error(
                        data.error || 'Shared purchase could not be confirmed. Check Deriv history before restarting.'
                    ),
                    { purchaseUncertain: data.fallback_allowed === false }
                );
            return data;
        } catch (error) {
            if (action === 'shared_purchase' && !(error instanceof Error && 'purchaseUncertain' in error))
                throw Object.assign(
                    new Error(
                        'Shared purchase confirmation is uncertain. Check Deriv history before restarting; do not repeat this purchase.'
                    ),
                    { purchaseUncertain: true }
                );
            throw error;
        } finally {
            clearTimeout(timeout);
        }
    };
    // Warm the non-secret routing state beside connection setup, not in front
    // of every ordinary trade. Unknown state never enables delayed copying.
    let checkedAt = 0;
    let initialCheckSettled = false;
    let statusVerified = false;
    let check: Promise<void> | null = null;
    const refresh = () => {
        const markerBefore = readMarker();
        const registrationBefore = readRegistration();
        if (!check)
            check = call('shared_status')
                .then(data => {
                    statusVerified = true;
                    if (readMarker() === markerBefore && readRegistration() === registrationBefore)
                        saveMarker(data.sharing_enabled === true, data.execution_token_registered === true);
                    checkedAt = Date.now();
                })
                .catch(() => {
                    statusVerified = false;
                    checkedAt = Date.now();
                })
                .finally(() => {
                    initialCheckSettled = true;
                    check = null;
                });
        return check;
    };
    void refresh();
    return async (parameters: Record<string, unknown> | undefined) => {
        if (uncertainPurchase) throw uncertainPurchase;
        // A definite copy-only rejection must not repeatedly age the normal
        // trader's quote (including its existing expired-quote recovery).
        // This is action-driven, bounded backoff, not a worker or a retry.
        if (Date.now() < copyUnavailableUntil) return null;
        // A fresh browser cannot assume an existing trader is unregistered.
        // Resolve its one startup prewarm before choosing the purchase path.
        // Failure still leaves never-activated ordinary accounts available.
        if (!initialCheckSettled && (readRegistration() === null || readMarker() === 'true' || readRegistration() === 'true')) await refresh();
        const stale = !checkedAt || Date.now() - checkedAt > 15_000;
        // Verify stale state before a sharing-enabled provider's first buy,
        // including activation elsewhere. Non-sharing/unknown ordinary users
        // keep their original path even if the optional copy service is down.
        if (stale && (readMarker() === 'true' || readRegistration() === 'true')) await refresh();
        else if (stale) void refresh();
        // Status checks never buy. Optional copy-service setup/availability
        // cannot prevent the account's own authenticated normal purchase.
        if (!statusVerified) return null;
        if (readMarker() === 'true' && readRegistration() === null) return null;
        if (readRegistration() !== 'true') return null;
        if (readMarker() === null) return null;
        // Account-owned PAT registration explicitly activates shared execution.
        // Existing providers retain their old path until that secure setup.
        if (readMarker() !== 'true' || readRegistration() !== 'true') return null;
        if (!parameters) return null;
        const sourceId = `shared:${typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
        // No retry or timeout fallback: the server may already have bought
        // for all accounts even when the response cannot reach this browser.
        let result;
        try {
            result = await call('shared_purchase', {
                source_transaction_id: sourceId,
                contract_parameters: parameters,
            });
        } catch (error) {
            if (error instanceof Error && (error as Error & { purchaseUncertain?: boolean }).purchaseUncertain)
                uncertainPurchase = error;
            throw error;
        }
        if (
            result.fallback_allowed === true &&
            (result.sharing_enabled === false || result.shared_purchase_required === false)
        ) {
            if (result.sharing_enabled === false) saveMarker(false);
            if (result.purchase_not_sent === true && result.copy_skipped_reason)
                copyUnavailableUntil = Date.now() + 15_000;
            return null;
        }
        if (!result.copy_shared || !result.buy?.contract_id) {
            uncertainPurchase = new Error(
                'Shared purchase confirmation is incomplete. Check Deriv history before restarting.'
            );
            throw uncertainPurchase;
        }
        return { buy: result.buy, copy_shared: true, msg_type: 'buy' };
    };
};
