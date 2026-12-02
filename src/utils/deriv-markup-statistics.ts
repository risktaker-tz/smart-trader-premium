export type TMarkupStatistics = {
    total_app_markup_usd: number;
    total_transactions_count: number;
};

type TMarkupBreakdown = {
    app_id?: number | string;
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

const extractBreakdownRows = (response: unknown): TMarkupBreakdown[] | undefined => {
    const responseRecord = asRecord(response);
    const payload = responseRecord.data ?? responseRecord.app_markup_statistics ?? response ?? {};
    const payloadRecord = asRecord(payload);
    return Array.isArray(payload)
        ? payload.map(item => asRecord(item))
        : [payloadRecord.breakdown, payloadRecord.applications, payloadRecord.statistics]
              .find(Array.isArray)
              ?.map(item => asRecord(item));
};

export const parseMarkupStatisticsResponse = (response: unknown): TMarkupStatistics => {
    const responseRecord = asRecord(response);
    const payload = responseRecord.data ?? responseRecord.app_markup_statistics ?? response ?? {};
    const payloadRecord = asRecord(payload);
    const breakdown = extractBreakdownRows(response) ?? [];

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

const getReportingAppId = (value: unknown): string =>
    typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

export const hasOnlyLegacyMarkupAppIds = (response: unknown): boolean => {
    const rows = extractBreakdownRows(response);
    return Boolean(rows?.length && rows.every(row => /^[1-9]\d*$/.test(getReportingAppId(row.app_id))));
};

// The response totals include every application. Use the selected application's
// rows and compare app IDs as strings so OAuth client IDs retain their identity.
export const parseMarkupStatisticsForApp = (
    response: unknown,
    appId: number | string | null | undefined
): TMarkupStatistics | null => {
    const wanted = getReportingAppId(appId);
    const rows = extractBreakdownRows(response);
    if (!wanted || !rows || rows.some(row => !getReportingAppId(row.app_id))) return null;

    return rows.reduce<TMarkupStatistics>(
        (totals, item) =>
            getReportingAppId(item.app_id) === wanted
                ? {
                      total_app_markup_usd:
                          totals.total_app_markup_usd +
                          toFiniteNumber(item.app_markup_usd ?? item.app_markup_value ?? item.markup_usd),
                      total_transactions_count:
                          totals.total_transactions_count +
                          toFiniteNumber(item.contract_count ?? item.transactions_count),
                  }
                : totals,
        { total_app_markup_usd: 0, total_transactions_count: 0 }
    );
};
