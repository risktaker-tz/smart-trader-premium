// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — OVER/UNDER AUTO MARKET MONITOR ENGINE
//
// Pure qualification + ranking logic for the Over/Under contract's Auto
// Market Monitor card (the card below Trade Settings in the Over/Under
// contract view). The card is MONITOR-ONLY: it watches the user-selected
// markets with the lab's shared digit-distribution pipeline
// (OverUnderDistributionSnapshot built from the
// createOverUnderDistributionFromCounts / appendOverUnderDigit helpers
// defined below) and ranks the markets that qualify — it never executes,
// purchases or initiates anything.
//
// Qualification (strictly below the user's threshold, default 9.9%):
//   • Strong Over  — digits 0, 1, 2 and 3 must EACH be strictly below the
//     threshold.
//   • Strong Under — digits 6, 7, 8 and 9 must EACH be strictly below the
//     threshold.
//   • Both         — both conditions hold simultaneously.
//   • Additional strength indicators (never replace or weaken the
//     mandatory rules above):
//       - Over:  digit 4 below the threshold while Over already qualifies.
//       - Under: digit 5 below the threshold while Under already qualifies.
//
// Signal side filter (default 'both'): the user may restrict the scan to
// ONE side. With 'over' only the Over mandatory rule is evaluated (a
// market meeting both rules still qualifies — reported as Over); with
// 'under' only the Under mandatory rule is evaluated. The unscanned
// side's qualification, additional indicator and ranking basis are never
// reported while a filter is active. 'both' keeps the full two-sided
// scan.
//
// Ranking (deterministic, lower qualifying percentages = stronger):
//   1. Qualified markets before non-qualified ones.
//   2. Lower "worst" percentage among the relevant mandatory digits first
//      (the binding constraint of the qualification).
//   3. Tie → lower average percentage among the relevant mandatory digits.
//   4. Tie → lower percentage on the additional digit (4 for Over, 5 for
//      Under).
//   5. Tie → alphabetical symbol.
//   A "Both" market is ranked on its stronger side (the side whose worst
//   mandatory percentage is lower) and displayed as Both.
// ═══════════════════════════════════════════════════════════════════════

import type { TMonitorNotificationSettings } from './auto-market-monitor-sounds';
import {
    getAutoMarketGroup,
    isOneSecondContinuousIndex,
} from '@/external/bot-skeleton/services/tradeEngine/utils/auto-market-groups';

// Shared digit-distribution snapshot + helpers — the same pipeline
// every lab scanner uses (counts → percentages → ready snapshot;
// sliding-window digit append).
export type OverUnderDistributionSnapshot = {
    counts: number[];
    percentages: number[];
    sampleSize: number;
    requiredSampleSize: number;
    revision: number;
    updatedAt: number;
    ready: boolean;
};

export const getOverUnderMarketGroup = (market: Record<string, unknown>): string => {
    const group = getAutoMarketGroup(market);
    return group === 'continuous_indices' && isOneSecondContinuousIndex(market) ? 'include_1s_indices' : group;
};

export const createOverUnderDistributionFromCounts = (
    countsInput: number[],
    sampleSizeInput: number,
    requiredSampleSizeInput: number,
    revision = 0,
    updatedAt = Date.now(),
    hasFreshLiveTick = false
): OverUnderDistributionSnapshot => {
    const counts = Array.from({ length: 10 }, (_, digit) => Math.max(0, Math.round(Number(countsInput[digit]) || 0)));
    const sampleSize = Math.max(0, Math.round(Number(sampleSizeInput) || 0));
    const requiredSampleSize = Math.max(1, Math.round(Number(requiredSampleSizeInput) || 1));
    const percentages = counts.map(count => (sampleSize > 0 ? (count * 100) / sampleSize : 0));
    return {
        counts,
        percentages,
        sampleSize,
        requiredSampleSize,
        revision,
        updatedAt,
        ready:
            hasFreshLiveTick &&
            sampleSize === requiredSampleSize &&
            counts.reduce((sum, count) => sum + count, 0) === sampleSize,
    };
};

