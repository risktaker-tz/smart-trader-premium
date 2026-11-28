import {
    getAutoMarketGroup,
    isOneSecondContinuousIndex,
    normalizeAutoMarketGroups,
} from '@/external/bot-skeleton/services/tradeEngine/utils/auto-market-groups';

export type MatchesRank =
    | `most_${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}`
    | `least_${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}`;

export type MatchesDigitSelection = {
    mode: 'manual' | 'ranked';
    digit: number;
    rank: MatchesRank;
};

export type MatchesDistributionSnapshot = {
    counts: number[];
    sampleSize: number;
    percentages: number[];
    revision: number;
    updatedAt: number;
};

export type MatchesScannerResult = {
    symbol: string;
    displayName: string;
    rankADigit: number;
    rankAPercentage: number;
    rankBDigit: number;
    rankBPercentage: number;
    gap: number;
    qualifies: boolean;
    revision: number;
};

export type MatchesSequenceDecision = 'continue' | 'stop_win' | 'stop_limit';

type MatchesLiveTickMessage = {
    subscription?: { id?: string | number };
    tick?: {
        epoch?: string | number;
        quote?: string | number;
        symbol?: string;
    };
};

export type FreshMatchesLiveTick = {
    subscriptionId: string | null;
    tick: NonNullable<MatchesLiveTickMessage['tick']>;
};

// The EXACT 24-tool selector order (presentation-only — every entry
// keeps its existing value/identity, routes, state keys and features).
export const TRADING_LAB_CONTRACT_TYPE_OPTIONS = [
    { value: 'over_under', label: 'Over/Under' },
    // Advanced Over & Under Pro — position 2 of the exact 24-tool order.
    { value: 'advanced_over_under_pro', label: 'Advanced Over & Under Pro' },
    // Over & Under Automation — a lab-side automation over the existing
    // DIGITOVER / DIGITUNDER purchase paths (never a new broker contract
    // code).
    { value: 'over_under_automation', label: 'Over & Under Automation' },
    // Signal Seeker — a lab-side rotation + four-state sequencer over
    // the EXISTING DIGITOVER / DIGITUNDER purchase paths (strategy-fixed
    // barriers: Over 1, Under 6, Over 2 — never a new broker contract
    // code). Display-only rename (dual-series spec §1): the visible tool
    // name is "Signal Seeker Auto"; the `signal_seeker` value, its
    // persistence keys, saved settings and history are untouched.
    { value: 'signal_seeker', label: 'Signal Seeker Auto' },
    { value: 'even_odd', label: 'Even/Odd' },
    { value: 'matches_differs', label: 'Matches/Differs' },
    { value: 'matches_tool', label: 'Matches Tool' },
    { value: 'differs_tool', label: 'Differs Tool' },
    { value: 'rise_fall', label: 'Rise/Fall' },
    // Rise/Fall Boom and Crash Indices — directly below Rise/Fall, above the Rise and Fall Tool.
    { value: 'rise_fall_boom_crash', label: 'Rise/Fall Boom and Crash Indices' },
    { value: 'rise_fall_tool', label: 'Rise and Fall Tool' },
    { value: 'only_ups_downs', label: 'Only Ups/Downs' },
    { value: 'high_low_tick', label: 'High/Low Tick' },
    // New contract families — independent cards with their own execution
    // state and contract-specific parameters (see deriv-contract-catalog.ts).
    { value: 'in_out_contracts', label: 'In/Out (Ends Out/Goes Out)' },
    { value: 'between_contracts', label: 'Ends Between/Stays Between' },
    { value: 'touch_no_touch', label: 'Touch/No Touch' },
    { value: 'reset_call_put', label: 'Reset Call/Put' },
    // Accumulators — independent card family (see deriv-contract-catalog.ts
    // for the verified ACCU rules).
    { value: 'accumulators', label: 'Accumulators' },
    { value: 'multipliers', label: 'Multipliers' },
    { value: 'turbo_options', label: 'Turbo Options' },
    { value: 'asian_options', label: 'Asian Options' },
    { value: 'vanilla_options', label: 'Vanilla Options' },
    // Hybrid Automation — a lab-side least-digit DIGITDIFF scanner with
    // DIGITOVER / DIGITUNDER streak-breakout recovery over the EXISTING
    // digit contract paths (never a new broker contract code).
    { value: 'hybrid_automation', label: 'Hybrid Automation' },
    // Digit Trading Automation — a lab-side sequential execution engine
    // (customizable Matches/Differs/Over/Under sequence + dedicated
    // Rise/Fall & Even/Odd comeback recovery) over the EXISTING contract
    // purchase paths (never a new broker contract code).
    { value: 'digit_trading_automation', label: 'Digit Trading Automation' },
    // Digit Trading Automation V2 — the independently configurable Hybrid
    // strategy tool (least-digit Differs with A/B/C equality patterns +
    // editable Over/Under streak-breakout recovery + strict market
    // rotation) directly below Digit Trading Automation and above the
    // Strategy Builder (V2 master spec §3). Purchases the EXISTING
    // DIGITDIFF / DIGITOVER / DIGITUNDER contracts (never a new code);
    // V1, Hybrid Automation and every other tool are untouched.
    { value: 'digit_trading_automation_v2', label: 'Digit Trading Automation V2' },
    { value: 'strategy_builder', label: 'Strategy Builder' },
] as const;

