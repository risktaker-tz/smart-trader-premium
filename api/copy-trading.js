/* eslint-disable @typescript-eslint/no-require-imports */
const { createClient } = require('@supabase/supabase-js');
const { createCipheriv, createDecipheriv, createHash, randomBytes } = require('crypto');
const { handleSharedCopyAction } = require('./_copy_shared');
const {
    authorizeDerivToken,
    consumeRateLimit,
    getBearerToken,
    listDerivAccountsForToken,
    normalizeDerivLoginid,
    prepareCors,
    readJsonBody,
    sendJson,
} = require('./_security');
const {
    isMissingSpotColumnError,
    markSpotColumnsMissing,
    reconcileJournal,
    shouldReconcile,
    spotColumnsUsable,
} = require('./_copy_journal');

/**
 * Deployment configuration — the two environment variables the Vercel project
 * must configure (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY). SECURITY AUDIT
 * (SEC-001): the previous hardcoded service-role key fallback was removed —
 * no secret literal may ever exist in source. Secrets live ONLY in the Vercel
 * environment (where they are configured); without them the service fails
 * closed with 503, exactly like every other env-only API route in this
 * project (admin.js, user-activity.js, competition-*.js).
 */
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://dlqubqbeemtjrqdbrvag.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '';
const DERIV_APP_ID = process.env.APP_ID || '33Iv4avyjrjcCHpv0zWZi';
const DERIV_REST_BASE_URL = process.env.DERIV_REST_BASE_URL || 'https://api.derivws.com';
const TOKEN_PATTERN = /^[A-Za-z0-9._~+\-/=]{10,4096}$/;
const SOURCE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
// The official Deriv bulk-purchase endpoint accepts at most 100 accounts per
// request — an external provider limit (verified against the published API
// schema). The application pages eligible copiers through as many requests as
// needed, so copy audiences are NOT capped at 100.
const BULK_PAGE_SIZE = 100;
// Soft per-invocation processing budget. Whatever does not fit stays
// resumable through resume_execution_id, so audiences far beyond a single
// function invocation still complete without blocking the trader.
const EXECUTION_TIME_BUDGET_MS = 45 * 1000;
// Safe journal columns — never token material or credential secrets.
// entry_spot/exit_spot (migration 030) are display precision only: the
// moment the database reports them missing, the read degrades to the
// spotless column set (one retry, then cached for the process) so journal
// RECORDS are always visible — with or without the tick spots.
const JOURNAL_ENTRY_COLUMNS_BASE =
    'id,copier_loginid,copier_account_type,copier_currency,source_transaction_id,contract_type,symbol,stake,buy_price,currency,status,outcome,profit,payout,contract_id,transaction_id,error_code,error_message,settled_at,created_at';
const JOURNAL_ENTRY_COLUMNS_SPOTS = ',entry_spot,exit_spot';
const journalEntryColumns = () =>
    spotColumnsUsable() ? JOURNAL_ENTRY_COLUMNS_BASE + JOURNAL_ENTRY_COLUMNS_SPOTS : JOURNAL_ENTRY_COLUMNS_BASE;
/** Runs a journal read with the spot columns when the database has them,
 * transparently degrading to the spotless shape otherwise (rows are
 * normalized so the client always sees entry_spot/exit_spot keys). */
const runJournalSelect = async buildQuery => {
    const first = await buildQuery(journalEntryColumns());
    if (!first.error || !isMissingSpotColumnError(first.error)) return first;
    markSpotColumnsMissing();
    const retry = await buildQuery(JOURNAL_ENTRY_COLUMNS_BASE);
    if (!retry.error && retry.data) {
        retry.data = retry.data.map(row => ({ entry_spot: null, exit_spot: null, ...row }));
    }
    return retry;
};
// Export safety at platform scale: a download is a BOUNDED read (hard row
// cap + window) behind its own rate-limit bucket, so even if every user on
// the platform exports at once the database and the serverless function see
// small, indexed, short-lived queries — never a full-table dump.
const JOURNAL_EXPORT_LIMIT = 2000;
const JOURNAL_EXPORT_MAX_DAYS = 365;
const JOURNAL_EXPORT_RATE_LIMIT = 6; // exports per window per client
const JOURNAL_EXPORT_RATE_WINDOW_MS = 5 * 60 * 1000;
// Copier-side aggregate bound: the copier's own rows are aggregated over the
// most recent JOURNAL_COPIER_AGGREGATE_LIMIT rows inside the requested
// window — one indexed query, bounded memory, honest documented coverage.
const JOURNAL_COPIER_AGGREGATE_LIMIT = 2000;
// The whitelist carries every parameter documented for the official buy
// `parameters` object (developers.deriv.com/llms/buy.md) so a copied contract
// is byte-for-byte the provider's accepted trade for EVERY contract family —
// dropping a field (e.g. an accumulator's growth_rate) would silently create
// a DIFFERENT contract on the copier's account. Unknown fields are still
// stripped here; the bulk endpoint validates the payload upstream anyway.
const ALLOWED_PARAMETER_KEYS = new Set([
    'amount',
    'app_markup_percentage',
    'barrier',
    'barrier2',
    'basis',
    'cancellation',
    'cancellation_duration',
    'contract_type',
    'currency',
    'date_expiry',
    'date_start',
    'duration',
    'duration_unit',
    'growth_rate',
    'limit_order',
    'multiplier',
    'payout_per_point',
    'product_type',
    'selected_tick',
    'symbol',
    'underlying_symbol',
]);

/** PostgREST/Postgres error codes meaning "the journal schema update
 * (migration 027) has not been applied yet": undefined table (42P01),
 * undefined column (42703), missing function (PGRST202), and the schema-cache
 * variants PGRST204/PGRST205. Replication never depends on the journal; these
 * are surfaced honestly (unavailable) instead of as hard failures. */
const JOURNAL_SCHEMA_ERROR_CODES = new Set(['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205']);
const isJournalSchemaError = error =>
    Boolean(error && JOURNAL_SCHEMA_ERROR_CODES.has(String(error.code || '')));

/**
 * Purchase-path authorization micro-cache (execute).
 *
 * The mirror dispatch fires IN PARALLEL with the trader's own purchase using
 * the very same bearer token, and strategy bursts dispatch repeated trades
 * seconds apart. Re-proving the token with a full Deriv round trip before
 * every fan-out costs 350-640ms of the trader-entry → copier-entry window,
 * which is exactly the window that decides whether copiers enter on the
 * trader's tick. For a short, bounded window the execute action may reuse a
 * (token, loginid) authorization that Deriv verified moments ago (the
 * previous purchase of a burst): the SAME bearer token must still be
 * presented, no capability is added, and every other action and every other
 * route keeps its per-request authorization. A cache miss, an empty loginid,
 * or a different token/loginid pair always performs the full authorization.
 * Failures are never cached. Only the authorization RESULT is cached —
 * never tokens, never credentials, never copier material.
 */
const EXECUTE_AUTH_CACHE_TTL_MS = 20 * 1000;
const EXECUTE_AUTH_CACHE_MAX = 1000;
const executeAuthCache = new Map();
const executeAuthCacheKey = (token, loginid) =>
    createHash('sha256')
        .update(`copy-execute-auth:${token}:${loginid}`)
        .digest('hex')
        .slice(0, 32);
const resolveExecuteAuthorization = async (bearerToken, expectedLoginid) => {
    if (!expectedLoginid) return authorizeDerivToken(bearerToken, expectedLoginid);
    const cacheKey = executeAuthCacheKey(bearerToken, expectedLoginid);
    const cached = executeAuthCache.get(cacheKey);
    const now = Date.now();
    if (cached && cached.expiresAt > now) return cached.account;
    const account = await authorizeDerivToken(bearerToken, expectedLoginid);
    if (executeAuthCache.size >= EXECUTE_AUTH_CACHE_MAX) {
        for (const [key, value] of executeAuthCache) {
            if (value.expiresAt <= now) executeAuthCache.delete(key);
        }
        if (executeAuthCache.size >= EXECUTE_AUTH_CACHE_MAX) {
            const oldestKey = executeAuthCache.keys().next().value;
            executeAuthCache.delete(oldestKey);
        }
    }
    executeAuthCache.set(cacheKey, { account, expiresAt: Date.now() + EXECUTE_AUTH_CACHE_TTL_MS });
    return account;
};

const getEncryptionKey = () => {
    const raw = String(process.env.COPY_TRADING_ENCRYPTION_KEY || '').trim();
    if (/^[a-f0-9]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
    let decoded = Buffer.alloc(0);
    try {
        decoded = Buffer.from(raw, 'base64');
    } catch {
        decoded = Buffer.alloc(0);
    }
    if (decoded.length === 32) return decoded;
    // Fallback: derive a stable server-only key from the Supabase service
    // secret so registration keeps working when the dedicated COPY_TRADING_
    // ENCRYPTION_KEY environment variable has not been configured yet.
    const secret = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '').trim();
    if (!secret) return null;
    return createHash('sha256').update(`copy-trading:${secret}`).digest();
};

const encryptToken = token => {
    const key = getEncryptionKey();
    if (!key) throw Object.assign(new Error('Copy trading encryption is not configured.'), { statusCode: 503 });
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return {
        encrypted_token: encrypted.toString('base64'),
        token_iv: iv.toString('base64'),
        token_tag: cipher.getAuthTag().toString('base64'),
    };
};

const decryptToken = row => {
    const key = getEncryptionKey();
    if (!key) throw Object.assign(new Error('Copy trading encryption is not configured.'), { statusCode: 503 });
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(row.token_iv, 'base64'));
    decipher.setAuthTag(Buffer.from(row.token_tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(row.encrypted_token, 'base64')), decipher.final()]).toString(
        'utf8'
    );
};

const makePublicCode = () => randomBytes(6).toString('hex').toUpperCase();
const cleanDisplayName = value =>
    String(value || '')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 60);

const validateContractParameters = raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Contract parameters are required.');
    const parameters = {};
    for (const [key, value] of Object.entries(raw)) {
        if (ALLOWED_PARAMETER_KEYS.has(key) && value !== undefined && value !== null) parameters[key] = value;
    }
    const amount = Number(parameters.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('A positive contract amount is required.');
    // Duration is optional (multiplier contracts are open-ended); when
    // present it must be a usable non-negative number.
    if (parameters.duration !== undefined) {
        const duration = Number(parameters.duration);
        if (!Number.isFinite(duration) || duration < 0) throw new Error('Contract duration must be a non-negative number.');
        parameters.duration = duration;
    }
    if (!/^[A-Z0-9_]{2,40}$/i.test(String(parameters.contract_type || ''))) throw new Error('Invalid contract type.');
    const symbol = String(parameters.underlying_symbol || parameters.symbol || '');
    if (!/^[A-Z0-9_]{2,40}$/i.test(symbol)) throw new Error('Invalid market symbol.');
    if (!/^[A-Z0-9]{2,16}$/i.test(String(parameters.currency || ''))) throw new Error('Invalid contract currency.');
    if (parameters.duration_unit !== undefined && !/^[a-z]{1,8}$/i.test(String(parameters.duration_unit)))
        throw new Error('Invalid duration unit.');
    parameters.amount = amount;
    parameters.currency = String(parameters.currency).toUpperCase();
    return parameters;
};

