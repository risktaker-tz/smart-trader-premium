import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { V2GetActiveClientId, V2GetActiveToken } from '@/external/bot-skeleton/services/api/appId';

export type CopyTradingStatus = 'pending' | 'approved' | 'rejected' | 'revoked';

export interface CopyTradingProfile {
    id: string;
    public_code: string;
    display_name: string;
    is_enabled: boolean;
}

export interface CopyTradingCopierCredential {
    id: string;
    copier_loginid: string;
    copier_account_type: 'demo' | 'real';
    copier_currency: string;
    is_enabled: boolean;
    last_validated_at: string;
    updated_at: string;
}

export interface CopyTradingSubscription {
    id: string;
    trader_profile_id: string;
    trader_name: string;
    trader_code: string;
    trader_sharing_enabled: boolean | null;
    /** The copier's own optional label — editable, isolated from credentials. */
    copier_trader_name?: string;
    copier_loginid: string;
    copier_account_type: 'demo' | 'real';
    copier_currency: string;
    status: CopyTradingStatus;
    is_enabled: boolean;
    updated_at: string;
}

export interface CopyTradingBalance {
    credential_id: string;
    copier_loginid: string;
    /** 'ok' — the token allowed the balance read; otherwise a graceful state. */
    status: 'ok' | 'unavailable' | 'permission_unavailable';
    balance?: number;
    currency?: string;
}

// Shared execution credentials are registered server-side. Plaintext tokens
// are never included in overview/status responses or persisted in the browser.

export interface CopyTradingOverview {
    account: { loginid: string; account_type: 'demo' | 'real' };
    profile: CopyTradingProfile | null;
    copier_credentials: CopyTradingCopierCredential[];
    followers: CopyTradingSubscription[];
    copying: CopyTradingSubscription[];
}

const LEGACY_STORAGE_KEYS = [premiumDerivKey('copy_trading_tokens'), premiumDerivKey('copy_trading_enabled'), premiumDerivKey('trader_accounts_states')];
const SHARING_STORAGE_PREFIX = premiumDerivKey('copy_trading_sharing:');
const notifiedTransactions = new Set<string>();
/** A cached "sharing off" marker suppresses dispatching only inside this
 * window; once per interval a real execute goes out as the probe, so
 * re-enabling sharing (even from another device) starts mirroring without a
 * page reload while fast tick trading never spams the execute endpoint. */
const SHARING_RECHECK_INTERVAL_MS = 15_000;
let lastSharingRecheckAt = 0;

const getAuth = () => {
    const token = V2GetActiveToken?.();
    const loginid = V2GetActiveClientId?.();
    if (!token || !loginid) throw new Error('Sign in to a Deriv account to use copy trading.');
    return { token, loginid };
};

const request = async <T>(
    action: string,
    args: Record<string, unknown> = {},
    options: { keepalive?: boolean } = {}
): Promise<T> => {
    const { token, loginid } = getAuth();
    const response = await fetch('/api/copy-trading', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, loginid, ...args }),
        // Replication dispatches must survive an immediate tab close or
        // navigation right after a purchase — the browser guarantees delivery
        // of small keepalive POSTs, while an aborted fetch would silently
        // drop the whole fan-out.
        keepalive: Boolean(options.keepalive),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        const requestError = new Error(payload.error || 'Copy trading request failed.') as Error & {
            payload?: Record<string, unknown>;
        };
        // Execute failures carry the failed execution's id (and preserved
        // counts) so the fan-out can be resumed exactly where it stopped.
        requestError.payload = payload;
        throw requestError;
    }
    return payload as T;
};

const setSharingMarker = (loginid: string, enabled: boolean) => {
    try {
        sessionStorage.setItem(`${SHARING_STORAGE_PREFIX}${loginid}`, String(enabled));
        localStorage.setItem(`${SHARING_STORAGE_PREFIX}${loginid}`, String(enabled));
    } catch {
        // Storage is an optimization only. Server authorization remains authoritative.
    }
};

export const getCopyTradingOverview = async (): Promise<CopyTradingOverview> => {
    const overview = await request<CopyTradingOverview>('overview');
    setSharingMarker(overview.account.loginid, Boolean(overview.profile?.is_enabled));
    return overview;
};

