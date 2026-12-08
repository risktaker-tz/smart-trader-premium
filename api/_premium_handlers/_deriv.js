/**
 * Server-side Deriv broker adapter for Smart Traders Premium.
 *
 * Flow (proven pattern from the source app): REST one-time OTP endpoint issues
 * an account-authenticated WebSocket URL; requests sent on that socket act for
 * the authorized account. Every call is short-lived — sockets are opened per
 * operation batch and closed after, so no long-lived outbound connections.
 */
const { GOLD_SYMBOL, GOLD_MIN_SECONDS } = require('../../src/lib/range-trader/gold-rise-fall');
const DERIV_REST_BASE_URL = process.env.DERIV_REST_BASE_URL || 'https://api.derivws.com';
const DERIV_APP_ID = process.env.APP_ID || '3558zVCzEQFe4ptsXiUHR';

const DEFAULT_RETRY_SECONDS = 60;

const brokerThrottle = seconds => ({
    brokerRateLimited: true,
    retryAfterSeconds: seconds,
    retryAtMs: Date.now() + Math.max(1, seconds ?? DEFAULT_RETRY_SECONDS) * 1000,
    statusCode: 429,
});

const retryAfterSeconds = response => {
    const value = response.headers.get('retry-after')?.trim();
    if (!value) return null;
    if (/^\d+$/.test(value)) {
        const seconds = Number(value);
        return Number.isSafeInteger(seconds) && seconds < 2147483647 ? seconds : null;
    }
    const date = Date.parse(value);
    return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : null;
};

const openNodeDerivSocket = websocketUrl =>
    new Promise((resolve, reject) => {
        const socket = new globalThis.WebSocket(websocketUrl);
        const timer = setTimeout(() => {
            socket.close();
            reject(new Error('Deriv connection timed out'));
        }, 10000);
        socket.addEventListener('open', () => {
            clearTimeout(timer);
            resolve(socket);
        });
        socket.addEventListener('error', () => {
            clearTimeout(timer);
            reject(new Error('Deriv connection failed'));
        });
    });

const openDerivSocket = async websocketUrl => {
    if (typeof globalThis.WebSocketPair !== 'function') return openNodeDerivSocket(websocketUrl);

    const upgradeUrl = new URL(websocketUrl);
    upgradeUrl.protocol = 'https:';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let response;
    try {
        response = await fetch(upgradeUrl.href, {
            headers: { Upgrade: 'websocket' },
            redirect: 'manual',
            signal: controller.signal,
        });
    } catch (cause) {
        // Report only the failure class. The upstream message may contain the OTP URL.
        const message = String(cause?.message || '');
        const failure = controller.signal.aborted ? 'timed out'
            : /dns|resolve/i.test(message) ? 'failed to resolve the broker host'
            : /certificate|tls/i.test(message) ? 'failed TLS negotiation'
            : /websocket|upgrade/i.test(message) ? 'failed during the HTTP upgrade'
            : 'failed before receiving an HTTP response';
        throw Object.assign(new Error(`Deriv WebSocket handshake ${failure}`), { statusCode: 502 });
    } finally {
        clearTimeout(timeout);
    }
    if (response.status !== 101 || !response.webSocket) {
        const throttled = response.status === 429;
        const retrySeconds = throttled ? retryAfterSeconds(response) : null;
        let retryMessage = '';
        if (throttled) {
            const ray = response.headers.get('cf-ray')?.trim();
            // Only allowlisted header formats are logged. The URL contains a single-use credential.
            console.warn('Deriv WebSocket upgrade rate limited', {
                retryAfterSeconds: retrySeconds,
                upstreamRequestId: /^[a-f0-9]{16,32}-[a-z]{3}$/i.test(ray || '') ? ray : null,
            });
            retryMessage = retrySeconds === null ? '' : `. Retry after ${retrySeconds} seconds.`;
        }
        await response.body?.cancel().catch(() => {});
        throw Object.assign(
            new Error(`Deriv WebSocket handshake rejected (HTTP ${response.status})${retryMessage}`),
            { statusCode: 502, brokerStage: 'deriv_websocket', ...(throttled ? brokerThrottle(retrySeconds) : {}) },
        );
    }
    response.webSocket.accept();
    return response.webSocket;
};