/**
 * The v1 options REST API expects `underlying_symbol`; the app's internal
 * trade parameters use the classic `symbol` field. Normalise before the
 * bulk-purchase call (and never send both).
 */
const toBulkPurchaseParameters = parameters => {
    const payload = { ...parameters };
    if (payload.underlying_symbol === undefined && payload.symbol !== undefined)
        payload.underlying_symbol = payload.symbol;
    delete payload.symbol;
    return payload;
};

const publicProfile = profile =>
    profile && {
        id: profile.id,
        public_code: profile.public_code,
        display_name: profile.display_name,
        is_enabled: profile.is_enabled,
    };

const publicCredential = row => ({
    id: row.id,
    copier_loginid: row.copier_loginid,
    copier_account_type: row.copier_account_type,
    copier_currency: row.copier_currency,
    is_enabled: row.is_enabled,
    last_validated_at: row.last_validated_at,
    updated_at: row.updated_at,
});

const publicSubscription = row => ({
    id: row.id,
    trader_profile_id: row.trader_profile_id,
    // The copier's own optional label wins; otherwise the trader's public name.
    trader_name: row.copier_trader_name || row.copy_trading_profiles?.display_name || '',
    trader_code: row.copy_trading_profiles?.public_code || '',
    // Whether the trader currently has sharing switched on — lets the
    // copier see why approved copying may not be mirroring yet.
    trader_sharing_enabled: row.copy_trading_profiles ? row.copy_trading_profiles.is_enabled !== false : null,
    copier_loginid: row.copier_loginid,
    copier_account_type: row.copier_account_type,
    copier_currency: row.copier_currency,
    status: row.status,
    is_enabled: row.is_enabled,
    updated_at: row.updated_at,
});

/**
 * Token-only flow: registering a copier's trade token IS the consent, so
 * the mirrored relationship is created approved and enabled immediately —
 * no copier-side request or trader-side approval step exists.
 */
const buildApprovedSubscriptionRecord = (profile, credential, now, copierTraderName = '') => ({
    trader_profile_id: profile.id,
    credential_id: credential.id,
    copier_loginid: credential.copier_loginid,
    copier_account_type: credential.copier_account_type,
    copier_currency: credential.copier_currency,
    max_stake: null,
    // Optional copier-side label — never required for authorization and fully
    // editable later without touching the code, token, or relationship. Only
    // sent when set, so token registration keeps working even before the
    // journal migration (027) has been applied to the database.
    ...(copierTraderName ? { copier_trader_name: String(copierTraderName).slice(0, 60) } : {}),
    status: 'approved',
    is_enabled: true,
    updated_at: now,
});

const buildCredentialRecords = (profileId, accounts, token, now) =>
    accounts.map(account => ({
        trader_profile_id: profileId,
        copier_loginid: account.loginid,
        copier_account_type: account.is_virtual ? 'demo' : 'real',
        copier_currency: String(account.currency || '').toUpperCase(),
        ...encryptToken(token),
        is_enabled: true,
        last_validated_at: now,
        updated_at: now,
    }));

/**
 * Build the Deriv bulk-purchase `accounts` payload from an eligible page and
 * the execution's credential snapshot (a Map, or an array of rows for older
 * callers). A credential that no longer matches its relationship, or can no
 * longer be decrypted, is skipped instead of failing the whole fan-out.
 */
const buildBulkAccounts = (eligible, credentialRows) => {
    const credentialsById =
        credentialRows instanceof Map
            ? credentialRows
            : new Map((credentialRows || []).map(item => [item.id, item]));
    const accounts = [];
    const seenAccountIds = new Set();
    for (const item of eligible) {
        const credential = credentialsById.get(item.credential_id);
        if (!credential || credential.copier_loginid !== item.copier_loginid) continue;
        // The official bulk endpoint HONOURS duplicate (account_id, token)
        // pairs as repeated purchases. Subscriptions are unique per copier,
        // so a duplicate here would mean a doubled stake — never send one.
        const accountId = String(item.copier_loginid);
        if (seenAccountIds.has(accountId)) continue;
        try {
            accounts.push({ token: decryptToken(credential), account_id: accountId });
            seenAccountIds.add(accountId);
        } catch {
            // A credential that can no longer be decrypted (e.g. the server
            // encryption key was rotated) must never fail the whole fan-out.
        }
    }
    return accounts;
};

/**
 * One bulk-purchase request — at most BULK_PAGE_SIZE accounts (the official
 * per-request maximum). Used as-is for the first attempt and for the bounded
 * 429 re-issue inside the fan-out loop: a 429 means Deriv rejected the request
 * BEFORE executing anything, so this is the only re-issue that can never
 * double-purchase an account. Every other failure is terminal for that page.
 */
const callBulkPurchase = (accountType, parameters, accounts) =>
    fetch(`${DERIV_REST_BASE_URL}/trading/v1/options/contracts/bulk-purchase/${accountType}`, {
        method: 'POST',
        headers: { 'Deriv-App-ID': DERIV_APP_ID, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contract_parameters: toBulkPurchaseParameters(parameters),
            accounts,
        }),
    });

const isCopiedResult = item => Boolean(item && !item.error && (item.contract_id || item.transaction_id || item.buy));

/**
 * Aggregate the COPIER's own journal rows (identity = the signed-in loginid)
 * into honest totals: overall per currency, per contract type per currency,
 * and per copied trader per currency. Pure and bounded — it only ever sees
 * the rows of one indexed, LIMIT-capped query.
 */
const summarizeCopierJournalRows = rows => {
    const makeBucket = () => ({ copied: 0, failed: 0, won: 0, lost: 0, profit: 0 });
    const overall = new Map();
    const byContractType = new Map();
    const byTrader = new Map();
    const add = (map, key, row) => {
        const bucket = map.get(key) || makeBucket();
        const status = String(row.status || '');
        const outcome = String(row.outcome || '');
        if (status === 'copied') bucket.copied += 1;
        else if (status === 'failed') bucket.failed += 1;
        if (outcome === 'won') bucket.won += 1;
        if (outcome === 'lost') bucket.lost += 1;
        bucket.profit += Number(row.profit) || 0;
        map.set(key, bucket);
    };
    for (const row of rows || []) {
        const currency = String(row.currency || '').toUpperCase();
        add(overall, currency, row);
        add(byContractType, `${String(row.contract_type || '')}|${currency}`, row);
        add(byTrader, `${String(row.trader_profile_id || '')}|${currency}`, row);
    }
    const expand = (map, keyField) =>
        [...map.entries()].map(([key, stats]) => {
            if (keyField === 'currency') return { currency: key, ...stats };
            const [primary, currency] = key.split('|');
            return { [keyField]: primary, currency, ...stats };
        });
    return {
        overall: expand(overall, 'currency'),
        by_contract_type: expand(byContractType, 'contract_type'),
        by_trader: expand(byTrader, 'trader_profile_id'),
    };
};

/**
 * Cooldown-gated settlement reconciliation for ONE copier's journal rows,
 * across every trader whose copies appear in them (bounded). Identity is the
 * signed-in loginid; each row's trader_profile_id decides which trader
 * profile the pass settles under, and the stored copier PAT (the one the
 * copier themselves shared for execution) is what reads the official
 * settlement endpoint — the same authorization that places the copies.
 * Best-effort: failures degrade to the rows staying 'open' honestly.
 */
const reconcileCopierJournal = async (supabase, decryptToken, loginid, { now = Date.now(), days = 30 } = {}) => {
    const cutoff = new Date(now - Math.min(Math.max(days, 1), JOURNAL_EXPORT_MAX_DAYS) * 24 * 60 * 60 * 1000).toISOString();
    try {
        const { data: rowProfiles, error } = await supabase
            .from('copy_trading_journal')
            .select('trader_profile_id')
            .eq('copier_loginid', loginid)
            .gte('created_at', cutoff)
            .limit(500);
        if (error) return { settled: 0, pending: 0, backfilled: 0 };
        const profileIds = [...new Set((rowProfiles || []).map(row => String(row.trader_profile_id || '')))].filter(Boolean).slice(0, 3);
        if (!profileIds.length) return { settled: 0, pending: 0, backfilled: 0 };
        const profiles = await Promise.all(
            profileIds.map(async profileId => {
                try {
                    const { data } = await supabase
                        .from('copy_trading_profiles')
                        .select('id,journal_synced_at')
                        .eq('id', profileId)
                        .maybeSingle();
                    return data || null;
                } catch {
                    return null;
                }
            })
        );
        let settled = 0;
        let backfilled = 0;
        for (const profile of profiles) {
            if (!profile || !shouldReconcile(profile, { now })) continue;
            try {
                const reconciliation = await reconcileJournal(supabase, decryptToken, profile.id, {
                    now,
                    copierLoginid: loginid,
                });
                settled += reconciliation.settled;
                backfilled += reconciliation.backfilled;
            } catch {
                // Best-effort — the aggregate still reflects what settled so far.
            }
        }
        const { count } = await supabase
            .from('copy_trading_journal')
            .select('id', { count: 'exact', head: true })
            .eq('copier_loginid', loginid)
            .eq('status', 'copied')
            .eq('outcome', 'open')
            .gte('created_at', cutoff);
        return { settled, pending: Number(count) || 0, backfilled };
    } catch {
        return { settled: 0, pending: 0, backfilled: 0 };
    }
};

/**
 * Journal rows for one fan-out page: every eligible copy account gets exactly
 * one row — 'copied' with its contract/transaction identifiers, or 'failed'
 * with the precise per-account (or per-request) error. Rows carry safe trade
 * metadata only; token material never enters the journal.
 */
const buildJournalRowsForBatch = (batch, results, { ok = true, upstreamStatus = null, executionId, traderProfileId, sourceTransactionId, parameters, fallbackError = null }) => {
    const resultsByAccount = new Map((results || []).map(item => [String(item?.account_id || ''), item]));
    const base = {
        execution_id: executionId,
        trader_profile_id: traderProfileId,
        source_transaction_id: String(sourceTransactionId || ''),
        contract_type: String(parameters.contract_type || ''),
        symbol: String(parameters.underlying_symbol || parameters.symbol || ''),
        stake: Number(parameters.amount) || null,
        currency: String(parameters.currency || ''),
    };
    return (batch || []).map(subscription => {
        const shared = {
            ...base,
            copier_loginid: subscription.copier_loginid,
            copier_account_type: subscription.copier_account_type,
            copier_currency: subscription.copier_currency,
        };
        const result = resultsByAccount.get(String(subscription.copier_loginid));
        if (isCopiedResult(result)) {
            return {
                ...shared,
                status: 'copied',
                outcome: 'open',
                contract_id: String(result.contract_id ?? result?.buy?.contract_id ?? ''),
                transaction_id: String(result.transaction_id ?? result?.buy?.transaction_id ?? ''),
                buy_price: Number(result.buy_price) || null,
            };
        }
        return {
            ...shared,
            status: 'failed',
            outcome: 'open',
            error_code: String(
                result?.error?.code ||
                    fallbackError?.code ||
                    (ok ? 'missing_result' : `upstream_${upstreamStatus || 'error'}`)
            ),
            error_message: String(
                result?.error?.message ||
                    fallbackError?.message ||
                    (ok
                        ? 'The bulk purchase did not report this account.'
                        : 'The bulk purchase request failed for this account.')
            ).slice(0, 300),
        };
    });
};