export const createTraderProfile = async (displayName: string): Promise<CopyTradingProfile> => {
    const { profile } = await request<{ profile: CopyTradingProfile }>('create_profile', { display_name: displayName });
    const { loginid } = getAuth();
    setSharingMarker(loginid, profile.is_enabled);
    return profile;
};

export const setTraderSharingEnabled = async (enabled: boolean): Promise<CopyTradingProfile | null> => {
    const { profile } = await request<{ profile: CopyTradingProfile | null }>('set_profile_enabled', { enabled });
    const { loginid } = getAuth();
    setSharingMarker(loginid, Boolean(profile?.is_enabled));
    return profile;
};

export const getTraderExecutionStatus = async () => {
    const { loginid } = getAuth();
    const status = await request<{ sharing_enabled: boolean; execution_token_registered?: boolean }>('shared_status');
    try {
        const key = premiumDerivKey(`copy_trading_purchase_route:${loginid}`);
        localStorage.setItem(key, String(status.execution_token_registered === true));
        sessionStorage.setItem(key, String(status.execution_token_registered === true));
    } catch { /* The transport also maintains an in-memory status. */ }
    return status;
};

export const registerTraderExecutionToken = (token: string) =>
    request<{ registered: boolean }>('register_trader_token', { execution_token: token });

export const registerCopierToken = async (copierToken: string): Promise<CopyTradingCopierCredential[]> => {
    const { credentials } = await request<{ credentials: CopyTradingCopierCredential[] }>('register_copier_token', {
        copier_token: copierToken,
    });
    return credentials;
};

export const joinTraderByCode = async (
    traderCode: string,
    copierToken: string,
    traderName = ''
): Promise<{
    credentials: CopyTradingCopierCredential[];
    trader: { display_name: string; public_code: string; is_enabled: boolean };
}> =>
    request<{
        credentials: CopyTradingCopierCredential[];
        trader: { display_name: string; public_code: string; is_enabled: boolean };
    }>('join_by_trader_code', {
        trader_code: traderCode,
        copier_token: copierToken,
        trader_name: traderName,
    });

export const updateTraderCode = async (code = ''): Promise<CopyTradingProfile> => {
    const { profile } = await request<{ profile: CopyTradingProfile | null }>('update_trader_code', { code });
    return profile as CopyTradingProfile;
};

export const getCopierAccountBalances = async (): Promise<CopyTradingBalance[]> => {
    const { balances } = await request<{ balances: CopyTradingBalance[] }>('get_copier_account_balances');
    return balances || [];
};

export const removeCopierToken = async (credentialId: string) =>
    request<{ removed: boolean }>('remove_copier_token', { credential_id: credentialId });

export const setCopierCredentialEnabled = async (credentialId: string, enabled: boolean) =>
    request<{ credential: CopyTradingCopierCredential }>('set_copier_credential_enabled', {
        credential_id: credentialId,
        enabled,
    });

export const setCopySubscriptionEnabled = async (subscriptionId: string, enabled: boolean) =>
    request<{ subscription: CopyTradingSubscription }>('set_subscription_enabled', {
        subscription_id: subscriptionId,
        enabled,
    });

export const revokeCopySubscription = async (subscriptionId: string) =>
    request<{ revoked: boolean }>('revoke_subscription', { subscription_id: subscriptionId });

/** Edits the copier's own label for a copied trader — nothing else changes. */
export const setCopierTraderName = async (subscriptionId: string, traderName: string) =>
    request<{ subscriptions: CopyTradingSubscription[] }>('set_copier_trader_name', {
        subscription_id: subscriptionId,
        trader_name: traderName,
    });

// ───────────── Activity journal (signal provider) ─────────────

export interface CopyTradingJournalAggregate {
    currency: string;
    account_type?: 'demo' | 'real';
    copier_loginid?: string;
    contract_type?: string;
    /** Present on copier-side aggregates (by_trader rows). */
    trader_profile_id?: string;
    copied: number | string;
    failed: number | string;
    won: number | string;
    lost: number | string;
    profit: number | string | null;
}

export interface CopyTradingJournalSummary {
    overall: CopyTradingJournalAggregate[];
    by_account: CopyTradingJournalAggregate[];
    by_contract_type: CopyTradingJournalAggregate[];
}

