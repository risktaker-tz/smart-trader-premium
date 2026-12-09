import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { DERIV_PUBLIC_WS_URL, DERIV_REST_BASE_URL, getDerivAppIds, getDerivWebSocketAppIds } from './deriv-api-config';
import { createCopyPurchaseRouter } from '@/services/copy-purchase-router';

const READY_STATE = {
    CONNECTING: 0,
    OPEN: 1,
    CLOSING: 2,
    CLOSED: 3,
};

const PREMIUM_BUY_DENIED = {
    code: 'PremiumPurchaseNotPermitted',
    message: 'New Premium trades are not permitted or trading permission could not be verified.',
};

const needsPremiumBuyCheck = request => {
    if (!request?.buy || typeof window === 'undefined') return false;
    const base = (process.env.PREMIUM_BASE_PATH || '/premium').replace(/\/$/, '');
    const path = window.location.pathname;
    return path === base || path.startsWith(`${base}/`);
};

const premiumBuyAllowed = async () => {
    try {
        const { fetchPremiumPurchasePermission } = await import('@/utils/premium/api');
        const result = await fetchPremiumPurchasePermission();
        return result.ok && result.data?.trading_enabled === true;
    } catch {
        return false;
    }
};

const TICKS_HISTORY_QUEUE_CONCURRENCY = 3;
const TICKS_HISTORY_QUEUE_INTERVAL_MS = 180;

const app_id_missing_error = {
    code: 'AppIdMissing',
    message: 'Deriv App ID is missing. Create a new App ID at developers.deriv.com and save it as config.app_id.',
};

const normalizeError = response => {
    const error = response?.error || response?.errors?.[0];

    if (!error) return null;

    return {
        code: error.code || error.error_code || 'DerivAPIError',
        message: error.message || error.detail || 'Deriv API request failed',
        status: error.status,
    };
};

const shouldFallbackDirectBuy = error => {
    const code = `${error?.code || ''}`.toLowerCase();
    const message = `${error?.message || ''}`.toLowerCase();

    return (
        ['unrecognizedrequest', 'unsupportedoperation', 'notsupported'].includes(code) ||
        (message.includes('not supported') && (message.includes('buy') || message.includes('parameter')))
    );
};

const notifyAcceptedCopyTrade = (request, response) => {
    const transaction_id = response?.buy?.transaction_id;
    if (!transaction_id || !request?.parameters || typeof window === 'undefined') return;

    import('@/services/copy-trading-service')
        .then(({ notifyCopyTradingPurchase }) => notifyCopyTradingPurchase(request.parameters, transaction_id))
        .catch(() => undefined);
};

const normalizeActiveSymbols = response => {
    if (!response?.active_symbols || !Array.isArray(response.active_symbols)) {
        return response;
    }

    return {
        ...response,
        active_symbols: response.active_symbols.map(symbol => ({
            ...symbol,
            symbol: symbol.symbol || symbol.underlying_symbol,
            symbol_type: symbol.symbol_type || symbol.underlying_symbol_type,
            display_name: symbol.display_name || symbol.underlying_symbol_name,
            pip: symbol.pip || symbol.pip_size,
        })),
    };
};

const normalizeBuyResponse = response => {
    const buy = response?.buy || response?.data?.buy || response?.data;

    if (!buy || typeof buy !== 'object') {
        return response;
    }

    const contract_id = buy.contract_id || buy.contractId || buy.id;
    const transaction_id =
        buy.transaction_id ||
        buy.transactionId ||
        buy.buy_transaction_id ||
        buy.transaction?.id ||
        buy.transaction?.transaction_id ||
        contract_id;

    return {
        ...response,
        buy: {
            ...buy,
            contract_id,
            transaction_id,
            buy_price: buy.buy_price ?? buy.price ?? buy.stake,
            longcode: buy.longcode || buy.description || '',
            payout: buy.payout ?? buy.payout_value,
        },
    };
};

const normalizeProposalResponse = response => {
    const raw_proposal =
        response?.proposal ||
        response?.data?.proposal ||
        (response?.data &&
        typeof response.data === 'object' &&
        (response.data.id || response.data.proposal_id) &&
        (response.data.ask_price !== undefined ||
            response.data.askPrice !== undefined ||
            response.data.payout !== undefined)
            ? response.data
            : null);

    if (!raw_proposal || typeof raw_proposal !== 'object') {
        return response;
    }

    const request = response?.echo_req || response?.meta?.request || response?.request || {};
    const passthrough = response?.passthrough || raw_proposal.passthrough || request?.passthrough;
    const proposal = {
        ...raw_proposal,
        id: raw_proposal.id || raw_proposal.proposal_id,
        ask_price: raw_proposal.ask_price ?? raw_proposal.askPrice ?? raw_proposal.price,
    };

    return {
        ...response,
        msg_type: response?.msg_type || 'proposal',
        proposal,
        passthrough,
    };
};

const normalizeHistoryResponse = response => {
    const raw_history =
        response?.history ||
        response?.data?.history ||
        (Array.isArray(response?.data?.prices) || Array.isArray(response?.data?.times) ? response.data : null);

    if (!raw_history || typeof raw_history !== 'object') {
        return response;
    }

    const prices = Array.isArray(raw_history.prices) ? raw_history.prices : [];
    const times = Array.isArray(raw_history.times) ? raw_history.times : [];

    return {
        ...response,
        msg_type: response?.msg_type || 'history',
        history: {
            ...raw_history,
            prices,
            times,
        },
    };
};