const getAuthenticatedWebSocketUrl = async ({ token, loginid, otpTimeoutMs }) => {
    const response = await fetch(
        `${DERIV_REST_BASE_URL}/trading/v1/options/accounts/${encodeURIComponent(loginid)}/otp`,
        {
            method: 'POST',
            ...(otpTimeoutMs ? { signal: AbortSignal.timeout(otpTimeoutMs) } : {}),
            headers: {
                Authorization: `Bearer ${token}`,
                'Deriv-App-ID': DERIV_APP_ID,
                'Content-Type': 'application/json',
            },
        }
    );
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        const upstreamError = Array.isArray(payload?.errors) ? payload.errors[0] : payload?.error;
        const error = new Error(upstreamError?.message || 'Deriv WebSocket authorization failed.');
        error.code = upstreamError?.code || 'WebSocketOtpFailed';
        error.brokerStage = 'deriv_otp';
        error.statusCode = response.status === 401 || response.status === 403 ? 401 : 502;
        if (response.status === 429) Object.assign(error, brokerThrottle(retryAfterSeconds(response)));
        throw error;
    }
    const websocketUrl = String(payload?.data?.url || payload?.url || '').trim();
    try {
        const parsed = new URL(websocketUrl);
        if (parsed.protocol !== 'wss:') throw new Error('bad protocol');
    } catch {
        const error = new Error('Deriv did not return an authenticated WebSocket URL.');
        error.code = 'WebSocketOtpMissing';
        error.statusCode = 502;
        throw error;
    }
    return websocketUrl;
};

const connectAuthenticatedSocket = async creds =>
    openDerivSocket(await getAuthenticatedWebSocketUrl(creds));

const withSocket = async (creds, fn, existingSocket) => {
    if (existingSocket) return fn(await existingSocket);
    const socket = await connectAuthenticatedSocket(creds);
    try {
        return await fn(socket);
    } finally {
        try { socket.close(); } catch { /* already closed */ }
    }
};

const sendDeriv = (socket, payload, timeoutMs = 12000) =>
    new Promise((resolve, reject) => {
        const reqId = Math.floor(Math.random() * 1e9);
        const cleanup = () => {
            clearTimeout(timer);
            socket.removeEventListener('message', handleMessage);
            socket.removeEventListener('close', handleDisconnect);
            socket.removeEventListener('error', handleDisconnect);
        };
        const handleDisconnect = () => {
            cleanup();
            reject(Object.assign(new Error('Deriv socket disconnected before responding.'), { brokerStage: 'deriv_websocket' }));
        };
        const timer = setTimeout(() => {
            cleanup();
            const error = new Error('Deriv request timed out');
            error.timeout = true;
            reject(error);
        }, timeoutMs);
        const handleMessage = event => {
            let response;
            try { response = JSON.parse(event.data); } catch { return; }
            if (response.req_id !== reqId) return;
            cleanup();
            if (response.error) {
                const error = new Error(response.error.message || 'Deriv request failed');
                error.derivCode = response.error.code;
                const field = response.error.details?.field;
                if (['duration', 'duration_unit', 'date_expiry', 'expiry_time'].includes(field)) error.derivField = field;
                if (/^(RateLimit(?:Exceeded)?|TooManyRequests)$/i.test(error.derivCode || '')) {
                    const seconds = Number(response.error.details?.retry_after);
                    Object.assign(error, brokerThrottle(Number.isSafeInteger(seconds) && seconds >= 1 ? seconds : null));
                }
                reject(error);
                return;
            }
            resolve(response);
        };
        socket.addEventListener('message', handleMessage);
        socket.addEventListener('close', handleDisconnect);
        socket.addEventListener('error', handleDisconnect);
        try {
            socket.send(JSON.stringify({ ...payload, req_id: reqId }));
        } catch {
            handleDisconnect();
        }
    });