/** Journal inserts must never break a completed replication — absorb errors
 * but COUNT them: `journal_write_failed` in the execution summary is the
 * honest record that replication ran while the journal could not record it
 * (e.g. migration 027 not yet applied). No data is ever invented. */
const insertJournalRows = async (supabase, rows) => {
    if (!rows || !rows.length) return true;
    try {
        const { error } = await supabase.from('copy_trading_journal').insert(rows);
        if (error) throw error;
        return true;
    } catch {
        // Replication already succeeded upstream; a journal write failure
        // (e.g. a transient constraint issue) must not fail the fan-out.
        return false;
    }
};

/**
 * One page of approved, enabled copier subscriptions in stable copier_loginid
 * order — KEYSET-based (strictly greater than the last processed loginid), so
 * the cursor position is stable by construction: every execution and every
 * resume walks the audience identically and nothing is skipped or served twice.
 */
const fetchSubscriptionsPage = (supabase, profileId, accountType, currency, excludeLoginid, afterLoginid) => {
    let query = supabase
        .from('copy_trading_subscriptions')
        .select('id,credential_id,copier_loginid,copier_account_type,copier_currency')
        .eq('trader_profile_id', profileId)
        .eq('status', 'approved')
        .eq('is_enabled', true)
        .eq('copier_account_type', accountType)
        .eq('copier_currency', currency)
        .neq('copier_loginid', excludeLoginid);
    if (afterLoginid) query = query.gt('copier_loginid', afterLoginid);
    return query.order('copier_loginid', { ascending: true }).limit(BULK_PAGE_SIZE);
};

/**
 * Every enabled credential for this trader, loaded ONCE per execution: one
 * query instead of one per page, and ONE consistent audience snapshot for
 * the whole fan-out — every page is served from the same credential set, so
 * the replicated audience cannot drift mid-execution.
 */
const loadFanOutCredentials = async (supabase, profileId) => {
    const { data, error } = await supabase
        .from('copy_trading_copier_credentials')
        .select('id,copier_loginid,encrypted_token,token_iv,token_tag')
        .eq('trader_profile_id', profileId)
        .eq('is_enabled', true);
    if (error) throw error;
    return new Map((data || []).map(item => [item.id, item]));
};

const countMatchingCopiers = async (supabase, profileId, accountType, currency, excludeLoginid, afterLoginid = '') => {
    let query = supabase
        .from('copy_trading_subscriptions')
        .select('id', { count: 'exact', head: true })
        .eq('trader_profile_id', profileId)
        .eq('status', 'approved')
        .eq('is_enabled', true)
        .eq('copier_account_type', accountType)
        .eq('copier_currency', currency)
        .neq('copier_loginid', excludeLoginid);
    if (afterLoginid) query = query.gt('copier_loginid', afterLoginid);
    const { count, error } = await query;
    if (error) throw error;
    return Number(count) || 0;
};

/**
 * Page the eligible copiers and execute the trade through the official
 * bulk-purchase endpoint, one page (max 100 accounts) per request, journaling
 * every per-account result. Demo trades only reach demo accounts and real
 * trades only reach real accounts (matching account type + currency), exactly
 * as before.
 *
 * The TRADER'S OWN purchase is NEVER part of this fan-out: it always executes
 * through the trader's own instant WebSocket buy exactly as it would with
 * copy trading switched off, so the copy pipeline can never delay, block, or
 * fail a provider's trade (zero-latency guarantee). The fan-out mirrors the
 * accepted trade to every eligible copier, fired IN PARALLEL with the
 * trader's own purchase so both land inside the same tick window.
 *
 * Paging is KEYSET-based (`copier_loginid` strictly greater than the last
 * processed loginid), never a numeric offset: copiers joining or leaving
 * mid-fan-out can shift an offset window and make the same page re-purchase
 * or skip accounts, while a keyset position is stable by construction. The
 * last processed loginid is persisted with the execution, so the soft-time-
 * budget tail resumes at the EXACT same position (resume_execution_id) and
 * already-served copiers are never purchased twice — there are no retries,
 * only this exact continuation.
 *
 * `preload` carries the FIRST subscriptions page and the credential snapshot
 * that a fresh execution loaded in parallel with its idempotency insert —
 * the first bulk purchase then races the provider's tick window with the
 * fewest possible database round trips in front of it.
 */
const executeCopyFanOut = async ({ supabase, execution, parameters, accountType, loginid, profile, preload, timings = {} }) => {
    const fanOutStartedAt = Date.now();
    const deadline = fanOutStartedAt + EXECUTION_TIME_BUDGET_MS;
    const prior = execution.result_summary || {};
    const summary = {
        requested: Number(prior.requested) || 0,
        copied: Number(prior.copied) || 0,
        failed: Number(prior.failed) || 0,
        batches: Number(prior.batches) || 0,
        processed: Number(prior.processed) || 0,
        journal_write_failed: Number(prior.journal_write_failed) || 0,
        last_copier_loginid: String(prior.last_copier_loginid || ''),
        upstream_status: null,
        errors: Array.isArray(prior.errors) ? prior.errors.slice(0, 100) : [],
    };
    let exhausted = false;
    let anyBatchOk = false;
    let firstBulkMs = null;
    let onlyCredentialFailures = summary.requested === 0 || Boolean(prior.reason === 'no_active_credentials');

    // A pre-keyset execution processed copiers but recorded no position key:
    // its offset cursor cannot be translated without re-reading (and possibly
    // re-purchasing) served copiers. It is closed as failed, never resumed.
    if (summary.processed > 0 && !summary.last_copier_loginid) {
        const resultSummary = { ...summary, reason: 'legacy_execution_not_resumable', remaining: 0 };
        await supabase
            .from('copy_trading_executions')
            .update({ status: 'failed', completed_at: new Date().toISOString(), result_summary: resultSummary })
            .eq('id', execution.id);
        return { summary: resultSummary, statusCode: 502 };
    }

    // One credential snapshot per execution — a resume loads its own snapshot
    // here; a fresh execution receives the one preloaded beside the insert.
    const credentialsMap = preload?.credentials || (await loadFanOutCredentials(supabase, profile.id));
    // The mirror dispatch races the trader's own purchase, so the trader's
    // buy may fail WHILE this fan-out is preparing. One indexed primary-key
    // read before the first page observes an abort that landed during that
    // preparation (~10ms against a ~400ms bulk round trip) — a trade that
    // never happened must never be mirrored.
    let abortSeen = prior.abort_requested === true;
    if (!abortSeen) {
        const { data: liveRow } = await supabase
            .from('copy_trading_executions')
            .select('result_summary')
            .eq('id', execution.id)
            .maybeSingle();
        abortSeen = liveRow?.result_summary?.abort_requested === true;
    }
    try {
        if (!abortSeen) await runFanOutLoop();
    } catch (error) {
        // A fan-out that dies mid-way (transient database or network failure)
        // keeps the counts and the last processed loginid accumulated so far,
        // so resuming the same execution continues from the exact keyset
        // position and already-served copiers are never purchased twice.
        execution.result_summary = { ...summary, reason: 'execution_error' };
        throw error;
    }

    // Aborted before any page was dispatched: nothing was purchased for
    // anyone — record the honest reason instead of a misleading copier count.
    if (abortSeen && summary.requested === 0 && summary.copied === 0) {
        const resultSummary = {
            ...summary,
            abort_requested: true,
            abort_reason: 'trader_purchase_not_confirmed',
            reason: 'trader_purchase_not_confirmed',
        };
        await supabase
            .from('copy_trading_executions')
            .update({
                status: 'skipped',
                completed_at: new Date().toISOString(),
                result_summary: resultSummary,
            })
            .eq('id', execution.id);
        return {
            summary: { copied: 0, skipped: true, reason: 'trader_purchase_not_confirmed', execution_id: execution.id },
            statusCode: 200,
            skippedReason: 'trader_purchase_not_confirmed',
        };
    }

    async function runFanOutLoop() {
        let firstPage = preload?.subscriptions || null;
        // Whether a bulk page has already been dispatched (by this invocation
        // or by the invocation a resume continues from). Once true, every
        // following live-fetched page re-reads the abort signal first.
        let dispatchedAny = Number(prior.batches) > 0;
        for (;;) {
            if (Date.now() >= deadline) {
                exhausted = true;
                break;
            }
            let page;
            if (firstPage) {
                // Preloaded in parallel with the idempotency insert — the
                // first bulk purchase gets to Deriv with the fewest
                // database round trips in front of it.
                page = firstPage;
                firstPage = null;
            } else {
                if (dispatchedAny) {
                    // Pages following an already-dispatched page re-read the
                    // live abort signal: the trader's own purchase may have
                    // failed while an earlier page was in flight, and any
                    // page that has not been dispatched yet must not be
                    // served for a trade that never happened. One indexed
                    // primary-key read per page — negligible next to the
                    // page's bulk round trip.
                    const { data: liveRow } = await supabase
                        .from('copy_trading_executions')
                        .select('result_summary')
                        .eq('id', execution.id)
                        .maybeSingle();
                    if (liveRow?.result_summary?.abort_requested === true) {
                        summary.aborted_after_dispatch = true;
                        break;
                    }
                }
                const { data: subscriptions, error: subscriptionsError } = await fetchSubscriptionsPage(
                    supabase,
                    profile.id,
                    accountType,
                    parameters.currency,
                    loginid,
                    summary.last_copier_loginid
                );
                if (subscriptionsError) throw subscriptionsError;
                page = subscriptions || [];
            }
            if (!page.length) break;
            if (page.length) {
                summary.last_copier_loginid = String(page[page.length - 1].copier_loginid || summary.last_copier_loginid);
                summary.processed += page.length;
            }
            const eligible = page.filter(item => item.credential_id);
            if (!eligible.length) continue;

            const accounts = buildBulkAccounts(eligible, credentialsMap);

            if (!accounts.length) {
                // Every stored credential on this page is unusable — record the
                // precise reason per account and move on; other pages proceed.
                summary.requested += eligible.length;
                summary.failed += eligible.length;
                const journaled = await insertJournalRows(
                    supabase,
                    buildJournalRowsForBatch(eligible, [], {
                        ok: true,
                        executionId: execution.id,
                        traderProfileId: profile.id,
                        sourceTransactionId: execution.source_transaction_id,
                        parameters,
                        fallbackError: {
                            code: 'no_active_credential',
                            message: 'The stored credential could not be used for this account.',
                        },
                    })
                );
                if (!journaled) summary.journal_write_failed += eligible.length;
                continue;
            }
            onlyCredentialFailures = false;

            const bulkStartedAt = Date.now();
            let derivResponse = await callBulkPurchase(accountType, parameters, accounts);
            // The first bulk-purchase round trip is the tail of the
            // trader-entry → copier-entry window — measure it, never guess it.
            if (firstBulkMs === null) firstBulkMs = Date.now() - bulkStartedAt;
            // Bounded rate-limit handling: honour Retry-After once. A 429 is
            // rejected BEFORE any execution, so this single re-issue cannot
            // double-purchase — and every other failure is terminal for the
            // page (no blind retries, ever).
            if (derivResponse.status === 429) {
                const retryAfterSeconds = Number(derivResponse.headers?.get?.('retry-after')) || 2;
                await new Promise(resolve => setTimeout(resolve, Math.min(retryAfterSeconds, 5) * 1000));
                derivResponse = await callBulkPurchase(accountType, parameters, accounts);
            }
            const payload = await derivResponse.json().catch(() => ({}));
            const results = Array.isArray(payload?.data?.transactions)
                ? payload.data.transactions
                : Array.isArray(payload?.results)
                  ? payload.results
                  : [];
            const copiedInBatch = results.filter(isCopiedResult).length;
            summary.requested += eligible.length;
            summary.copied += copiedInBatch;
            summary.failed += Math.max(0, eligible.length - copiedInBatch);
            summary.batches += 1;
            dispatchedAny = true;
            summary.upstream_status = derivResponse.status;
            if (derivResponse.ok && copiedInBatch > 0) anyBatchOk = true;
            const batchErrors = results
                .filter(item => item?.error)
                .map(item => ({ account_id: item.account_id, code: item.error.code, message: item.error.message }));
            if (batchErrors.length) summary.errors = [...summary.errors, ...batchErrors].slice(0, 100);

            const journaled = await insertJournalRows(
                supabase,
                buildJournalRowsForBatch(eligible, results, {
                    ok: derivResponse.ok,
                    upstreamStatus: derivResponse.status,
                    executionId: execution.id,
                    traderProfileId: profile.id,
                    sourceTransactionId: execution.source_transaction_id,
                    parameters,
                })
            );
            if (!journaled) summary.journal_write_failed += eligible.length;

            // A wholesale rejection (bad parameters, upstream outage) would fail
            // every following page identically — stop instead of burning budget.
            if (!derivResponse.ok && copiedInBatch === 0) {
                exhausted = true;
                break;
            }
        }
    }

    let remaining = 0;
    if (exhausted && Date.now() >= deadline) {
        // Keyset-aware tail count: exactly the approved copiers positioned
        // AFTER the last processed loginid — the set a resume would serve.
        remaining = await countMatchingCopiers(
            supabase,
            profile.id,
            accountType,
            parameters.currency,
            loginid,
            summary.last_copier_loginid
        );
    } else if (exhausted && !anyBatchOk && summary.copied === 0) {
        remaining = 0; // systematic failure — resuming identical requests is pointless
    }
    summary.remaining = remaining;

    summary.timings = {
        ...timings,
        ...(firstBulkMs !== null ? { first_bulk_ms: firstBulkMs } : {}),
        fanout_ms: Date.now() - fanOutStartedAt,
    };

    const skippedReason =
        summary.requested === 0
            ? 'no_eligible_copiers'
            : summary.copied === 0 && onlyCredentialFailures
              ? 'no_active_credentials'
              : null;
    const status = skippedReason
        ? 'skipped'
        : summary.copied === 0
          ? 'failed'
          : summary.failed > 0 || remaining > 0
            ? 'partial'
            : 'completed';
    const resultSummary = skippedReason ? { reason: skippedReason } : summary;
    await supabase
        .from('copy_trading_executions')
        .update({
            status,
            completed_at: remaining > 0 ? null : new Date().toISOString(),
            result_summary: resultSummary,
        })
        .eq('id', execution.id);

    const payload = skippedReason
        ? { copied: 0, skipped: true, reason: skippedReason, execution_id: execution.id }
        : { ...summary, execution_id: execution.id };
    // Wholesale failure with a served audience is a 502 so the dispatch
    // caller surfaces an honest error; skips and successes answer 200.
    const statusCode = !skippedReason && summary.requested > 0 && summary.copied === 0 ? 502 : 200;
    return { summary: payload, statusCode, skippedReason };
};

