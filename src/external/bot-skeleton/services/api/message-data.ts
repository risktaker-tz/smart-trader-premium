interface AccountMessagePayload {
    balance_after?: number | string;
    balance?: number | string;
    transaction_id?: number | string;
    transaction_time?: number | string;
    purchase_time?: number | string;
    sell_time?: number | string;
    transaction_ids?: { sell?: number | string };
    contract_id?: number | string;
    currency?: string;
    loginid?: string;
}

export interface DerivMessageData {
    msg_type?: string;
    balance?: Record<string, unknown>;
    buy?: AccountMessagePayload;
    sell?: AccountMessagePayload;
    error?: unknown;
    errors?: unknown[];
    echo_req?: { balance?: number; subscribe?: number };
    transaction?: AccountMessagePayload & { action?: string };
    proposal_open_contract?: AccountMessagePayload & {
        is_expired?: boolean;
        is_sold?: boolean;
        sell_price?: number;
        status?: string;
    };
}

export const getMessageData = (message: unknown): DerivMessageData | null => {
    if (!message || typeof message !== 'object') return null;
    const data = (message as { data?: unknown }).data;
    return data && typeof data === 'object' ? (data as DerivMessageData) : null;
};

export function brokerBalanceAmount(value: unknown): number | null {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
    const balance = Number(value);
    return Number.isFinite(balance) ? balance : null;
}

export const isBalanceRead = (message: unknown, data: DerivMessageData) =>
    Boolean((message as { accountBalanceRead?: boolean } | null)?.accountBalanceRead ||
        (data.echo_req?.balance && !data.echo_req.subscribe));

export function createBrokerBalanceReader() {
    const seen = new Set<string>();
    const newestTime = new Map<string, number>();
    return (data: DerivMessageData, account: string) => {
        if (!account || data.error || data.errors?.length) return null;
        const contract = data.proposal_open_contract;
        const phase = data.msg_type === 'buy' ? 'buy' : data.msg_type === 'sell' ? 'sell'
            : data.msg_type === 'transaction' ? data.transaction?.action?.toLowerCase()
            : data.msg_type === 'proposal_open_contract' && contract &&
                (Number(contract.is_sold) === 1 || /^(won|lost|sold)$/i.test(contract.status ?? '')) ? 'sell' : null;
        if (phase !== 'buy' && phase !== 'sell') return null;
        const row = data.msg_type === 'transaction' ? data.transaction : data.msg_type === 'buy' ? data.buy
            : data.msg_type === 'sell' ? data.sell : contract;
        if (!row || (row.loginid && row.loginid !== account)) return null;
        // Use only the broker's absolute ledger balance, never stake/payout arithmetic.
        const balance = brokerBalanceAmount(row.balance_after ?? (data.msg_type === 'transaction' ? row.balance : undefined));
        if (balance === null) return null;
        const key = row.contract_id != null ? `${account}:${phase}:c${row.contract_id}`
            : row.transaction_id != null ? `${account}:${phase}:t${row.transaction_id}` : '';
        const at = brokerBalanceAmount(row.transaction_time ?? (phase === 'buy' ? row.purchase_time : row.sell_time));
        if ((key && seen.has(key)) || (at !== null && at < (newestTime.get(account) ?? 0))) return null;
        if (key) {
            seen.add(key);
            if (seen.size > 2048) seen.delete(seen.values().next().value ?? '');
        }
        if (at !== null) newestTime.set(account, at);
        return { balance, loginid: account, currency: row.currency };
    };
}

/** A delayed read must not undo a newer push, read, or account switch. */
export function createBalanceReadFence() {
    let revision = 0;
    return { capture: () => ++revision, invalidate: () => { ++revision; }, current: (ticket: number) => ticket === revision };
}