export interface CopyTradingJournalEntry {
    id: string;
    copier_loginid: string;
    copier_account_type: 'demo' | 'real';
    copier_currency: string;
    source_transaction_id: string;
    contract_type: string;
    symbol: string;
    stake: number | null;
    buy_price: number | null;
    currency: string;
    status: 'copied' | 'failed';
    outcome: 'open' | 'won' | 'lost';
    profit: number | null;
    payout: number | null;
    /** Entry/exit spot tick prices observed on the copied contract — the
     * tick-for-tick comparison against the signal provider's trade. */
    entry_spot: number | null;
    exit_spot: number | null;
    contract_id: string;
    transaction_id: string;
    error_code: string;
    error_message: string;
    settled_at: string | null;
    created_at: string;
}

export interface CopyTradingJournalSummaryResponse {
    summary: CopyTradingJournalSummary;
    synced_at: string | null;
    settled: number;
    pending: number;
    days?: number;
    /** True only while the journal schema update (migration 027) has not
     * been applied to the database yet — replication itself is unaffected. */
    unavailable?: boolean;
}

export interface CopyTradingJournalScope {
    /** Copy account filter — a single account's independent journal. */
    copier_loginid?: string;
    /** Demo/real context filter. */
    account_type?: 'demo' | 'real';
}

const toScopeArgs = (scope: CopyTradingJournalScope = {}) => ({
    ...(scope.copier_loginid ? { copier_loginid: scope.copier_loginid } : {}),
    ...(scope.account_type ? { account_type: scope.account_type } : {}),
});

/** Aggregated wins/losses/win rate/P/L per copy account, per contract type,
 * and overall — one request; aggregation happens in the database. */
export const getCopyTradingJournalSummary = (scope: CopyTradingJournalScope = {}, days = 90) =>
    request<CopyTradingJournalSummaryResponse>('journal_summary', { days, ...toScopeArgs(scope) });

/** One page of journal entries (most recent first). */
export const listCopyTradingJournalEntries = (
    scope: CopyTradingJournalScope = {},
    limit = 20,
    offset = 0
) =>
    request<{ entries: CopyTradingJournalEntry[] }>('journal_entries', {
        limit,
        offset,
        ...toScopeArgs(scope),
    });

/** Bounded server read; the CSV is built client-side — no storage overhead. */
export const exportCopyTradingJournal = (scope: CopyTradingJournalScope = {}, days = 90) =>
    request<{ entries: CopyTradingJournalEntry[]; exported_at: string; days: number }>('export_journal', {
        days,
        ...toScopeArgs(scope),
    });

/** Deletes ONLY the selected historical journal rows — never authorization,
 * credentials, trader relationships, or trading configuration. */
export const deleteCopyTradingJournal = (scope: CopyTradingJournalScope = {}) => {
    if (scope.copier_loginid) return request<{ deleted: boolean }>('delete_journal', { scope: 'copy_account', ...scope });
    return request<{ deleted: boolean }>('delete_journal', { scope: 'all' });
};

/** Deletes specific journal records (trader side) — the most granular
 * per-record control over collected activity. */
export const deleteCopyTradingJournalRecords = (ids: string[]) =>
    request<{ deleted: boolean; count?: number }>('delete_journal', { scope: 'selected', ids });

export const shouldNotifyCopyTrading = (): boolean => {
    try {
        const loginid = V2GetActiveClientId?.();
        return Boolean(loginid && sessionStorage.getItem(`${SHARING_STORAGE_PREFIX}${loginid}`) === 'true');
    } catch {
        return false;
    }
};

/** Fan-out result — informational only. `remaining > 0` means the audience
 * exceeded the single-invocation processing budget; the server-side resume
 * endpoint (resume_execution_id, exact keyset continuation) is the ONLY way
 * that tail completes, and this client never re-fires it: a browser-driven
 * retry loop can only ever risk duplicated copier purchases. */
interface CopyExecutionResult {
    copied?: number;
    requested?: number;
    failed?: number;
    remaining?: number;
    execution_id?: string;
    skipped?: boolean;
    /** Set when `skipped` is true — `sharing_disabled` is the authoritative
     * answer the dispatch learns its marker from. */
    reason?: string;
}

/** Notify copier-only execution after a direct trader purchase. Shared-router
 * callers stay suppressed unless they explicitly own an independent Lab buy. */