/**
 * Deriv's bulk-purchase endpoint executes each copy trade with the copier's
 * own PAT and requires that PAT to own the paired account (trade scope).
 * Proving tradability through the official OTP endpoint (the same permission
 * bulk-purchase needs) keeps unusable (token, account) pairs out of storage:
 * a token created on the demo account can never silently hold a real-account
 * credential, and joining again with a second token can never overwrite a
 * working credential with one that cannot trade that account. Definitive
 * rejections (400/401/403) drop the account; transient unknowns (network
 * errors, 5xx) keep it so a momentary blip can never block registration.
 */
const filterTradableAccounts = async (token, accounts) => {
    const checks = await Promise.all(
        (accounts || []).map(async account => {
            try {
                const response = await fetch(
                    `${DERIV_REST_BASE_URL}/trading/v1/options/accounts/${encodeURIComponent(account.loginid)}/otp`,
                    {
                        method: 'POST',
                        headers: {
                            Authorization: `Bearer ${token}`,
                            'Deriv-App-ID': DERIV_APP_ID,
                            'Content-Type': 'application/json',
                        },
                    }
                );
                if (response.ok) return account;
                if ([400, 401, 403].includes(response.status)) return null;
                return account;
            } catch {
                return account;
            }
        })
    );
    return checks.filter(Boolean);
};

const requireOwnedSubscription = async (supabase, id, loginid) => {
    const { data, error } = await supabase
        .from('copy_trading_subscriptions')
        .select('id,trader_profile_id,credential_id,copier_loginid,status,is_enabled')
        .eq('id', id)
        .eq('copier_loginid', loginid)
        .maybeSingle();
    if (error) throw error;
    if (!data) throw Object.assign(new Error('Copy relationship was not found.'), { statusCode: 404 });
    return data;
};