const normalizeOpenContractResponse = response => {
    const raw_contract =
        response?.proposal_open_contract ||
        response?.contract_update ||
        response?.data?.proposal_open_contract ||
        response?.data?.contract_update ||
        (response?.data &&
        typeof response.data === 'object' &&
        (response.data.contract_id || response.data.contractId || response.data.id) &&
        (response.data.status ||
            response.data.is_sold !== undefined ||
            response.data.sell_price !== undefined ||
            response.data.bid_price !== undefined)
            ? response.data
            : null);

    if (!raw_contract || typeof raw_contract !== 'object') {
        return response;
    }

    const contract_id = raw_contract.contract_id || raw_contract.contractId || raw_contract.id;
    const status =
        raw_contract.status || (raw_contract.is_sold ? 'sold' : raw_contract.is_expired ? 'expired' : 'open');
    const sell_price = raw_contract.sell_price ?? raw_contract.sellPrice ?? raw_contract.exit_price;
    const buy_price =
        raw_contract.buy_price ?? raw_contract.buyPrice ?? raw_contract.purchase_price ?? raw_contract.stake;
    const bid_price = raw_contract.bid_price ?? raw_contract.bidPrice ?? sell_price;

    const transaction_ids = {
        ...(raw_contract.transaction_ids || {}),
        buy:
            raw_contract.transaction_ids?.buy ||
            raw_contract.buy_transaction_id ||
            raw_contract.buyTransactionId ||
            raw_contract.transaction_id ||
            raw_contract.transactionId,
        sell: raw_contract.transaction_ids?.sell || raw_contract.sell_transaction_id || raw_contract.sellTransactionId,
    };

    const proposal_open_contract = {
        ...raw_contract,
        contract_id,
        status,
        buy_price,
        bid_price,
        sell_price,
        transaction_ids,
        is_sold: raw_contract.is_sold ?? status === 'sold',
        is_expired: raw_contract.is_expired ?? ['sold', 'expired'].includes(status),
        is_valid_to_sell: raw_contract.is_valid_to_sell ?? status === 'open',
    };

    return {
        ...response,
        msg_type: 'proposal_open_contract',
        proposal_open_contract,
    };
};

// ══════════════════════════════════════════════════════════════════════
// trading_times shape restoration (chart load fix)
//
// The V1 public endpoint omits `events` (and can omit `times` /
// `trading_days`) on symbols that have no special market events, while
// the V3 contract always carries them. The chart library's trading-times
// parser maps over `events` unconditionally, so a single omitted array
// throws "Cannot read properties of undefined (reading 'map')" and
// rejects the chart's boot promise — every SmartCharts instance then
// freezes on "Retrieving Trading Times..." and never retrieves any
// chart data for the rest of the session.
//
// This adapter restores the exact V3 response shape (empty arrays where
// V3 sends empty arrays) BEFORE the response reaches the library. It is
// a synchronous pass over the ~90 symbol entries that runs only on
// responses which actually contain `trading_times` — tick, quote,
// proposal and contract responses are returned untouched, so trading
// latency and behavior are unaffected.
// ══════════════════════════════════════════════════════════════════════
const DEFAULT_TRADING_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const normalizeTradingTimes = response => {
    const trading_times = response?.trading_times;

    if (!trading_times || !Array.isArray(trading_times.markets)) return response;

    for (const market of trading_times.markets) {
        if (!market) continue;
        if (!Array.isArray(market.submarkets)) {
            market.submarkets = [];
            continue;
        }
        for (const submarket of market.submarkets) {
            if (!submarket) continue;
            if (!Array.isArray(submarket.symbols)) {
                submarket.symbols = [];
                continue;
            }
            for (const symbol of submarket.symbols) {
                if (!symbol || typeof symbol !== 'object') continue;

                // The parser maps over events unconditionally — V3 sends [].
                if (!Array.isArray(symbol.events)) {
                    symbol.events = [];
                } else {
                    // Each event must carry string `dates` / `descrip`
                    // (the parser calls .includes() / .toLowerCase() on them).
                    symbol.events = symbol.events.filter(
                        event => event && typeof event === 'object' && typeof event.dates === 'string'
                    );
                    for (const event of symbol.events) {
                        if (typeof event.descrip !== 'string') event.descrip = '';
                    }
                }

                // Defensive: the parser destructures open/close arrays and
                // iterates trading_days — never let them be absent.
                if (!symbol.times || typeof symbol.times !== 'object') {
                    symbol.times = { open: ['00:00:00'], close: ['23:59:59'] };
                } else {
                    if (!Array.isArray(symbol.times.open)) symbol.times.open = ['00:00:00'];
                    if (!Array.isArray(symbol.times.close)) symbol.times.close = ['23:59:59'];
                }
                if (!Array.isArray(symbol.trading_days)) {
                    symbol.trading_days = [...DEFAULT_TRADING_DAYS];
                }
            }
        }
    }

    return response;
};

const normalizeCoreResponse = response => {
    if (!response || typeof response !== 'object') return response;
    return normalizeOpenContractResponse(
        normalizeBuyResponse(normalizeProposalResponse(normalizeHistoryResponse(normalizeActiveSymbols(response))))
    );
};

// normalizeResponse keeps its established name as THE single entry point so
// every consumer (send promises AND onMessage broadcasts) sees the restored
// trading-times shape. Responses without `trading_times` cost one property
// check and pass through unchanged.
const normalizeResponse = response => {
    if (!response || typeof response !== 'object') return response;
    if (!response.trading_times) return normalizeCoreResponse(response);
    return normalizeTradingTimes(normalizeCoreResponse(response));
};

const normalizeOptionsRequest = request => {
    if (!request || typeof request !== 'object') return request;

    const normalized_request = { ...request };

    delete normalized_request.loginid;
    delete normalized_request.login_id;

    if (normalized_request.proposal && normalized_request.symbol && !normalized_request.underlying_symbol) {
        normalized_request.underlying_symbol = normalized_request.symbol;
        delete normalized_request.symbol;
    }

    if (normalized_request.parameters?.symbol && !normalized_request.parameters?.underlying_symbol) {
        normalized_request.parameters = {
            ...normalized_request.parameters,
            underlying_symbol: normalized_request.parameters.symbol,
        };
        delete normalized_request.parameters.symbol;
    }

    return normalized_request;
};

const toLegacyOptionsRequest = request => {
    if (!request || typeof request !== 'object') return request;

    const legacy_request = { ...request };

    if (legacy_request.underlying_symbol && !legacy_request.symbol) {
        legacy_request.symbol = legacy_request.underlying_symbol;
        delete legacy_request.underlying_symbol;
    }

    if (legacy_request.parameters?.underlying_symbol && !legacy_request.parameters?.symbol) {
        legacy_request.parameters = {
            ...legacy_request.parameters,
            symbol: legacy_request.parameters.underlying_symbol,
        };
        delete legacy_request.parameters.underlying_symbol;
    }

    return legacy_request;
};

const toMessageEvent = data => ({ data: normalizeResponse(data) });

