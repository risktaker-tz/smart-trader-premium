export type TMarkupStatistics = {
    total_app_markup_usd: number;
    total_transactions_count: number;
};

type TMarkupBreakdown = {
    app_markup_usd?: number | string;
    app_markup_value?: number | string;
    contract_count?: number | string;
    markup_usd?: number | string;
    transactions_count?: number | string;
};

type TJsonRecord = Record<string, unknown>;

const asRecord = (value: unknown): TJsonRecord =>
    typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as TJsonRecord) : {};

const toFiniteNumber = (value: unknown): number => {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
};

export const parseMarkupStatisticsResponse = (response: unknown): TMarkupStatistics => {
    const responseRecord = asRecord(response);
    const payload = responseRecord.data ?? responseRecord.app_markup_statistics ?? response ?? {};
    const payloadRecord = asRecord(payload);
    const breakdown: TMarkupBreakdown[] = Array.isArray(payload)
        ? payload.map(item => asRecord(item))
        : (
              [payloadRecord.breakdown, payloadRecord.applications, payloadRecord.statistics].find(Array.isArray) ?? []
          ).map(item => asRecord(item));

    const totalMarkup =
        payloadRecord.total_app_markup_usd ?? payloadRecord.total_markup_usd ?? payloadRecord.app_markup_usd;
    const totalTransactions =
        payloadRecord.total_contract_count ??
        payloadRecord.total_transactions_count ??
        payloadRecord.transactions_count ??
        payloadRecord.total_transactions;

    if (totalMarkup !== undefined || totalTransactions !== undefined) {
        return {
            total_app_markup_usd: toFiniteNumber(totalMarkup),
            total_transactions_count: toFiniteNumber(totalTransactions),
        };
    }

    return breakdown.reduce<TMarkupStatistics>(
        (totals, item) => ({
            total_app_markup_usd:
                totals.total_app_markup_usd +
                toFiniteNumber(item.app_markup_usd ?? item.app_markup_value ?? item.markup_usd),
            total_transactions_count:
                totals.total_transactions_count + toFiniteNumber(item.contract_count ?? item.transactions_count),
        }),
        { total_app_markup_usd: 0, total_transactions_count: 0 }
    );
};

export const getMarkupStatisticsError = (response: unknown, fallback: string): string => {
    const responseRecord = asRecord(response);
    const errors = Array.isArray(responseRecord.errors) ? responseRecord.errors : [];
    const firstError = asRecord(errors[0]);
    const detail = asRecord(firstError.detail);
    const error = asRecord(responseRecord.error);
    return String(firstError.message || detail.message || error.message || fallback);
};