export const notifyCopyTradingPurchase = async (
    contractParameters: Record<string, unknown>,
    sourceTransactionId: string | number,
    options: { independentTrader?: boolean } = {}
): Promise<void> => {
    if (!contractParameters || !sourceTransactionId) return;
    // Never send a second fan-out alongside a shared-router purchase.
    try {
        const id = V2GetActiveClientId?.();
        if (!options.independentTrader && (localStorage.getItem(premiumDerivKey(`copy_trading_purchase_route:${id}`)) === 'true'
            || sessionStorage.getItem(premiumDerivKey(`copy_trading_purchase_route:${id}`)) === 'true')) return;
    } catch { /* The server also gates profiles with registered shared execution. */ }
    const transactionKey = `${V2GetActiveClientId?.() || ''}:${sourceTransactionId}`;
    if (notifiedTransactions.has(transactionKey)) return;
    notifiedTransactions.add(transactionKey);
    if (notifiedTransactions.size > 500) {
        notifiedTransactions.delete(notifiedTransactions.values().next().value as string);
    }
    try {
        const { loginid } = getAuth();
        const markerKey = `${SHARING_STORAGE_PREFIX}${loginid}`;
        // Read the cached marker from BOTH stores. A cached 'false' marker
        // only suppresses dispatching inside the recheck window: once per
        // interval a real execute goes out as the probe, so re-enabled
        // sharing starts mirroring without a reload.
        let cached: string | null = null;
        try {
            cached = sessionStorage.getItem(markerKey) ?? localStorage.getItem(markerKey);
        } catch {
            cached = null;
        }
        const recheckDue = Date.now() - lastSharingRecheckAt >= SHARING_RECHECK_INTERVAL_MS;
        if (cached === 'false' && !recheckDue) return;
        lastSharingRecheckAt = Date.now();
        // Preserve existing callers during setup. After trader PAT registration,
        // the transport owns the shared request and the server rejects this
        // legacy fan-out even from an older cached tab. Never retry here.
        const result = await request<CopyExecutionResult>(
            'execute',
            {
                contract_parameters: contractParameters,
                source_transaction_id: String(sourceTransactionId),
                ...(options.independentTrader ? { purchase_protocol: 'independent-trader-v1' } : {}),
            },
            { keepalive: true }
        );
        // Learn the authoritative sharing state from the server's own
        // response and persist it, so non-sharing traders stop asking and
        // sharing traders never wait on a stale marker again.
        const sharingDisabled = Boolean(result?.skipped && result?.reason === 'sharing_disabled');
        try {
            sessionStorage.setItem(markerKey, sharingDisabled ? 'false' : 'true');
            localStorage.setItem(markerKey, sharingDisabled ? 'false' : 'true');
        } catch {
            // Storage can be unavailable (private mode) — the next dispatch
            // simply probes again.
        }
    } catch (error) {
        console.warn('Copy trading could not mirror this accepted trade.', error);
    }
};

export const clearAllCopyTradingData = async (): Promise<void> => {
    for (const key of LEGACY_STORAGE_KEYS) localStorage.removeItem(key);
    const loginid = V2GetActiveClientId?.();
    if (loginid) {
        sessionStorage.removeItem(`${SHARING_STORAGE_PREFIX}${loginid}`);
        localStorage.removeItem(`${SHARING_STORAGE_PREFIX}${loginid}`);
        // Legacy provider dispatch markers (pre-parallel-dispatch routing)
        // are cleared alongside the sharing marker.
        sessionStorage.removeItem(premiumDerivKey('copy_trading_provider:') + loginid);
        localStorage.removeItem(premiumDerivKey('copy_trading_provider:') + loginid);
    }
};

/** Test hook — resets the sharing recheck throttle. */
export const __resetSharingRecheckForTest = (): void => {
    lastSharingRecheckAt = 0;
};

// ───────────── Parallel mirror dispatch ─────────────

/** Stable per-trade correlation id for the mirror dispatch. Generated
 * BEFORE the trader's own purchase so the dispatch and (if needed) the
 * abort reference the same execution without waiting for any response. */
export const makeCopySourceTransactionId = (): string => {
    try {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
            return crypto.randomUUID();
    } catch {
        // fall through to the manual generator
    }
    return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
};

export interface CopyDispatchResult {
    copied?: number;
    requested?: number;
    failed?: number;
    remaining?: number;
    execution_id?: string;
    skipped?: boolean;
    reason?: string;
}

/** Records the trader's intent to abort a mirror dispatch whose own purchase
 * did NOT execute (the buy failed after the parallel dispatch was fired).
 *
 * Fire-and-forget and idempotent: it never buys anything and never retries
 * the purchase. Pages the fan-out already executed at Deriv cannot be
 * reversed — the server reports that honestly (already_dispatched) and the
 * execution history explains the divergence. */