export const appendOverUnderDigit = (
    digits: number[],
    counts: number[],
    digit: number,
    requiredSampleSize: number
): void => {
    if (!Number.isInteger(digit) || digit < 0 || digit > 9) return;
    digits.push(digit);
    counts[digit] += 1;
    while (digits.length > requiredSampleSize) {
        const removed = digits.shift();
        if (removed !== undefined) counts[removed] = Math.max(0, counts[removed] - 1);
    }
};

export type AutoMarketMonitorSide = 'over' | 'under' | 'both';

export const AUTO_MARKET_MONITOR_THRESHOLD_DEFAULT = 9.9;
export const AUTO_MARKET_MONITOR_THRESHOLD_MIN = 1;
export const AUTO_MARKET_MONITOR_THRESHOLD_MAX = 25;

// The lab's standard market groups (Continuous Indices, 1s Indices,
// Daily Reset Indices, Jump Indices). Every group and market is offered
// here too, all selected by default.
export const AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS: Array<{ value: string; label: string }> = [
    { value: 'continuous_indices', label: 'Continuous indices' },
    { value: 'include_1s_indices', label: '1-second indices' },
    { value: 'daily_reset_indices', label: 'Daily reset indices' },
    { value: 'jump_indices', label: 'Jump indices' },
];

export const AUTO_MARKET_MONITOR_GROUP_LABELS: Record<string, string> = Object.fromEntries(
    AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS.map(option => [option.value, option.label])
);

// The Signal Side dropdown next to Enable Monitoring: Both (default — the
// full two-sided scan), Over or Under (scan ONLY the chosen signal side).
export const AUTO_MARKET_MONITOR_SIDE_FILTER_OPTIONS: Array<{ value: AutoMarketMonitorSide; label: string }> = [
    { value: 'both', label: 'Both' },
    { value: 'over', label: 'Over' },
    { value: 'under', label: 'Under' },
];

export type AutoMarketMonitorSettings = {
    enabled: boolean;
    /** Which signal side the monitor scans — 'both' (default) or ONE
     * chosen side ('over' / 'under'). */
    sideFilter: AutoMarketMonitorSide;
    threshold: number;
    marketGroups: Record<string, boolean>;
    markets: Record<string, boolean>;
    /** How far INSIDE the qualification boundary (in %) a market must sit
     * before its FOUND alert fires — the editable announcement buffer
     * (default 0.1% → the 9.8% line with the 9.9% threshold). Shapes the
     * notifications only; the ranking list ignores it. */
    announceBuffer: number;
    /** Sound + voice alerts for qualification changes — the settings the
     * Notifications section of the card edits (site sounds default ON with
     * Announcement / Severe error, voice defaults ON for both events). */
    soundAlerts: boolean;
    foundSound: TMonitorNotificationSettings['foundSound'];
    disqualifiedSound: TMonitorNotificationSettings['disqualifiedSound'];
    voiceFound: boolean;
    voiceDisqualified: boolean;
};

export type AutoMarketMonitorRow = {
    symbol: string;
    displayName: string;
    group: string;
    groupName: string;
    /** True only when the mandatory qualification is genuinely met on a
     * complete, live sample (never merely "close"). */
    qualifies: boolean;
    /** The qualified side(s) — null while not qualified / still sampling. */
    side: AutoMarketMonitorSide | null;
    /** Additional strength indicator actually active (digit 4 on Over,
     * digit 5 on Under) — never the reason a market qualifies. */
    additionalSide: AutoMarketMonitorSide | null;
    /** Live percentages of the mandatory digits, in digit order. */
    overPercentages: number[];
    underPercentages: number[];
    /** Live percentage of the additional digits 4 / 5. */
    over4Percentage: number;
    under5Percentage: number;
    overAdditional: boolean;
    underAdditional: boolean;
    /** Ranking basis — the qualified side's metrics (the stronger side for
     * "both"). Lower = stronger. */
    rankBasisWorst: number;
    rankBasisAverage: number;
    rankBasisAdditional: number;
    rank: number;
    sampleSize: number;
    requiredSampleSize: number;
    revision: number;
    updatedAt: number;
    subscribed: boolean;
    /** Automation-scanner extension (Over & Under Automation tool only):
     * the side(s) this market is currently ASSIGNED to — 'over', 'under'
     * or 'both'. Absent when the market is assigned to neither side (or
     * when the rows come from the monitor's own internal scanner). */
    automationAssignment?: AutoMarketMonitorSide;
};

