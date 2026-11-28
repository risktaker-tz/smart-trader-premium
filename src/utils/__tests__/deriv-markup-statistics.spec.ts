import { getMarkupStatisticsError, parseMarkupStatisticsResponse } from '../deriv-markup-statistics';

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