export const abortCopyTradingExecution = async (sourceTransactionId: string): Promise<void> => {
    if (!sourceTransactionId) return;
    try {
        await request<{ aborted: boolean; reason?: string }>(
            'abort_copy_execution',
            { source_transaction_id: String(sourceTransactionId) },
            { keepalive: true }
        );
    } catch {
        // The abort is best-effort: a failed abort never blocks or retries
        // anything, and the execution history stays the source of truth.
    }
};

// ───────────── Copier-side activity journal ─────────────

export interface CopierJournalSummaryResponse {
    summary: {
        overall: CopyTradingJournalAggregate[];
        by_contract_type: CopyTradingJournalAggregate[];
        by_trader: CopyTradingJournalAggregate[];
    };
    days: number;
    aggregate_rows?: number;
    aggregate_complete?: boolean;
    /** Settled/pending counts from the reconciliation pass that ran before
     * this summary — pending > 0 means a follow-up refresh is worth it. */
    settled?: number;
    pending?: number;
    synced_at?: string | null;
    unavailable?: boolean;
}

/** The copier's OWN aggregate across every trader they copy — computed
 * server-side over one bounded, indexed read. */
export const getCopierJournalSummary = (days = 90, accountType?: 'demo' | 'real') =>
    request<CopierJournalSummaryResponse>('copier_journal_summary', {
        days,
        ...(accountType ? { account_type: accountType } : {}),
    });

/** One page of the copier's OWN journal rows, optionally scoped to one
 * copied trader. */
export const listCopierJournalEntries = (
    limit = 20,
    offset = 0,
    options: { accountType?: 'demo' | 'real'; traderProfileId?: string } = {}
) =>
    request<{ entries: CopyTradingJournalEntry[] }>('copier_journal_entries', {
        limit,
        offset,
        ...(options.accountType ? { account_type: options.accountType } : {}),
        ...(options.traderProfileId ? { trader_profile_id: options.traderProfileId } : {}),
    });

/** The copier's own bounded CSV download (hard-capped + rate-limited server-side). */
export const exportCopierJournal = (
    days = 90,
    options: { accountType?: 'demo' | 'real'; traderProfileId?: string } = {}
) =>
    request<{ entries: CopyTradingJournalEntry[]; exported_at: string; days: number }>('copier_export_journal', {
        days,
        ...(options.accountType ? { account_type: options.accountType } : {}),
        ...(options.traderProfileId ? { trader_profile_id: options.traderProfileId } : {}),
    });

/** Clears the copier's OWN collected activity: one copied trader's records
 * (traderProfileId) or the whole collected activity (no argument). Only
 * journal rows are touched — subscriptions, tokens, and authorization stay. */
export const deleteCopierJournal = (options: { traderProfileId?: string } = {}) => {
    if (options.traderProfileId)
        return request<{ deleted: boolean }>('copier_delete_journal', {
            scope: 'trader',
            trader_profile_id: options.traderProfileId,
        });
    return request<{ deleted: boolean }>('copier_delete_journal', { scope: 'all' });
};

/** Deletes specific journal records on the copier's own account. */
export const deleteCopierJournalRecords = (ids: string[]) =>
    request<{ deleted: boolean; count?: number }>('copier_delete_journal', { scope: 'selected', ids });

export interface CopyTradingJournalSyncResult {
    settled: number;
    pending?: number | null;
    backfilled?: number;
    synced_at?: string | null;
    skipped?: string;
}

/** Fire-and-forget settlement sync — fired by the trading engine the instant
 * the trader's own contract settles (copied contracts settle in the same
 * tick window). The server runs one bounded, cooldown-gated reconciliation
 * pass so Won/Lost lands on every journal within seconds — never minutes.
 * Gated on the sharing marker: a signed-in non-sharer never sends it. Never
 * retried; a dropped sync is harmless (view loads reconcile anyway). */
export const notifyCopyTradingSettlement = async (): Promise<void> => {
    try {
        if (!shouldNotifyCopyTrading()) return;
        await request<CopyTradingJournalSyncResult>('journal_sync', { role: 'trader' }, { keepalive: true });
    } catch {
        // Best-effort: the journal reconciles on next view load regardless.
    }
};