export const MATCHES_RANK_OPTIONS: Array<{ value: MatchesRank; label: string }> = [
    ...Array.from({ length: 10 }, (_, index) => ({
        value: `most_${index + 1}` as MatchesRank,
        label: `${index + 1}${index === 0 ? 'st' : index === 1 ? 'nd' : index === 2 ? 'rd' : 'th'} Most Appearing`,
    })),
    ...Array.from({ length: 10 }, (_, index) => ({
        value: `least_${index + 1}` as MatchesRank,
        label: `${index + 1}${index === 0 ? 'st' : index === 1 ? 'nd' : index === 2 ? 'rd' : 'th'} Least Appearing`,
    })),
];

export const clampDigit = (value: number): number => Math.min(9, Math.max(0, Math.round(value)));

export const normalizeMatchesRank = (value: unknown, fallback: MatchesRank = 'most_1'): MatchesRank => {
    const candidate = String(value || '');
    return MATCHES_RANK_OPTIONS.some(option => option.value === candidate) ? (candidate as MatchesRank) : fallback;
};

export const createMatchesDistribution = (
    digits: number[],
    windowSize: number,
    revision = 0,
    updatedAt = Date.now()
): MatchesDistributionSnapshot => {
    const normalizedWindow = Math.max(1, Math.round(windowSize));
    const window = digits.slice(-normalizedWindow).filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9);
    const counts = new Array(10).fill(0) as number[];
    window.forEach(digit => {
        counts[digit] += 1;
    });
    return createMatchesDistributionFromCounts(counts, window.length, revision, updatedAt);
};

export const createMatchesDistributionFromCounts = (
    countsInput: number[],
    sampleSizeInput: number,
    revision = 0,
    updatedAt = Date.now()
): MatchesDistributionSnapshot => {
    const counts = Array.from({ length: 10 }, (_, digit) => Math.max(0, Math.round(countsInput[digit] || 0)));
    const sampleSize = Math.max(0, Math.round(sampleSizeInput));
    const percentages = counts.map(count => (sampleSize ? (count * 100) / sampleSize : 0));
    return { counts, sampleSize, percentages, revision, updatedAt };
};

export const resolveMatchesRank = (
    snapshot: MatchesDistributionSnapshot,
    rank: MatchesRank
): { digit: number; percentage: number } | null => {
    if (!snapshot.sampleSize || snapshot.counts.length !== 10) return null;
    const [direction, rawPosition] = rank.split('_');
    const position = Number(rawPosition);
    if (!Number.isInteger(position) || position < 1 || position > 10) return null;
    const digits = Array.from({ length: 10 }, (_, digit) => digit);
    digits.sort((left, right) =>
        direction === 'least'
            ? snapshot.counts[left] - snapshot.counts[right] || left - right
            : snapshot.counts[right] - snapshot.counts[left] || left - right
    );
    const digit = digits[position - 1];
    return { digit, percentage: snapshot.percentages[digit] };
};

