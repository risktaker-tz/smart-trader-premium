/**
 * Server-side Deriv broker adapter for Smart Traders Premium.
 *
 * Flow (proven pattern from the source app): REST one-time OTP endpoint issues
 * an account-authenticated WebSocket URL; requests sent on that socket act for
 * the authorized account. Every call is short-lived — sockets are opened per
 * operation batch and closed after, so no long-lived outbound connections.
 */
const DERIV_REST_BASE_URL = process.env.DERIV_REST_BASE_URL || 'https://api.derivws.com';
const DERIV_APP_ID = process.env.APP_ID || '3558zVCzEQFe4ptsXiUHR';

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

const checkOptionsAccount = async ({ token, loginid, is_virtual }) => {
    const response = await fetch(`${DERIV_REST_BASE_URL}/trading/v1/options/accounts`, {
        headers: { Authorization: `Bearer ${token}`, 'Deriv-App-ID': DERIV_APP_ID },
    });
    if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw Object.assign(new Error('Deriv account verification could not complete.'), {
            brokerStage: 'deriv_accounts',
            statusCode: [401, 403].includes(response.status) ? 401 : response.status === 429 ? 429 : 502,
            brokerRateLimited: response.status === 429,
            retryAfterSeconds: retryAfterSeconds(response),
        });
    }
    const payload = await response.json();
    const accounts = Array.isArray(payload.data) ? payload.data : payload.data?.accounts ?? payload.accounts;
    const account = Array.isArray(accounts) && accounts.find(item =>
        (item.loginid || item.login_id || item.account_id || item.id) === loginid
    );
    const demo = account && (String(account.is_virtual) === '1' || account.is_virtual === true ||
        ['demo', 'virtual'].includes(String(account.account_type || account.type || account.group).toLowerCase()));
    if (!account || demo !== is_virtual) {
        throw Object.assign(new Error('Deriv did not authorize the selected account.'), { statusCode: 401, brokerStage: 'account_binding' });
    }
    return { currency: account.currency || account.currency_code };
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
        let retryMessage = '';
        if (response.status === 429) {
            const ray = response.headers.get('cf-ray')?.trim();
            const retrySeconds = retryAfterSeconds(response);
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
            { statusCode: response.status === 429 ? 429 : 502, brokerRateLimited: response.status === 429, brokerStage: 'deriv_websocket', retryAfterSeconds: retryAfterSeconds(response) },
        );
    }
    response.webSocket.accept();
    return response.webSocket;
};

const getAuthenticatedWebSocketUrl = async ({ token, loginid }) => {
    const response = await fetch(
        `${DERIV_REST_BASE_URL}/trading/v1/options/accounts/${encodeURIComponent(loginid)}/otp`,
        {
            method: 'POST',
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
        error.brokerRateLimited = response.status === 429;
        error.retryAfterSeconds = retryAfterSeconds(response);
        error.statusCode = response.status === 401 || response.status === 403 ? 401
            : response.status === 429 ? 429 : 502;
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
        const timer = setTimeout(() => {
            socket.removeEventListener('message', handleMessage);
            const error = new Error('Deriv request timed out');
            error.timeout = true;
            reject(error);
        }, timeoutMs);
        const handleMessage = event => {
            let response;
            try { response = JSON.parse(event.data); } catch { return; }
            if (response.req_id !== reqId) return;
            clearTimeout(timer);
            socket.removeEventListener('message', handleMessage);
            if (response.error) {
                const error = new Error(response.error.message || 'Deriv request failed');
                error.derivCode = response.error.code;
                reject(error);
                return;
            }
            resolve(response);
        };
        socket.addEventListener('message', handleMessage);
        socket.send(JSON.stringify({ ...payload, req_id: reqId }));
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
            sell_price: toNumber(c.sell_price),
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

const getProposal = async (creds, input, socketPromise) =>
    withSocket(creds, async socket => {
        const payload = {
            proposal: 1,
            amount: input.amount,
            basis: input.basis || 'payout',
            contract_type: input.contract_type,
            currency: input.currency,
            duration: input.duration,
            duration_unit: input.duration_unit,
            underlying_symbol: input.symbol,
        };
        if (input.barrier != null && input.barrier !== '') payload.barrier = String(input.barrier);
        if (input.barrier2 != null && input.barrier2 !== '') payload.barrier2 = String(input.barrier2);
        if (input.prediction != null) payload.barrier = String(input.prediction);
        const response = await sendDeriv(socket, payload);
        const p = response.proposal || {};
        return {
            id: p.id,
            ask_price: toNumber(p.ask_price),
            payout: toNumber(p.payout),
            spot: toNumber(p.spot),
            longcode: p.longcode,
            display_value: toNumber(p.display_value),
            expiry_time: p.date_expiry == null ? null : Number(p.date_expiry) * 1000,
        };
    }, socketPromise);

const buyContract = async (creds, input, socketPromise) =>
    withSocket(creds, async socket => {
        // Single controlled buy call. The intent is durably recorded BEFORE this
        // function runs; if the response is lost the caller must reconcile, not
        // blindly retry (no broker-side idempotency exists).
        const response = await sendDeriv(socket, { buy: input.proposal_id, price: input.max_price }, 15000);
        const b = response.buy || {};
        return {
            contract_id: b.contract_id,
            buy_price: toNumber(b.buy_price),
            payout: toNumber(b.payout),
            purchase_time: b.purchase_time ? Number(b.purchase_time) * 1000 : null,
            start_time: b.start_time ? Number(b.start_time) * 1000 : null,
            longcode: b.longcode,
            balance_after: toNumber(b.balance_after),
            transaction_id: b.transaction_id,
        };
    }, socketPromise);

const quoteEarlySale = async (creds, contractId) => {
    const status = await getContractStatus(creds, contractId);
    if (!status.is_valid_to_sell || status.is_sold || status.is_settled) return null;
    return {
        contract_id: contractId,
        sell_price: status.sell_price,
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

module.exports = {
    DERIV_APP_ID,
    checkOptionsAccount,
    getAuthenticatedWebSocketUrl,
    openDerivSocket,
    sendDeriv,
    withSocket,
    connectAuthenticatedSocket,
    getContractStatus,
    getProposal,
    buyContract,
    quoteEarlySale,
    sellContract,
    listRecentOpenContracts,
};