const toNumber = v => {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

// ---------------------------------------------------------------------
// Public adapter operations (each opens one short-lived socket)
// ---------------------------------------------------------------------

const getContractStatus = async (creds, contractId, socketPromise) =>
    withSocket(creds, async socket => {
        const response = await sendDeriv(socket, { proposal_open_contract: 1, contract_id: Number(contractId) });
        const c = response.proposal_open_contract || {};
        return {
            contract_id: c.contract_id,
            status: c.status,
            is_sold: c.is_sold === 1 || c.is_sold === true,
            is_expired: c.is_expired === 1 || c.is_expired === true,
            is_settled: (c.is_settled === 1 || c.is_settled === true) || c.status === 'sold' || c.status === 'won' || c.status === 'lost',
            profit: toNumber(c.profit),
            payout: toNumber(c.payout),
            stake: toNumber(c.buy_price) ?? toNumber(c.stake_value),
            bid_price: toNumber(c.bid_price),
            sell_price: toNumber(c.sell_price),
            sell_time: c.sell_time == null ? null : Number(c.sell_time) * 1000,
            purchase_time: c.purchase_time ? Number(c.purchase_time) * 1000 : null,
            expiry_time: (c.date_expiry ?? c.expiry_time) == null ? null : Number(c.date_expiry ?? c.expiry_time) * 1000,
            date_start: c.date_start,
            longcode: c.longcode,
            is_valid_to_sell: c.is_valid_to_sell === 1 || c.is_valid_to_sell === true,
            current_spot: toNumber(c.current_spot),
            tick_count: c.tick_count,
            underlying: c.underlying_symbol ?? c.underlying,
            contract_type: c.contract_type,
            currency: c.currency,
        };
    }, socketPromise);

async function getBalance(creds, socketPromise) {
    return withSocket(creds, async socket => {
        const response = await sendDeriv(socket, { balance: 1 });
        const balance = toNumber(response.balance?.balance);
        if (balance == null || balance < 0) throw new Error('Deriv did not confirm an account balance.');
        return balance;
    }, socketPromise);
}

const getProposal = async (creds, input, socketPromise) =>
    withSocket(creds, async socket => {
        const forceSyncPeriod = input.force_sync_period_seconds;
        const gold = input.gold_rise_fall === true && input.symbol === GOLD_SYMBOL;
        const exactForceSync = input.force_sync_exact === true;
        const minForceSync = exactForceSync ? 1 : gold ? GOLD_MIN_SECONDS : 1800;
        let expiry = input.date_expiry;
        let syncSecondsRemaining;
        if (forceSyncPeriod != null) {
            if (!Number.isSafeInteger(forceSyncPeriod) || forceSyncPeriod < minForceSync ||
                !['CALL', 'PUT'].includes(input.contract_type) ||
                expiry != null || input.duration != null || input.duration_unit != null) {
                throw new Error(gold ? 'Gold Force Sync requires at least 5 minutes and no other expiry fields.' :
                    'Force Sync requires a Rise/Fall timeframe of at least 30 minutes and no other expiry fields.');
            }

            const { time } = await sendDeriv(socket, { time: 1 });
            if (!Number.isSafeInteger(time) || time < 1) {
                throw new Error('Deriv did not provide a valid server time for Force Sync.');
            }
            // At an exact boundary, a complete interval remains.
            const anchor = Number.isSafeInteger(input.force_sync_start_ms)
                ? Math.floor(input.force_sync_start_ms / 1000) : time;
            expiry = anchor - (anchor % forceSyncPeriod) + forceSyncPeriod;
            syncSecondsRemaining = expiry - time;
            if (!exactForceSync && gold && syncSecondsRemaining < Math.max(GOLD_MIN_SECONDS, input.gold_min_seconds ?? GOLD_MIN_SECONDS)) {
                throw Object.assign(new Error('Too little time remains in the Gold window for the configured minimum.'), {
                    derivCode: 'ForceSyncExpiryPassed', syncWindowTooShort: true,
                });
            }
            if (syncSecondsRemaining <= (exactForceSync ? 3 : 0)) {
                throw Object.assign(new Error('The requested Force Sync expiry has already passed.'), {
                    derivCode: 'ForceSyncExpiryPassed',
                });
            }
        }

        const hasFixedExpiry = expiry != null;
        if (hasFixedExpiry &&
            (!Number.isSafeInteger(expiry) || expiry < 1 ||
             expiry > 9999999999 || input.duration != null || input.duration_unit != null)) {
            throw new Error('A fixed expiry requires an epoch timestamp in seconds and no duration fields.');
        }
        const payload = {
            proposal: 1,
            amount: input.amount,
            basis: input.basis || 'payout',
            contract_type: input.contract_type,
            currency: input.currency,
            ...(hasFixedExpiry
                ? { date_expiry: expiry }
                : { duration: input.duration, duration_unit: input.duration_unit }),
            underlying_symbol: input.symbol,
        };
        if (input.barrier != null && input.barrier !== '') payload.barrier = String(input.barrier);
        if (input.barrier2 != null && input.barrier2 !== '') payload.barrier2 = String(input.barrier2);
        if (input.prediction != null) payload.barrier = String(input.prediction);
        let actualExpiry = expiry;
        const response = await sendDeriv(socket, payload).catch(error => {
            if (forceSyncPeriod != null && error.derivCode === 'ContractBuyValidationError' &&
                error.derivField === 'duration' && syncSecondsRemaining <= 60) {
                error.syncWindowTooShort = true;
            }
            if (exactForceSync && input.force_sync_daily === true && syncSecondsRemaining > 4 &&
                !error.brokerRateLimited && error.derivCode === 'ContractBuyValidationError' &&
                ['date_expiry', 'expiry_time'].includes(error.derivField)) {
                // Deriv can represent the close of a daily candle as 23:59:59 UTC.
                actualExpiry = expiry - 1;
                return sendDeriv(socket, { ...payload, date_expiry: actualExpiry });
            }
            throw error;
        });
        const p = response.proposal || {};
        const expiryTime = p.date_expiry == null ? null : Number(p.date_expiry) * 1000;
        if (hasFixedExpiry && (exactForceSync || expiryTime !== null) && expiryTime !== actualExpiry * 1000) {
            throw Object.assign(new Error('Deriv did not confirm the requested expiry.'), { proposalExpiryMismatch: true });
        }
        return {
            id: p.id,
            ask_price: toNumber(p.ask_price),
            payout: toNumber(p.payout),
            spot: toNumber(p.spot),
            longcode: p.longcode,
            display_value: toNumber(p.display_value),
            expiry_time: expiryTime,
            ...(forceSyncPeriod != null ? { target_expiry_time: expiry * 1000 } : {}),
        };
    }, socketPromise);

const buyContract = async (creds, input, socketPromise) =>
    withSocket(creds, async socket => {
        // Reauthorize with the socket already open so OTP/handshake latency cannot
        // carry an old permission through to a new purchase. Nothing is sent if
        // the deadline or decision is missing, invalid, unavailable, or expired.
        let authorization;
        try {
            authorization = await input.authorize?.();
        } catch {
            authorization = { reason: 'unavailable' };
        }
        const deadline = authorization?.expiresAt;
        if (!Number.isFinite(deadline) || deadline <= Date.now()) {
            throw Object.assign(new Error('Premium purchase authorization ended before submission.'), {
                purchaseAuthorization: authorization?.reason ?? (Number.isFinite(deadline) ? 'expired' : 'unavailable'),
            });
        }
        // No await between the deadline check and the socket send. The caller
        // recorded the intent; if the response is lost it must reconcile, not retry.
        const response = await sendDeriv(socket, { buy: input.proposal_id, price: input.max_price }, 15000);
        const b = response.buy || {};
        return {
            contract_id: b.contract_id,
            buy_price: toNumber(b.buy_price),
            payout: toNumber(b.payout),
            purchase_time: b.purchase_time ? Number(b.purchase_time) * 1000 : null,
            start_time: b.start_time ? Number(b.start_time) * 1000 : null,
            expiry_time: b.date_expiry ? Number(b.date_expiry) * 1000 : null,
            longcode: b.longcode,
            balance_after: toNumber(b.balance_after),
            transaction_id: b.transaction_id,
        };
    }, socketPromise);

const quoteEarlySale = async (creds, contractId, { useOpenBid = false } = {}) => {
    const status = await getContractStatus(creds, contractId);
    if (!status.is_valid_to_sell || status.is_sold || status.is_settled) return null;
    // The open bid is the resale offer. Deriv reports sell_price after execution.
    const price = useOpenBid ? status.bid_price : status.sell_price;
    if (useOpenBid && (price == null || price < 0)) return null;
    return {
        contract_id: contractId,
        sell_price: price,
        indicative: status.profit,
        is_valid_to_sell: true,
    };
};

const sellContract = async (creds, { contract_id, price }, socketPromise) =>
    withSocket(creds, async socket => {
        const payload = { sell: Number(contract_id), price: price ?? 0 };
        const response = await sendDeriv(socket, payload, 15000);
        const s = response.sell || {};
        return {
            contract_id: s.contract_id,
            sold_for: toNumber(s.sold_for),
            transaction_id: s.transaction_id,
            balance_after: toNumber(s.balance_after),
        };
    }, socketPromise);

// Statement/portfolio-based reconciliation for unknown purchase outcomes.
const listRecentOpenContracts = async (creds, socketPromise) =>
    withSocket(creds, async socket => {
        const response = await sendDeriv(socket, { portfolio: 1 });
        const contracts = response.portfolio?.contracts || [];
        return contracts.map(c => ({
            contract_id: c.contract_id,
            symbol: c.underlying_symbol ?? c.symbol,
            contract_type: c.contract_type,
            stake: toNumber(c.buy_price),
            payout: toNumber(c.payout),
            purchase_time: c.purchase_time ? Number(c.purchase_time) * 1000 : null,
            expiry_time: c.date_expiry ? Number(c.date_expiry) * 1000 : null,
            longcode: c.longcode,
        }));
    }, socketPromise);

// Settled-contract history for unknown-buy reconciliation: an empty open
// portfolio is insufficient evidence because the buy may have already
// executed and settled before the acknowledgment was lost. Bounded window
// (the broker's profit_table limit), most recent first.
const listRecentSettledContracts = async (creds, socketPromise) =>
    withSocket(creds, async socket => {
        const response = await sendDeriv(socket, { profit_table: 1, limit: 50, sort: 'purchase_time', desc: 1 });
        const items = response.profit_table?.transactions || [];
        return items.map(t => ({
            contract_id: t.contract_id,
            transaction_id: t.transaction_id,
            symbol: t.symbol,
            contract_type: t.contract_type,
            stake: toNumber(t.buy_price),
            payout: toNumber(t.payout),
            profit: toNumber(t.profit),
            sell_price: toNumber(t.sell_price),
            purchase_time: t.purchase_time ? Number(t.purchase_time) * 1000 : null,
            expiry_time: t.expiry_time ? Number(t.expiry_time) * 1000 : null,
            longcode: t.longcode,
        }));
    }, socketPromise);

// An expired contract can disappear from the open-contract endpoint before
// the account history is visible. Match the exact contract in that history.
const getSettledContract = async (creds, contractId, { purchaseTime, expiryTime }, socketPromise) =>
    withSocket(creds, async socket => {
        const limit = 100;
        const dateFrom = Number.isFinite(purchaseTime) ? String(Math.max(0, Math.floor(purchaseTime / 1000) - 1)) : null;
        for (let offset = 0; ; offset += limit) {
            const response = await sendDeriv(socket, {
                profit_table: 1, limit, offset, sort: 'DESC',
                ...(dateFrom ? { date_from: dateFrom } : {}),
            });
            const transactions = response.profit_table?.transactions;
            if (!Array.isArray(transactions)) throw new Error('Deriv settlement history is unavailable.');
            const transaction = transactions.find(row => String(row.contract_id) === String(contractId));
            if (transaction) {
                const stake = toNumber(transaction.buy_price);
                const proceeds = toNumber(transaction.sell_price);
                const sellTime = toNumber(transaction.sell_time);
                const profit = stake == null || proceeds == null ? null : proceeds - stake;
                if (profit == null || !Number.isFinite(profit) || stake < 0 || proceeds < 0) return null;
                const sellTimeMs = sellTime == null ? null : sellTime * 1000;
                return {
                    contract_id: transaction.contract_id,
                    status: sellTimeMs != null && Number.isFinite(expiryTime) && sellTimeMs < expiryTime ? 'sold'
                        : profit > 0 ? 'won' : 'lost',
                    is_settled: true,
                    profit,
                    payout: proceeds,
                    sell_price: proceeds,
                    sell_time: sellTimeMs,
                    expiry_time: Number.isFinite(expiryTime) ? expiryTime : null,
                };
            }
            if (transactions.length < limit) return null;
        }
    }, socketPromise);

module.exports = {
    DERIV_APP_ID,
    getAuthenticatedWebSocketUrl,
    getBalance,
    openDerivSocket,
    sendDeriv,
    withSocket,
    connectAuthenticatedSocket,
    getContractStatus,
    getSettledContract,
    getProposal,
    buyContract,
    quoteEarlySale,
    sellContract,
    listRecentOpenContracts,
    listRecentSettledContracts,
};

