import {
    getMarkupStatisticsError,
    parseMarkupStatisticsForApp,
    parseMarkupStatisticsResponse,
} from '../deriv-markup-statistics';

describe('Deriv markup statistics', () => {
    it('reads totals from the current REST response envelope', () => {
        expect(
            parseMarkupStatisticsResponse({
                data: {
                    total_app_markup_usd: '12.45',
                    total_contract_count: 37,
                },
            })
        ).toEqual({
            total_app_markup_usd: 12.45,
            total_transactions_count: 37,
        });
    });

    it('aggregates per-application rows when totals are omitted', () => {
        expect(
            parseMarkupStatisticsResponse({
                data: {
                    breakdown: [
                        { app_markup_usd: '1.25', contract_count: 2 },
                        { app_markup_value: 2.5, transactions_count: '3' },
                    ],
                },
            })
        ).toEqual({
            total_app_markup_usd: 3.75,
            total_transactions_count: 5,
        });
    });

    it('uses the API error detail when supplied', () => {
        expect(
            getMarkupStatisticsError(
                { errors: [{ detail: { message: 'application_read scope is required' } }] },
                'fallback'
            )
        ).toBe('application_read scope is required');
    });
});

// app_markup_statistics has no app_id parameter: it reports per-application
// rows (breakdown grouped by app_id) for the whole developer account. The
// console must report THIS application only, so the row selection is pinned
// here — summing every row was exactly the "main site's statistics" defect.
describe('parseMarkupStatisticsForApp', () => {
    const response = {
        app_markup_statistics: {
            breakdown: [
                { app_id: 3558, app_markup_usd: 12.5, transactions_count: 3 },
                { app_id: 33, app_markup_usd: 100, transactions_count: 40 },
                { app_id: 3558, app_markup_usd: 7.5, transactions_count: 2 },
            ],
        },
    };

    it('sums only the rows of the requested application', () => {
        expect(parseMarkupStatisticsForApp(response, 3558)).toEqual({
            total_app_markup_usd: 20,
            total_transactions_count: 5,
        });
    });

    it('accepts the application id as a string', () => {
        expect(parseMarkupStatisticsForApp(response, '3558')).toEqual({
            total_app_markup_usd: 20,
            total_transactions_count: 5,
        });
    });

    it('returns zeros — never the account-wide sum — when no row matches', () => {
        expect(parseMarkupStatisticsForApp(response, 999)).toEqual({
            total_app_markup_usd: 0,
            total_transactions_count: 0,
        });
    });

    it('returns zeros when the application id is unusable or no breakdown exists', () => {
        expect(parseMarkupStatisticsForApp(response, null)).toEqual({
            total_app_markup_usd: 0,
            total_transactions_count: 0,
        });
        expect(parseMarkupStatisticsForApp({}, 3558)).toEqual({
            total_app_markup_usd: 0,
            total_transactions_count: 0,
        });
    });
});