export const normalizeAutoMarketMonitorThreshold = (value: unknown): number => {
    const numeric = Number(value);
    const source = Number.isFinite(numeric) ? numeric : AUTO_MARKET_MONITOR_THRESHOLD_DEFAULT;
    const clamped = Math.min(
        AUTO_MARKET_MONITOR_THRESHOLD_MAX,
        Math.max(AUTO_MARKET_MONITOR_THRESHOLD_MIN, source)
    );
    // Two-decimal granularity — the UI edits with a 0.1 step.
    return Math.round(clamped * 100) / 100;
};

export const normalizeAutoMarketMonitorSelection = (value: unknown): Record<string, boolean> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
            .filter(([key]) => /^[A-Za-z0-9_.:-]{1,64}$/.test(key))
            .map(([key, enabled]) => [key, enabled !== false])
    );
};

const allStrictlyBelow = (percentages: number[], digits: number[], threshold: number): boolean =>
    digits.every(digit => percentages[digit] < threshold);

const averageOf = (percentages: number[], digits: number[]): number =>
    digits.reduce((sum, digit) => sum + percentages[digit], 0) / digits.length;

const highestOf = (percentages: number[], digits: number[]): number =>
    Math.max(...digits.map(digit => percentages[digit]));

const OVER_MANDATORY_DIGITS = [0, 1, 2, 3];
const UNDER_MANDATORY_DIGITS = [6, 7, 8, 9];
const OVER_ADDITIONAL_DIGIT = 4;
const UNDER_ADDITIONAL_DIGIT = 5;

export const normalizeAutoMarketMonitorSideFilter = (value: unknown): AutoMarketMonitorSide =>
    value === 'over' || value === 'under' ? value : 'both';

/**
 * Evaluate one market's live distribution against the monitor's threshold.
 * Returns a display row either way — a market whose sample is still
 * filling (or whose feed is not live yet) is shown with honest live
 * percentages but never qualifies.
 *
 * `sideFilter` restricts the scan to ONE signal side ('both' scans both).
 * Only the chosen side's mandatory rule decides qualification — a market
 * meeting BOTH rules still qualifies on the chosen side — and the
 * unscanned side's additional indicator and ranking basis are never
 * reported.
 */