const getAccountsFromResponse = response => {
    const payload = response?.data || response;
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.accounts)) return payload.accounts;
    if (Array.isArray(payload?.account_list)) return payload.account_list;
    if (payload?.account) return [payload.account];
    return [];
};

const getAccountId = account => account?.account_id || account?.id || account?.loginid || account?.login_id;

const getAccountLoginId = account => account?.loginid || account?.login_id || account?.account_id || account?.id;

const getAccountCurrency = account => account?.currency || account?.currency_code || 'USD';

const isVirtualAccount = account => {
    const type = `${account?.account_type || account?.type || account?.group || ''}`.toLowerCase();
    return account?.is_virtual === 1 || account?.is_virtual === true || type.includes('demo');
};

const getTicksHistoryCacheKey = request => {
    const { adjust_start_time, count, end, granularity, growth_rate, start, style, subscribe, ticks_history } =
        request || {};

    return JSON.stringify({
        adjust_start_time,
        count,
        end,
        granularity,
        growth_rate,
        start,
        style,
        subscribe,
        ticks_history,
    });
};

const isCopyTradingRequest = request =>
    Boolean(
        request?.copy_start ||
            request?.copy_stop ||
            request?.copytrading_list ||
            request?.copytrading_statistics ||
            request?.api_token ||
            request?.set_settings
    );

class DerivV1CompatibilityClient {
    constructor({ token, accountId } = {}) {
        this.token = token || '';
        this.accountId = accountId || '';
        this.copyPurchaseRouter = createCopyPurchaseRouter(this.token, this.accountId);
        this.copyPurchaseRouterIdentity = { token: this.token, accountId: this.accountId };
        this.copyProposalParameters = new Map();
        this.copyProposalSubscriptions = new Map();
        this.nextReqId = 1;
        this.pendingRequests = new Map();
        this.legacySockets = new Map();
        this.legacyPendingRequests = new Map();
        this.legacyTickSubscriptions = new Map();
        this.ticksHistoryQueue = [];
        this.ticksHistoryQueueActiveCount = 0;
        this.ticksHistoryQueueLastStart = 0;
        this.ticksHistoryInFlight = new Map();
        this.messageListeners = new Set();
        this.connectionListeners = {
            open: new Set(),
            close: new Set(),
            error: new Set(),
            message: new Set(),
        };
        this.connection = this.createConnectionFacade();
        this.socket = null;
        this.openPromise = null;
        this.connect(DERIV_PUBLIC_WS_URL);
    }

    createConnectionFacade() {
        return {
            get readyState() {
                return this.owner?.socket?.readyState ?? READY_STATE.CLOSED;
            },
            addEventListener: (event, callback) => {
                if (this.connectionListeners[event]) {
                    this.connectionListeners[event].add(callback);
                }
            },
            removeEventListener: (event, callback) => {
                if (this.connectionListeners[event]) {
                    this.connectionListeners[event].delete(callback);
                }
            },
            owner: this,
        };
    }

    emitConnectionEvent(event, payload) {
        this.connectionListeners[event]?.forEach(callback => callback(payload));
    }

    emitMessage(data, request) {
        // A malformed or empty transport frame is not an application message.
        // Drop it once here so every existing subscriber keeps its established
        // contract and no single legacy listener can destabilize the socket.
        if (!data || typeof data !== 'object') return;
        this.rememberCopyProposal(data, data.echo_req);
        const message = toMessageEvent(data);
        if (request?.balance && !request.subscribe) message.accountBalanceRead = true;
        this.connectionListeners.message.forEach(callback => callback(message));
        this.messageListeners.forEach(callback => callback(message));
    }

    connect(url) {
        this.socket = new WebSocket(url);
        const current_socket = this.socket;
        this.connection.owner = this;

        this.openPromise = new Promise((resolve, reject) => {
            current_socket.addEventListener('open', event => {
                this.emitConnectionEvent('open', event);
                resolve(event);
            });
            current_socket.addEventListener('error', event => {
                this.emitConnectionEvent('error', event);
                reject(event);
            });
        });

        current_socket.addEventListener('close', event => {
            if (current_socket !== this.socket) {
                return;
            }

            this.rejectPendingRequests({
                code: 'SocketClosed',
                message: 'Deriv WebSocket connection was closed.',
            });
            this.emitConnectionEvent('close', event);
        });

        current_socket.addEventListener('message', event => {
            if (current_socket !== this.socket) return;
            let data;
            try {
                data = JSON.parse(event.data);
            } catch (error) {
                return;
            }

            const req_id = data?.req_id;
            const pending = req_id ? this.pendingRequests.get(req_id) : null;

            if (pending) {
                this.pendingRequests.delete(req_id);
                pending.resolve(normalizeResponse(data));
            }

            this.emitMessage(data, pending?.request);
        });
    }

    rejectPendingRequests(error) {
        this.pendingRequests.forEach(({ resolve }) => resolve({ error }));
        this.pendingRequests.clear();
    }

    async ensureOpen() {
        if (this.socket?.readyState === READY_STATE.OPEN) {
            return;
        }

        await this.openPromise;
    }

    async reconnect(url) {
        const old_socket = this.socket;
        if (old_socket && old_socket.readyState < READY_STATE.CLOSING) {
            old_socket.close();
        }
        this.connect(url);
        await this.ensureOpen();
    }

    // Trading Lab owns its direct trader buy and separate copier notification.
    // Do not route this quoted buy through copy status or shared REST execution.
    sendLabPurchase(request) {
        if (!this.isTradeSocket(this.accountId, this.token)) {
            return Promise.resolve({ error: { code: 'DerivReconnectRequired', message: 'Reconnect to Deriv on the selected account before buying.' } });
        }
        return this.sendRaw(normalizeOptionsRequest(request), this.tradeAuthorization.socket);
    }

    async ensureTradeAuthorization() {
        const accountId = this.accountId;
        const token = this.token;
        if (this.isTradeSocket(accountId, token)) return null;
        if (accountId && token) await this.authorize(token);
        if (this.accountId === accountId && this.token === token && this.isTradeSocket(accountId, token)) return null;
        return 'Reconnect to Deriv on the selected account before buying.';
    }

    isTradeSocket(accountId, token) {
        return Boolean(accountId && token && this.tradeAuthorization?.accountId === accountId &&
            this.tradeAuthorization?.token === token && this.tradeAuthorization?.socket === this.socket &&
            this.socket?.readyState === READY_STATE.OPEN);
    }