export const resolveMatchesDigit = (
    selection: MatchesDigitSelection,
    snapshot: MatchesDistributionSnapshot
): number | null =>
    selection.mode === 'manual'
        ? clampDigit(selection.digit)
        : (resolveMatchesRank(snapshot, selection.rank)?.digit ?? null);

export const isMatchesGapWithinRange = (gap: number, minimum: number, maximum: number): boolean => {
    if (!Number.isFinite(gap)) return false;
    const safeMaximum = Math.max(0, Number(maximum) || 0);
    const safeMinimum = Math.min(safeMaximum, Math.max(0, Number(minimum) || 0));
    return gap + 1e-9 >= safeMinimum && gap <= safeMaximum + 1e-9;
};

export const buildMatchesScannerResult = (
    symbol: string,
    displayName: string,
    snapshot: MatchesDistributionSnapshot,
    rankA: MatchesRank,
    rankB: MatchesRank,
    tolerance: number,
    requiredSampleSize: number,
    minimumTolerance = 0
): MatchesScannerResult | null => {
    if (snapshot.sampleSize < Math.max(1, requiredSampleSize)) return null;
    const resolvedA = resolveMatchesRank(snapshot, rankA);
    const resolvedB = resolveMatchesRank(snapshot, rankB);
    if (!resolvedA || !resolvedB) return null;
    const gap = Math.abs(resolvedA.percentage - resolvedB.percentage);
    return {
        symbol,
        displayName,
        rankADigit: resolvedA.digit,
        rankAPercentage: resolvedA.percentage,
        rankBDigit: resolvedB.digit,
        rankBPercentage: resolvedB.percentage,
        gap,
        qualifies: isMatchesGapWithinRange(gap, minimumTolerance, tolerance),
        revision: snapshot.revision,
    };
};

export const sortMatchesScannerResults = (results: MatchesScannerResult[]): MatchesScannerResult[] =>
    [...results].sort(
        (left, right) =>
            Number(right.qualifies) - Number(left.qualifies) ||
            left.gap - right.gap ||
            left.symbol.localeCompare(right.symbol)
    );

export const filterMatchesScannerMarkets = <T>(markets: T[], isEnabled: (market: T) => boolean): T[] =>
    markets.filter(isEnabled);

export const readFreshMatchesLiveTick = (
    expectedSymbol: string,
    lastTickEpoch: number | null,
    message: MatchesLiveTickMessage
): FreshMatchesLiveTick | null => {
    const tick = message.tick;
    if (!tick || tick.quote === undefined || tick.symbol !== expectedSymbol) return null;
    const epoch = Number(tick.epoch);
    if (Number.isFinite(epoch) && epoch <= Number(lastTickEpoch ?? -Infinity)) return null;
    const subscriptionId = message.subscription?.id;
    return {
        tick,
        subscriptionId: subscriptionId === undefined || subscriptionId === null ? null : String(subscriptionId),
    };
};

export const getMatchesScannerMarketGroup = (market: Record<string, unknown>): string => {
    const group = getAutoMarketGroup(market);
    return group === 'continuous_indices' && isOneSecondContinuousIndex(market) ? 'include_1s_indices' : group;
};

export const normalizeMatchesScannerMarkets = (value: unknown): Record<string, boolean> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
            .filter(([symbol]) => /^[A-Za-z0-9_.:-]{1,64}$/.test(symbol))
            .map(([symbol, enabled]) => [symbol, enabled !== false])
    );
};

export const isMatchesScannerMarketEnabled = (
    market: Record<string, unknown>,
    marketGroups: Record<string, boolean>,
    marketSelections: Record<string, boolean>
): boolean => {
    const group = getMatchesScannerMarketGroup(market);
    const groups = normalizeAutoMarketGroups(marketGroups);
    const symbol = String(market.underlying_symbol || market.symbol || market.symbol_code || '');
    return Boolean(group && groups[group] !== false && symbol && marketSelections[symbol] !== false);
};

export const getMatchesSequenceDecision = (
    profit: number,
    completedTrades: number,
    maximumRuns: number
): MatchesSequenceDecision => {
    if (profit > 0) return 'stop_win';
    return completedTrades >= Math.max(1, Math.round(maximumRuns)) ? 'stop_limit' : 'continue';
};