export const evaluateAutoMarketMonitorMarket = (
    symbol: string,
    displayName: string,
    group: string,
    snapshot: OverUnderDistributionSnapshot,
    thresholdInput: number,
    subscribed: boolean,
    sideFilterInput: AutoMarketMonitorSide = 'both'
): AutoMarketMonitorRow => {
    const threshold = normalizeAutoMarketMonitorThreshold(thresholdInput);
    const sideFilter = normalizeAutoMarketMonitorSideFilter(sideFilterInput);
    const percentages = snapshot.percentages.length === 10 ? snapshot.percentages : new Array(10).fill(0);
    const overPercentages = OVER_MANDATORY_DIGITS.map(digit => percentages[digit]);
    const underPercentages = UNDER_MANDATORY_DIGITS.map(digit => percentages[digit]);
    const over4Percentage = percentages[OVER_ADDITIONAL_DIGIT];
    const under5Percentage = percentages[UNDER_ADDITIONAL_DIGIT];

    // Mandatory rules on a complete, live sample ONLY. With a side filter,
    // only the chosen side's rule is evaluated — the other side is not
    // scanned at all.
    const overQualified =
        sideFilter !== 'under' && snapshot.ready && allStrictlyBelow(percentages, OVER_MANDATORY_DIGITS, threshold);
    const underQualified =
        sideFilter !== 'over' && snapshot.ready && allStrictlyBelow(percentages, UNDER_MANDATORY_DIGITS, threshold);
    const side: AutoMarketMonitorSide | null = overQualified && underQualified
        ? 'both'
        : overQualified
            ? 'over'
            : underQualified
                ? 'under'
                : null;

    // Additional strength indicators — strictly additive to the mandatory
    // rules above; they can never qualify a market on their own. The
    // unscanned side's indicator is never reported while a filter is
    // active.
    const overAdditional = overQualified && percentages[OVER_ADDITIONAL_DIGIT] < threshold;
    const underAdditional = underQualified && percentages[UNDER_ADDITIONAL_DIGIT] < threshold;
    const additionalSide: AutoMarketMonitorSide | null = overAdditional && underAdditional
        ? 'both'
        : overAdditional
            ? 'over'
            : underAdditional
                ? 'under'
                : null;

    const qualifies = side !== null;
    // Ranking basis: the qualified side's own metrics; for "both", the
    // stronger side (lower worst mandatory percentage). With a side filter
    // the chosen side IS the basis. Non-qualified rows still carry honest
    // live metrics so the order stays stable.
    const basisDigits =
        sideFilter === 'under'
            ? UNDER_MANDATORY_DIGITS
            : sideFilter === 'over'
              ? OVER_MANDATORY_DIGITS
              : side === 'under'
                ? UNDER_MANDATORY_DIGITS
                : side === 'both' &&
                    highestOf(percentages, UNDER_MANDATORY_DIGITS) < highestOf(percentages, OVER_MANDATORY_DIGITS)
                  ? UNDER_MANDATORY_DIGITS
                  : OVER_MANDATORY_DIGITS;
    const additionalDigit = basisDigits === UNDER_MANDATORY_DIGITS ? UNDER_ADDITIONAL_DIGIT : OVER_ADDITIONAL_DIGIT;

    return {
        symbol,
        displayName,
        group,
        groupName: AUTO_MARKET_MONITOR_GROUP_LABELS[group] || group,
        qualifies,
        side,
        additionalSide,
        overPercentages,
        underPercentages,
        over4Percentage,
        under5Percentage,
        overAdditional,
        underAdditional,
        rankBasisWorst: highestOf(percentages, basisDigits),
        rankBasisAverage: averageOf(percentages, basisDigits),
        rankBasisAdditional: percentages[additionalDigit],
        rank: 0,
        sampleSize: snapshot.sampleSize,
        requiredSampleSize: snapshot.requiredSampleSize,
        revision: snapshot.revision,
        updatedAt: snapshot.updatedAt,
        subscribed,
    };
};

/**
 * Deterministic ranking. Qualified markets first (lower qualifying
 * percentages = stronger), with the documented tie-breaking chain. One
 * ranked row per market; `rank` is 1-based and dense.
 */
export const rankAutoMarketMonitorMarkets = (rows: AutoMarketMonitorRow[]): AutoMarketMonitorRow[] => {
    const sorted = [...rows].sort(
        (left, right) =>
            Number(right.qualifies) - Number(left.qualifies) ||
            left.rankBasisWorst - right.rankBasisWorst ||
            left.rankBasisAverage - right.rankBasisAverage ||
            left.rankBasisAdditional - right.rankBasisAdditional ||
            left.symbol.localeCompare(right.symbol) ||
            left.displayName.localeCompare(right.displayName)
    );
    return sorted.map((row, index) => ({ ...row, rank: index + 1 }));
};

/** Human-readable summary of the monitor's settings (used in hints). */
export const describeAutoMarketMonitorSettings = (settings: AutoMarketMonitorSettings): string => {
    const sideText =
        settings.sideFilter === 'over'
            ? 'Only the Over side is scanned: digits 0–3 decide qualification.'
            : settings.sideFilter === 'under'
              ? 'Only the Under side is scanned: digits 6–9 decide qualification.'
              : 'Both sides are scanned.';
    return (
        `Digits 0–3 and 6–9 must EACH sit strictly below ${settings.threshold.toFixed(2)}% for a market to qualify as ` +
        `Strong Over, Strong Under, or Both. ${sideText} Digit 4 (Over) and digit 5 (Under) are additional strength ` +
        `indicators only. Lower qualifying percentages rank stronger — click a market to select it for your own ` +
        `Over/Under operations. The monitor never executes, purchases or initiates trades.`
    );
};
