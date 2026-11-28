interface AccountMessagePayload {
    balance_after?: number;
    contract_id?: number | string;
    currency?: string;
    loginid?: string;
}

export interface DerivMessageData {
    msg_type?: string;
    balance?: Record<string, unknown>;
    buy?: AccountMessagePayload;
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
