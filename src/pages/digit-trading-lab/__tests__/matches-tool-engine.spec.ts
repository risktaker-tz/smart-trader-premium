import {
    buildMatchesScannerResult,
    createMatchesDistribution,
    EXCLUDED_TRADING_LAB_TOOLS,
    filterMatchesScannerMarkets,
    getMatchesScannerMarketGroup,
    getMatchesSequenceDecision,
    isMatchesGapWithinRange,
    isMatchesScannerMarketEnabled,
    normalizeMatchesScannerMarkets,
    readFreshMatchesLiveTick,
    resolveMatchesDigit,
    resolveMatchesRank,
    sortMatchesScannerResults,
    TRADING_LAB_CONTRACT_TYPE_OPTIONS,
} from '../matches-tool-engine';

const digitsFromCounts = (counts: number[]) => counts.flatMap((count, digit) => Array(count).fill(digit));

describe('Trading Lab Matches Tool', () => {
    const snapshot = createMatchesDistribution(
        digitsFromCounts([112, 110, 100, 99, 98, 97, 96, 95, 94, 99]),
        1000,
        7,
        100
    );

    it('keeps the exact owner-approved tool order (fifteen approved tools)', () => {
        // The nine wired contract families joined the six previously approved
        // tools; the lab ships exactly these fifteen, in main-app order.
        expect(TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(option => option.value)).toEqual([
            'over_under',
            'even_odd',
            'rise_fall',
            'rise_fall_boom_crash',
            'only_ups_downs',
            'high_low_tick',
            'in_out_contracts',
            'between_contracts',
            'touch_no_touch',
            'reset_call_put',
            'multipliers',
            'turbo_options',
            'asian_options',
            'vanilla_options',
            'digit_trading_automation_v2',
        ]);
    });

    it('excludes every non-approved source tool from the selector', () => {
        const approved = new Set<string>(TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(option => option.value));
        EXCLUDED_TRADING_LAB_TOOLS.forEach(toolId => {
            expect(approved.has(toolId)).toBe(false);
        });
        // No duplicates inside the approved list.
        expect(new Set(approved).size).toBe(approved.size);
    });

    it('resolves deterministic most and least ranks from one distribution snapshot', () => {
        expect(resolveMatchesRank(snapshot, 'most_1')).toEqual({ digit: 0, percentage: 11.2 });
        expect(resolveMatchesRank(snapshot, 'most_2')).toEqual({ digit: 1, percentage: 11 });
        expect(resolveMatchesRank(snapshot, 'least_1')).toEqual({ digit: 8, percentage: 9.4 });
    });

    it.each([
        [11.2, 11.0, 0.2, true],
        [11.1, 11.0, 0.2, true],
        [11.3, 11.0, 0.2, false],
        [11.0, 11.3, 0.3, true],
    ])('uses absolute percentage-point tolerance for %s and %s', (a, b, tolerance, qualifies) => {
        const counts = [Math.round(a * 10), Math.round(b * 10), ...Array(8).fill(0)];
        const padding = 1000 - counts.reduce((sum, count) => sum + count, 0);
        counts[9] += padding;
        const current = createMatchesDistribution(digitsFromCounts(counts), 1000);
        const result = buildMatchesScannerResult(
            'R_100',
            'Volatility 100',
            current,
            'most_2',
            'most_3',
            tolerance,
            1000
        );
        expect(result?.qualifies).toBe(qualifies);
    });

    it('excludes incomplete market history', () => {
        const incomplete = createMatchesDistribution([1, 2, 3], 1000);
        expect(buildMatchesScannerResult('R_10', 'R_10', incomplete, 'most_1', 'most_2', 0.2, 1000)).toBeNull();
    });

    it('uses the configured inclusive percentage-point range without admitting zero-gap markets', () => {
        const counts = [111, 110, 101, 100, 99, 98, 97, 96, 95, 93];
        const current = createMatchesDistribution(digitsFromCounts(counts), 1000);

        expect(buildMatchesScannerResult('R_10', 'R_10', current, 'most_1', 'most_2', 0.2, 1000, 0.1)?.qualifies).toBe(
            true
        );
        expect(buildMatchesScannerResult('R_10', 'R_10', current, 'most_1', 'most_2', 0.05, 1000, 0)?.qualifies).toBe(
            false
        );

        const equal = createMatchesDistribution(
            digitsFromCounts([100, 100, 100, 100, 100, 100, 100, 100, 100, 100]),
            1000
        );
        expect(buildMatchesScannerResult('R_25', 'R_25', equal, 'most_1', 'most_2', 0.2, 1000, 0.1)?.qualifies).toBe(
            false
        );
        expect(isMatchesGapWithinRange(0.3, 0, 0.3)).toBe(true);
        expect(isMatchesGapWithinRange(0.3001, 0, 0.3)).toBe(false);
    });

    it('excludes markets from disabled categories before scanner work begins', () => {
        const markets = [
            { symbol: 'R_100', enabled: true },
            { symbol: 'JD10', enabled: false },
        ];
        expect(filterMatchesScannerMarkets(markets, market => market.enabled).map(market => market.symbol)).toEqual([
            'R_100',
        ]);
    });

    it('treats plain and one-second continuous indices as independent scanner groups', () => {
        const plain = { symbol: 'R_100', submarket: 'random_index' };
        const oneSecond = { symbol: '1HZ100V', submarket: 'random_index' };
        const groups = {
            continuous_indices: false,
            include_1s_indices: true,
        };

        expect(getMatchesScannerMarketGroup(plain)).toBe('continuous_indices');
        expect(getMatchesScannerMarketGroup(oneSecond)).toBe('include_1s_indices');
        expect(isMatchesScannerMarketEnabled(plain, groups, {})).toBe(false);
        expect(isMatchesScannerMarketEnabled(oneSecond, groups, {})).toBe(true);
    });

    it('defaults every discovered market to selected and excludes only explicit opt-outs', () => {
        const market = { symbol: 'R_50', submarket: 'random_index' };
        const groups = { continuous_indices: true };

        expect(isMatchesScannerMarketEnabled(market, groups, {})).toBe(true);
        expect(isMatchesScannerMarketEnabled(market, groups, { R_50: false })).toBe(false);
        expect(normalizeMatchesScannerMarkets({ R_50: false, R_100: true, __proto__: false })).toEqual({
            R_50: false,
            R_100: true,
        });
    });

    it('hands a same-market live stream over to a new subscription without replaying stale ticks', () => {
        expect(
            readFreshMatchesLiveTick('R_50', 100, {
                subscription: { id: 'replacement-subscription' },
                tick: { symbol: 'R_50', epoch: 101, quote: 123.45 },
            })
        ).toEqual({
            subscriptionId: 'replacement-subscription',
            tick: { symbol: 'R_50', epoch: 101, quote: 123.45 },
        });
        expect(
            readFreshMatchesLiveTick('R_50', 101, {
                subscription: { id: 'replacement-subscription' },
                tick: { symbol: 'R_50', epoch: 101, quote: 123.45 },
            })
        ).toBeNull();
        expect(
            readFreshMatchesLiveTick('R_50', 100, {
                subscription: { id: 'other-market-subscription' },
                tick: { symbol: 'R_75', epoch: 102, quote: 678.9 },
            })
        ).toBeNull();
    });

    it('ranks qualifying smallest gaps first with a stable symbol tie-break', () => {
        const base = { rankADigit: 1, rankAPercentage: 10, rankBDigit: 2, rankBPercentage: 10, revision: 1 };
        const results = sortMatchesScannerResults([
            { ...base, symbol: 'R_50', displayName: 'R_50', gap: 0.2, qualifies: true },
            { ...base, symbol: 'R_25', displayName: 'R_25', gap: 0.1, qualifies: true },
            { ...base, symbol: 'R_10', displayName: 'R_10', gap: 0.1, qualifies: true },
            { ...base, symbol: 'R_100', displayName: 'R_100', gap: 0.05, qualifies: false },
        ]);
        expect(results.map(result => result.symbol)).toEqual(['R_10', 'R_25', 'R_50', 'R_100']);
    });

    it('resolves ranked selections from the latest snapshot while manual digits stay fixed', () => {
        const first = createMatchesDistribution(digitsFromCounts([12, 11, 10, 9, 8, 7, 6, 5, 4, 28]), 100);
        const latest = createMatchesDistribution(digitsFromCounts([30, 4, 5, 6, 7, 8, 9, 10, 11, 10]), 100);
        const ranked = { mode: 'ranked' as const, digit: 5, rank: 'most_1' as const };
        expect(resolveMatchesDigit(ranked, first)).toBe(9);
        expect(resolveMatchesDigit(ranked, latest)).toBe(0);
        expect(resolveMatchesDigit({ ...ranked, mode: 'manual', digit: 7 }, latest)).toBe(7);
    });

    it('stops on any win and treats four as the default total-run ceiling', () => {
        expect(getMatchesSequenceDecision(1, 1, 4)).toBe('stop_win');
        expect(getMatchesSequenceDecision(-1, 3, 4)).toBe('continue');
        expect(getMatchesSequenceDecision(-1, 4, 4)).toBe('stop_limit');
        expect(getMatchesSequenceDecision(-1, 5, 4)).toBe('stop_limit');
    });
});