    send(request, beforeSubmit) {
        const normalized_request = normalizeOptionsRequest(request);
        if (normalized_request?.buy) this.refreshCopyPurchaseIdentity();

        if (normalized_request?.proposal) {
            return this.sendRaw(normalized_request).then(response => {
                this.rememberCopyProposal(response, normalized_request);
                return response;
            });
        }
        if (normalized_request?.buy && this.copyPurchaseRouter) {
            const parameters = normalized_request.parameters
                || this.copyProposalParameters?.get(String(normalized_request.buy));
            const check = needsPremiumBuyCheck(normalized_request) ? premiumBuyAllowed() : Promise.resolve(true);
            return check.then(allowed => {
                if (!allowed) throw Object.assign(new Error(PREMIUM_BUY_DENIED.message), {
                    error: PREMIUM_BUY_DENIED, msg_type: 'buy', echo_req: request,
                });
                beforeSubmit?.();
                return this.copyPurchaseRouter(parameters).catch(error => {
                    const message = error?.message || 'Shared purchase was not confirmed. Check Deriv history before restarting; no fallback buy was sent.';
                    throw Object.assign(new Error(message), { error: { code: 'SharedPurchaseUncertain', message },
                        msg_type: 'buy', echo_req: request });
                });
            }).then(shared => {
                if (shared) {
                    const receipt = { ...normalizeResponse(shared), echo_req: request };
                    // Match the existing WebSocket buy-message bridge without
                    // buying again. A UI listener cannot conceal an accepted buy.
                    try { this.emitMessage(receipt); } catch { /* Receipt remains authoritative. */ }
                    return receipt;
                }
                return normalized_request.buy === '1' && normalized_request.parameters
                    ? this.buyFromParameters(normalized_request, ...(beforeSubmit ? [beforeSubmit] : [])) : this.sendRaw(normalized_request);
            });
        }

        if (isCopyTradingRequest(normalized_request)) {
            return this.sendCopyTradingRequest(normalized_request);
        }

        if (normalized_request?.active_symbols) {
            return this.sendActiveSymbols(normalized_request);
        }

        if (normalized_request?.contracts_for) {
            return this.sendContractsFor(normalized_request);
        }

        if (normalized_request?.ticks_history) {
            return this.sendTicksHistory(normalized_request);
        }

        if (normalized_request?.buy === '1' && normalized_request?.parameters) {
            return this.buyFromParameters(normalized_request, ...(beforeSubmit ? [beforeSubmit] : []));
        }

        return this.sendRaw(normalized_request);
    }

    refreshCopyPurchaseIdentity() {
        const identity = this.copyPurchaseRouterIdentity;
        if (!identity || (identity.token === this.token && identity.accountId === this.accountId)) return;
        this.copyPurchaseRouter = createCopyPurchaseRouter(this.token, this.accountId);
        this.copyPurchaseRouterIdentity = { token: this.token, accountId: this.accountId };
        this.copyProposalParameters?.clear();
        this.copyProposalSubscriptions?.clear();
    }

    rememberCopyProposal(response, request) {
        if (!response?.proposal?.id) return;
        const subscriptionId = response.subscription?.id;
        const source = request?.proposal ? request : this.copyProposalSubscriptions?.get(subscriptionId);
        if (!source) return;
        const { proposal: _proposal, subscribe: _subscribe, req_id: _reqId, passthrough: _passthrough, ...parameters } = source;
        this.copyProposalParameters = this.copyProposalParameters || new Map();
        this.copyProposalSubscriptions = this.copyProposalSubscriptions || new Map();
        if (subscriptionId) this.copyProposalSubscriptions.set(subscriptionId, source);
        this.copyProposalParameters.set(String(response.proposal.id), parameters);
        if (this.copyProposalParameters.size > 512)
            this.copyProposalParameters.delete(this.copyProposalParameters.keys().next().value);
        if (this.copyProposalSubscriptions.size > 64)
            this.copyProposalSubscriptions.delete(this.copyProposalSubscriptions.keys().next().value);
    }

    async sendCopyTradingRequest(request) {
        const app_ids = getDerivWebSocketAppIds();

        for (const app_id of app_ids) {
            const response = await this.sendLegacyRequest(app_id, request, { authorize: true });
            if (response && !normalizeError(response)) {
                return normalizeResponse(response);
            }
        }

        const response = await this.sendRaw(request);
        const error = normalizeError(response);
        if (error) {
            return {
                error,
                msg_type: response?.msg_type || Object.keys(request || {})[0] || 'copy_trading',
                echo_req: response?.echo_req || request,
            };
        }

        return response;
    }

    async sendActiveSymbols(request) {
        const app_ids = getDerivWebSocketAppIds();
        let best_response = null;

        for (const app_id of app_ids) {
            const response = await this.sendLegacyRequest(app_id, {
                active_symbols: request.active_symbols || 'brief',
            });
            const current_count = response?.active_symbols?.length || 0;
            const best_count = best_response?.active_symbols?.length || 0;

            if (current_count > best_count) {
                best_response = response;
            }
        }

        if (best_response?.active_symbols?.length) {
            return normalizeResponse(best_response);
        }

        return this.sendRaw(request);
    }

    async sendContractsFor(request) {
        const app_ids = getDerivWebSocketAppIds();
        const legacy_request = toLegacyOptionsRequest(request);

        for (const app_id of app_ids) {
            const response = await this.sendLegacyRequest(app_id, legacy_request);
            if (response?.contracts_for?.available?.length) {
                return normalizeResponse(response);
            }
        }

        return this.sendRaw(request);
    }

    sendTicksHistory(request) {
        const cache_key = getTicksHistoryCacheKey(request);

        if (this.ticksHistoryInFlight.has(cache_key)) {
            return this.ticksHistoryInFlight.get(cache_key);
        }

        const promise = this.enqueueTicksHistoryRequest(request).finally(() => {
            this.ticksHistoryInFlight.delete(cache_key);
        });

        this.ticksHistoryInFlight.set(cache_key, promise);
        return promise;
    }

    enqueueTicksHistoryRequest(request) {
        return new Promise((resolve, reject) => {
            this.ticksHistoryQueue.push({ request, resolve, reject });
            this.processTicksHistoryQueue();
        });
    }

