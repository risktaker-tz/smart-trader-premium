import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { DERIV_REST_BASE_URL, getDerivAppId } from '@/external/bot-skeleton/services/api/deriv-api-config';

type TStorageAccount = {
    balance?: number | string;
    country?: string;
    currency?: string;
    is_virtual?: boolean | number;
    loginid?: string;
};

export type TPaymentAccount = {
    country: string;
    currency: string;
    isVirtual: boolean;
    loginid: string;
    token: string;
};

export type TPaymentAgent = {
    address?: string;
    countries?: string[] | null;
    currencies?:
        | string[]
        | {
              currency: string;
              deposit_commission?: number | null;
              withdrawal_commission?: number | null;
              withdrawal_maximum?: number | string | null;
              withdrawal_minimum?: number | string | null;
          }[];
    deposit_commission?: number | null;
    email?: string;
    further_information?: string;
    id: string | number;
    information?: string | null;
    is_listed?: boolean;
    max_withdrawal?: number | string;
    min_withdrawal?: number | string;
    name?: string;
    nickname?: string | null;
    payment_methods?: string[] | null;
    phone_numbers?: string[] | null;
    summary?: string;
    supported_banks?: string[];
    urls?: string[] | null;
    withdrawal_commission?: number | null;
    withdrawal_maximum?: number | string | null;
    withdrawal_minimum?: number | string | null;
};

export type TPaymentAgentStatistics = {
    available_countries?: Record<string, string | number> | string[];
    available_currencies?: Record<string, string | number> | string[];
    countries?: Record<string, string | number>;
    currencies?: Record<string, string | number>;
};

export type TPaymentAgentClientSettings = {
    deposit_enabled?: boolean;
    show_real_name?: boolean;
    withdraw_enabled?: boolean;
};

type TPaymentRequestOptions = {
    body?: unknown;
    method?: 'GET' | 'PATCH' | 'POST';
    token?: string;
};

export class PaymentAgentApiError extends Error {
    code?: string;
    status: number;

    constructor(message: string, status: number, code?: string) {
        super(message);
        this.name = 'PaymentAgentApiError';
        this.status = status;
        this.code = code;
    }
}

const parseJson = <T>(value: string | null, fallback: T): T => {
    if (!value) return fallback;
    try {
        return JSON.parse(value) as T;
    } catch {
        return fallback;
    }
};

const normalizeAccounts = (raw: unknown): TStorageAccount[] => {
    if (Array.isArray(raw)) return raw as TStorageAccount[];
    if (raw && typeof raw === 'object') return Object.values(raw as Record<string, TStorageAccount>);
    return [];
};

const getTokenForLoginid = (loginid: string) => {
    const tokenSources = [
        localStorage.getItem(premiumDerivKey('tokenList')),
        localStorage.getItem(premiumDerivKey('accountsList')),
        sessionStorage.getItem(premiumDerivKey('account_token_map')),
    ];

    for (const source of tokenSources) {
        const tokenList = parseJson<Record<string, string> | { loginid?: string; token?: string }[]>(source, {});

        if (Array.isArray(tokenList)) {
            const token = tokenList.find(item => item.loginid === loginid)?.token;
            if (token) return token;
            continue;
        }

        if (tokenList[loginid]) return tokenList[loginid];
    }

    return (
        localStorage.getItem(premiumDerivKey('authToken')) ||
        localStorage.getItem(premiumDerivKey('session_token')) ||
        localStorage.getItem(premiumDerivKey('callback_token')) ||
        ''
    );
};

export const getActivePaymentAccount = (): TPaymentAccount | null => {
    const loginid = localStorage.getItem(premiumDerivKey('active_loginid')) || sessionStorage.getItem(premiumDerivKey('active_loginid')) || '';
    if (!loginid) return null;

    const token = getTokenForLoginid(loginid);
    const accountSources = [
        localStorage.getItem(premiumDerivKey('client.accounts')),
        localStorage.getItem(premiumDerivKey('client_account_details')),
        localStorage.getItem(premiumDerivKey('clientAccounts')),
    ];
    const accounts = accountSources.flatMap(source => normalizeAccounts(parseJson<unknown>(source, null)));
    const account = accounts.find(item => item?.loginid === loginid);
    const currency = account?.currency || localStorage.getItem(premiumDerivKey('currency')) || 'USD';
    const rawCountry = account?.country || localStorage.getItem(premiumDerivKey('client.country')) || '';
    const country = rawCountry && !['undefined', 'null'].includes(`${rawCountry}`.toLowerCase()) ? rawCountry : '';
    const isVirtual =
        loginid.toUpperCase().startsWith('VR') || account?.is_virtual === 1 || account?.is_virtual === true;

    return {
        country: country.toLowerCase(),
        currency: currency.toUpperCase(),
        isVirtual,
        loginid,
        token,
    };
};