module.exports = async (request, response) => {
    const cors = prepareCors(request, response);
    if (cors.handled) return;
    if (request.headers.origin && !cors.allowed)
        return sendJson(response, 403, { error: 'Unsupported request origin' });
    if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method not allowed' });
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        return sendJson(response, 503, { error: 'Copy trading service is unavailable.' });
    }

    const rate = consumeRateLimit(request, 'copy-trading', 180, 60 * 1000);
    if (!rate.allowed) {
        response.setHeader('Retry-After', String(rate.retryAfterSeconds));
        return sendJson(response, 429, { error: 'Too many copy trading requests. Please wait and try again.' });
    }

    try {
        const bearerToken = getBearerToken(request);
        if (!bearerToken) return sendJson(response, 401, { error: 'A signed-in Deriv account is required.' });
        const body = await readJsonBody(request, 96 * 1024);
        const action = String(body.action || '');
        const expectedLoginid = normalizeDerivLoginid(body.loginid);
        const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
        // Uniformity-critical latency: on the execute path the trader profile
        // is loaded IN PARALLEL with Deriv authorization instead of strictly
        // after it — one fewer sequential database round trip in front of the
        // first bulk purchase. authorizeDerivToken guarantees the authorized
        // loginid equals the requested one (AccountTokenMismatch otherwise),
        // so a prefetch keyed on the requested loginid is provably the same
        // row the sequential lookup would return; without a loginid the
        // sequential fallback below runs exactly as before. The promise never
        // rejects, so a failed prefetch cannot become an unhandled rejection
        // while authorization is still in flight, and nothing is consumed
        // unless execute actually reaches the branch.
        const profilePrefetch =
            ['execute', 'shared_purchase'].includes(action) && expectedLoginid
                ? new Promise(resolve => {
                      supabase
                          .from('copy_trading_profiles')
                          .select('*,copy_trading_trader_credentials(is_enabled)')
                          .eq('trader_loginid', expectedLoginid)
                          .eq('is_enabled', true)
                          .maybeSingle()
                          .then(result => resolve({ result }), error => resolve({ error }));
                  })
                : null;
        const requestStartedAt = Date.now();
        const activeAccount =
            ['execute', 'shared_purchase', 'shared_status'].includes(action)
                ? await resolveExecuteAuthorization(bearerToken, expectedLoginid)
                : await authorizeDerivToken(bearerToken, expectedLoginid);
        const loginid = activeAccount.loginid;

        const sharedResult = await handleSharedCopyAction({ action, body, supabase, account: activeAccount, profilePrefetch, startedAt: requestStartedAt,
            helpers: { encryptToken, decryptToken, listAccounts: listDerivAccountsForToken,
                validateParameters: validateContractParameters, buildAccounts: buildBulkAccounts,
                callBulk: callBulkPurchase, buildJournalRows: buildJournalRowsForBatch, insertJournalRows,
                sourcePattern: SOURCE_ID_PATTERN, tokenPattern: TOKEN_PATTERN,
                restBase: DERIV_REST_BASE_URL, appId: DERIV_APP_ID } });
        if (sharedResult) return sendJson(response, sharedResult.status, sharedResult.body);

        if (action === 'overview') {
            const [{ data: profile, error: profileError }, { data: copying, error: copyingError }] = await Promise.all([
                supabase.from('copy_trading_profiles').select('*').eq('trader_loginid', loginid).maybeSingle(),
                supabase
                    .from('copy_trading_subscriptions')
                    .select('*,copy_trading_profiles(display_name,public_code,is_enabled)')
                    .eq('copier_loginid', loginid)
                    .order('updated_at', { ascending: false }),
            ]);
            if (profileError || copyingError) throw profileError || copyingError;
            let followers = [];
            let copierCredentials = [];
            if (profile) {
                const [
                    { data: followerRows, error: followerError },
                    { data: credentialRows, error: credentialError },
                ] = await Promise.all([
                    supabase
                        .from('copy_trading_subscriptions')
                        .select('*')
                        .eq('trader_profile_id', profile.id)
                        .order('updated_at', { ascending: false }),
                    supabase
                        .from('copy_trading_copier_credentials')
                        .select(
                            'id,copier_loginid,copier_account_type,copier_currency,is_enabled,last_validated_at,updated_at'
                        )
                        .eq('trader_profile_id', profile.id)
                        .order('created_at', { ascending: true }),
                ]);
                if (followerError || credentialError) throw followerError || credentialError;
                followers = (followerRows || []).filter(row => row.status !== 'revoked').map(publicSubscription);
                copierCredentials = (credentialRows || []).map(publicCredential);
            }
            return sendJson(response, 200, {
                account: { loginid, account_type: activeAccount.is_virtual ? 'demo' : 'real' },
                profile: publicProfile(profile),
                copier_credentials: copierCredentials,
                followers,
                // Revoked relationships are obsolete records — they never
                // belong in the active Copy Trading UI. Removal deletes the
                // row entirely, and any legacy revoked rows are filtered here.
                copying: (copying || []).filter(row => row.status !== 'revoked').map(publicSubscription),
            });
        }

        if (action === 'create_profile') {
            const displayName = cleanDisplayName(body.display_name) || `Trader ${loginid.slice(-4)}`;
            const { data: existing, error: existingError } = await supabase
                .from('copy_trading_profiles')
                .select('*')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (existingError) throw existingError;
            if (existing) {
                const { data, error } = await supabase
                    .from('copy_trading_profiles')
                    .update({ display_name: displayName, is_enabled: true, updated_at: new Date().toISOString() })
                    .eq('id', existing.id)
                    .select('*')
                    .single();
                if (error) throw error;
                return sendJson(response, 200, { profile: publicProfile(data) });
            }
            let result;
            for (let attempt = 0; attempt < 4; attempt += 1) {
                const { data, error } = await supabase
                    .from('copy_trading_profiles')
                    .upsert(
                        {
                            trader_loginid: loginid,
                            public_code: makePublicCode(),
                            display_name: displayName,
                            is_enabled: true,
                            updated_at: new Date().toISOString(),
                        },
                        { onConflict: 'trader_loginid', ignoreDuplicates: false }
                    )
                    .select('*')
                    .single();
                if (!error) {
                    result = data;
                    break;
                }
                if (error.code !== '23505') throw error;
            }
            if (!result) throw new Error('Could not create a unique trader code.');
            return sendJson(response, 200, { profile: publicProfile(result) });
        }

        if (action === 'set_profile_enabled') {
            const { data, error } = await supabase
                .from('copy_trading_profiles')
                .update({ is_enabled: body.enabled === true, updated_at: new Date().toISOString() })
                .eq('trader_loginid', loginid)
                .select('*')
                .maybeSingle();
            if (error) throw error;
            return sendJson(response, 200, { profile: publicProfile(data) });
        }

        if (action === 'update_trader_code') {
            // Revoke/change support for the trader code: pass an explicit
            // code to switch to it, or an empty one to auto-generate. The
            // previous code stops working for new copiers immediately, while
            // existing copy relationships are untouched.
            const requestedCode = String(body.code || '').trim().toUpperCase();
            if (requestedCode && !/^[A-Z0-9]{8,16}$/.test(requestedCode))
                throw new Error('Trader codes use 8 to 16 letters and numbers.');
            const { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id,public_code')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) throw Object.assign(new Error('Trader profile was not found.'), { statusCode: 404 });
            if (requestedCode && requestedCode !== profile.public_code) {
                const { data: clash, error: clashError } = await supabase
                    .from('copy_trading_profiles')
                    .select('id')
                    .eq('public_code', requestedCode)
                    .maybeSingle();
                if (clashError) throw clashError;
                if (clash)
                    throw Object.assign(new Error('That trader code is already taken. Try another.'), {
                        statusCode: 409,
                    });
            }
            // An explicit code switches to it; an empty one generates a fresh code.
            const nextCode = requestedCode || makePublicCode();
            const { data, error } = await supabase
                .from('copy_trading_profiles')
                .update({ public_code: nextCode, updated_at: new Date().toISOString() })
                .eq('id', profile.id)
                .select('*')
                .single();
            if (error) {
                if (error.code === '23505')
                    throw Object.assign(new Error('That trader code is already taken. Try another.'), {
                        statusCode: 409,
                    });
                throw error;
            }
            return sendJson(response, 200, { profile: publicProfile(data) });
        }

        if (action === 'register_copier_token') {
            const copierToken = String(body.copier_token || '').trim();
            if (!TOKEN_PATTERN.test(copierToken)) throw new Error('Enter a valid Deriv trade token.');
            const now = new Date().toISOString();
            // Resolve (or silently create) the trader profile — the profile
            // is only an anchor for credentials, so it must never block a
            // copier token from being registered.
            let { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) {
                const created = { trader_loginid: loginid, public_code: makePublicCode(), display_name: `Trader ${loginid.slice(-4)}`, is_enabled: true, updated_at: now };
                const { data: upserted, error: upsertError } = await supabase
                    .from('copy_trading_profiles')
                    .upsert(created, { onConflict: 'trader_loginid', ignoreDuplicates: false })
                    .select('id')
                    .single();
                if (upsertError) throw upsertError;
                profile = upserted;
            }

            const copierAccounts = await filterTradableAccounts(
                copierToken,
                (await listDerivAccountsForToken(copierToken)).filter(account => account.loginid !== loginid)
            );
            if (!copierAccounts.length)
                throw Object.assign(
                    new Error(
                        'This token cannot place trades for any of your Deriv accounts. Create a trade-enabled token for the account you want to copy with and try again.'
                    ),
                    { statusCode: 400 }
                );
            const { data, error } = await supabase
                .from('copy_trading_copier_credentials')
                .upsert(
                    buildCredentialRecords(profile.id, copierAccounts, copierToken, now),
                    { onConflict: 'trader_profile_id,copier_loginid' }
                )
                .select('id,copier_loginid,copier_account_type,copier_currency,is_enabled,last_validated_at,updated_at')
                .order('copier_loginid');
            if (error) throw error;
            // Activate copying immediately for every registered account.
            const relationshipResults = await Promise.all(
                (data || []).map(credential =>
                    supabase
                        .from('copy_trading_subscriptions')
                        .upsert(buildApprovedSubscriptionRecord(profile, credential, now), {
                            onConflict: 'trader_profile_id,copier_loginid',
                            ignoreDuplicates: false,
                        })
                        .select('id')
                        .single()
                )
            );
            const relationshipError = relationshipResults.find(result => result.error)?.error;
            if (relationshipError) throw relationshipError;
            return sendJson(response, 200, { credentials: (data || []).map(publicCredential) });
        }


        if (action === 'join_by_trader_code') {
            // Copier-side self-service: the copier enters the trader's code
            // plus their own trade-enabled Deriv token. A valid trader code
            // is required before any copying is authorized; the token is
            // validated against Deriv and stored encrypted — it is never
            // exposed to anyone, including the trader.
            const traderCode = String(body.trader_code || '').trim().toUpperCase();
            if (!/^[A-Z0-9]{8,16}$/.test(traderCode)) throw new Error('Enter the trader code you want to copy.');
            const copierToken = String(body.copier_token || '').trim();
            if (!TOKEN_PATTERN.test(copierToken)) throw new Error('Enter your trade-enabled Deriv token.');
            // Optional display label — never required for authorization.
            const traderName = cleanDisplayName(body.trader_name);
            const now = new Date().toISOString();
            const { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id,trader_loginid,display_name,public_code,is_enabled')
                .eq('public_code', traderCode)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) throw Object.assign(new Error('No trader was found for that code.'), { statusCode: 404 });
            if (profile.trader_loginid === loginid)
                throw new Error('You cannot copy your own trades with your own trader code.');

            const copierAccounts = await filterTradableAccounts(
                copierToken,
                (await listDerivAccountsForToken(copierToken)).filter(account => account.loginid !== profile.trader_loginid)
            );
            if (!copierAccounts.length)
                throw Object.assign(
                    new Error(
                        'This token cannot place trades for any of your Deriv accounts. Create a trade-enabled token for the account you want to copy with and try again.'
                    ),
                    { statusCode: 400 }
                );
            const { data, error } = await supabase
                .from('copy_trading_copier_credentials')
                .upsert(buildCredentialRecords(profile.id, copierAccounts, copierToken, now), {
                    onConflict: 'trader_profile_id,copier_loginid',
                })
                .select('id,copier_loginid,copier_account_type,copier_currency,is_enabled,last_validated_at,updated_at')
                .order('copier_loginid');
            if (error) throw error;
            // Authorize and (re)activate copying immediately. Upserting over
            // the (trader, copier) key also revives any stale relationship
            // left behind by an earlier add/remove cycle — re-adding after a
            // removal never gets blocked by stale state.
            const relationshipResults = await Promise.all(
                (data || []).map(credential =>
                    supabase
                        .from('copy_trading_subscriptions')
                        .upsert(buildApprovedSubscriptionRecord(profile, credential, now, traderName), {
                            onConflict: 'trader_profile_id,copier_loginid',
                            ignoreDuplicates: false,
                        })
                        .select('id')
                        .single()
                )
            );
            const relationshipError = relationshipResults.find(result => result.error)?.error;
            if (relationshipError) throw relationshipError;
            return sendJson(response, 200, {
                credentials: (data || []).map(publicCredential),
                trader: {
                    display_name: profile.display_name,
                    public_code: profile.public_code,
                    is_enabled: profile.is_enabled !== false,
                },
            });
        }

        if (action === 'get_copier_account_balances') {
            // Trader-side balance display for authorized copy accounts. Each
            // stored copier token is decrypted server-side only for this
            // lookup; the raw token material never leaves this function and
            // only balance metadata is returned. When a token lacks the
            // permission (the accounts endpoint requires the trade scope) or
            // cannot be read, the account gets a graceful unavailable state
            // instead of breaking Copy Trading.
            const { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) return sendJson(response, 200, { balances: [] });
            const { data: credentialRows, error: credentialError } = await supabase
                .from('copy_trading_copier_credentials')
                .select('id,copier_loginid,copier_currency,encrypted_token,token_iv,token_tag')
                .eq('trader_profile_id', profile.id)
                .order('created_at', { ascending: true });
            if (credentialError) throw credentialError;
            const balances = await Promise.all(
                (credentialRows || []).map(async credential => {
                    try {
                        const token = decryptToken(credential);
                        const accounts = await listDerivAccountsForToken(token);
                        const account = accounts.find(item => item.loginid === credential.copier_loginid);
                        const balance = Number(account?.balance);
                        if (!account || !Number.isFinite(balance))
                            return {
                                credential_id: credential.id,
                                copier_loginid: credential.copier_loginid,
                                status: 'unavailable',
                            };
                        return {
                            credential_id: credential.id,
                            copier_loginid: credential.copier_loginid,
                            status: 'ok',
                            balance,
                            currency: String(account.currency || credential.copier_currency).toUpperCase(),
                        };
                    } catch (balanceError) {
                        const statusCode = Number(balanceError?.statusCode) || 0;
                        return {
                            credential_id: credential.id,
                            copier_loginid: credential.copier_loginid,
                            status: statusCode === 401 || statusCode === 403 ? 'permission_unavailable' : 'unavailable',
                        };
                    }
                })
            );
            return sendJson(response, 200, { balances });
        }

        if (action === 'list_executions') {
            // Recent replication attempts for the signed-in trader: the
            // operational proof that accepted trades mirror to copiers, with
            // the exact reason recorded whenever one did not (no eligible
            // copiers, sharing paused, upstream per-account errors, …). Only
            // safe metadata is returned — never token or parameter secrets.
            const { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) return sendJson(response, 200, { executions: [] });
            const { data: executions, error: executionsError } = await supabase
                .from('copy_trading_executions')
                .select('id,status,source_transaction_id,contract_parameters,result_summary,created_at,completed_at')
                .eq('trader_profile_id', profile.id)
                .order('created_at', { ascending: false })
                .limit(15);
            if (executionsError) throw executionsError;
            return sendJson(response, 200, {
                executions: (executions || []).map(row => ({
                    id: row.id,
                    status: row.status,
                    source_transaction_id: row.source_transaction_id,
                    contract_summary: {
                        contract_type: String(row.contract_parameters?.contract_type || ''),
                        symbol: String(row.contract_parameters?.underlying_symbol || row.contract_parameters?.symbol || ''),
                        amount: Number(row.contract_parameters?.amount) || 0,
                        currency: String(row.contract_parameters?.currency || ''),
                    },
                    result_summary: row.result_summary || {},
                    created_at: row.created_at,
                    completed_at: row.completed_at,
                })),
            });
        }

        if (action === 'remove_copier_token') {
            const credentialId = String(body.credential_id || '');
            const { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) throw Object.assign(new Error('Trader profile was not found.'), { statusCode: 404 });
            const { data: credential, error: credentialError } = await supabase
                .from('copy_trading_copier_credentials')
                .select('id,copier_loginid')
                .eq('id', credentialId)
                .eq('trader_profile_id', profile.id)
                .maybeSingle();
            if (credentialError) throw credentialError;
            if (!credential) throw Object.assign(new Error('Copier access was not found.'), { statusCode: 404 });

            // Full teardown scoped to THIS copy account only: the mirrored
            // relationships are deleted (not just flagged revoked) so no
            // obsolete entry can stay stuck in either side's UI. Other copy
            // accounts are unaffected — every relationship is independent.
            const { error: subscriptionError } = await supabase
                .from('copy_trading_subscriptions')
                .delete()
                .eq('trader_profile_id', profile.id)
                .eq('copier_loginid', credential.copier_loginid);
            if (subscriptionError) throw subscriptionError;
            const { error } = await supabase
                .from('copy_trading_copier_credentials')
                .delete()
                .eq('id', credential.id)
                .eq('trader_profile_id', profile.id);
            if (error) throw error;
            return sendJson(response, 200, { removed: true });
        }

        if (action === 'set_copier_credential_enabled') {
            // Trader-side pause/resume for one registered copier account.
            // The credential and its mirrored subscription are kept in sync
            // so the execution gate stays unambiguous.
            const credentialId = String(body.credential_id || '');
            const enabled = body.enabled === true;
            const { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) throw Object.assign(new Error('Trader profile was not found.'), { statusCode: 404 });
            const now = new Date().toISOString();
            const { data: credential, error: credentialError } = await supabase
                .from('copy_trading_copier_credentials')
                .update({ is_enabled: enabled, last_validated_at: now, updated_at: now })
                .eq('id', credentialId)
                .eq('trader_profile_id', profile.id)
                .select('id,copier_loginid,copier_account_type,copier_currency,is_enabled,last_validated_at,updated_at')
                .maybeSingle();
            if (credentialError) throw credentialError;
            if (!credential) throw Object.assign(new Error('Copier access was not found.'), { statusCode: 404 });
            const { error: subscriptionError } = await supabase
                .from('copy_trading_subscriptions')
                .update({ is_enabled: enabled, updated_at: now })
                .eq('credential_id', credential.id);
            if (subscriptionError) throw subscriptionError;
            return sendJson(response, 200, { credential: publicCredential(credential) });
        }
        if (action === 'set_subscription_enabled') {
            const id = String(body.subscription_id || '');
            await requireOwnedSubscription(supabase, id, loginid);
            const { data, error } = await supabase
                .from('copy_trading_subscriptions')
                .update({ is_enabled: body.enabled === true, updated_at: new Date().toISOString() })
                .eq('id', id)
                .eq('copier_loginid', loginid)
                .select('*,copy_trading_profiles(display_name,public_code)')
                .single();
            if (error) throw error;
            return sendJson(response, 200, { subscription: publicSubscription(data) });
        }

        if (action === 'revoke_subscription') {
            const id = String(body.subscription_id || '');
            const owned = await requireOwnedSubscription(supabase, id, loginid);
            // Full removal scoped to THIS relationship only: the stored
            // credential and every subscription row for this (trader, copier)
            // pair are deleted, so nothing revoked lingers in the operational
            // flow and the trader can be re-added cleanly later.
            if (owned.credential_id) {
                const { error: credentialError } = await supabase
                    .from('copy_trading_copier_credentials')
                    .delete()
                    .eq('id', owned.credential_id)
                    .eq('copier_loginid', loginid);
                if (credentialError) throw credentialError;
            }
            const { error: subscriptionError } = await supabase
                .from('copy_trading_subscriptions')
                .delete()
                .eq('trader_profile_id', owned.trader_profile_id)
                .eq('copier_loginid', loginid);
            if (subscriptionError) throw subscriptionError;
            return sendJson(response, 200, { revoked: true });
        }

        if (action === 'execute') {
            const accountType = activeAccount.is_virtual ? 'demo' : 'real';
            // The profile was already prefetched beside authorization when a
            // loginid was supplied; otherwise the identical lookup runs here.
            let profile;
            if (profilePrefetch) {
                const settled = await profilePrefetch;
                if (settled.error) throw settled.error;
                if (settled.result.error) throw settled.result.error;
                profile = settled.result.data;
            } else {
                const { data, error } = await supabase
                    .from('copy_trading_profiles')
                    .select('*,copy_trading_trader_credentials(is_enabled)')
                    .eq('trader_loginid', loginid)
                    .eq('is_enabled', true)
                    .maybeSingle();
                if (error) throw error;
                profile = data;
            }
            if (!profile) return sendJson(response, 200, { copied: 0, skipped: true, reason: 'sharing_disabled' });
            // Shared-router clients must not duplicate their copier purchase.
            // Lab explicitly owns a direct trader buy and requests copier-only fan-out.
            const traderCredentials = profile.copy_trading_trader_credentials;
            const usesSharedPurchase = Array.isArray(traderCredentials)
                ? traderCredentials.some(item => item.is_enabled === true) : traderCredentials?.is_enabled === true;
            if (body.purchase_protocol === 'shared-batch-v1' ||
                (usesSharedPurchase && body.purchase_protocol !== 'independent-trader-v1'))
                return sendJson(response, 200, { copied: 0, skipped: true, reason: 'shared_purchase_required' });

            let execution;
            let parameters;
            let preload;
            let timings;
            const resumeExecutionId = String(body.resume_execution_id || '').trim();
            if (resumeExecutionId) {
                // Continuation of a fan-out that exceeded its processing
                // budget: resume the SAME execution (dedupe intact), reuse its
                // stored parameters, and continue past the already-processed
                // copiers — nothing gets purchased twice.
                if (!SOURCE_ID_PATTERN.test(resumeExecutionId))
                    throw new Error('A valid execution is required.');
                const { data: stored, error: storedError } = await supabase
                    .from('copy_trading_executions')
                    .select(
                        'id,trader_profile_id,master_loginid,source_transaction_id,contract_parameters,status,result_summary'
                    )
                    .eq('id', resumeExecutionId)
                    .eq('trader_profile_id', profile.id)
                    .eq('master_loginid', loginid)
                    .maybeSingle();
                if (storedError) throw storedError;
                if (!stored) throw Object.assign(new Error('Copy execution was not found.'), { statusCode: 404 });
                if (stored.result_summary?.shared_request === true)
                    return sendJson(response, 409, { error: 'Shared purchases cannot be resumed or retried. Check Deriv history.', fallback_allowed: false });
                if (stored.status === 'completed')
                    return sendJson(response, 200, {
                        ...(stored.result_summary || {}),
                        execution_id: stored.id,
                        remaining: 0,
                    });
                execution = stored;
                parameters = validateContractParameters(stored.contract_parameters);
            } else {
                const sourceTransactionId = String(body.source_transaction_id || '').trim();
                if (!SOURCE_ID_PATTERN.test(sourceTransactionId))
                    throw new Error('A valid source transaction is required.');
                parameters = validateContractParameters(body.contract_parameters);
                // Uniformity-critical latency: the first bulk purchase races
                // the provider's tick window, so the audience load (credential
                // snapshot + first page) runs IN PARALLEL with the idempotency
                // insert — never three sequential database round trips before
                // Deriv is called. A duplicate insert simply discards the
                // preloaded reads; a failed audience load fails the execution
                // BEFORE anything is purchased (safe to resume).
                const insertStartedAt = Date.now();
                const audiencePromise = Promise.all([
                    loadFanOutCredentials(supabase, profile.id),
                    fetchSubscriptionsPage(supabase, profile.id, accountType, parameters.currency, loginid, ''),
                ]);
                const [insertResult, audience] = await Promise.all([
                    supabase
                        .from('copy_trading_executions')
                        .insert({
                            trader_profile_id: profile.id,
                            master_loginid: loginid,
                            source_transaction_id: sourceTransactionId,
                            contract_parameters: parameters,
                            status: 'processing',
                        })
                        .select('id')
                        .maybeSingle(),
                    audiencePromise.catch(error => ({ __audienceError: error })),
                ]);
                const { data: inserted, error: insertError } = insertResult;
                if (insertError?.code === '23505')
                    return sendJson(response, 200, { copied: 0, skipped: true, reason: 'duplicate' });
                if (insertError) throw insertError;
                if (audience.__audienceError) throw audience.__audienceError;
                const subscriptionsResult = audience[1] || {};
                if (subscriptionsResult.error) throw subscriptionsResult.error;
                execution = { id: inserted.id, source_transaction_id: sourceTransactionId, result_summary: {} };
                preload = { credentials: audience[0], subscriptions: subscriptionsResult.data || [] };
                // Honest stage timings — recorded with the execution so the
                // trader-entry → copier-entry window is permanently provable
                // from live data instead of assumed.
                timings = {
                    auth_profile_ms: Date.now() - requestStartedAt,
                    insert_audience_ms: Date.now() - insertStartedAt,
                };
            }

            try {
                const { summary, statusCode } = await executeCopyFanOut({
                    supabase,
                    execution,
                    parameters,
                    accountType,
                    loginid,
                    profile,
                    preload,
                    timings,
                });
                return sendJson(response, statusCode, summary);
            } catch (executionError) {
                // Keep the processed counts so a resume continues the SAME
                // execution from the same offset — copiers already served are
                // never purchased twice after a transient failure.
                const preserved = execution.result_summary || { reason: 'execution_error' };
                await supabase
                    .from('copy_trading_executions')
                    .update({
                        status: 'failed',
                        completed_at: new Date().toISOString(),
                        result_summary: preserved,
                    })
                    .eq('id', execution.id);
                throw Object.assign(executionError, {
                    executeFailure: { execution_id: execution.id, summary: preserved },
                });
            }
        }

        if (action === 'abort_copy_execution') {
            // The mirror dispatch is fired IN PARALLEL with the trader's own
            // purchase so copiers enter inside the same tick window. When the
            // trader's own purchase then FAILS (nothing was bought for the
            // trader), this action records the abort so any fan-out page that
            // has not been dispatched yet stops instead of mirroring a trade
            // that never existed. It is idempotent, never buys anything, and
            // NEVER reverses pages that already executed at Deriv — those are
            // reported honestly as already-dispatched.
            const sourceTransactionId = String(body.source_transaction_id || '').trim();
            if (!SOURCE_ID_PATTERN.test(sourceTransactionId))
                throw new Error('A valid source transaction is required.');
            const { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) return sendJson(response, 200, { aborted: false, reason: 'unknown_execution' });
            const { data: execution, error: executionError } = await supabase
                .from('copy_trading_executions')
                .select('id,status,result_summary')
                .eq('trader_profile_id', profile.id)
                .eq('master_loginid', loginid)
                .eq('source_transaction_id', sourceTransactionId)
                .maybeSingle();
            if (executionError) throw executionError;
            if (!execution) return sendJson(response, 200, { aborted: false, reason: 'unknown_execution' });
            const summary = execution.result_summary || {};
            const alreadyDispatched =
                execution.status === 'completed' ||
                execution.status === 'partial' ||
                Number(summary.batches) > 0 ||
                Number(summary.copied) > 0;
            if (alreadyDispatched) {
                // Pages already executed upstream — record the intent honestly
                // so the execution history explains the divergence.
                await supabase
                    .from('copy_trading_executions')
                    .update({
                        result_summary: {
                            ...summary,
                            abort_requested: true,
                            abort_outcome: 'after_dispatch',
                            abort_reason: 'trader_purchase_not_confirmed',
                        },
                    })
                    .eq('id', execution.id);
                return sendJson(response, 200, { aborted: false, reason: 'already_dispatched' });
            }
            if (['failed', 'skipped', 'aborted'].includes(execution.status)) {
                return sendJson(response, 200, { aborted: true, reason: execution.status });
            }
            // Still processing (or a resumable tail) and nothing dispatched
            // yet: mark the abort so the live fan-out (next-page check) and
            // any resume see it before serving further copiers.
            await supabase
                .from('copy_trading_executions')
                .update({
                    status: 'skipped',
                    completed_at: new Date().toISOString(),
                    result_summary: {
                        ...summary,
                        abort_requested: true,
                        abort_outcome: 'before_dispatch',
                        abort_reason: 'trader_purchase_not_confirmed',
                        reason: 'trader_purchase_not_confirmed',
                    },
                })
                .eq('id', execution.id);
            return sendJson(response, 200, { aborted: true, reason: 'before_dispatch' });
        }

        if (action === 'journal_summary') {
            // Aggregated journal performance in one round trip: the SQL RPC
            // does the GROUP BY server-side, so no large client-side dataset
            // is ever built and no derived state can drift. Settlement of open
            // rows runs lazily here (cooldown-gated) — never as a poll loop.
            // While migration 027 is not applied yet the whole action degrades
            // to an honest empty summary (unavailable) instead of an error.
            let { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id,journal_synced_at')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError && profileError.code === '42703') {
                // journal_synced_at does not exist yet — retry without it.
                const retry = await supabase
                    .from('copy_trading_profiles')
                    .select('id')
                    .eq('trader_loginid', loginid)
                    .maybeSingle();
                profile = retry.data;
                profileError = retry.error;
            }
            if (profileError) throw profileError;
            const emptySummary = { overall: [], by_account: [], by_contract_type: [] };
            if (!profile)
                return sendJson(response, 200, {
                    summary: emptySummary,
                    synced_at: null,
                    settled: 0,
                    pending: 0,
                });
            let syncedAt = profile.journal_synced_at || null;
            let settled = 0;
            let pending = 0;
            if (profile.journal_synced_at !== undefined && shouldReconcile(profile)) {
                try {
                    const reconciliation = await reconcileJournal(supabase, decryptToken, profile.id);
                    settled = reconciliation.settled;
                    pending = reconciliation.pending;
                    syncedAt = new Date().toISOString();
                } catch {
                    // Reconciliation is best-effort — aggregates still reflect
                    // everything settled so far.
                }
            }
            const days = Math.min(Math.max(Number(body.days) || 90, 1), JOURNAL_EXPORT_MAX_DAYS);
            const { data: summary, error: summaryError } = await supabase.rpc('copy_trading_journal_summary', {
                p_trader_profile_id: profile.id,
                p_days: days,
            });
            if (summaryError) {
                if (isJournalSchemaError(summaryError))
                    return sendJson(response, 200, {
                        summary: emptySummary,
                        synced_at: null,
                        settled: 0,
                        pending: 0,
                        days,
                        unavailable: true,
                    });
                throw summaryError;
            }
            return sendJson(response, 200, {
                summary: summary || emptySummary,
                synced_at: syncedAt,
                settled,
                pending,
                days,
            });
        }

        if (action === 'journal_entries') {
            // Paginated journal rows for the selected scope. Safe metadata only.
            const { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) return sendJson(response, 200, { entries: [] });
            const limit = Math.min(Math.max(Number(body.limit) || 20, 1), 100);
            const offset = Math.max(Number(body.offset) || 0, 0);
            const { data, error } = await runJournalSelect(columns => {
                let query = supabase
                    .from('copy_trading_journal')
                    .select(columns)
                    .eq('trader_profile_id', profile.id)
                    .order('created_at', { ascending: false })
                    .range(offset, offset + limit - 1);
                if (body.copier_loginid) query = query.eq('copier_loginid', normalizeDerivLoginid(body.copier_loginid));
                if (body.account_type === 'demo' || body.account_type === 'real')
                    query = query.eq('copier_account_type', body.account_type);
                return query;
            });
            if (error) {
                if (isJournalSchemaError(error))
                    return sendJson(response, 200, { entries: [], unavailable: true });
                throw error;
            }
            return sendJson(response, 200, { entries: data || [] });
        }

        if (action === 'export_journal') {
            // One bounded read for the client-side CSV download — no server
            // storage, no background jobs. Same safe columns as the viewer.
            // Platform-scale download safety: exports sit in their OWN
            // rate-limit bucket (in addition to the global API limit), so
            // even mass "download" clicks can never hammer the database —
            // the read itself is hard-capped (JOURNAL_EXPORT_LIMIT rows).
            const exportRate = consumeRateLimit(
                request,
                'copy-trading-journal-export',
                JOURNAL_EXPORT_RATE_LIMIT,
                JOURNAL_EXPORT_RATE_WINDOW_MS
            );
            if (!exportRate.allowed) {
                response.setHeader('Retry-After', String(exportRate.retryAfterSeconds));
                return sendJson(response, 429, {
                    error: 'Too many journal downloads. Please wait a few minutes and try again.',
                });
            }
            const { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) return sendJson(response, 200, { entries: [], exported_at: new Date().toISOString() });
            const days = Math.min(Math.max(Number(body.days) || 90, 1), JOURNAL_EXPORT_MAX_DAYS);
            const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
            const { data, error } = await runJournalSelect(columns => {
                let query = supabase
                    .from('copy_trading_journal')
                    .select(columns)
                    .eq('trader_profile_id', profile.id)
                    .gte('created_at', cutoff)
                    .order('created_at', { ascending: false })
                    .limit(JOURNAL_EXPORT_LIMIT);
                if (body.copier_loginid) query = query.eq('copier_loginid', normalizeDerivLoginid(body.copier_loginid));
                if (body.account_type === 'demo' || body.account_type === 'real')
                    query = query.eq('copier_account_type', body.account_type);
                return query;
            });
            if (error) {
                if (isJournalSchemaError(error))
                    return sendJson(response, 200, {
                        entries: [],
                        exported_at: new Date().toISOString(),
                        days,
                        unavailable: true,
                    });
                throw error;
            }
            return sendJson(response, 200, { entries: data || [], exported_at: new Date().toISOString(), days });
        }

        if (action === 'delete_journal') {
            // Deletes ONLY historical journal/activity rows for the signed-in
            // trader. Authorization, credentials, trader relationships, and
            // trading configuration live in different tables and are never
            // touched by this action.
            const scope = String(body.scope || '');
            const { data: profile, error: profileError } = await supabase
                .from('copy_trading_profiles')
                .select('id')
                .eq('trader_loginid', loginid)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!profile) throw Object.assign(new Error('Trader profile was not found.'), { statusCode: 404 });
            if (scope === 'selected') {
                const ids = (Array.isArray(body.ids) ? body.ids : [])
                    .map(id => String(id || '').trim())
                    .filter(id => /^[A-Za-z0-9-]{1,64}$/.test(id))
                    .slice(0, 500);
                if (!ids.length) throw new Error('Select the journal entries to delete.');
                const { error } = await supabase
                    .from('copy_trading_journal')
                    .delete()
                    .in('id', ids)
                    .eq('trader_profile_id', profile.id);
                if (error) {
                    if (isJournalSchemaError(error))
                        return sendJson(response, 200, { deleted: false, unavailable: true });
                    throw error;
                }
                return sendJson(response, 200, { deleted: true, count: ids.length });
            }
            if (scope === 'copy_account') {
                const loginidScope = normalizeDerivLoginid(body.copier_loginid);
                if (!loginidScope) throw new Error('A copy account is required.');
                const { error } = await supabase
                    .from('copy_trading_journal')
                    .delete()
                    .eq('trader_profile_id', profile.id)
                    .eq('copier_loginid', loginidScope);
                if (error) {
                    if (isJournalSchemaError(error))
                        return sendJson(response, 200, { deleted: false, unavailable: true });
                    throw error;
                }
                return sendJson(response, 200, { deleted: true });
            }
            if (scope === 'all') {
                const { error: journalError } = await supabase
                    .from('copy_trading_journal')
                    .delete()
                    .eq('trader_profile_id', profile.id);
                if (journalError) {
                    if (isJournalSchemaError(journalError))
                        return sendJson(response, 200, { deleted: false, unavailable: true });
                    throw journalError;
                }
                // Execution attempt records are activity history too; removing
                // them alongside the journal never affects the dedupe of FUTURE
                // trades (their source transaction ids are new) and never
                // touches any relationship or credential.
                const { error: executionsError } = await supabase
                    .from('copy_trading_executions')
                    .delete()
                    .eq('trader_profile_id', profile.id);
                if (executionsError) throw executionsError;
                return sendJson(response, 200, { deleted: true });
            }
            throw new Error('A journal delete scope is required.');
        }

        if (action === 'copier_journal_summary') {
            // The COPIER's own activity journal — every journal row recorded
            // for THIS loginid across every trader they copy. Identity comes
            // from the signed-in bearer token, so a copier can only ever
            // read their own rows; no other copier's data is reachable.
            // The aggregate runs server-side over ONE bounded, indexed read
            // (most recent JOURNAL_COPIER_AGGREGATE_LIMIT rows within the
            // window) — never a client-side full scan. Settlement of open
            // rows runs lazily here too (cooldown-gated, scoped to THIS
            // loginid) so the copier's view is as live as the trader's.
            const days = Math.min(Math.max(Number(body.days) || 90, 1), JOURNAL_EXPORT_MAX_DAYS);
            const reconciliation = await reconcileCopierJournal(supabase, decryptToken, loginid, { days });
            const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
            let query = supabase
                .from('copy_trading_journal')
                .select('contract_type,trader_profile_id,currency,status,outcome,profit,created_at')
                .eq('copier_loginid', loginid)
                .gte('created_at', cutoff)
                .order('created_at', { ascending: false })
                .limit(JOURNAL_COPIER_AGGREGATE_LIMIT);
            if (body.account_type === 'demo' || body.account_type === 'real')
                query = query.eq('copier_account_type', body.account_type);
            const { data, error } = await query;
            if (error) {
                if (isJournalSchemaError(error))
                    return sendJson(response, 200, {
                        summary: { overall: [], by_contract_type: [], by_trader: [] },
                        days,
                        settled: 0,
                        pending: 0,
                        synced_at: null,
                        unavailable: true,
                    });
                throw error;
            }
            const rows = data || [];
            return sendJson(response, 200, {
                summary: summarizeCopierJournalRows(rows),
                days,
                aggregate_rows: rows.length,
                aggregate_complete: rows.length < JOURNAL_COPIER_AGGREGATE_LIMIT,
                settled: reconciliation.settled,
                pending: reconciliation.pending,
                synced_at: new Date().toISOString(),
            });
        }

        if (action === 'journal_sync') {
            // On-demand settlement sync — fired fire-and-forget by the
            // trader's browser the moment their own contract settles (copied
            // contracts settle in the same tick window), and used by journal
            // views to force a bounded catch-up pass. role=trader reconciles
            // the caller's whole audience; role=copier reconciles only the
            // caller's own rows. Cooldown-gated both ways.
            const role = body.role === 'trader' ? 'trader' : 'copier';
            if (role === 'trader') {
                const { data: profile, error: profileError } = await supabase
                    .from('copy_trading_profiles')
                    .select('id,journal_synced_at')
                    .eq('trader_loginid', loginid)
                    .maybeSingle();
                if (profileError) throw profileError;
                if (!profile) return sendJson(response, 200, { settled: 0, pending: 0, synced_at: null });
                if (!shouldReconcile(profile)) {
                    return sendJson(response, 200, {
                        settled: 0,
                        pending: null,
                        synced_at: profile.journal_synced_at || null,
                        skipped: 'cooldown',
                    });
                }
                try {
                    const reconciliation = await reconcileJournal(supabase, decryptToken, profile.id);
                    return sendJson(response, 200, {
                        settled: reconciliation.settled,
                        pending: reconciliation.pending,
                        backfilled: reconciliation.backfilled,
                        synced_at: new Date().toISOString(),
                    });
                } catch {
                    return sendJson(response, 200, {
                        settled: 0,
                        pending: null,
                        synced_at: null,
                        skipped: 'reconcile_failed',
                    });
                }
            }
            const reconciliation = await reconcileCopierJournal(supabase, decryptToken, loginid, {
                days: Math.min(Math.max(Number(body.days) || 30, 1), JOURNAL_EXPORT_MAX_DAYS),
            });
            return sendJson(response, 200, {
                settled: reconciliation.settled,
                pending: reconciliation.pending,
                backfilled: reconciliation.backfilled,
                synced_at: new Date().toISOString(),
            });
        }

        if (action === 'copier_journal_entries') {
            // One page of the copier's own journal rows (most recent first).
            const limit = Math.min(Math.max(Number(body.limit) || 20, 1), 100);
            const offset = Math.max(Number(body.offset) || 0, 0);
            const { data, error } = await runJournalSelect(columns => {
                let query = supabase
                    .from('copy_trading_journal')
                    .select(columns)
                    .eq('copier_loginid', loginid)
                    .order('created_at', { ascending: false })
                    .range(offset, offset + limit - 1);
                if (body.account_type === 'demo' || body.account_type === 'real')
                    query = query.eq('copier_account_type', body.account_type);
                if (body.trader_profile_id) query = query.eq('trader_profile_id', String(body.trader_profile_id));
                return query;
            });
            if (error) {
                if (isJournalSchemaError(error)) return sendJson(response, 200, { entries: [], unavailable: true });
                throw error;
            }
            return sendJson(response, 200, { entries: data || [] });
        }

        if (action === 'copier_export_journal') {
            // The copier's own bounded CSV download — same hard cap, same
            // dedicated rate-limit bucket as the trader-side export.
            const exportRate = consumeRateLimit(
                request,
                'copy-trading-journal-export',
                JOURNAL_EXPORT_RATE_LIMIT,
                JOURNAL_EXPORT_RATE_WINDOW_MS
            );
            if (!exportRate.allowed) {
                response.setHeader('Retry-After', String(exportRate.retryAfterSeconds));
                return sendJson(response, 429, {
                    error: 'Too many journal downloads. Please wait a few minutes and try again.',
                });
            }
            const days = Math.min(Math.max(Number(body.days) || 90, 1), JOURNAL_EXPORT_MAX_DAYS);
            const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
            const { data, error } = await runJournalSelect(columns => {
                let query = supabase
                    .from('copy_trading_journal')
                    .select(columns)
                    .eq('copier_loginid', loginid)
                    .gte('created_at', cutoff)
                    .order('created_at', { ascending: false })
                    .limit(JOURNAL_EXPORT_LIMIT);
                if (body.account_type === 'demo' || body.account_type === 'real')
                    query = query.eq('copier_account_type', body.account_type);
                if (body.trader_profile_id) query = query.eq('trader_profile_id', String(body.trader_profile_id));
                return query;
            });
            if (error) {
                if (isJournalSchemaError(error))
                    return sendJson(response, 200, {
                        entries: [],
                        exported_at: new Date().toISOString(),
                        days,
                        unavailable: true,
                    });
                throw error;
            }
            return sendJson(response, 200, { entries: data || [], exported_at: new Date().toISOString(), days });
        }

        if (action === 'copier_delete_journal') {
            // The COPIER's own deletion controls — every scope deletes ONLY
            // journal rows whose copier_loginid is the signed-in loginid.
            // Authorization, credentials, subscriptions, and the traders'
            // other copiers' rows are never touched. `selected` removes
            // individual records, `trader` clears one copied trader's
            // activity, `all` clears the copier's whole collected activity.
            const scope = String(body.scope || '');
            if (scope === 'selected') {
                const ids = (Array.isArray(body.ids) ? body.ids : [])
                    .map(id => String(id || '').trim())
                    .filter(id => /^[A-Za-z0-9-]{1,64}$/.test(id))
                    .slice(0, 500);
                if (!ids.length) throw new Error('Select the journal entries to delete.');
                const { error } = await supabase
                    .from('copy_trading_journal')
                    .delete()
                    .in('id', ids)
                    .eq('copier_loginid', loginid);
                if (error) {
                    if (isJournalSchemaError(error))
                        return sendJson(response, 200, { deleted: false, unavailable: true });
                    throw error;
                }
                return sendJson(response, 200, { deleted: true, count: ids.length });
            }
            if (scope === 'trader') {
                const traderProfileId = String(body.trader_profile_id || '').trim();
                if (!/^[A-Za-z0-9-]{1,64}$/.test(traderProfileId))
                    throw new Error('A copied trader is required.');
                const { error } = await supabase
                    .from('copy_trading_journal')
                    .delete()
                    .eq('copier_loginid', loginid)
                    .eq('trader_profile_id', traderProfileId);
                if (error) {
                    if (isJournalSchemaError(error))
                        return sendJson(response, 200, { deleted: false, unavailable: true });
                    throw error;
                }
                return sendJson(response, 200, { deleted: true });
            }
            if (scope === 'all') {
                const { error } = await supabase
                    .from('copy_trading_journal')
                    .delete()
                    .eq('copier_loginid', loginid);
                if (error) {
                    if (isJournalSchemaError(error))
                        return sendJson(response, 200, { deleted: false, unavailable: true });
                    throw error;
                }
                return sendJson(response, 200, { deleted: true });
            }
            throw Object.assign(new Error('A journal delete scope is required.'), { statusCode: 400 });
        }

        if (action === 'set_copier_trader_name') {
            // Copier-side label for one trader relationship. Editing it changes
            // ONLY the display name rows for this (trader, copier) pair — the
            // trader code, stored token, authorization, and account stay as-is.
            const name = cleanDisplayName(body.trader_name);
            const subscriptionId = String(body.subscription_id || '');
            const owned = await requireOwnedSubscription(supabase, subscriptionId, loginid);
            const { data, error } = await supabase
                .from('copy_trading_subscriptions')
                .update({ copier_trader_name: name, updated_at: new Date().toISOString() })
                .eq('trader_profile_id', owned.trader_profile_id)
                .eq('copier_loginid', loginid)
                .select('*,copy_trading_profiles(display_name,public_code,is_enabled)');
            if (error) {
                if (error.code === '42703')
                    throw Object.assign(
                        new Error('Trader name editing needs the journal database update (migration 027) first.'),
                        { statusCode: 400 }
                    );
                throw error;
            }
            return sendJson(response, 200, { subscriptions: (data || []).map(publicSubscription) });
        }

        return sendJson(response, 400, { error: 'Unsupported copy trading action.' });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 500;
        return sendJson(response, statusCode, {
            error: statusCode >= 500 ? 'Copy trading request failed.' : error.message || 'Copy trading request failed.',
            // Copy execution failures carry the execution id so the fan-out can
            // be resumed idempotently instead of silently losing copiers.
            ...(error?.executeFailure || {}),
        });
    }
};

module.exports.__test = {
    buildBulkAccounts,
    buildCredentialRecords,
    buildApprovedSubscriptionRecord,
    buildJournalRowsForBatch,
    toBulkPurchaseParameters,
    decryptToken,
    encryptToken,
    isCopiedResult,
    publicCredential,
    publicSubscription,
    summarizeCopierJournalRows,
    reconcileCopierJournal,
    validateContractParameters,
    __resetExecuteAuthCacheForTest: () => executeAuthCache.clear(),
};