    processTicksHistoryQueue() {
        if (
            this.ticksHistoryQueueActiveCount >= TICKS_HISTORY_QUEUE_CONCURRENCY ||
            this.ticksHistoryQueue.length === 0
        ) {
            return;
        }

        const elapsed = Date.now() - this.ticksHistoryQueueLastStart;
        const wait_ms = Math.max(0, TICKS_HISTORY_QUEUE_INTERVAL_MS - elapsed);

        globalThis.setTimeout(() => {
            if (
                this.ticksHistoryQueueActiveCount >= TICKS_HISTORY_QUEUE_CONCURRENCY ||
                this.ticksHistoryQueue.length === 0
            ) {
                return;
            }

            const next = this.ticksHistoryQueue.shift();
            this.ticksHistoryQueueActiveCount += 1;
            this.ticksHistoryQueueLastStart = Date.now();

            this.executeTicksHistoryRequest(next.request)
                .then(next.resolve)
                .catch(next.reject)
                .finally(() => {
                    this.ticksHistoryQueueActiveCount = Math.max(0, this.ticksHistoryQueueActiveCount - 1);
                    this.processTicksHistoryQueue();
                });

            this.processTicksHistoryQueue();
        }, wait_ms);
    }

    async executeTicksHistoryRequest(request) {
        let legacy_response = null;
        try {
            legacy_response = await this.sendLegacyTicksHistory(request);
        } catch {
            legacy_response = null;
        }

        if (legacy_response?.history || legacy_response?.subscription || legacy_response?.tick) {
            return normalizeResponse(legacy_response);
        }

        const primary_response = await this.sendRaw(request);

        if (primary_response?.history || primary_response?.subscription || primary_response?.tick) {
            return normalizeResponse(primary_response);
        }

        const primary_error = normalizeError(primary_response);
        if (primary_error) {
            throw {
                error: primary_error,
                msg_type: 'ticks_history',
                echo_req: primary_response?.echo_req || request,
            };
        }

        return primary_response;
    }

    sendLegacyTicksHistory(request) {
        const app_ids = getDerivWebSocketAppIds();
        const legacy_request = toLegacyOptionsRequest(request);

        return app_ids.reduce(
            (promise, app_id) =>
                promise.then(response => {
                    if (response?.history || response?.subscription || response?.tick) return response;
                    return this.sendLegacySocketRequest(app_id, legacy_request);
                }),
            Promise.resolve(null)
        );
    }

    sendLegacyRequest(app_id, request, { authorize = false } = {}) {
        const dispatch = async socket => {
            if (needsPremiumBuyCheck(request) && !(await premiumBuyAllowed())) return false;
            if (socket.readyState !== READY_STATE.OPEN) return false;
            socket.send(JSON.stringify(toLegacyOptionsRequest(request)));
            return true;
        };
        return new Promise(resolve => {
            if (!app_id) {
                resolve(null);
                return;
            }

            const socket = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${app_id}`);
            const timeout = setTimeout(() => {
                try {
                    socket.close();
                } catch (error) {
                    // Ignore close errors during a defensive timeout.
                }
                resolve(null);
            }, 12000);

            let authorized = !authorize;

            socket.addEventListener('open', () => {
                if (authorize) {
                    socket.send(JSON.stringify({ authorize: this.token }));
                } else {
                    void dispatch(socket).then(sent => {
                        if (sent) return;
                        clearTimeout(timeout);
                        resolve({ error: PREMIUM_BUY_DENIED });
                        socket.close();
                    }).catch(() => { clearTimeout(timeout); resolve(null); socket.close(); });
                }
            });

            socket.addEventListener('message', event => {
                let response = null;
                try {
                    response = JSON.parse(event.data);
                } catch (error) {
                    clearTimeout(timeout);
                    resolve(null);
                    try {
                        socket.close();
                    } catch (close_error) {
                        // Ignore close errors after malformed messages.
                    }
                    return;
                }

                if (authorize && !authorized && response?.msg_type === 'authorize') {
                    authorized = true;
                    if (response?.error) {
                        clearTimeout(timeout);
                        resolve(response);
                        try {
                            socket.close();
                        } catch (close_error) {
                            // Ignore close errors after authorization failure.
                        }
                        return;
                    }
                    void dispatch(socket).then(sent => {
                        if (sent) return;
                        clearTimeout(timeout);
                        resolve({ error: PREMIUM_BUY_DENIED });
                        socket.close();
                    }).catch(() => { clearTimeout(timeout); resolve(null); socket.close(); });
                    return;
                }

                clearTimeout(timeout);
                resolve(response);
                try {
                    socket.close();
                } catch (error) {
                    // Ignore close errors after receiving the response.
                }
            });

            socket.addEventListener('error', () => {
                clearTimeout(timeout);
                resolve(null);
            });
        });
    }

    async sendRaw(request, expectedSocket) {
        await this.ensureOpen();
        if (needsPremiumBuyCheck(request)) {
            const socket = this.socket;
            const account = this.accountId;
            const token = this.token;
            if (!(await premiumBuyAllowed())) return { error: PREMIUM_BUY_DENIED };
            if (socket !== this.socket || account !== this.accountId || token !== this.token ||
                socket?.readyState !== READY_STATE.OPEN) {
                return { error: { code: 'DerivReconnectRequired', message: 'The Deriv account connection changed before the purchase.' } };
            }
        }
        if (expectedSocket && (expectedSocket !== this.socket || expectedSocket.readyState !== READY_STATE.OPEN)) {
            return { error: { code: 'DerivReconnectRequired', message: 'The Deriv account connection changed before the purchase.' } };
        }

        const req_id = request.req_id || this.nextReqId++;
        const request_with_id = { ...normalizeOptionsRequest(request), req_id };

        const response_promise = new Promise(resolve => {
            this.pendingRequests.set(req_id, { resolve, request: request_with_id });
        });

        this.socket.send(JSON.stringify(request_with_id));

        return response_promise;
    }

    getLegacySocket(app_id) {
        const existing = this.legacySockets.get(app_id);

        if (existing?.socket?.readyState === READY_STATE.OPEN) {
            return Promise.resolve(existing.socket);
        }

        if (existing?.openPromise && existing.socket?.readyState === READY_STATE.CONNECTING) {
            return existing.openPromise;
        }

        const socket = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${app_id}`);
        const openPromise = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                try {
                    socket.close();
                } catch (error) {
                    // Ignore defensive close errors.
                }
                reject(new Error('Legacy socket open timeout'));
            }, 3500);