const getHeaders = (token?: string) => {
    const appId = getDerivAppId();
    const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
    };

    if (appId) headers['Deriv-App-ID'] = appId;
    if (token) headers.Authorization = `Bearer ${token}`;

    return headers;
};

const unwrapResponseData = <T>(response: unknown): T => {
    if (response && typeof response === 'object' && 'data' in response) {
        return (response as { data: T }).data;
    }

    return response as T;
};

export const paymentAgentRequest = async <T>(path: string, options: TPaymentRequestOptions = {}) => {
    const url = `${DERIV_REST_BASE_URL}${path}`;
    const response = await fetch(url, {
        method: options.method || 'GET',
        headers: getHeaders(options.token),
        body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const payload = await response.json().catch(() => null);

    if (!response.ok) {
        const apiError = payload?.error || payload?.errors?.[0] || payload;
        const message =
            apiError?.message ||
            apiError?.detail?.message ||
            (typeof apiError?.detail === 'string' ? apiError.detail : '') ||
            'Payment agent request failed. Please try again.';
        throw new PaymentAgentApiError(message, response.status, apiError?.code);
    }

    return unwrapResponseData<T>(payload);
};

const toSearchParams = (params: Record<string, string>) => {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
        if (value) searchParams.set(key, value);
    });
    return searchParams.toString();
};

const normalizeAgentList = (data: TPaymentAgent[] | { agents?: TPaymentAgent[] }) =>
    Array.isArray(data) ? data : data.agents || [];

const normalizePaymentAgent = (agent: TPaymentAgent, currency?: string): TPaymentAgent => {
    const currencySettings = Array.isArray(agent.currencies)
        ? (agent.currencies.find(
              item => typeof item === 'object' && item.currency?.toUpperCase() === currency?.toUpperCase()
          ) as unknown as
              | {
                    deposit_commission?: number | null;
                    withdrawal_commission?: number | null;
                    withdrawal_maximum?: string | number | null;
                    withdrawal_minimum?: string | number | null;
                }
              | undefined)
        : undefined;

    return {
        ...agent,
        information: agent.information || agent.further_information || agent.summary || null,
        deposit_commission: agent.deposit_commission ?? currencySettings?.deposit_commission ?? null,
        withdrawal_commission: agent.withdrawal_commission ?? currencySettings?.withdrawal_commission ?? null,
        withdrawal_minimum:
            agent.withdrawal_minimum ?? agent.min_withdrawal ?? currencySettings?.withdrawal_minimum ?? null,
        withdrawal_maximum:
            agent.withdrawal_maximum ?? agent.max_withdrawal ?? currencySettings?.withdrawal_maximum ?? null,
    };
};

const sortPaymentAgents = (agents: TPaymentAgent[]) =>
    [...agents].sort((first, second) => {
        if (first.is_listed !== second.is_listed) return first.is_listed ? -1 : 1;
        return `${first.name || first.summary || first.id}`.localeCompare(
            `${second.name || second.summary || second.id}`
        );
    });

const PAYMENT_AGENT_PAGE_SIZE = 100;

const fetchAgentsForQuery = async (account: TPaymentAccount, country = '') => {
    const agentsById = new Map<string, TPaymentAgent>();
    let page = 1;
    let hasMoreAgents = true;

    while (hasMoreAgents) {
        const query = toSearchParams({
            currency: account.currency,
            country,
            page: `${page}`,
            per_page: `${PAYMENT_AGENT_PAGE_SIZE}`,
        });
        const data = await paymentAgentRequest<TPaymentAgent[] | { agents?: TPaymentAgent[] }>(
            `/payment-agents/v1/agents${query ? `?${query}` : ''}`,
            { token: account.token }
        );
        const pageAgents = normalizeAgentList(data);
        const previousSize = agentsById.size;

        pageAgents.forEach(agent => {
            agentsById.set(`${agent.id}`, normalizePaymentAgent(agent, account.currency));
        });

        hasMoreAgents = pageAgents.length === PAYMENT_AGENT_PAGE_SIZE && agentsById.size > previousSize;
        if (hasMoreAgents) page += 1;
    }

    return [...agentsById.values()];
};

export const fetchPaymentAgents = async (account: TPaymentAccount) => {
    return sortPaymentAgents(await fetchAgentsForQuery(account, account.country));
};

export const fetchPaymentAgentStatistics = async (token?: string) =>
    paymentAgentRequest<TPaymentAgentStatistics>('/payment-agents/v1/agent-statistics', { token });

export const fetchPaymentAgentClientSettings = async (token: string) =>
    paymentAgentRequest<TPaymentAgentClientSettings>('/payment-agents/v1/clients/me', { token });

export const fetchPaymentAccountNickname = async (token: string) => {
    const response = await paymentAgentRequest<{ nickname?: string }>('/account/v1/nickname', { token });
    return response.nickname?.trim() || '';
};

