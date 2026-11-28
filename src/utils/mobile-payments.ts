/**
 * Mobile Payments (Mobile Services) client layer — talks ONLY to our own backend proxy
 * (`/api/deripay`), never to Deripay or Deripay directly. Per the Deripay
 * third-party spec, the API key and the `connection_id` live on the backend;
 * nothing in this module (or anywhere in the browser bundle) contains secret
 * material, and no `connection_id` is ever persisted client-side. Pending
 * transactions survive navigation/restarts through their transaction IDs only.
 */
import { TPaymentAccount } from '@/utils/payment-agents';

export const MOBILE_PAYMENTS_API_PATH = '/api/deripay';

/** The scopes the Deripay OAuth grant must carry for Mobile Payments (spec requirement). */
export const MPAY_OAUTH_SCOPES = 'trade account_manage payment';

export class MobilePaymentsApiError extends Error {
    code?: string;
    retryAfterSeconds?: number;
    status: number;

    constructor(message: string, status: number, code?: string, retryAfterSeconds?: number) {
        super(message);
        this.name = 'MobilePaymentsApiError';
        this.status = status;
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

// ------------------------------------------------------------------- types

export type TMobilePaymentsOperator = {
    code: string;
    name: string;
};

export type TMobilePaymentsCorridor = {
    country: string;
    name: string;
    currency: string;
    minDeposit?: number;
    maxDeposit?: number;
    dialingCode: string;
    nationalNumberLength: number;
    operators?: TMobilePaymentsOperator[];
    collectMethods?: string[];
    requiresOperator?: boolean;
    confirmsRecipientName?: boolean;
};

export type TMobilePaymentsRates = {
    pair?: string;
    baseCurrency?: string;
    quoteCurrency?: string;
    normalRate?: number;
    depositRate?: number;
    withdrawRate?: number;
    effectiveDate?: string;
    fetchedAt?: string;
    currency: string;
    minDeposit?: number;
    maxDeposit?: number;
    minDepositKes?: number;
    maxDepositKes?: number;
    minWithdrawUsd?: number;
    maxWithdrawUsd?: number;
};

export type TMobilePaymentsBalance = {
    account_id?: string;
    currency?: string;
    balance?: number;
    wallet_type?: string;
    total_wallet_usd?: number;
};

export type TMobilePaymentsTransactionAmounts = {
    country?: string;
    currency?: string;
    inputLocal?: number;
    outputLocal?: number;
    inputUsd?: number;
    derivUsd?: number;
    quoteCurrency?: string;
    rateMarginBps?: number;
    inputKes?: number;
    outputKes?: number;
};

export type TMobilePaymentsHoneyCoinStep = {
    stepRequired?: string;
    redirectUrl?: string;
    stepMetadata?: Record<string, unknown>;
    operator?: string;
    thirdPartyReference?: string;
    status?: string;
};

export type TMobilePaymentsTransaction = {
    id: string;
    type?: string;
    country?: string;
    operator?: string;
    status?: string;
    statusMessage?: string;
    derivLoginId?: string;
    amounts?: TMobilePaymentsTransactionAmounts;
    accountLoginId?: string;
    honeycoin?: TMobilePaymentsHoneyCoinStep;
    createdAt?: string;
    updatedAt?: string;
};

export type TMobilePaymentsConnectionStatus = {
    connected: boolean;
    configured?: boolean;
    authorization_status?: string;
    deriv_primary_login_id?: string;
    default_phone_number?: string;
    connected_at?: string | null;
    reauthorized_at?: string | null;
};

export type TMobilePaymentsCheckout = {
    transaction?: TMobilePaymentsTransaction | null;
    checkoutUrl: string;
    checkoutId: string;
    invoiceNumber: string;
    amountDue: string;
    currencyCode: string;
    expiresAt: string;
};

// -------------------------------------------------------------- transport

type TMobilePaymentsRequestOptions = {
    method?: 'GET' | 'POST' | 'PATCH';
    token?: string;
    body?: unknown;
    query?: Record<string, string>;
};

// Same regenerator-safety rule as the backend proxy: the fetch try/catch is
// isolated in this helper so every later `throw` happens in a function whose
// babel transform has no armed try region left behind.
const mobilePaymentsFetchRaw = async (url: string, init: RequestInit) => {
    let response: Response;
    try {
        response = await fetch(url, init);
    } catch {
        throw new MobilePaymentsApiError(
            'Mobile Services is unreachable. Check your connection and retry the same request.',
            0,
            'MPAY_NETWORK_ERROR'
        );
    }
    const payload = await response.json().catch(() => null);
    return { payload, response };
};

export const mobilePaymentsRequest = async <T>(
    action: string,
    options: TMobilePaymentsRequestOptions = {}
): Promise<T> => {
    const searchParams = new URLSearchParams({ action });
    Object.entries(options.query || {}).forEach(([key, value]) => {
        if (value) searchParams.set(key, value);
    });

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.token) headers.Authorization = `Bearer ${options.token}`;

    const { payload, response } = await mobilePaymentsFetchRaw(
        `${MOBILE_PAYMENTS_API_PATH}?${searchParams.toString()}`,
        {
            method: options.method || 'GET',
            headers,
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
        }
    );

    if (!response.ok || (payload && payload.success === false)) {
        const apiError = payload?.error || {};
        throw new MobilePaymentsApiError(
            apiError.message || 'Mobile Services request failed.',
            response.status,
            apiError.code,
            Number(response.headers.get('retry-after')) || undefined
        );
    }

    return (payload && payload.data !== undefined ? payload.data : payload) as T;
};

// ------------------------------------------------- reconnect classification

const RECONNECT_CODE_FRAGMENTS = ['DERIV_RECONNECT_REQUIRED', 'DERIV_AUTH_FAILED', 'SESSION_APP_MISMATCH'];

/**
 * The spec's reauthorization rule: re-run OAuth for an unscoped or scoped
 * form of DERIV_RECONNECT_REQUIRED / DERIV_AUTH_FAILED / SESSION_APP_MISMATCH,
 * and treat the legacy DERIV_SESSION_EXPIRED the same way.
 * DERIV_REFRESH_UNAVAILABLE is deliberately NOT a reconnect code.
 */
export const isMobilePaymentsReconnectCode = (code?: string) => {
    if (!code) return false;
    return code === 'DERIV_SESSION_EXPIRED' || RECONNECT_CODE_FRAGMENTS.some(fragment => code.includes(fragment));
};

export const isMobilePaymentsReconnectError = (error: unknown) =>
    error instanceof MobilePaymentsApiError && isMobilePaymentsReconnectCode(error.code);

// ----------------------------------------------------- transaction states

const TERMINAL_STATUSES: Record<'DEPOSIT' | 'WITHDRAWAL', Set<string>> = {
    DEPOSIT: new Set(['DEPOSIT_COMPLETED', 'DEPOSIT_FAILED']),
    WITHDRAWAL: new Set(['WITHDRAWAL_COMPLETED', 'WITHDRAWAL_FAILED']),
};

export const getMobilePaymentsTransactionType = (
    transaction?: TMobilePaymentsTransaction | null
): 'DEPOSIT' | 'WITHDRAWAL' => (`${transaction?.type || ''}`.includes('WITHDRAWAL') ? 'WITHDRAWAL' : 'DEPOSIT');

export const getMobilePaymentsTransactionStatus = (transaction?: TMobilePaymentsTransaction | null) =>
    `${transaction?.status || ''}`.trim().toUpperCase();

/** WITHDRAWAL_B2C_FAILED is NOT terminal — Deripay can retry the local payout. */
export const isMobilePaymentsTransactionTerminal = (transaction?: TMobilePaymentsTransaction | null) => {
    if (!transaction?.status) return false;
    return TERMINAL_STATUSES[getMobilePaymentsTransactionType(transaction)].has(
        getMobilePaymentsTransactionStatus(transaction)
    );
};

export const isMobilePaymentsTransactionFailed = (transaction?: TMobilePaymentsTransaction | null) =>
    getMobilePaymentsTransactionStatus(transaction) === 'DEPOSIT_FAILED' ||
    getMobilePaymentsTransactionStatus(transaction) === 'WITHDRAWAL_FAILED';

export const isMobilePaymentsTransactionCompleted = (transaction?: TMobilePaymentsTransaction | null) =>
    getMobilePaymentsTransactionStatus(transaction) === 'DEPOSIT_COMPLETED' ||
    getMobilePaymentsTransactionStatus(transaction) === 'WITHDRAWAL_COMPLETED';

const MPAY_STATUS_LABELS: Record<string, string> = {
    DEPOSIT_INITIATED: 'Deposit initiated',
    DEPOSIT_STK_PENDING: 'Confirm the M-Pesa push on your phone',
    DEPOSIT_PAYCLAVE_PENDING: 'Waiting for the crypto checkout to confirm',
    DEPOSIT_HONEYCOIN_PENDING: 'Waiting for the mobile money provider to confirm',
    DEPOSIT_HONEYCOIN_ACTION_REQUIRED: 'Action required to finish the payment',
    DEPOSIT_CALLBACK_RECEIVED: 'Payment received — validating',
    DEPOSIT_CONFIRMED: 'Payment confirmed',
    DEPOSIT_DERIV_PENDING: 'Funding your Deriv wallet',
    DEPOSIT_COMPLETED: 'Deposit completed',
    DEPOSIT_FAILED: 'Deposit failed',
    WITHDRAWAL_INITIATED: 'Withdrawal initiated',
    WITHDRAWAL_EMAIL_SENT: 'Verification code sent',
    WITHDRAWAL_DERIV_PENDING: 'Deriv withdrawal is being processed',
    WITHDRAWAL_DERIV_COMPLETED: 'Deriv withdrawal completed',
    WITHDRAWAL_B2C_PENDING: 'Mobile money payout is on the way',
    WITHDRAWAL_B2C_FAILED: 'Payout hit an issue — Deripay is retrying it',
    WITHDRAWAL_COMPLETED: 'Withdrawal completed',
    WITHDRAWAL_FAILED: 'Withdrawal failed',
};

export const getMobilePaymentsStatusLabel = (transaction?: TMobilePaymentsTransaction | null) => {
    const status = getMobilePaymentsTransactionStatus(transaction);
    return (
        MPAY_STATUS_LABELS[status] ||
        transaction?.statusMessage?.trim() ||
        (status ? status.replace(/_/g, ' ').toLowerCase() : 'Pending')
    );
};

export const isMobilePaymentsHoneyCoinActionRequired = (transaction?: TMobilePaymentsTransaction | null) =>
    getMobilePaymentsTransactionStatus(transaction) === 'DEPOSIT_HONEYCOIN_ACTION_REQUIRED';

// --------------------------------------------------------------- validation

/** Local rails settle in whole units — a decimal part is rejected, never rounded. */
export const isWholeAmount = (value: string) => /^\d+$/.test(value.trim()) && Number(value.trim()) > 0;

export const isUsdAmount = (value: string) => /^\d+(\.\d{1,2})?$/.test(value.trim()) && Number(value.trim()) > 0;

export const validateMobilePaymentsDepositAmount = (value: string, rates?: TMobilePaymentsRates | null) => {
    if (!isWholeAmount(value)) {
        return 'Enter a whole amount with no decimals — the local rails settle in whole units.';
    }
    const amount = Number(value.trim());
    const min = Number(rates?.minDeposit ?? 0);
    const max = Number(rates?.maxDeposit ?? 0);
    if (min > 0 && amount < min)
        return `The minimum deposit for this market is ${min} ${rates?.currency || ''}.`.trim();
    if (max > 0 && amount > max)
        return `The maximum deposit for this market is ${max} ${rates?.currency || ''}.`.trim();
    return '';
};

/**
 * Spec rule: when `maxDeposit` is 0 or lower than `minDeposit`, deposits from
 * that market are temporarily unavailable — submission is disabled instead of
 * inventing a fallback limit.
 */
export const isMobilePaymentsDepositUnavailable = (rates?: TMobilePaymentsRates | null) => {
    if (!rates) return false;
    const min = Number(rates.minDeposit ?? 0);
    const max = Number(rates.maxDeposit ?? 0);
    return max <= 0 || max < min;
};

export const validateMobilePaymentsWithdrawAmount = (
    value: string,
    rates?: TMobilePaymentsRates | null,
    mainBalance?: number | null
) => {
    if (!isUsdAmount(value)) {
        return 'Enter a USD amount of up to two decimal places.';
    }
    const amount = Number(value.trim());
    const min = Number(rates?.minWithdrawUsd ?? 0);
    const max = Number(rates?.maxWithdrawUsd ?? 0);
    if (min > 0 && amount < min) return `The minimum withdrawal for this market is ${min} USD.`;
    if (max > 0 && amount > max) return `The maximum withdrawal for this market is ${max} USD.`;
    if (typeof mainBalance === 'number' && amount > mainBalance) {
        return 'The amount exceeds your main wallet balance.';
    }
    return '';
};

/** Keeps digits only, so the display read-back always shows what will be sent.
 * Market-agnostic by design: the corridor's dialing code is stripped when the
 * caller typed the international form, and a single local trunk '0' is
 * stripped for ANY market (Kenya, Tanzania, Uganda, ... dial local numbers
 * with a leading 0). The corridor's nationalNumberLength still has the final
 * say through validateMobilePaymentsPhoneNumber. */
export const normalizeMobilePaymentsPhoneNumber = (phone: string, corridor?: TMobilePaymentsCorridor | null) => {
    let digits = phone.replace(/\D/g, '');
    const dialingCode = `${corridor?.dialingCode || ''}`.replace(/\D/g, '');

    if (dialingCode && digits.startsWith(dialingCode)) {
        digits = digits.slice(dialingCode.length);
    } else if (dialingCode && digits.startsWith('0')) {
        digits = digits.slice(1);
    }

    return { dialingCode, national: digits };
};

export const validateMobilePaymentsPhoneNumber = (phone: string, corridor?: TMobilePaymentsCorridor | null) => {
    if (!corridor) return 'Choose your market first.';
    const { national } = normalizeMobilePaymentsPhoneNumber(phone, corridor);
    const expected = Number(corridor.nationalNumberLength);
    if (!expected || national.length !== expected) {
        return `Enter the ${corridor.nationalNumberLength}-digit ${corridor.name} number (without the country code).`;
    }
    return '';
};

export const formatMobilePaymentsPhoneNumber = (phone: string, corridor?: TMobilePaymentsCorridor | null) => {
    if (!corridor) return phone;
    const { dialingCode, national } = normalizeMobilePaymentsPhoneNumber(phone, corridor);
    return national ? `+${dialingCode} ${national}` : phone;
};

export const validateMobilePaymentsOtp = (value: string) =>
    /^[A-Za-z0-9]{3,12}$/.test(value.trim()) ? '' : 'Enter the code your network sent (3-12 letters or digits).';

export const validateMobilePaymentsWithdrawCode = (value: string) =>
    /^\d{6}$/.test(value.trim()) ? '' : 'Enter the 6-digit verification code from Deriv.';

// -------------------------------------------------------------- idempotency

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

/** Unique per logical attempt, persisted alongside the transaction before sending. */
export const createMobilePaymentsIdempotencyKey = (prefix: 'dep' | 'crypto' | 'wd', loginid: string) => {
    const random =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    const key = `${prefix}_${loginid}_${Date.now()}_${random}`;
    return IDEMPOTENCY_KEY_PATTERN.test(key) ? key : `${prefix}_${loginid}_${random}`;
};

// ------------------------------------------------- pending transaction store
// Only transaction IDs and non-secret display fields are persisted — never
// connection_id and never token material (spec frontend responsibilities).

export type TMobilePaymentsPendingTransaction = {
    createdAt: number;
    idempotencyKey?: string;
    status?: string;
    transactionId: string;
    type: 'DEPOSIT' | 'WITHDRAWAL';
    updatedAt: number;
};

const getPendingStorageKey = (loginid: string) => `mobile_payments_pending_transactions:${loginid}`;

// The pending-transaction tracker predates the Mobile Payments naming: the
// first release stored under a differently-prefixed key. The loader migrates
// whatever it finds once — same payload shape, transaction ids only — into the
// current key and retires the legacy key in the same visit, so no in-flight
// transaction is lost across the rename.
const LEGACY_PENDING_STORAGE_PREFIX = 'dcash_pending_transactions:';

export const loadMobilePaymentsPendingTransactions = (loginid: string): TMobilePaymentsPendingTransaction[] => {
    try {
        const stored = localStorage.getItem(getPendingStorageKey(loginid));
        const legacyKey = `${LEGACY_PENDING_STORAGE_PREFIX}${loginid}`;
        const legacy = stored === null ? localStorage.getItem(legacyKey) : null;
        const parsed = JSON.parse((stored ?? legacy) || '[]');
        if (!Array.isArray(parsed)) return [];
        const list: TMobilePaymentsPendingTransaction[] = parsed
            .filter(item => item && typeof item.transactionId === 'string' && item.transactionId)
            .map(item => ({
                createdAt: Number(item.createdAt) || 0,
                idempotencyKey: typeof item.idempotencyKey === 'string' ? item.idempotencyKey : undefined,
                status: typeof item.status === 'string' ? item.status : undefined,
                transactionId: item.transactionId,
                type: item.type === 'WITHDRAWAL' ? 'WITHDRAWAL' : 'DEPOSIT',
                updatedAt: Number(item.updatedAt) || 0,
            }));
        if (stored === null && legacy !== null) {
            // One-time move to the current key: the legacy key retires here.
            localStorage.setItem(getPendingStorageKey(loginid), JSON.stringify(list));
            localStorage.removeItem(legacyKey);
        }
        return list;
    } catch {
        return [];
    }
};

export const saveMobilePaymentsPendingTransactions = (
    loginid: string,
    pending: TMobilePaymentsPendingTransaction[]
) => {
    try {
        if (pending.length) {
            localStorage.setItem(getPendingStorageKey(loginid), JSON.stringify(pending));
        } else {
            localStorage.removeItem(getPendingStorageKey(loginid));
        }
    } catch {
        // Storage can be unavailable (private mode); tracking then stays in-memory only.
    }
};

export const upsertMobilePaymentsPendingTransaction = (
    pending: TMobilePaymentsPendingTransaction[],
    entry: TMobilePaymentsPendingTransaction
) => {
    const next = pending.filter(item => item.transactionId !== entry.transactionId);
    next.unshift(entry);
    return next.slice(0, 20);
};

// ------------------------------------------------------------ market memory

// The market picker must survive revisits: whatever the user deliberately
// picked is stored per account (loginid) and per mode, so the next visit
// opens on the same market instead of silently falling back to the account
// country. Storage is best-effort — private-mode browsers simply lose the
// memory and the existing fallback chain applies.
export type TMobilePaymentsMarketMemory = {
    deposit?: string;
    withdraw?: string;
};

const getMarketMemoryKey = (loginid: string) => `mobile_payments_selected_market:${loginid}`;

export const loadMobilePaymentsMarketMemory = (loginid: string): TMobilePaymentsMarketMemory => {
    if (!loginid) return {};
    try {
        const parsed = JSON.parse(localStorage.getItem(getMarketMemoryKey(loginid)) || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const memory: TMobilePaymentsMarketMemory = {};
        if (typeof parsed.deposit === 'string' && parsed.deposit) memory.deposit = parsed.deposit;
        if (typeof parsed.withdraw === 'string' && parsed.withdraw) memory.withdraw = parsed.withdraw;
        return memory;
    } catch {
        return {};
    }
};

export const rememberMobilePaymentsMarket = (loginid: string, mode: 'deposit' | 'withdraw', country: string) => {
    if (!loginid || !country) return;
    try {
        const memory = loadMobilePaymentsMarketMemory(loginid);
        memory[mode] = country;
        localStorage.setItem(getMarketMemoryKey(loginid), JSON.stringify(memory));
    } catch {
        // Storage can be unavailable (private mode); the choice then stays in-memory only.
    }
};

// A mode with no remembered choice of its own inherits the other mode's —
// the user thinks of "their market" as one thing, so a payout made after a
// deposit opens on the deposited-to market rather than a raw fallback.
export const resolveMobilePaymentsRememberedMarket = (loginid: string, mode: 'deposit' | 'withdraw') => {
    const memory = loadMobilePaymentsMarketMemory(loginid);
    return memory[mode] || memory[mode === 'deposit' ? 'withdraw' : 'deposit'] || '';
};

// ------------------------------------------------------------- SSE parsing

export type TMobilePaymentsStreamEvent = {
    data: string;
    event: string;
};

/**
 * Parses one SSE text buffer into complete events and returns the remainder —
 * shared by the monitor hook so reconnect handling never splits a record.
 */
export const parseMobilePaymentsSseBuffer = (
    buffer: string
): { events: TMobilePaymentsStreamEvent[]; rest: string } => {
    const normalized = buffer.replace(/\r\n/g, '\n');
    const parts = normalized.split('\n\n');
    const rest = parts.pop() || '';
    const events = parts
        .map(raw => {
            let event = 'message';
            const dataLines: string[] = [];
            raw.split('\n').forEach(line => {
                if (line.startsWith('event:')) event = line.slice(6).trim();
                else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
            });
            return { event, data: dataLines.join('\n') };
        })
        .filter(item => item.event || item.data);
    return { events, rest };
};

// ------------------------------------------------------------------ helpers

export const getMobilePaymentsTransactionAmountLabel = (transaction?: TMobilePaymentsTransaction | null) => {
    const amounts = transaction?.amounts;
    if (!amounts) return '';
    const type = getMobilePaymentsTransactionType(transaction);
    if (type === 'WITHDRAWAL') {
        const usd = amounts.inputUsd ?? amounts.derivUsd;
        const local = amounts.outputLocal;
        const currency = amounts.currency || amounts.quoteCurrency || '';
        if (usd !== undefined && local !== undefined) return `${usd} USD → ${local} ${currency}`.trim();
        if (usd !== undefined) return `${usd} USD`;
        if (local !== undefined) return `${local} ${currency}`.trim();
        return '';
    }
    const local = amounts.inputLocal ?? amounts.inputKes;
    const currency = amounts.currency || amounts.quoteCurrency || '';
    return local !== undefined ? `${local} ${currency}`.trim() : '';
};

export const getMobilePaymentsEstimatedUsd = (localAmount: string, rates?: TMobilePaymentsRates | null) => {
    const rate = Number(rates?.depositRate ?? 0);
    if (!rate || !isWholeAmount(localAmount)) return '';
    return (Number(localAmount.trim()) / rate).toFixed(2);
};

export const getMobilePaymentsEstimatedLocal = (usdAmount: string, rates?: TMobilePaymentsRates | null) => {
    const rate = Number(rates?.withdrawRate ?? 0);
    if (!rate || !isUsdAmount(usdAmount)) return '';
    return `${Math.floor(Number(usdAmount.trim()) * rate)} ${rates?.currency || ''}`.trim();
};

export const resolveDcashToken = (account?: TPaymentAccount | null) => account?.token || '';