            socket.addEventListener('open', () => {
                clearTimeout(timeout);
                resolve(socket);
            });
            socket.addEventListener('error', error => {
                clearTimeout(timeout);
                reject(error);
            });
        });

        this.legacySockets.set(app_id, { socket, openPromise });

        socket.addEventListener('message', event => {
            let response = null;
            try {
                response = JSON.parse(event.data);
            } catch (error) {
                return;
            }

            const req_id = response?.req_id;
            const pending = req_id ? this.legacyPendingRequests.get(req_id) : null;

            if (pending) {
                clearTimeout(pending.timeout);
                this.legacyPendingRequests.delete(req_id);
                pending.resolve(response);
                return;
            }

            this.emitMessage(response);
        });

        socket.addEventListener('close', () => {
            this.legacySockets.delete(app_id);
            this.legacyPendingRequests.forEach((pending, req_id) => {
                if (pending.socket === socket) {
                    clearTimeout(pending.timeout);
                    this.legacyPendingRequests.delete(req_id);
                    pending.resolve(null);
                }
            });
            this.legacyTickSubscriptions.forEach((legacy_socket, subscription_id) => {
                if (legacy_socket === socket) {
                    this.legacyTickSubscriptions.delete(subscription_id);
                }
            });
        });

        return openPromise;
    }

    async sendLegacySocketRequest(app_id, request) {
        if (!app_id) return null;

        try {
            const socket = await this.getLegacySocket(app_id);
            if (needsPremiumBuyCheck(request)) {
                if (!(await premiumBuyAllowed())) return null;
                if (socket?.readyState !== READY_STATE.OPEN) return null;
            }
            const req_id = request.req_id || this.nextReqId++;
            const request_with_id = { ...toLegacyOptionsRequest(request), req_id };

            const response_promise = new Promise(resolve => {
                const timeout = setTimeout(() => {
                    this.legacyPendingRequests.delete(req_id);
                    resolve(null);
                }, 8000);

                this.legacyPendingRequests.set(req_id, { resolve, request: request_with_id, socket, timeout });
            });

            socket.send(JSON.stringify(request_with_id));

            const response = await response_promise;
            const subscription_id = response?.subscription?.id || response?.tick?.id || response?.ohlc?.id;

            if (!response?.error && request_with_id.subscribe && subscription_id) {
                this.legacyTickSubscriptions.set(subscription_id, socket);
            }

            return response?.error ? null : response;
        } catch (error) {
            return null;
        }
    }

    makeRequestError(response, fallback_code, fallback_message, echo_req) {
        const error = normalizeError(response) || {
            code: fallback_code,
            message: fallback_message,
        };

        return {
            error,
            msg_type: response?.msg_type || echo_req?.proposal ? 'proposal' : 'buy',
            echo_req: response?.echo_req || echo_req,
        };
    }

    async buyFromParameters(request, beforeSubmit) {
        // The authenticated Options WebSocket accepts `buy: "1"` with contract
        // parameters directly. Use that single request first so a normal default
        // bot does not wait for an unnecessary proposal round trip.
        beforeSubmit?.();
        const direct_response = await this.sendRaw(request);
        const normalized_direct_response = normalizeResponse(direct_response);

        if (normalized_direct_response?.buy?.transaction_id) {
            const accepted_response = {
                ...normalized_direct_response,
                echo_req: request,
            };
            notifyAcceptedCopyTrade(request, accepted_response);
            return accepted_response;
        }

        const direct_error = normalizeError(direct_response);
        if (!direct_error) {
            throw this.makeRequestError(
                direct_response,
                'WrongResponse',
                'Deriv did not return a valid purchase transaction.',
                request
            );
        }

        if (!shouldFallbackDirectBuy(direct_error)) {
            throw this.makeRequestError(direct_response, direct_error.code, direct_error.message, request);
        }

        // Retain the proven proposal-ID flow as a compatibility fallback when a
        // server explicitly rejects parameter-based buying. An ambiguous response
        // never falls through here, which prevents an accidental duplicate buy.
        const proposal_request = {
            proposal: 1,
            ...(request.parameters || {}),
        };

        const proposal_response = await this.sendRaw(proposal_request);
        const proposal_error = normalizeError(proposal_response);
        if (proposal_error) {
            const legacy_response = await this.buyFromParametersLegacy(request, proposal_request, beforeSubmit);
            if (legacy_response && !normalizeError(legacy_response)) {
                notifyAcceptedCopyTrade(request, legacy_response);
                return legacy_response;
            }
            throw this.makeRequestError(
                proposal_response,
                'GetProposalFailure',
                'Proposal request failed.',
                proposal_request
            );
        }

        const proposal = proposal_response?.proposal || proposal_response?.data?.proposal || proposal_response?.data;
        const proposal_id = proposal?.id;
        if (!proposal_id) {
            throw this.makeRequestError(
                proposal_response,
                'GetProposalFailure',
                'Deriv did not return a proposal ID for this purchase request.',
                proposal_request
            );
        }

        const buy_request = {
            buy: proposal_id,
            price: request.price ?? proposal.ask_price ?? request.parameters?.amount,
        };

        if (request.subscribe) {
            buy_request.subscribe = request.subscribe;
        }

        beforeSubmit?.();
        const buy_response = await this.sendRaw(buy_request);
        const buy_error = normalizeError(buy_response);
        if (buy_error) {
            const legacy_response = await this.buyFromParametersLegacy(request, proposal_request, beforeSubmit);
            if (legacy_response && !normalizeError(legacy_response)) {
                notifyAcceptedCopyTrade(request, legacy_response);
                return legacy_response;
            }
            throw this.makeRequestError(buy_response, 'BuyContractFailure', 'Buy request failed.', buy_request);
        }

        const normalized_buy_response = normalizeResponse(buy_response);
        if (!normalized_buy_response?.buy?.transaction_id) {
            throw this.makeRequestError(
                buy_response,
                'WrongResponse',
                'Deriv did not return a valid purchase transaction.',
                buy_request
            );
        }

        const accepted_response = {
            ...normalized_buy_response,
            echo_req: request,
        };
        notifyAcceptedCopyTrade(request, accepted_response);
        return accepted_response;
    }

    async buyFromParametersLegacy(original_request, proposal_request, beforeSubmit) {
        if (!this.token) return null;

        const app_ids = getDerivWebSocketAppIds();

        for (const app_id of app_ids) {
            const proposal_response = await this.sendLegacyRequest(app_id, proposal_request, { authorize: true });
            const proposal_error = normalizeError(proposal_response);
            const proposal =
                proposal_response?.proposal || proposal_response?.data?.proposal || proposal_response?.data;
            const proposal_id = proposal?.id;

            if (proposal_error || !proposal_id) {
                continue;
            }

            const buy_request = {
                buy: proposal_id,
                price: original_request.price ?? proposal.ask_price ?? original_request.parameters?.amount,
            };

            if (original_request.subscribe) {
                buy_request.subscribe = original_request.subscribe;
            }

            beforeSubmit?.();
            const buy_response = await this.sendLegacyRequest(app_id, buy_request, { authorize: true });
            const normalized_buy_response = normalizeResponse(buy_response);

            if (!normalizeError(normalized_buy_response) && normalized_buy_response?.buy?.transaction_id) {
                return {
                    ...normalized_buy_response,
                    echo_req: original_request,
                };
            }
        }

        return null;
    }

    async authorize(token) {
        const requested_account_id = this.accountId || '';
        const requested_token = token || this.token || '';

        if (
            this.authorizationPromise &&
            this.authorizationPromiseAccountId === requested_account_id &&
            this.authorizationPromiseToken === requested_token
        ) {
            return this.authorizationPromise;
        }

        this.authorizationPromiseAccountId = requested_account_id;
        this.authorizationPromiseToken = requested_token;
        this.authorizationPromise = this.authorizeOnce(token).finally(() => {
            this.authorizationPromise = null;
            this.authorizationPromiseAccountId = '';
            this.authorizationPromiseToken = '';
        });

        return this.authorizationPromise;
    }

    async authorizeOnce(token) {
        this.token = token || this.token;
        this.refreshCopyPurchaseIdentity();

        if (!this.token) {
            return {
                authorize: null,
                error: {
                    code: 'TokenMissing',
                    message: 'Deriv authorization token is missing.',
                },
            };
        }

        const app_ids = getDerivAppIds();
        if (!app_ids.length) {
            return { authorize: null, error: app_id_missing_error };
        }

        let last_error = null;
        for (const app_id of app_ids) {
            const result = await this.authorizeWithAppId(app_id);
            if (!result.error) {
                this.authorizedAppId = app_id;
                return result;
            }
            last_error = result.error;
        }

        if (typeof localStorage !== 'undefined' && localStorage.getItem(premiumDerivKey('auth.api_mode')) === 'deriv_v1') {
            return { authorize: null, error: last_error };
        }

        const websocket_app_ids = getDerivWebSocketAppIds();
        for (const app_id of websocket_app_ids) {
            const result = await this.authorizeWithLegacyAppId(app_id);
            if (!result.error) {
                this.authorizedAppId = app_id;
                return result;
            }
            last_error = result.error;
        }

        return { authorize: null, error: last_error };
    }

    authorizeWithLegacyAppId(app_id) {
        return new Promise(resolve => {
            if (!app_id) {
                resolve({ authorize: null, error: app_id_missing_error });
                return;
            }

            const socket = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${app_id}`);
            const timeout = setTimeout(() => {
                try {
                    socket.close();
                } catch (error) {
                    // Ignore close errors during defensive timeout.
                }
                resolve({
                    authorize: null,
                    error: {
                        code: 'LegacyAuthorizeTimeout',
                        message: 'Legacy Deriv authorization timed out.',
                    },
                });
            }, 12000);

            socket.addEventListener('open', () => {
                socket.send(JSON.stringify({ authorize: this.token }));
            });

            socket.addEventListener('message', event => {
                let response = null;
                try {
                    response = JSON.parse(event.data);
                } catch (error) {
                    clearTimeout(timeout);
                    resolve({
                        authorize: null,
                        error: {
                            code: 'LegacyAuthorizeParseError',
                            message: 'Legacy Deriv authorization returned an invalid response.',
                        },
                    });
                    try {
                        socket.close();
                    } catch (close_error) {
                        // Ignore close errors after malformed messages.
                    }
                    return;
                }

                if (response?.msg_type !== 'authorize') return;

                clearTimeout(timeout);
                try {
                    socket.close();
                } catch (error) {
                    // Ignore close errors after receiving authorization response.
                }

                const error = normalizeError(response);
                if (error) {
                    resolve({ authorize: null, error });
                    return;
                }

                const authorize = response.authorize || {};
                const normalized_account_list = Array.isArray(authorize.account_list)
                    ? authorize.account_list.map(account => ({
                          ...account,
                          loginid: getAccountLoginId(account),
                          currency: getAccountCurrency(account),
                          is_virtual: isVirtualAccount(account) ? 1 : 0,
                      }))
                    : [];
                const active_account =
                    normalized_account_list.find(account => account.loginid === authorize.loginid) ||
                    normalized_account_list[0] ||
                    authorize;

                resolve({
                    authorize: {
                        ...authorize,
                        balance: authorize.balance,
                        currency: authorize.currency || getAccountCurrency(active_account),
                        is_virtual: authorize.is_virtual ?? (isVirtualAccount(active_account) ? 1 : 0),
                        loginid: authorize.loginid || getAccountLoginId(active_account),
                        account_list: normalized_account_list.length ? normalized_account_list : [active_account],
                    },
                    error: null,
                });
            });

            socket.addEventListener('error', () => {
                clearTimeout(timeout);
                resolve({
                    authorize: null,
                    error: {
                        code: 'LegacyAuthorizeNetworkError',
                        message: 'Legacy Deriv authorization could not connect.',
                    },
                });
            });
        });
    }

    async authorizeWithAppId(app_id) {
        const requestedAccount = this.accountId;
        const token = this.token;
        const account = await this.resolveAccount(app_id);
        if (account?.error) {
            return { authorize: null, error: account.error };
        }

        const account_id = getAccountId(account);
        const otp_response = await this.fetchJson(
            `${DERIV_REST_BASE_URL}/trading/v1/options/accounts/${account_id}/otp`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${this.token}`,
                    'Deriv-App-ID': app_id,
                    'Content-Type': 'application/json',
                },
            }
        );

        const otp_error = normalizeError(otp_response);
        const websocket_url = otp_response?.data?.url || otp_response?.url;

        if (otp_error || !websocket_url) {
            return {
                authorize: null,
                error: otp_error || {
                    code: 'WebSocketOtpMissing',
                    message: 'Deriv did not return an authenticated WebSocket URL.',
                },
            };
        }

        if (this.accountId !== requestedAccount || this.token !== token) {
            return { authorize: null, error: { code: 'DerivAccountChanged', message: 'The selected Deriv account changed.' } };
        }
        try {
            const opening = this.reconnect(websocket_url);
            const socket = this.socket;
            await opening;
            if (this.socket !== socket || this.accountId !== requestedAccount || this.token !== token) {
                return { authorize: null, error: { code: 'DerivAccountChanged', message: 'The selected Deriv account changed.' } };
            }
            this.tradeAuthorization = { socket, accountId: getAccountLoginId(account), token };
        } catch {
            return { authorize: null, error: { code: 'DerivSocketOpenFailed', message: 'Could not open the authenticated Deriv connection.' } };
        }

        // The v1 Options WebSocket returned by the OTP endpoint is already authenticated.
        // Sending the legacy `{ authorize: token }` message here can fail on the new API
        // and leave the OAuth callback stuck even though the PKCE login succeeded.
        const authorize = this.buildAuthorizeFromAccount(account);
        return { authorize, error: null };
    }

    async resolveAccount(app_id) {
        const accounts_response = await this.fetchJson(`${DERIV_REST_BASE_URL}/trading/v1/options/accounts`, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${this.token}`,
                'Deriv-App-ID': app_id,
                'Content-Type': 'application/json',
            },
        });

        const accounts_error = normalizeError(accounts_response);
        if (accounts_error) {
            return { error: accounts_error };
        }

        const accounts = getAccountsFromResponse(accounts_response);
        if (!accounts.length) {
            return {
                error: {
                    code: 'OptionsAccountMissing',
                    message: 'No Deriv Options account was returned for this token.',
                },
            };
        }

        const normalized_accounts = accounts.map(account => ({
            ...account,
            loginid: getAccountLoginId(account),
            currency: getAccountCurrency(account),
            is_virtual: isVirtualAccount(account) ? 1 : 0,
        }));

        const preferred = this.accountId
            ? normalized_accounts.find(account => getAccountLoginId(account) === this.accountId)
            : normalized_accounts[0];
        if (!preferred) {
            return { error: { code: 'DerivAccountMissing', message: 'The selected account is missing from this Deriv authorization.' } };
        }

        return {
            ...preferred,
            __account_list: normalized_accounts,
        };
    }

    buildAuthorizeFromAccount(account) {
        const account_id = getAccountLoginId(account);
        const normalized_account = {
            ...account,
            loginid: account_id,
            currency: getAccountCurrency(account),
            is_virtual: isVirtualAccount(account) ? 1 : 0,
        };
        const normalized_account_list = Array.isArray(account.__account_list)
            ? account.__account_list
            : [normalized_account];

        return {
            balance: account?.balance,
            country: account?.country,
            currency: getAccountCurrency(account),
            is_virtual: isVirtualAccount(account) ? 1 : 0,
            loginid: account_id,
            account_list: normalized_account_list,
        };
    }

    async fetchJson(url, options) {
        try {
            const response = await fetch(url, options);
            const data = await response.json().catch(() => ({}));

            if (!response.ok && !data.errors && !data.error) {
                return {
                    errors: [
                        {
                            status: response.status,
                            code: 'HttpError',
                            message: response.statusText || 'Deriv REST request failed',
                        },
                    ],
                };
            }

            return data;
        } catch (error) {
            return {
                errors: [
                    {
                        code: 'NetworkError',
                        message: error?.message || 'Deriv REST request failed',
                    },
                ],
            };
        }
    }

    onMessage() {
        return {
            subscribe: callback => {
                this.messageListeners.add(callback);
                return {
                    unsubscribe: () => {
                        this.messageListeners.delete(callback);
                    },
                };
            },
        };
    }

    forget(id) {
        const legacy_socket = this.legacyTickSubscriptions.get(id);
        if (legacy_socket) {
            this.legacyTickSubscriptions.delete(id);
            if (legacy_socket.readyState === READY_STATE.OPEN) {
                try {
                    legacy_socket.send(JSON.stringify({ forget: id }));
                } catch (error) {
                    // Ignore forget send errors; the stream is already removed locally.
                }
            }
            return Promise.resolve({ forget: id, msg_type: 'forget' });
        }

        return this.sendRaw({ forget: id });
    }

    forgetAll(type) {
        if (type === 'ticks' || type === 'tick') {
            const sockets = new Set(this.legacyTickSubscriptions.values());
            sockets.forEach(socket => {
                try {
                    if (socket.readyState === READY_STATE.OPEN) {
                        socket.send(JSON.stringify({ forget_all: 'ticks' }));
                    }
                } catch (error) {
                    // Ignore close errors during compatibility stream cleanup.
                }
            });
            this.legacyTickSubscriptions.clear();
        }

        return this.sendRaw({ forget_all: type });
    }

    disconnect() {
        this.legacyTickSubscriptions.forEach(socket => {
            try {
                socket.close();
            } catch (error) {
                // Ignore close errors during disconnect.
            }
        });
        this.legacyTickSubscriptions.clear();
        this.legacyPendingRequests.forEach(({ timeout, resolve }) => {
            clearTimeout(timeout);
            resolve(null);
        });
        this.legacyPendingRequests.clear();
        this.legacySockets.forEach(({ socket }) => {
            try {
                socket.close();
            } catch (error) {
                // Ignore close errors during legacy socket cleanup.
            }
        });
        this.legacySockets.clear();
        this.ticksHistoryQueue.splice(0).forEach(({ resolve }) => resolve(null));
        this.ticksHistoryInFlight.clear();

        if (this.socket && this.socket.readyState < READY_STATE.CLOSING) {
            this.socket.close();
        }
        this.rejectPendingRequests({
            code: 'SocketClosed',
            message: 'Deriv WebSocket connection was closed.',
        });
    }
}

export default DerivV1CompatibilityClient;