export const fetchPaymentAgentDetails = async (agentId: string | number, token?: string, currency?: string) => {
    const agent = await paymentAgentRequest<TPaymentAgent>(`/payment-agents/v1/agents/${agentId}`, { token });
    return normalizePaymentAgent(agent, currency);
};

export const requestWithdrawalVerificationCode = async (
    account: TPaymentAccount,
    agentId: string | number,
    amount: string
) => {
    const apiAmount = formatWithdrawalAmount(amount);
    if (!apiAmount) {
        throw new PaymentAgentApiError('Enter a valid withdrawal amount.', 400, 'InvalidAmount');
    }

    return paymentAgentRequest<{ expires_at?: number; message?: string; next_request_at?: number }>(
        '/payment-agents/v1/withdraw/verification_code',
        {
            method: 'POST',
            token: account.token,
            body: {
                data: {
                    agent_id: Number(agentId),
                    amount: apiAmount,
                    currency: account.currency,
                },
            },
        }
    );
};

export const createPaymentAgentWithdrawalRequestId = (account: TPaymentAccount) =>
    `pa_withdraw_${account.loginid}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

// The withdraw API only accepts a decimal string matching
// ^(?:0|[1-9]\d{0,13})(?:\.\d{1,18})?$ — canonicalize any reasonable human
// input (' 25 ', '1,000', '.5', '25.') into that exact shape so the
// verification-code request and the withdrawal submission always carry the
// IDENTICAL amount string Deriv binds the verification code to. An empty
// result means the input cannot be expressed in the official shape.
export const formatWithdrawalAmount = (amount: string): string => {
    const raw = `${amount ?? ''}`.trim().replace(/,/g, '');
    if (!raw) return '';

    const numeric = Number(raw);
    if (!Number.isFinite(numeric) || numeric < 0) return '';

    const canonical = numeric.toString();
    return /^(?:0|[1-9]\d{0,13})(?:\.\d{1,18})?$/.test(canonical) ? canonical : '';
};

// GET /payment-agents/v1/withdraw/{request_id} answers 404 RequestIDNotFound
// when Deriv holds no such withdrawal. That is definitive: the submitted
// request never registered, so the caller must release its pending receipt
// instead of tracking it forever.
export const isUnknownWithdrawalRequest = (error: unknown) =>
    error instanceof PaymentAgentApiError && (error.status === 404 || error.code === 'RequestIDNotFound');

export const normalizePaymentAgentWithdrawalStatus = (status?: string) => status?.trim().toLowerCase() || 'pending';

export const isPaymentAgentWithdrawalFinal = (status?: string) =>
    ['complete', 'rejected', 'failed'].includes(normalizePaymentAgentWithdrawalStatus(status));

export const submitPaymentAgentWithdrawal = async (
    account: TPaymentAccount,
    agentId: string | number,
    amount: string,
    verificationCode: string,
    notes: string,
    requestId = createPaymentAgentWithdrawalRequestId(account)
) => {
    const apiAmount = formatWithdrawalAmount(amount);
    if (!apiAmount) {
        throw new PaymentAgentApiError('Enter a valid withdrawal amount.', 400, 'InvalidAmount');
    }

    const response = await paymentAgentRequest<{
        request_id?: string;
        status?: string;
        transaction_id?: number | string | null;
    }>('/payment-agents/v1/withdraw', {
        method: 'POST',
        token: account.token,
        body: {
            data: {
                agent_id: Number(agentId),
                amount: apiAmount,
                currency: account.currency,
                verification_code: verificationCode,
                request_id: requestId,
                notes: notes || 'Payment agent withdrawal',
            },
        },
    });

    return {
        ...response,
        request_id: response.request_id || requestId,
        status: normalizePaymentAgentWithdrawalStatus(response.status),
    };
};

export const fetchWithdrawalStatus = async (account: TPaymentAccount, requestId: string) =>
    paymentAgentRequest<{ status?: string; transaction_id?: number | string | null }>(
        `/payment-agents/v1/withdraw/${requestId}`,
        {
            token: account.token,
        }
    );

export const getAgentAmountBounds = (agent?: TPaymentAgent | null) => {
    const min = Number(agent?.withdrawal_minimum ?? agent?.min_withdrawal ?? 0);
    const max = Number(agent?.withdrawal_maximum ?? agent?.max_withdrawal ?? 0);

    return {
        max: Number.isFinite(max) && max > 0 ? max : null,
        min: Number.isFinite(min) && min > 0 ? min : null,
    };
};

export const validatePaymentAmount = (amount: string, agent?: TPaymentAgent | null) => {
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) return 'Enter a valid amount.';

    const { min, max } = getAgentAmountBounds(agent);
    if (min !== null && parsedAmount < min) return `Minimum amount for this agent is ${min}.`;
    if (max !== null && parsedAmount > max) return `Maximum amount for this agent is ${max}.`;

    return '';
};
