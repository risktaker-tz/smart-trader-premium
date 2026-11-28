type TContractIdentity = {
    contract_id?: number | string | null;
    id?: number | string | null;
    transaction_ids?: {
        buy?: number | string | null;
    } | null;
};

export const getTransactionIdentity = (contract?: TContractIdentity | null): string | null => {
    // Contract ID is present from purchase through settlement, while the buy
    // transaction ID may only arrive in a later open-contract update.
    const identity = contract?.contract_id ?? contract?.id ?? contract?.transaction_ids?.buy;
    return identity === undefined || identity === null || identity === '' ? null : String(identity);
};
