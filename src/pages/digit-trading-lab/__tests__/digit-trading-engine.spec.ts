jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { DEFAULT_ENTRY_POINT, normalizeFixedEntryPoint } from '../digit-trading-engine';
import {
    applyTradingLabDefaultsV2,
    applyTradingLabDefaultsV3,
    applyTradingLabDefaultsV4,
    calculateNextStake,
    canOpenBeforeSettlement,
    checkBarrierCountCondition,
    checkSecondLeastToLeastCondition,
    clearHotProposalSubscriptions,
    ContractTypeConfig,
    DEFAULT_CONFIG,
    DEFAULT_SESSION,
    DEFAULT_STAKE_LIST,
    discoverDigitMarkets,
    discoverStrategyMarkets,
    getHotProposalKey,
    getLastDigitForSymbol,
    getMarketContractTypes,
    getPreferredAutoMarketCandidateIndex,
    getSettlementSoundId,
    getTickDelay,
    getTrailingBarrierRunLength,
    hasExecutionPrediction,
    isContinuousExecutionMode,
    isPurchaseBlocked,
    isNoReturnProposalError,
    isUnknownContractProposalError,
    loadAllConfigs,
    parseStakeList,
    processTradeResult,
    purchaseDigitContract,
    purchaseDigitContractsBatch,
    resolveParityEntryTrigger,
    rotateAutoMarketsAfterSymbol,
    saveConfig,
    shouldConsumeFastTrigger,
    shouldReplaceScheduledTrade,
    shouldResumeAnalysisAfterCycleReset,
    shouldRetryPurchaseAttempt,
    shouldUseChartFastTickDriver,
    subscribeToContractSettlement,
    waitForPurchaseRetry,
} from '../digit-trading-engine';

const digitsFromCounts = (counts: number[]) => counts.flatMap((count, digit) => Array(count).fill(digit));

describe('Trading Lab entry condition', () => {
    it('defaults Automation to up to two pullbacks and preserves a saved limit of one', () => {
        localStorage.removeItem('digit_trading_lab_config');
        expect(loadAllConfigs().over_under_automation.ouAutomationPullbacks).toBe(2);

        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                over_under_automation: { ouAutomationPullbacks: 1 },
            })
        );
        expect(loadAllConfigs().over_under_automation.ouAutomationPullbacks).toBe(1);
        localStorage.removeItem('digit_trading_lab_config');
    });
    it('loads isolated backward-compatible Matches Tool defaults', () => {
        localStorage.removeItem('digit_trading_lab_config');
        const config = loadAllConfigs().matches_tool;

        expect(config.prediction).toBe('matches');
        expect(config.matchesEntryMode).toBe('ranked');
        expect(config.matchesEntryRank).toBe('most_1');
        expect(config.matchesBarrierMode).toBe('ranked');
        expect(config.matchesBarrierRank).toBe('most_2');
        expect(config.matchesMaximumRuns).toBe(4);
        expect(config.executionMode).toBe('continuous');
        expect(config.matchesScannerMinimumTolerance).toBe(0.1);
        expect(config.matchesScannerTolerance).toBe(0.2);
        expect(config.matchesScannerEnabled).toBe(false);
        expect(config.matchesScannerAutoExecute).toBe(false);
        expect(config.matchesAbortOnToleranceDrift).toBe(true);
        expect(config.matchesAbortTolerance).toBe(0.3);
        expect(config.matchesScannerMarkets).toEqual({});
    });

    it('preserves an existing Matches Tool execution-mode preference', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                matches_tool: { executionMode: 'conditions' },
            })
        );

        expect(loadAllConfigs().matches_tool.executionMode).toBe('conditions');
        localStorage.removeItem('digit_trading_lab_config');
    });

    it('keeps the observed parity independent from the purchased side', () => {
        expect(resolveParityEntryTrigger({ digitTrigger: 'odd' }, 'even')).toBe('odd');
        expect(resolveParityEntryTrigger({ digitTrigger: 'even' }, 'odd')).toBe('even');
    });

    it('preserves legacy parity behavior when no independent trigger was stored', () => {
        expect(resolveParityEntryTrigger({ digitTrigger: 'exact' }, 'odd')).toBe('odd');
        expect(resolveParityEntryTrigger({ digitTrigger: 'exact' }, 'even')).toBe('even');
    });

    it('triggers when the tracked second-least digit becomes least after dropping two percentage points', () => {
        const baseline = digitsFromCounts([5, 7, 11, 11, 11, 11, 11, 11, 11, 11]);
        const initial = checkSecondLeastToLeastCondition(baseline, 100, null);

        expect(initial.triggered).toBe(false);
        expect(initial.newSnapshot.trackedDigit).toBe(1);

        const shifted = digitsFromCounts([5, 4, 14, 11, 11, 11, 11, 11, 11, 11]);
        const result = checkSecondLeastToLeastCondition(shifted, 100, initial.newSnapshot);

        expect(result.triggered).toBe(true);
        expect(result.barrier).toBe(1);
    });

    it('does not trigger before the tracked digit loses two percentage points', () => {
        const baseline = digitsFromCounts([5, 7, 11, 11, 11, 11, 11, 11, 11, 11]);
        const initial = checkSecondLeastToLeastCondition(baseline, 100, null);
        const shifted = digitsFromCounts([7, 6, 11, 11, 11, 11, 11, 11, 11, 10]);

        const result = checkSecondLeastToLeastCondition(shifted, 100, initial.newSnapshot);

        expect(result.triggered).toBe(false);
    });

    it('is edge-triggered and does not repeat against the same distribution', () => {
        const baseline = digitsFromCounts([5, 7, 11, 11, 11, 11, 11, 11, 11, 11]);
        const initial = checkSecondLeastToLeastCondition(baseline, 100, null);
        const shifted = digitsFromCounts([5, 4, 14, 11, 11, 11, 11, 11, 11, 11]);
        const triggered = checkSecondLeastToLeastCondition(shifted, 100, initial.newSnapshot);

        const repeated = checkSecondLeastToLeastCondition(shifted, 100, triggered.newSnapshot);

        expect(repeated.triggered).toBe(false);
    });
});

describe('Trading Lab settlement sounds', () => {
    it('keeps settlement sounds disabled unless the user opts in', () => {
        expect(getSettlementSoundId(1.25, false)).toBeNull();
        expect(getSettlementSoundId(-1, false)).toBeNull();
    });

    it('selects the existing win and loss sounds only for settled profit or loss', () => {
        expect(getSettlementSoundId(1.25, true)).toBe('earned-money');
        expect(getSettlementSoundId(-1, true)).toBe('error');
        expect(getSettlementSoundId(0, true)).toBeNull();
        expect(getSettlementSoundId(Number.NaN, true)).toBeNull();
    });
});

describe('Auto Market Monitor notification settings persistence', () => {
    it('defaults both notification channels ON with Announcement / Severe error when nothing is stored', () => {
        localStorage.removeItem('digit_trading_lab_config');
        const config = loadAllConfigs().over_under;
        expect(config.autoMarketMonitorSoundAlerts).toBe(true);
        expect(config.autoMarketMonitorFoundSound).toBe('announcement');
        expect(config.autoMarketMonitorDisqualifiedSound).toBe('severe-error');
        expect(config.autoMarketMonitorVoiceFound).toBe(true);
        expect(config.autoMarketMonitorVoiceDisqualified).toBe(true);
        expect(config.autoMarketMonitorAnnounceBuffer).toBe(0.1);
    });

    it('round-trips explicit user choices and turns a channel off only on an explicit false', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                over_under: {
                    autoMarketMonitorSoundAlerts: false,
                    autoMarketMonitorFoundSound: 'job-done',
                    autoMarketMonitorDisqualifiedSound: 'error',
                    autoMarketMonitorVoiceFound: false,
                    autoMarketMonitorAnnounceBuffer: 0.5,
                },
            })
        );
        const config = loadAllConfigs().over_under;
        expect(config.autoMarketMonitorSoundAlerts).toBe(false);
        expect(config.autoMarketMonitorFoundSound).toBe('job-done');
        expect(config.autoMarketMonitorDisqualifiedSound).toBe('error');
        expect(config.autoMarketMonitorVoiceFound).toBe(false);
        expect(config.autoMarketMonitorAnnounceBuffer).toBe(0.5);
        // The disqualified voice was never explicitly switched off.
        expect(config.autoMarketMonitorVoiceDisqualified).toBe(true);
        localStorage.removeItem('digit_trading_lab_config');
    });

    it('clamps a stored announcement buffer onto its band and falls back to 0.1 on junk', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                over_under: {
                    autoMarketMonitorAnnounceBuffer: -3,
                },
            })
        );
        expect(loadAllConfigs().over_under.autoMarketMonitorAnnounceBuffer).toBe(0);
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                over_under: {
                    autoMarketMonitorAnnounceBuffer: 9,
                },
            })
        );
        expect(loadAllConfigs().over_under.autoMarketMonitorAnnounceBuffer).toBe(2);
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                over_under: {
                    autoMarketMonitorAnnounceBuffer: 'not-a-number',
                },
            })
        );
        expect(loadAllConfigs().over_under.autoMarketMonitorAnnounceBuffer).toBe(0.1);
        localStorage.removeItem('digit_trading_lab_config');
    });

    it('falls back to the documented sounds when a stored sound id is invalid', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                over_under: {
                    autoMarketMonitorFoundSound: 'not-a-sound',
                    autoMarketMonitorDisqualifiedSound: 42,
                },
            })
        );
        const config = loadAllConfigs().over_under;
        expect(config.autoMarketMonitorFoundSound).toBe('announcement');
        expect(config.autoMarketMonitorDisqualifiedSound).toBe('severe-error');
        localStorage.removeItem('digit_trading_lab_config');
    });
});

describe('Accumulator configuration — zip-faithful fixed stake', () => {
    it('loads accumulators with no money management and the verified accumulator defaults', () => {
        localStorage.removeItem('digit_trading_lab_config');
        const config = loadAllConfigs().accumulators;
        expect(config.mmType).toBe('none');
        // The standalone app's canonical default growth — 3% per tick —
        // drives the chart's growing barriers unless the user changes it.
        expect(config.accumulatorGrowthRate).toBe(0.03);
        expect(config.accumulatorTakeProfitEnabled).toBe(false);
        expect(config.accumulatorTakeProfit).toBe(5);
        expect(config.purchaseDuration).toBe(1);
        expect(config.durationUnit).toBe('t');
        expect(config.executionMode).toBe('continuous');
    });

    it('pins a stale stored money-management selection to none — accumulator stakes can never be MM-driven', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                accumulators: { mmType: 'martingale', mmParam: 2, accumulatorGrowthRate: 0.03 },
            })
        );
        const config = loadAllConfigs().accumulators;
        expect(config.mmType).toBe('none');
        // The stored accumulator-specific settings survive untouched.
        expect(config.accumulatorGrowthRate).toBe(0.03);
        localStorage.removeItem('digit_trading_lab_config');
    });
});

describe('Trading Lab defaults migration v3 — Accumulators default growth 1% → 3%', () => {
    const readBlob = (): Record<string, any> => JSON.parse(localStorage.getItem('digit_trading_lab_config') || '{}');

    it('flips the old implicit 1% default to 3% exactly once and writes the marker', () => {
        localStorage.clear();
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                accumulators: { accumulatorGrowthRate: 0.01, mmType: 'none' },
            })
        );
        const configs = loadAllConfigs();
        // The chart's growing barriers follow the standalone app's
        // canonical 3% per tick unless the user changes it.
        expect(configs.accumulators.accumulatorGrowthRate).toBe(0.03);
        expect(readBlob().accumulators.accumulatorGrowthRate).toBe(0.03);
        expect(readBlob().dtl_defaults_v3_applied).toBe(true);
    });

    it('preserves every explicitly-chosen growth rate other than the old default', () => {
        localStorage.clear();
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                accumulators: { accumulatorGrowthRate: 0.05 },
            })
        );
        expect(loadAllConfigs().accumulators.accumulatorGrowthRate).toBe(0.05);
        expect(readBlob().accumulators.accumulatorGrowthRate).toBe(0.05);
        expect(readBlob().dtl_defaults_v3_applied).toBe(true);
    });

    it('never re-flips after the marker exists — re-choosing 1% sticks', () => {
        localStorage.clear();
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                accumulators: { accumulatorGrowthRate: 0.01 },
            })
        );
        loadAllConfigs(); // first run flips 0.01 → 0.03 + marks
        // The user deliberately re-chooses 1% afterwards.
        const blob = readBlob();
        blob.accumulators.accumulatorGrowthRate = 0.01;
        localStorage.setItem('digit_trading_lab_config', JSON.stringify(blob));
        expect(loadAllConfigs().accumulators.accumulatorGrowthRate).toBe(0.01);
    });

    it('records the marker for a fresh install without touching anything', () => {
        localStorage.clear();
        const configs = loadAllConfigs();
        expect(configs.accumulators.accumulatorGrowthRate).toBe(0.03);
        expect(readBlob().dtl_defaults_v3_applied).toBe(true);
    });

    it('leaves malformed storage untouched without throwing', () => {
        localStorage.clear();
        localStorage.setItem('digit_trading_lab_config', '{ this is not JSON }');
        expect(() => applyTradingLabDefaultsV3()).not.toThrow();
        expect(localStorage.getItem('digit_trading_lab_config')).toBe('{ this is not JSON }');
    });
});

describe('Trading Lab defaults migration v2', () => {
    const readBlob = (): Record<string, any> => JSON.parse(localStorage.getItem('digit_trading_lab_config') || '{}');

    it('loads the new defaults for a fresh install (sound on, duration 1, back-to-back, countdown off)', () => {
        localStorage.clear();
        const configs = loadAllConfigs();
        expect(configs.rise_fall.purchaseDuration).toBe(1);
        expect(configs.rise_fall.executionMode).toBe('continuous');
        expect(configs.even_odd.executionMode).toBe('continuous');
        expect(configs.over_under.executionMode).toBe('continuous');
        expect(configs.rise_fall.riseFallHedgeCountdown).toBe(false);
        // The migration records its marker even for fresh installs so a
        // later explicit choice is never mistaken for the old default.
        expect(readBlob().dtl_defaults_v2_applied).toBe(true);
    });

    it('flips the legacy implicit defaults exactly once and writes the marker', () => {
        localStorage.clear();
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                settlementSoundsEnabled: false,
                rise_fall: { purchaseDuration: 3, executionMode: 'conditions', riseFallHedgeCountdown: true },
                even_odd: { executionMode: 'conditions' },
                over_under: { executionMode: 'conditions' },
                matches_tool: { executionMode: 'conditions' },
            })
        );
        const configs = loadAllConfigs();
        expect(configs.rise_fall.purchaseDuration).toBe(1);
        expect(configs.rise_fall.riseFallHedgeCountdown).toBe(false);
        expect(configs.rise_fall.executionMode).toBe('continuous');
        expect(configs.even_odd.executionMode).toBe('continuous');
        expect(configs.over_under.executionMode).toBe('continuous');
        // The Matches Tool (and every other contract) is untouched.
        expect(configs.matches_tool.executionMode).toBe('conditions');
        // The flipped settlement-sound pref is persisted in the blob.
        expect(readBlob().settlementSoundsEnabled).toBe(true);
        expect(readBlob().dtl_defaults_v2_applied).toBe(true);
    });

    it('never re-flips after the marker exists — explicit re-choices stick', () => {
        localStorage.clear();
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                rise_fall: { purchaseDuration: 3, executionMode: 'conditions' },
            })
        );
        loadAllConfigs(); // first run flips + marks
        // The user deliberately re-chooses the old values afterwards.
        const blob = readBlob();
        blob.rise_fall.purchaseDuration = 3;
        blob.rise_fall.executionMode = 'conditions';
        localStorage.setItem('digit_trading_lab_config', JSON.stringify(blob));
        const configs = loadAllConfigs();
        expect(configs.rise_fall.purchaseDuration).toBe(3);
        expect(configs.rise_fall.executionMode).toBe('conditions');
    });

    it('preserves stored values that differ from the old defaults', () => {
        localStorage.clear();
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                rise_fall: { purchaseDuration: 5, executionMode: 'continuous_recovery_analysis' },
                even_odd: { executionMode: 'continuous' },
            })
        );
        const configs = loadAllConfigs();
        expect(configs.rise_fall.purchaseDuration).toBe(5);
        expect(configs.rise_fall.executionMode).toBe('continuous_recovery_analysis');
        expect(configs.even_odd.executionMode).toBe('continuous');
    });

    it('is idempotent — running it twice changes nothing the second time', () => {
        localStorage.clear();
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                settlementSoundsEnabled: false,
                rise_fall: { purchaseDuration: 3, executionMode: 'conditions' },
            })
        );
        applyTradingLabDefaultsV2();
        const afterFirst = readBlob();
        applyTradingLabDefaultsV2();
        expect(readBlob()).toEqual(afterFirst);
    });

    it('leaves malformed storage untouched without throwing', () => {
        localStorage.clear();
        localStorage.setItem('digit_trading_lab_config', '{ this is not JSON }');
        expect(() => applyTradingLabDefaultsV2()).not.toThrow();
        expect(localStorage.getItem('digit_trading_lab_config')).toBe('{ this is not JSON }');
    });
});

describe('Trading Lab digit barrier count trigger', () => {
    const settings = (overrides: Partial<Parameters<typeof checkBarrierCountCondition>[1]> = {}) => ({
        required: 2,
        matchMode: 'or_more' as const,
        direction: 'below' as const,
        barrier: 3,
        ...overrides,
    });

    it('ships backward-compatible defaults that never hijack the contract prediction', () => {
        expect(DEFAULT_CONFIG.entryPoint.digitTrigger).toBe('exact');
        expect(DEFAULT_CONFIG.entryPoint.barrierCountRequired).toBe(2);
        expect(DEFAULT_CONFIG.entryPoint.barrierCountMatch).toBe('exact');
        expect(DEFAULT_CONFIG.entryPoint.barrierCountDirection).toBe('below');
        expect(DEFAULT_CONFIG.entryPoint.barrierDigit).toBe(4);
    });

    it('restores legacy saved strategies without barrier-count fields using safe defaults', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                over_under: {
                    prediction: 'over',
                    entryPoint: { enabled: true, digitTrigger: 'most_1', lookback: 500 },
                },
            })
        );

        const restored = loadAllConfigs().over_under;

        expect(restored.entryPoint.enabled).toBe(true);
        expect(restored.entryPoint.digitTrigger).toBe('most_1');
        expect(restored.entryPoint.lookback).toBe(500);
        expect(restored.entryPoint.barrierCountRequired).toBe(2);
        expect(restored.entryPoint.barrierCountMatch).toBe('exact');
        expect(restored.entryPoint.barrierCountDirection).toBe('below');
        expect(restored.entryPoint.barrierDigit).toBe(4);
    });

    it('counts only digits strictly above/below the barrier — the barrier itself terminates the run', () => {
        expect(getTrailingBarrierRunLength([9, 2, 1, 0], 'below', 3)).toBe(3);
        expect(getTrailingBarrierRunLength([9, 2, 3, 1, 0], 'below', 3)).toBe(2);
        expect(getTrailingBarrierRunLength([3, 7, 8, 9], 'above', 6)).toBe(3);
        expect(getTrailingBarrierRunLength([7, 6, 9], 'above', 6)).toBe(1);
    });

    it("Test A — exact qualifies on the tick the running count reaches the user's threshold", () => {
        const exactSettings = settings({ matchMode: 'exact' });

        expect(checkBarrierCountCondition([8, 1], exactSettings).matched).toBe(false);
        expect(checkBarrierCountCondition([8, 1, 2], exactSettings).matched).toBe(true);
        expect(checkBarrierCountCondition([8, 1, 2, 0], exactSettings).matched).toBe(false);
        expect(checkBarrierCountCondition([8, 1, 2, 7], exactSettings).matched).toBe(false);
        expect(checkBarrierCountCondition([8, 3, 1], exactSettings).matched).toBe(false);
    });

    it('Test B — or-more stays armed once the minimum is reached but the run has not broken out', () => {
        expect(checkBarrierCountCondition([8, 2, 1], settings()).matched).toBe(false);
    });

    it('Test C — or-more keeps tracking while the run continues beyond the minimum', () => {
        expect(checkBarrierCountCondition([8, 2, 1, 0, 2], settings()).matched).toBe(false);
    });

    it('Test D — or-more qualifies exactly once when the breakout confirms a sufficient run', () => {
        const breakout = checkBarrierCountCondition([8, 2, 1, 0, 6], settings());

        expect(breakout.matched).toBe(true);
        expect(breakout.qualifyingCount).toBe(3);
        expect(checkBarrierCountCondition([8, 2, 1, 0, 6, 4], settings()).matched).toBe(false);
        expect(checkBarrierCountCondition([8, 2, 1, 0, 6, 1], settings()).matched).toBe(false);

        const longRun = settings({ required: 3, barrier: 4 });

        expect(checkBarrierCountCondition([9, 2, 1, 3, 0, 2], longRun).matched).toBe(false);
        const confirmedLongRun = checkBarrierCountCondition([9, 2, 1, 3, 0, 2, 8], longRun);

        expect(confirmedLongRun.matched).toBe(true);
        expect(confirmedLongRun.qualifyingCount).toBe(5);
        expect(checkBarrierCountCondition([9, 2, 1, 3, 0, 2, 8, 5], longRun).matched).toBe(false);
    });

    it('Test E — a breakout before the minimum never qualifies and the lifecycle re-arms', () => {
        const insufficient = settings({ required: 3 });

        expect(checkBarrierCountCondition([8, 1, 2, 7], insufficient).matched).toBe(false);
        expect(checkBarrierCountCondition([8, 1, 2, 7, 5], insufficient).matched).toBe(false);
        expect(checkBarrierCountCondition([8, 1, 2, 7, 1, 0, 2], insufficient).matched).toBe(false);

        const confirmed = checkBarrierCountCondition([8, 1, 2, 7, 1, 0, 2, 9], insufficient);

        expect(confirmed.matched).toBe(true);
        expect(confirmed.qualifyingCount).toBe(3);
    });

    it('Test F — the same run/breakout lifecycle works symmetrically for ABOVE conditions', () => {
        const aboveSettings = settings({ direction: 'above', barrier: 6 });

        expect(checkBarrierCountCondition([3, 7], aboveSettings).matched).toBe(false);
        expect(checkBarrierCountCondition([3, 7, 9], aboveSettings).matched).toBe(false);

        const breakout = checkBarrierCountCondition([3, 7, 9, 4], aboveSettings);

        expect(breakout.matched).toBe(true);
        expect(breakout.qualifyingCount).toBe(2);
        expect(
            checkBarrierCountCondition([3, 7, 6], settings({ matchMode: 'exact', direction: 'above', barrier: 6 }))
                .matched
        ).toBe(false);
    });

    it('Test G — exact fires immediately on the Xth qualifying digit for ABOVE with no breakout', () => {
        const exactAbove = settings({ matchMode: 'exact', direction: 'above', barrier: 6 });

        expect(checkBarrierCountCondition([4, 8], exactAbove).matched).toBe(false);
        expect(checkBarrierCountCondition([4, 8, 7], exactAbove).matched).toBe(true);
        expect(checkBarrierCountCondition([4, 8, 7, 9], exactAbove).matched).toBe(false);
    });

    it('Timeline — Exact 2 BELOW 3 executes on the very tick the second qualifying digit lands', () => {
        const exactSettings = settings({ matchMode: 'exact' });
        const ticks = [8, 5, 2, 6, 2, 1];
        let stream: number[] = [];
        const qualificationTicks: number[] = [];

        ticks.forEach((tick, index) => {
            stream = [...stream, tick];
            if (checkBarrierCountCondition(stream, exactSettings).matched) {
                qualificationTicks.push(index);
            }
        });

        expect(qualificationTicks).toEqual([5]);
    });

    it('Timeline — Or More 2 BELOW 3 stays silent through the run and releases only at the breakout', () => {
        const orMoreSettings = settings();
        const ticks = [2, 1, 0, 7];
        let stream: number[] = [];
        const qualificationTicks: number[] = [];

        ticks.forEach((tick, index) => {
            stream = [...stream, tick];
            if (checkBarrierCountCondition(stream, orMoreSettings).matched) {
                qualificationTicks.push(index);
            }
        });

        expect(qualificationTicks).toEqual([3]);
    });
});

describe('Trading Lab percentage stake', () => {
    const percentageConfig: ContractTypeConfig = {
        ...DEFAULT_CONFIG,
        stakeMode: 'percentage',
        percentageStake: 10,
    };

    it('uses the configured percentage of the current balance', () => {
        expect(calculateNextStake(percentageConfig, DEFAULT_SESSION, 250)).toBe(25);
    });

    it('clamps the configured percentage to the accepted range', () => {
        expect(calculateNextStake({ ...percentageConfig, percentageStake: 200 }, DEFAULT_SESSION, 10)).toBe(10);
        expect(calculateNextStake({ ...percentageConfig, percentageStake: 0 }, DEFAULT_SESSION, 10000)).toBe(1);
    });
});

describe('Trading Lab purchase serialization', () => {
    it('keeps Strategy Builder auto-market monitoring disabled by default', () => {
        expect(DEFAULT_CONFIG.strategyAutoMarkets).toBe(false);
        expect(DEFAULT_CONFIG.executionMode).toBe('conditions');
        expect(DEFAULT_CONFIG.resetStakeEnabled).toBe(true);
        expect(DEFAULT_CONFIG.resetStakeTrigger).toBe('win');
        expect(DEFAULT_CONFIG.resetStakeCount).toBe(1);
        expect(DEFAULT_CONFIG.resetStakeProfitMode).toBe('base_stake');
        expect(DEFAULT_CONFIG.cwrRecoveryMode).toBe('none');
        expect(DEFAULT_CONFIG.entryPoint.enabled).toBe(false);
        expect(DEFAULT_CONFIG.entryPoint.mode).toBe('manual');
        expect(DEFAULT_CONFIG.entryPoint.digitCount).toBe(1);
    });

    it.each(['normal', 'medium', 'fast'] as const)('blocks a second in-flight purchase in %s mode', speed => {
        expect(isPurchaseBlocked(true, speed, false)).toBe(true);
    });

    it('waits for settlement in normal and medium modes only', () => {
        expect(isPurchaseBlocked(false, 'normal', true)).toBe(true);
        expect(isPurchaseBlocked(false, 'medium', true)).toBe(true);
        expect(isPurchaseBlocked(false, 'fast', true)).toBe(false);
    });

    it('keeps the speed ladder ordered: normal pauses, medium runs at half the Normal interval, fast is tick-driven', () => {
        expect(getTickDelay('normal')).toBe(1000);
        // Medium = twice the Normal frequency: the delay is derived from the
        // measured overhead — positive, below Normal's pause, never negative.
        const mediumDelay = getTickDelay('medium');
        expect(mediumDelay).toBeGreaterThan(0);
        expect(mediumDelay).toBeLessThan(getTickDelay('normal'));
        expect(getTickDelay('fast')).toBe(0);
    });

    it('keeps the earliest scheduled execution instead of flickering between timers', () => {
        expect(shouldReplaceScheduledTrade(null, 1000)).toBe(true);
        expect(shouldReplaceScheduledTrade(1000, 1350)).toBe(false);
        expect(shouldReplaceScheduledTrade(1000, 1000)).toBe(false);
        expect(shouldReplaceScheduledTrade(1350, 1000)).toBe(true);
    });

    it('consumes each authoritative fast tick revision exactly once', () => {
        expect(shouldConsumeFastTrigger(4, 5)).toBe(true);
        expect(shouldConsumeFastTrigger(5, 5)).toBe(false);
        expect(shouldConsumeFastTrigger(6, 5)).toBe(false);
    });

    it('uses exactly one fast tick driver for every strategy phase', () => {
        expect(shouldUseChartFastTickDriver('over_under', false, false, false)).toBe(true);
        expect(shouldUseChartFastTickDriver('strategy_builder', false, false, false)).toBe(true);
        expect(shouldUseChartFastTickDriver('strategy_builder', true, false, false)).toBe(false);
        expect(shouldUseChartFastTickDriver('strategy_builder', true, true, false)).toBe(true);
        expect(shouldUseChartFastTickDriver('strategy_builder', false, true, true)).toBe(false);
        expect(shouldUseChartFastTickDriver('strategy_builder', true, true, true)).toBe(false);
    });

    it('prefers another qualified auto market after a completed cycle', () => {
        const candidates = [{ symbol: '1HZ10V' }, { symbol: 'R_25' }, { symbol: 'R_50' }];

        expect(getPreferredAutoMarketCandidateIndex(candidates, null)).toBe(0);
        expect(getPreferredAutoMarketCandidateIndex(candidates, '1HZ10V')).toBe(1);
        expect(getPreferredAutoMarketCandidateIndex([{ symbol: '1HZ10V' }], '1HZ10V')).toBe(0);
    });

    it('rotates fresh auto-market scanning after the previous cycle market', () => {
        const markets = [{ symbol: '1HZ10V' }, { symbol: 'R_25' }, { symbol: 'R_50' }];

        expect(rotateAutoMarketsAfterSymbol(markets, '1HZ10V').map(market => market.symbol)).toEqual([
            'R_25',
            'R_50',
            '1HZ10V',
        ]);
        expect(rotateAutoMarketsAfterSymbol(markets, 'R_50').map(market => market.symbol)).toEqual([
            '1HZ10V',
            'R_25',
            'R_50',
        ]);
        expect(markets.map(market => market.symbol)).toEqual(['1HZ10V', 'R_25', 'R_50']);
    });

    it('documents the speed-mode ladder: only Fast Tick executes settlement-independently, for every money-management type', () => {
        // Normal:   result-serial + 1.2 s pause.
        // Medium:   result-serial + 0 s pause (instant re-entry on settlement).
        // Fast Tick: one purchase at the beginning of every new tick — open
        //            contracts settle in the background and never block the
        //            next purchase (default-bot fastTickExecutionEnabled).
        // The money-management type shapes the stake only — never the cadence.
        (['none', 'martingale', 'add', 'percentage', 'compound_win', 'compound_loss', 'cwr'] as const).forEach(
            mmType => {
                expect(canOpenBeforeSettlement('fast', mmType)).toBe(true);
                expect(canOpenBeforeSettlement('medium', mmType)).toBe(false);
                expect(canOpenBeforeSettlement('normal', mmType)).toBe(false);
            }
        );
    });

    it('keeps Medium result-serial (one trade at a time) while Fast mirrors the default bot overlap', () => {
        expect(canOpenBeforeSettlement('normal', 'none')).toBe(false);
        expect(canOpenBeforeSettlement('medium', 'none')).toBe(false);
        expect(canOpenBeforeSettlement('fast', 'none')).toBe(true);
        expect(canOpenBeforeSettlement('medium', 'martingale')).toBe(false);
        expect(canOpenBeforeSettlement('fast', 'percentage')).toBe(true);
        expect(canOpenBeforeSettlement('normal', 'cwr')).toBe(false);
        expect(canOpenBeforeSettlement('medium', 'cwr')).toBe(false);
        expect(canOpenBeforeSettlement('fast', 'cwr')).toBe(true);
    });

    it('retries proposal failures but never retries an ambiguous submitted buy', () => {
        expect(shouldRetryPurchaseAttempt('Proposal failed: socket closed')).toBe(true);
        expect(shouldRetryPurchaseAttempt('Proposal rejected: rate limit')).toBe(true);
        expect(shouldRetryPurchaseAttempt('Buy failed: socket closed')).toBe(false);
        expect(shouldRetryPurchaseAttempt('Buy rejected: price moved')).toBe(false);
        // An explicit Deriv answer naming the proposal id as unknown means no
        // contract was created — re-purchasing from a fresh proposal is safe.
        expect(shouldRetryPurchaseAttempt('Buy rejected: Unknown contract proposal')).toBe(true);
        expect(shouldRetryPurchaseAttempt('Buy rejected: Unknown contract proposal.')).toBe(true);
        // The hedge-batch path keeps its own (unchanged) retry vocabulary.
        expect(shouldRetryPurchaseAttempt('Hedge buy failed: Unknown contract proposal')).toBe(false);
        expect(isUnknownContractProposalError('Unknown contract proposal.')).toBe(true);
        expect(isUnknownContractProposalError('Buy rejected: UnknownContractProposal')).toBe(true);
        expect(isUnknownContractProposalError('Insufficient balance')).toBe(false);
        // The no-return proposal rejection — a market-odds skip, not a
        // session failure. Whitespace/case tolerant, prefix tolerant.
        expect(isNoReturnProposalError('Proposal rejected: This contract offers no return.')).toBe(true);
        expect(isNoReturnProposalError('This contract offers no return')).toBe(true);
        expect(isNoReturnProposalError('Proposal rejected:  This  contract  OFFERS  NO  RETURN.')).toBe(true);
        expect(isNoReturnProposalError('Proposal rejected: InputValidationFailed')).toBe(false);
        expect(isNoReturnProposalError('Insufficient funds')).toBe(false);
        expect(isNoReturnProposalError('')).toBe(false);
    });
});

describe('Trading Lab money management', () => {
    const cwrConfig: ContractTypeConfig = {
        ...DEFAULT_CONFIG,
        mmType: 'cwr',
        mmParam: 2,
        cwrRecoveryMode: 'martingale',
        cwrRecoveryMultiplier: 2,
        activationTrigger: 'loss',
        activationCount: 1,
        resetStakeEnabled: false,
    };

    it('anchors martingale to base stake and advances after every qualifying result once activated', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'martingale' as const,
            mmParam: 2,
            activationTrigger: 'loss' as const,
            activationCount: 2,
        };

        expect(calculateNextStake(config, { ...DEFAULT_SESSION, consecutiveLosses: 1, currentStake: 9 }, 100)).toBe(
            0.35
        );
        expect(calculateNextStake(config, { ...DEFAULT_SESSION, consecutiveLosses: 2, currentStake: 9 }, 100)).toBe(
            0.7
        );
        expect(calculateNextStake(config, { ...DEFAULT_SESSION, consecutiveLosses: 3, currentStake: 9 }, 100)).toBe(
            1.4
        );
        expect(calculateNextStake(config, { ...DEFAULT_SESSION, consecutiveLosses: 4, currentStake: 9 }, 100)).toBe(
            2.8
        );
    });

    it('uses the current available balance when percentage MM activates', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'percentage' as const,
            mmParam: 12.5,
            activationTrigger: 'loss' as const,
            activationCount: 1,
        };

        expect(calculateNextStake(config, { ...DEFAULT_SESSION, consecutiveLosses: 1 }, 80)).toBe(10);
    });

    it('uses the same threshold progression for win-triggered martingale', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'martingale' as const,
            mmParam: 3,
            activationTrigger: 'win' as const,
            activationCount: 2,
        };

        expect(calculateNextStake(config, { ...DEFAULT_SESSION, consecutiveWins: 1 }, 100)).toBe(0.35);
        expect(calculateNextStake(config, { ...DEFAULT_SESSION, consecutiveWins: 2 }, 100)).toBe(1.05);
        expect(calculateNextStake(config, { ...DEFAULT_SESSION, consecutiveWins: 3 }, 100)).toBe(3.15);
    });

    it('compounds all qualifying win profit from the effective base stake', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'compound_win' as const,
            activationTrigger: 'win' as const,
            activationCount: 2,
        };
        const session = {
            ...DEFAULT_SESSION,
            consecutiveWins: 2,
            consecutiveWinProfit: 0.48,
            currentStake: 8,
        };

        expect(calculateNextStake(config, session, 100)).toBe(0.83);
    });

    it('adds the loss streak once and resets compound loss after a win', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'compound_loss' as const,
            activationTrigger: 'loss' as const,
            activationCount: 1,
        };
        const afterLoss = processTradeResult(-0.35, config, DEFAULT_SESSION).session;
        expect(calculateNextStake(config, afterLoss, 100)).toBe(0.7);

        const afterWin = processTradeResult(0.2, config, afterLoss).session;
        expect(afterWin.lossStreakAccumulatedLoss).toBe(0);
        expect(calculateNextStake(config, afterWin, 100)).toBe(0.35);
    });

    it('honours a configurable recovery-win activation count', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'martingale' as const,
            mmParam: 2,
            activationTrigger: 'recovery_win' as const,
            activationCount: 2,
        };
        const recovery = { ...DEFAULT_SESSION, isRecoveryMode: true, recoveryWins: 1 };

        expect(calculateNextStake(config, recovery, 100)).toBe(0.35);
        expect(calculateNextStake(config, { ...recovery, recoveryWins: 2 }, 100)).toBe(0.7);
        expect(calculateNextStake(config, { ...recovery, recoveryWins: 3 }, 100)).toBe(1.4);
    });

    it('classifies both back-to-back execution modes without changing condition mode', () => {
        expect(isContinuousExecutionMode('conditions')).toBe(false);
        expect(isContinuousExecutionMode('continuous')).toBe(true);
        expect(isContinuousExecutionMode('continuous_recovery_analysis')).toBe(true);
    });

    it('releases continuous execution only when a configured cycle actually resets', () => {
        expect(shouldResumeAnalysisAfterCycleReset('continuous_recovery_analysis', true)).toBe(true);
        expect(shouldResumeAnalysisAfterCycleReset('continuous_recovery_analysis', false)).toBe(false);
        expect(shouldResumeAnalysisAfterCycleReset('continuous', true)).toBe(false);
    });

    it('reports a cycle reset when cycle-relative profit reaches the configured reset target', () => {
        const result = processTradeResult(
            0.5,
            {
                ...DEFAULT_CONFIG,
                mmType: 'martingale',
                takeProfit: 0,
                resetStakeEnabled: true,
                resetStakeTrigger: 'profit_gte',
                resetStakeProfitMode: 'custom',
                resetStakeProfitThreshold: 0.5,
            },
            {
                ...DEFAULT_SESSION,
                sessionPnl: 10,
                mmCycleStartPnl: 10,
                currentStake: 0.7,
            },
            100
        );

        expect(result.mmCycleJustReset).toBe(true);
        expect(result.session.currentStake).toBe(0.35);
        expect(result.session.mmCycleStartPnl).toBe(10.5);
    });

    it.each([
        ['martingale', 0.7],
        ['add', 0.7],
        ['percentage', 0.7],
        ['compound_win', 0.7],
        ['compound_loss', 0.7],
    ] as const)('uses base stake as the Profit >= X reset threshold for %s', (mmType, currentStake) => {
        const result = processTradeResult(
            0.35,
            {
                ...DEFAULT_CONFIG,
                mmType,
                activationTrigger: 'loss',
                resetStakeEnabled: true,
                resetStakeTrigger: 'profit_gte',
                resetStakeProfitMode: 'base_stake',
            },
            {
                ...DEFAULT_SESSION,
                currentStake,
                sessionPnl: 4,
                mmCycleStartPnl: 4,
            },
            100
        );

        expect(result.mmCycleJustReset).toBe(true);
        expect(result.session.currentStake).toBe(0.35);
        expect(result.session.mmCycleStartPnl).toBe(4.35);
    });

    it('waits for the manual Profit >= X threshold and never resets mid-recovery', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'martingale' as const,
            resetStakeEnabled: true,
            resetStakeTrigger: 'profit_gte' as const,
            resetStakeProfitMode: 'custom' as const,
            resetStakeProfitThreshold: 1,
        };
        const belowThreshold = processTradeResult(0.99, config, DEFAULT_SESSION, 100);
        const recoverySession = {
            ...DEFAULT_SESSION,
            isRecoveryMode: true,
            sessionPnl: 1,
            currentStake: 0.7,
        };
        const inRecovery = processTradeResult(0.2, config, recoverySession, 100);

        expect(belowThreshold.mmCycleJustReset).toBe(false);
        expect(inRecovery.mmCycleJustReset).toBe(false);
    });

    it('uses the effective percentage base stake for the Profit >= X threshold', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'add' as const,
            stakeMode: 'percentage' as const,
            percentageStake: 10,
            takeProfit: 0,
            resetStakeEnabled: true,
            resetStakeTrigger: 'profit_gte' as const,
            resetStakeProfitMode: 'base_stake' as const,
        };

        expect(processTradeResult(9.99, config, DEFAULT_SESSION, 100).mmCycleJustReset).toBe(false);
        expect(processTradeResult(10, config, DEFAULT_SESSION, 100).mmCycleJustReset).toBe(true);
    });

    it('keeps martingale progressing after losses and resets after the default managed win', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'martingale' as const,
            mmParam: 2,
            activationTrigger: 'loss' as const,
            activationCount: 1,
        };

        const firstLoss = processTradeResult(-0.35, config, DEFAULT_SESSION).session;
        expect(calculateNextStake(config, firstLoss, 100)).toBe(0.7);

        const secondLoss = processTradeResult(-0.7, config, firstLoss).session;
        expect(calculateNextStake(config, secondLoss, 100)).toBe(1.4);
        expect(secondLoss.mmResetLosses).toBe(1);

        const recoveryWin = processTradeResult(0.9, config, secondLoss).session;
        expect(calculateNextStake(config, recoveryWin, 100)).toBe(0.35);
        expect(recoveryWin.consecutiveLosses).toBe(0);
        expect(recoveryWin.mmCycleStartTrades).toBe(3);
    });

    it('resets after the configured number of managed losses without counting the activation loss', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'martingale' as const,
            mmParam: 2,
            activationTrigger: 'loss' as const,
            activationCount: 1,
            resetStakeTrigger: 'loss' as const,
            resetStakeCount: 2,
        };

        const activationLoss = processTradeResult(-0.35, config, DEFAULT_SESSION).session;
        expect(activationLoss.mmResetLosses).toBe(0);
        const firstManagedLoss = processTradeResult(-0.7, config, activationLoss).session;
        expect(firstManagedLoss.mmResetLosses).toBe(1);
        const secondManagedLoss = processTradeResult(-1.4, config, firstManagedLoss).session;

        expect(secondManagedLoss.mmResetLosses).toBe(0);
        expect(secondManagedLoss.mmCycleStartTrades).toBe(3);
        expect(calculateNextStake(config, secondManagedLoss, 100)).toBe(0.35);
    });

    it('retains uninterrupted progression when automatic reset is disabled', () => {
        const config = {
            ...DEFAULT_CONFIG,
            mmType: 'martingale' as const,
            mmParam: 2,
            activationTrigger: 'loss' as const,
            activationCount: 1,
            resetStakeEnabled: false,
        };
        const firstLoss = processTradeResult(-0.35, config, DEFAULT_SESSION).session;
        const secondLoss = processTradeResult(-0.7, config, firstLoss).session;

        expect(calculateNextStake(config, secondLoss, 100)).toBe(1.4);
    });

    it('compounds CWR wins by adding each actual settled profit to the active stake', () => {
        const firstWin = processTradeResult(0.2, cwrConfig, DEFAULT_SESSION, 100);
        const secondWin = processTradeResult(0.1, cwrConfig, firstWin.session, 100);

        expect(firstWin.session.currentStake).toBe(0.55);
        expect(secondWin.session.currentStake).toBe(0.65);
        expect(secondWin.session.cwrCompoundedStake).toBe(0.65);
        expect(firstWin.mmCycleJustReset).toBe(false);
    });

    it('waits for the configured activation rule, then derives recovery from base stake', () => {
        const config = { ...cwrConfig, activationCount: 2 };
        const afterWin = processTradeResult(0.4, config, DEFAULT_SESSION, 100).session;
        const firstLoss = processTradeResult(-0.39, config, afterWin, 100);
        const secondLoss = processTradeResult(-0.8, config, firstLoss.session, 100);

        expect(firstLoss.session.isRecoveryMode).toBe(false);
        expect(firstLoss.session.currentStake).toBe(0.75);
        expect(secondLoss.session.isRecoveryMode).toBe(true);
        expect(secondLoss.session.currentStake).toBe(0.7);
    });

    it.each([
        ['none', 0.35, 0.35],
        ['add_fixed', 1.35, 2.35],
        ['percentage_balance', 2, 2],
    ] as const)('supports %s as the CWR recovery strategy', (mode, firstStake, secondStake) => {
        const config = {
            ...cwrConfig,
            cwrRecoveryMode: mode,
            cwrRecoveryMultiplier: mode === 'percentage_balance' ? 2 : 1,
        };
        const afterWin = processTradeResult(0.4, config, DEFAULT_SESSION, 100).session;
        const firstLoss = processTradeResult(-0.39, config, afterWin, 100);
        const secondLoss = processTradeResult(-0.8, config, firstLoss.session, 100);

        expect(firstLoss.session.currentStake).toBe(firstStake);
        expect(secondLoss.session.currentStake).toBe(secondStake);
    });

    it.each([
        ['martingale', 1.4],
        ['add_fixed', 2.35],
    ] as const)('anchors %s recovery to base stake even when prior stake state is stale', (mode, expectedStake) => {
        const config = {
            ...cwrConfig,
            cwrRecoveryMode: mode,
            cwrRecoveryMultiplier: mode === 'martingale' ? 2 : 1,
        };
        const staleRecoverySession = {
            ...DEFAULT_SESSION,
            isRecoveryMode: true,
            currentStake: 99,
            cwrCompoundedStake: 88,
            cwrRecoveryLevel: 1,
        };
        const result = processTradeResult(-1, config, staleRecoverySession, 100);

        expect(result.session.cwrRecoveryLevel).toBe(2);
        expect(result.session.currentStake).toBe(expectedStake);
    });

    it('derives percentage recovery only from the current account balance', () => {
        const config = {
            ...cwrConfig,
            cwrRecoveryMode: 'percentage_balance' as const,
            cwrRecoveryMultiplier: 2,
        };
        const staleRecoverySession = {
            ...DEFAULT_SESSION,
            isRecoveryMode: true,
            currentStake: 99,
            cwrCompoundedStake: 88,
            cwrRecoveryLevel: 4,
        };

        expect(processTradeResult(-1, config, staleRecoverySession, 250).session.currentStake).toBe(5);
    });

    it('keeps CWR recovery active after a win when no reset rule is enabled', () => {
        const afterWin = processTradeResult(0.4, cwrConfig, DEFAULT_SESSION, 100).session;
        const afterLoss = processTradeResult(-0.39, cwrConfig, afterWin, 100).session;
        const recovered = processTradeResult(0.1, cwrConfig, afterLoss, 100);

        expect(recovered.mmCycleJustReset).toBe(false);
        expect(recovered.session.currentStake).toBe(0.7);
        expect(recovered.session.isRecoveryMode).toBe(true);
    });

    it('uses the selected reset rule to finish CWR recovery', () => {
        const config = {
            ...cwrConfig,
            takeProfit: 0,
            resetStakeEnabled: true,
            resetStakeTrigger: 'win' as const,
            resetStakeCount: 1,
        };
        const afterLoss = processTradeResult(-0.35, config, DEFAULT_SESSION, 100).session;
        const recoveryWin = processTradeResult(0.1, config, afterLoss, 100);

        expect(recoveryWin.mmCycleJustReset).toBe(true);
        expect(recoveryWin.session.currentStake).toBe(0.35);
        expect(recoveryWin.session.isRecoveryMode).toBe(false);
        expect(shouldResumeAnalysisAfterCycleReset('continuous_recovery_analysis', recoveryWin.mmCycleJustReset)).toBe(
            true
        );
    });

    it('resets after one configured recovery loss without counting the activation loss', () => {
        const config = {
            ...cwrConfig,
            takeProfit: 0,
            resetStakeEnabled: true,
            resetStakeTrigger: 'loss' as const,
            resetStakeCount: 1,
        };
        const activationLoss = processTradeResult(-0.35, config, DEFAULT_SESSION, 100);
        const recoveryLoss = processTradeResult(-0.7, config, activationLoss.session, 100);

        expect(activationLoss.session.isRecoveryMode).toBe(true);
        expect(activationLoss.session.currentStake).toBe(0.7);
        expect(activationLoss.session.mmResetLosses).toBe(0);
        expect(recoveryLoss.mmCycleJustReset).toBe(true);
        expect(recoveryLoss.session.currentStake).toBe(0.35);
        expect(recoveryLoss.session.isRecoveryMode).toBe(false);
        expect(shouldResumeAnalysisAfterCycleReset('continuous_recovery_analysis', recoveryLoss.mmCycleJustReset)).toBe(
            true
        );
    });

    it('uses the shared cycle-relative profit reset during active CWR recovery', () => {
        const config = {
            ...cwrConfig,
            takeProfit: 0,
            resetStakeEnabled: true,
            resetStakeTrigger: 'profit_gte',
            resetStakeProfitMode: 'base_stake',
        } as const;
        const recoverySession = {
            ...DEFAULT_SESSION,
            isRecoveryMode: true,
            cwrRecoveryLevel: 2,
            currentStake: 1.4,
            sessionPnl: 10.2,
            mmCycleStartPnl: 10,
        };
        const result = processTradeResult(0.15, config, recoverySession, 100);

        expect(result.mmCycleJustReset).toBe(true);
        expect(result.session.currentStake).toBe(0.35);
        expect(result.session.isRecoveryMode).toBe(false);
        expect(result.session.mmCycleStartPnl).toBe(10.35);
    });

    it('starts every reset CWR cycle with identical actual-profit compounding', () => {
        const resetConfig = {
            ...cwrConfig,
            resetStakeEnabled: true,
            resetStakeTrigger: 'profit_gte' as const,
            resetStakeProfitMode: 'custom' as const,
            resetStakeProfitThreshold: 0.2,
        };
        const firstCycleWin = processTradeResult(0.2, resetConfig, DEFAULT_SESSION, 100);
        const secondCycleWin = processTradeResult(
            0.1,
            { ...resetConfig, resetStakeProfitThreshold: 1 },
            firstCycleWin.session,
            100
        );

        expect(firstCycleWin.mmCycleJustReset).toBe(true);
        expect(secondCycleWin.session.currentStake).toBe(0.45);
        expect(secondCycleWin.session.consecutiveWins).toBe(1);
    });
});

describe('Trading Lab risk limits', () => {
    it('stops after the configured number of settled trades', () => {
        const result = processTradeResult(0.1, { ...DEFAULT_CONFIG, tradeLimit: 1 }, DEFAULT_SESSION);

        expect(result.shouldStop).toBe(true);
        expect(result.stopReason).toBe('Trade limit reached');
        expect(result.session.totalTrades).toBe(1);
    });

    it('keeps the existing unlimited behavior when the trade limit is zero', () => {
        const result = processTradeResult(0.1, { ...DEFAULT_CONFIG, tradeLimit: 0 }, DEFAULT_SESSION);

        expect(result.shouldStop).toBe(false);
    });
});

describe('Trading Lab proposal payloads', () => {
    it('matches numeric Deriv settlement IDs to string purchase IDs without fabricating a timeout result', async () => {
        let messageHandler: ((message: unknown) => void) | null = null;
        const send = jest.fn().mockResolvedValue({});
        (
            api_base as unknown as {
                api: {
                    send: jest.Mock;
                    onMessage: jest.Mock;
                };
            }
        ).api = {
            send,
            onMessage: jest.fn(() => ({
                subscribe: jest.fn((handler: (message: unknown) => void) => {
                    messageHandler = handler;
                    return { unsubscribe: jest.fn() };
                }),
            })),
        };
        const onSettled = jest.fn();
        const settlement = subscribeToContractSettlement('12345', onSettled, 60_000);

        (messageHandler as ((message: unknown) => void) | null)?.({
            data: {
                proposal_open_contract: {
                    contract_id: 12345,
                    is_sold: 1,
                    status: 'won',
                    profit: '0.25',
                },
            },
        });

        expect(onSettled).toHaveBeenCalledWith(0.25, expect.objectContaining({ contract_id: 12345, is_sold: 1 }));
        settlement.unsubscribe();
    });

    it('keys hot proposals by every field that changes contract pricing', () => {
        const base = {
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.35,
            contractType: 'DIGITOVER',
            barrier: 5,
            duration: 1,
            durationUnit: 't' as const,
        };

        expect(getHotProposalKey(base)).not.toBe(getHotProposalKey({ ...base, symbol: 'R_50' }));
        expect(getHotProposalKey(base)).not.toBe(getHotProposalKey({ ...base, stake: 0.7 }));
        expect(getHotProposalKey(base)).not.toBe(getHotProposalKey({ ...base, barrier: 4 }));
    });

    it('bounds live hot proposal streams and evicts the least recently used', async () => {
        // A money-management progression walks through different stakes —
        // each stake owns one subscribed stream. Past the 8-stream bound
        // the least recently used stream is forgotten server-side while
        // every purchase still succeeds.
        const unsubscribe = jest.fn();
        let proposalSeq = 0;
        const send = jest.fn((request: Record<string, unknown>) => {
            if ('forget' in request) return Promise.resolve({ forget: true });
            if ('buy' in request) {
                return Promise.resolve({ buy: { contract_id: `contract-${String(request.buy)}`, buy_price: '0.35' } });
            }
            proposalSeq += 1;
            return Promise.resolve({
                proposal: { id: `proposal-${proposalSeq}`, ask_price: '0.35' },
                subscription: { id: `sub-${proposalSeq}` },
            });
        });
        (
            api_base as unknown as {
                api: {
                    send: jest.Mock;
                    onMessage: jest.Mock;
                };
            }
        ).api = {
            send,
            onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe })) })),
        };

        const purchaseWithStake = (stake: number) =>
            purchaseDigitContract(
                {
                    symbol: 'R_100',
                    currency: 'USD',
                    stake,
                    contractType: 'DIGITEVEN',
                    duration: 1,
                    durationUnit: 't',
                },
                { useHotProposal: true }
            );

        // Nine distinct stakes — one past the stream limit.
        const stakes = [0.35, 0.36, 0.37, 0.38, 0.39, 0.4, 0.41, 0.42, 0.43];
        for (const stake of stakes) {
            const result = await purchaseWithStake(stake);
            expect(result?.error).toBeUndefined();
        }

        // The very first stream (stake 0.35 — the least recently used) must
        // have been forgotten once the ninth stream pushed the set past 8.
        const forgetCalls = send.mock.calls
            .map(call => call[0] as Record<string, unknown>)
            .filter(request => 'forget' in request);
        expect(forgetCalls.length).toBe(1);
        expect(forgetCalls[0].forget).toBe('sub-2'); // First fresh quote precedes its warm stream.

        clearHotProposalSubscriptions();
        expect(unsubscribe).toHaveBeenCalled();
    });

    it('opens a subscribed hot proposal stream after accepting a Fast Tick purchase', async () => {
        const unsubscribe = jest.fn();
        const send = jest
            .fn()
            .mockResolvedValueOnce({
                proposal: { id: 'hot-proposal-1', ask_price: '0.35' },
            })
            .mockResolvedValueOnce({ buy: { contract_id: 'hot-contract-1', buy_price: '0.35' } })
            .mockResolvedValueOnce({
                proposal: { id: 'hot-proposal-2', ask_price: '0.35' },
                subscription: { id: 'hot-sub-1' },
            });
        (
            api_base as unknown as {
                api: {
                    send: jest.Mock;
                    onMessage: jest.Mock;
                };
            }
        ).api = {
            send,
            onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe })) })),
        };

        await purchaseDigitContract(
            {
                symbol: 'R_100',
                currency: 'USD',
                stake: 0.35,
                contractType: 'DIGITEVEN',
                duration: 1,
                durationUnit: 't',
            },
            { useHotProposal: true }
        );

        expect(send.mock.calls[0][0]).toMatchObject({ proposal: 1 });
        expect(send.mock.calls[0][0].subscribe).toBeUndefined();
        expect(send.mock.calls[1][0]).toEqual({ buy: 'hot-proposal-1', price: 0.35 });
        expect(send.mock.calls[2][0]).toMatchObject({ proposal: 1, subscribe: 1 });
        clearHotProposalSubscriptions();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('never buys a stale hot proposal — the quiet stream is re-armed and the purchase continues', async () => {
        const unsubscribe = jest.fn();
        const subscribers: Array<(frame: { data: any }) => void> = [];
        let proposalSeq = 0;
        const send = jest.fn((request: Record<string, unknown>) => {
            if ('forget' in request) return Promise.resolve({ forget: true });
            if ('buy' in request) {
                return Promise.resolve({ buy: { contract_id: `contract-${String(request.buy)}`, buy_price: '0.35' } });
            }
            proposalSeq += 1;
            const subscribed = request.subscribe === 1;
            return Promise.resolve({
                proposal: { id: subscribed ? `hot-${proposalSeq}` : `fresh-${proposalSeq}`, ask_price: '0.35' },
                ...(subscribed ? { subscription: { id: `hot-sub-${proposalSeq}` } } : {}),
            });
        });
        (api_base as unknown as { api: unknown }).api = {
            send,
            onMessage: jest.fn(() => ({
                subscribe: jest.fn((handler: (frame: { data: any }) => void) => {
                    subscribers.push(handler);
                    return { unsubscribe };
                }),
            })),
        };

        const nowSpy = jest.spyOn(Date, 'now');
        try {
            nowSpy.mockReturnValue(1_000_000);
            const params = {
                symbol: 'R_100',
                currency: 'USD',
                stake: 0.35,
                contractType: 'DIGITEVEN' as const,
                duration: 1,
                durationUnit: 't' as const,
            };

            // First purchase uses one fresh quote, then warms its stream.
            const first = await purchaseDigitContract(params, { useHotProposal: true });
            expect(first?.error).toBeUndefined();
            expect(send.mock.calls[1][0]).toEqual({ buy: 'fresh-1', price: 0.35 });
            // Warming is deliberately outside the accepted purchase promise.
            for (let turn = 0; turn < 4; turn++) await Promise.resolve();

            // One more proposal push arrives, then the stream goes quiet while
            // time advances past the freshness window (server-side the quoted
            // id is already dead).
            subscribers[0]?.({
                data: {
                    msg_type: 'proposal',
                    proposal: { id: 'stale-1', ask_price: '0.35' },
                    subscription: { id: 'hot-sub-2' },
                },
            });
            nowSpy.mockReturnValue(1_000_000 + 5_000);

            // The second purchase must NEVER buy the dead id: the quiet stream
            // is re-armed without delaying the independent fresh request.
            const second = await purchaseDigitContract(params, { useHotProposal: true });
            expect(second?.error).toBeUndefined();
            const boughtIds = send.mock.calls
                .filter(call => 'buy' in (call[0] as Record<string, unknown>))
                .map(call => String((call[0] as Record<string, unknown>).buy));
            expect(boughtIds).toEqual(['fresh-1', 'fresh-4']);
            const forgetCalls = send.mock.calls
                .map(call => call[0] as Record<string, unknown>)
                .filter(request => 'forget' in request);
            expect(forgetCalls).toEqual([expect.objectContaining({ forget: 'hot-sub-2' })]);
            const subscribedRequests = send.mock.calls
                .map(call => call[0] as Record<string, unknown>)
                .filter(request => request.proposal === 1 && request.subscribe === 1);
            expect(subscribedRequests.length).toBe(2);
        } finally {
            nowSpy.mockRestore();
            clearHotProposalSubscriptions();
            expect(unsubscribe).toHaveBeenCalled();
        }
    });

    it('falls back to the fresh proposal request while the re-armed stream is still initializing', async () => {
        const unsubscribe = jest.fn();
        const subscribers: Array<(frame: { data: any }) => void> = [];
        let proposalSeq = 0;
        let hangRearm = false;
        const send = jest.fn((request: Record<string, unknown>) => {
            if ('forget' in request) return Promise.resolve({ forget: true });
            if ('buy' in request) {
                return Promise.resolve({ buy: { contract_id: `contract-${String(request.buy)}`, buy_price: '0.35' } });
            }
            if (hangRearm && request.subscribe === 1) return new Promise<never>(() => undefined);
            proposalSeq += 1;
            const subscribed = request.subscribe === 1;
            return Promise.resolve({
                proposal: { id: subscribed ? `hot-${proposalSeq}` : `fresh-${proposalSeq}`, ask_price: '0.35' },
                ...(subscribed ? { subscription: { id: `hot-sub-${proposalSeq}` } } : {}),
            });
        });
        (api_base as unknown as { api: unknown }).api = {
            send,
            onMessage: jest.fn(() => ({
                subscribe: jest.fn((handler: (frame: { data: any }) => void) => {
                    subscribers.push(handler);
                    return { unsubscribe };
                }),
            })),
        };

        const nowSpy = jest.spyOn(Date, 'now');
        try {
            nowSpy.mockReturnValue(1_000_000);
            const params = {
                symbol: 'R_100',
                currency: 'USD',
                stake: 0.35,
                contractType: 'DIGITEVEN' as const,
                duration: 1,
                durationUnit: 't' as const,
            };

            const first = await purchaseDigitContract(params, { useHotProposal: true });
            expect(first?.error).toBeUndefined();

            // Let post-acceptance warm-up finish before simulating a quiet stream.
            for (let turn = 0; turn < 4; turn++) await Promise.resolve();
            subscribers[0]?.({
                data: {
                    msg_type: 'proposal',
                    proposal: { id: 'stale-1', ask_price: '0.35' },
                    subscription: { id: 'hot-sub-2' },
                },
            });
            nowSpy.mockReturnValue(1_000_000 + 5_000);
            hangRearm = true;

            // The re-arm never answers — the purchase uses a fresh request
            // immediately and still succeeds, without waiting on the stream.
            const second = await purchaseDigitContract(params, { useHotProposal: true });
            expect(second?.error).toBeUndefined();
            const boughtIds = send.mock.calls
                .filter(call => 'buy' in (call[0] as Record<string, unknown>))
                .map(call => String((call[0] as Record<string, unknown>).buy));
            expect(boughtIds).toEqual(['fresh-1', 'fresh-3']);
            const freshRequests = send.mock.calls
                .map(call => call[0] as Record<string, unknown>)
                .filter(request => request.proposal === 1 && request.subscribe !== 1);
            expect(freshRequests.length).toBe(2);
            const forgetCalls = send.mock.calls
                .map(call => call[0] as Record<string, unknown>)
                .filter(request => 'forget' in request);
            expect(forgetCalls).toEqual([expect.objectContaining({ forget: 'hot-sub-2' })]);
        } finally {
            nowSpy.mockRestore();
            clearHotProposalSubscriptions();
        }
    });

    it('recovers an unknown-proposal buy rejection with one immediate fresh proposal and buy', async () => {
        const send = jest
            .fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-1', ask_price: '0.35' } })
            .mockResolvedValueOnce({
                error: { code: 'UnknownContractProposal', message: 'Unknown contract proposal.' },
            })
            .mockResolvedValueOnce({ proposal: { id: 'p-2', ask_price: '0.36' } })
            .mockResolvedValueOnce({
                buy: { contract_id: 'c-2', buy_price: '0.36', payout: '0.70', balance_after: '100' },
            });
        (api_base as unknown as { api: unknown }).api = { send };

        const result = await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.35,
            contractType: 'DIGITEVEN',
            duration: 1,
            durationUnit: 't',
        });

        expect(result?.error).toBeUndefined();
        expect(result?.contract_id).toBe('c-2');
        expect(result?.buy_price).toBe(0.36);
        expect(send).toHaveBeenCalledTimes(4);
        expect(send.mock.calls[1][0]).toEqual({ buy: 'p-1', price: 0.35 });
        expect(send.mock.calls[2][0]).toEqual(expect.objectContaining({ proposal: 1 }));
        expect(send.mock.calls[3][0]).toEqual({ buy: 'p-2', price: 0.36 });
    });

    it('surfaces a proposal rejection honestly when the unknown-proposal recovery itself fails', async () => {
        const send = jest
            .fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-9', ask_price: '0.35' } })
            .mockResolvedValueOnce({
                error: { code: 'UnknownContractProposal', message: 'Unknown contract proposal.' },
            })
            .mockResolvedValueOnce({ error: { code: 'RateLimit', message: 'Too many requests' } });
        (api_base as unknown as { api: unknown }).api = { send };

        const result = await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.35,
            contractType: 'DIGITEVEN',
            duration: 1,
            durationUnit: 't',
        });

        expect(result?.error).toBe('Proposal rejected: Too many requests');
        expect(send).toHaveBeenCalledTimes(3);
    });

    it('omits barrier for contracts that do not accept one', async () => {
        const send = jest
            .fn()
            .mockResolvedValueOnce({ proposal: { id: 'proposal-1', ask_price: '0.35' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'contract-1', buy_price: '0.35' } });
        (api_base as unknown as { api: { send: jest.Mock } }).api = { send };

        await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.35,
            contractType: 'DIGITEVEN',
            barrier: 5,
            duration: 1,
            durationUnit: 't',
        });

        expect(send.mock.calls[0][0]).toEqual({
            proposal: 1,
            amount: 0.35,
            basis: 'stake',
            contract_type: 'DIGITEVEN',
            currency: 'USD',
            duration: 1,
            duration_unit: 't',
            symbol: 'R_100',
        });
    });

    it('includes barrier only for contracts that require it', async () => {
        const send = jest
            .fn()
            .mockResolvedValueOnce({ proposal: { id: 'proposal-2', ask_price: '0.35' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'contract-2', buy_price: '0.35' } });
        (api_base as unknown as { api: { send: jest.Mock } }).api = { send };

        await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.35,
            contractType: 'DIGITOVER',
            barrier: 5,
            duration: 1,
            durationUnit: 't',
        });

        expect(send.mock.calls[0][0].barrier).toBe('5');
    });

    it('does not submit a buy when Stop occurs while the proposal is pending', async () => {
        let resolveProposal: (value: unknown) => void = () => undefined;
        const proposal = new Promise(resolve => {
            resolveProposal = resolve;
        });
        const send = jest.fn((request: Record<string, unknown>) =>
            request.proposal ? proposal : Promise.resolve({ buy: { contract_id: 'must-not-buy' } })
        );
        (api_base as unknown as { api: { send: jest.Mock } }).api = { send };
        let running = true;

        const pending = purchaseDigitContract(
            {
                symbol: 'R_100',
                currency: 'USD',
                stake: 0.35,
                contractType: 'DIGITEVEN',
                duration: 1,
            },
            { shouldContinue: () => running }
        );
        running = false;
        resolveProposal({ proposal: { id: 'proposal-stop', ask_price: '0.35' } });
        const result = await pending;

        expect(send).toHaveBeenCalledTimes(1);
        expect(result?.error).toContain('cancelled before buy');
    });

    it('uses the abort signal as a hard stop before a pending proposal can become a buy', async () => {
        let resolveProposal: (value: unknown) => void = () => undefined;
        const proposal = new Promise(resolve => {
            resolveProposal = resolve;
        });
        const send = jest.fn((request: Record<string, unknown>) =>
            request.proposal ? proposal : Promise.resolve({ buy: { contract_id: 'must-not-buy' } })
        );
        (api_base as unknown as { api: { send: jest.Mock } }).api = { send };
        const controller = new AbortController();

        const pending = purchaseDigitContract(
            {
                symbol: 'R_100',
                currency: 'USD',
                stake: 0.35,
                contractType: 'DIGITEVEN',
                duration: 1,
            },
            { signal: controller.signal }
        );
        controller.abort();
        resolveProposal({ proposal: { id: 'proposal-stop', ask_price: '0.35' } });
        const result = await pending;

        expect(send).toHaveBeenCalledTimes(1);
        expect(result?.error).toContain('cancelled before buy');
    });

    it('cancels a scheduled purchase retry immediately when the run is aborted', async () => {
        const controller = new AbortController();
        const pending = waitForPurchaseRetry(60_000, { signal: controller.signal });
        controller.abort();
        await expect(pending).resolves.toBe(false);
    });

    it('validates every hedge proposal before sending the buy requests', async () => {
        let proposalIndex = 0;
        const send = jest.fn((request: Record<string, unknown>) => {
            if (request.proposal) {
                proposalIndex += 1;
                return Promise.resolve({ proposal: { id: `proposal-${proposalIndex}`, ask_price: '0.35' } });
            }
            return Promise.resolve({ buy: { contract_id: `contract-${request.buy}`, buy_price: '0.35' } });
        });
        (api_base as unknown as { api: { send: jest.Mock } }).api = { send };

        const results = await purchaseDigitContractsBatch([
            { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITUNDER', barrier: 4, duration: 1 },
            { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITOVER', barrier: 5, duration: 1 },
        ]);

        expect(send.mock.calls.slice(0, 2).every(([request]) => request.proposal === 1)).toBe(true);
        expect(send.mock.calls.slice(2).every(([request]) => typeof request.buy === 'string')).toBe(true);
        expect(results.every(result => !result.error)).toBe(true);
    });

    it('does not buy any hedge leg when one proposal is rejected', async () => {
        const send = jest.fn((request: Record<string, unknown>) =>
            request.contract_type === 'DIGITOVER'
                ? Promise.resolve({ error: { message: 'Unavailable' } })
                : Promise.resolve({ proposal: { id: 'proposal-under', ask_price: '0.35' } })
        );
        (api_base as unknown as { api: { send: jest.Mock } }).api = { send };

        const results = await purchaseDigitContractsBatch([
            { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITUNDER', barrier: 4, duration: 1 },
            { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITOVER', barrier: 5, duration: 1 },
        ]);

        expect(send).toHaveBeenCalledTimes(2);
        expect(results.every(result => result.error?.includes('Hedge proposal failed'))).toBe(true);
    });

    it('does not submit hedge buys when Stop occurs after proposal validation', async () => {
        const send = jest.fn((request: Record<string, unknown>) =>
            request.proposal
                ? Promise.resolve({ proposal: { id: String(request.contract_type), ask_price: '0.35' } })
                : Promise.resolve({ buy: { contract_id: 'must-not-buy' } })
        );
        (api_base as unknown as { api: { send: jest.Mock } }).api = { send };
        let running = true;

        const pending = purchaseDigitContractsBatch(
            [
                { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITUNDER', barrier: 4, duration: 1 },
                { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITOVER', barrier: 5, duration: 1 },
            ],
            { shouldContinue: () => running }
        );
        running = false;
        const results = await pending;

        expect(send).toHaveBeenCalledTimes(2);
        expect(results.every(result => result.error?.includes('cancelled before buy'))).toBe(true);
    });

    it('rejects a mixed-market or mixed-duration hedge before requesting proposals', async () => {
        const send = jest.fn();
        (api_base as unknown as { api: { send: jest.Mock } }).api = { send };

        const results = await purchaseDigitContractsBatch([
            { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITUNDER', barrier: 4, duration: 1 },
            { symbol: 'R_50', currency: 'USD', stake: 0.35, contractType: 'DIGITOVER', barrier: 5, duration: 2 },
        ]);

        expect(send).not.toHaveBeenCalled();
        expect(results.every(result => result.error?.includes('one market'))).toBe(true);
    });

    it('rejects a malformed buy response without a contract id', async () => {
        const send = jest.fn((request: Record<string, unknown>) =>
            request.proposal
                ? Promise.resolve({ proposal: { id: String(request.contract_type), ask_price: '0.35' } })
                : Promise.resolve({ buy: { buy_price: '0.35' } })
        );
        (api_base as unknown as { api: { send: jest.Mock } }).api = { send };

        const results = await purchaseDigitContractsBatch([
            { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITUNDER', barrier: 4, duration: 1 },
            { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITOVER', barrier: 5, duration: 1 },
        ]);

        expect(results.every(result => result.error?.includes('Hedge buy failed'))).toBe(true);
    });
});

describe('Trading Lab supported-market discovery', () => {
    it('includes every API-confirmed synthetic market, not only R_* symbols', async () => {
        const mockedApiBase = api_base as unknown as {
            active_symbols: Array<Record<string, unknown>>;
            api: { send: jest.Mock };
            pip_sizes: Record<string, number>;
        };
        mockedApiBase.active_symbols = [
            { symbol: 'R_100', display_name: 'Volatility 100 Index', market: 'synthetic_index' },
            { symbol: '1HZ100V', display_name: 'Volatility 100 (1s) Index', market: 'synthetic_index' },
            { symbol: 'JD10', display_name: 'Jump 10 Index', market: 'synthetic_index' },
            { symbol: 'frxEURUSD', display_name: 'EUR/USD', market: 'forex' },
        ];
        mockedApiBase.api = {
            send: jest.fn(({ contracts_for }: { contracts_for: string }) =>
                Promise.resolve({
                    contracts_for: {
                        available:
                            contracts_for === 'JD10'
                                ? [{ contract_type: 'CALL' }]
                                : [{ contract_type: 'DIGITMATCH' }, { contract_type: 'DIGITDIFF' }],
                    },
                })
            ),
        };

        const markets = await discoverDigitMarkets();

        expect(markets.map(market => market.symbol)).toEqual(['R_100', '1HZ100V']);
        expect(mockedApiBase.api.send).toHaveBeenCalledTimes(3);
    });

    it('returns only markets supporting an enabled strategy action', async () => {
        const markets = await discoverStrategyMarkets(['rise']);

        expect(markets.map(market => market.symbol)).toEqual(['JD10']);
        expect(markets[0].contractTypes).toContain('CALL');
    });

    it('EXE-01 (§9): a transient contracts_for failure is cached only briefly — the market retries after the negative window and recovers', async () => {
        jest.useFakeTimers();
        const mockedApiBase = api_base as unknown as { api: { send: jest.Mock } };
        let failed = false;
        mockedApiBase.api = {
            send: jest.fn(() => {
                if (!failed) {
                    // One transient failure: the bot started before the
                    // contracts_for data was ready (or a reconnect gap).
                    failed = true;
                    return Promise.resolve({ error: { code: 'RateLimit' } });
                }
                return Promise.resolve({
                    contracts_for: {
                        available: [{ contract_type: 'DIGITOVER' }, { contract_type: 'DIGITUNDER' }],
                    },
                });
            }),
        };
        const symbol = 'EXE01-negative-ttl'; // module-level cache — unique to this test

        expect(await getMarketContractTypes(symbol)).toEqual([]); // failure → empty, cached briefly
        expect(await getMarketContractTypes(symbol)).toEqual([]); // still inside the negative window
        await jest.advanceTimersByTimeAsync(16_000); // the negative window expires
        expect(await getMarketContractTypes(symbol)).toEqual(['DIGITOVER', 'DIGITUNDER']); // retried, recovered
        expect(await getMarketContractTypes(symbol)).toEqual(['DIGITOVER', 'DIGITUNDER']); // cached now
        expect(mockedApiBase.api.send).toHaveBeenCalledTimes(2); // the last call served from cache
        jest.useRealTimers();
    });

    it('uses each market pip precision when extracting its last digit', () => {
        const mockedApiBase = api_base as unknown as { pip_sizes: Record<string, number> };
        mockedApiBase.pip_sizes = { R_100: 4 };

        expect(getLastDigitForSymbol(123.4567, 'R_100')).toBe(7);
    });
});

describe('Trading Lab Differs Tool defaults and lifecycle', () => {
    it('defaults differsMaximumRuns to 10 (not 4)', () => {
        expect(DEFAULT_CONFIG.differsMaximumRuns).toBe(10);
    });

    it('defaults differsMaximumGap to 0.3 percentage points', () => {
        expect(DEFAULT_CONFIG.differsMaximumGap).toBe(0.3);
    });

    it('defaults differsScannerEnabled and differsScannerAutoExecute to false', () => {
        expect(DEFAULT_CONFIG.differsScannerEnabled).toBe(false);
        expect(DEFAULT_CONFIG.differsScannerAutoExecute).toBe(false);
    });

    it('defaults differsAbortOnGapDrift to true and differsAbortGap to 0.3', () => {
        expect(DEFAULT_CONFIG.differsAbortOnGapDrift).toBe(true);
        expect(DEFAULT_CONFIG.differsAbortGap).toBe(0.3);
    });

    it('loadAllConfigs restores differsMaximumRuns=10 when no stored value exists', () => {
        localStorage.removeItem('digit_trading_lab_config');
        const configs = loadAllConfigs();
        expect(configs.differs_tool.differsMaximumRuns).toBe(10);
        expect(configs.differs_tool.differsMaximumGap).toBe(0.3);
        expect(configs.differs_tool.prediction).toBe('differs');
        expect(configs.differs_tool.executionMode).toBe('continuous');
    });

    it('loadAllConfigs preserves a user-overridden differsMaximumRuns', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                differs_tool: { differsMaximumRuns: 5 },
            })
        );
        const configs = loadAllConfigs();
        expect(configs.differs_tool.differsMaximumRuns).toBe(5);
        localStorage.removeItem('digit_trading_lab_config');
    });

    it('loadAllConfigs clamps an invalid differsMaximumRuns to 1', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                differs_tool: { differsMaximumRuns: 0 },
            })
        );
        const configs = loadAllConfigs();
        expect(configs.differs_tool.differsMaximumRuns).toBe(1);
        localStorage.removeItem('digit_trading_lab_config');
    });

    it('loadAllConfigs falls back to 10 for a NaN stored differsMaximumRuns', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                differs_tool: { differsMaximumRuns: 'not-a-number' },
            })
        );
        const configs = loadAllConfigs();
        expect(configs.differs_tool.differsMaximumRuns).toBe(10);
        localStorage.removeItem('digit_trading_lab_config');
    });

    it('hasExecutionPrediction is true for differs_tool with default prediction', () => {
        expect(hasExecutionPrediction('differs_tool', { prediction: 'differs' } as never)).toBe(true);
    });

    it('hasExecutionPrediction is false for differs_tool with null prediction', () => {
        expect(hasExecutionPrediction('differs_tool', { prediction: null } as never)).toBe(false);
    });

    it('isContinuousExecutionMode is true for differs_tool default executionMode (continuous)', () => {
        localStorage.removeItem('digit_trading_lab_config');
        const config = loadAllConfigs().differs_tool;
        expect(isContinuousExecutionMode(config.executionMode)).toBe(true);
    });

    // ─────────────────────────────────────────────────────────────────
    // Back-to-back execution lifecycle tests.
    // The Differs settlement decision is: continue on win (back-to-back),
    // end cycle on recovery complete (win after a loss) or max runs
    // reached or mustStop (take-profit/stop-loss/trade-limit). This is
    // DIFFERENT from getMatchesSequenceDecision (which returns stop_win
    // on any positive profit). These tests verify the session state
    // transitions that drive the settlement decision.
    // ─────────────────────────────────────────────────────────────────

    it('processTradeResult: a win after a loss marks the session with losses > 0 (recovery complete signal)', () => {
        const config = { ...DEFAULT_CONFIG, mmType: 'none' as const };
        let session = { ...DEFAULT_SESSION, isRunning: true, currentStake: 0.35 };
        // Run 1: loss
        session = processTradeResult(-1, config, session, 100).session;
        expect(session.losses).toBe(1);
        expect(session.totalTrades).toBe(1);
        // Run 2: win — recovery complete (losses > 0 and isWin)
        session = processTradeResult(2, config, session, 100).session;
        expect(session.losses).toBe(1); // losses counter doesn't reset on win
        expect(session.wins).toBe(1);
        expect(session.totalTrades).toBe(2);
        // The Differs settlement block uses `newSession.losses > 0 && isWin`
        // to detect recovery complete — this session satisfies that.
    });

    it('processTradeResult: 10 clean wins keep losses at 0 (no recovery needed, cycle continues to max runs)', () => {
        const config = { ...DEFAULT_CONFIG, mmType: 'none' as const };
        let session = { ...DEFAULT_SESSION, isRunning: true, currentStake: 0.35 };
        for (let i = 0; i < 10; i++) {
            session = processTradeResult(1, config, session, 100).session;
        }
        expect(session.totalTrades).toBe(10);
        expect(session.losses).toBe(0);
        expect(session.wins).toBe(10);
        // The Differs settlement block uses `attempts >= maxRuns` to detect
        // max runs reached — 10 >= 10 = true → end cycle.
    });

    it('processTradeResult: take-profit reached returns shouldStop=true (mustStop flow ends the cycle)', () => {
        const config = { ...DEFAULT_CONFIG, mmType: 'none' as const, takeProfit: 5 };
        let session = { ...DEFAULT_SESSION, isRunning: true, currentStake: 0.35 };
        // Accumulate 5 profit to hit take-profit
        session = processTradeResult(5, config, session, 100).session;
        const result = processTradeResult(1, config, session, 100);
        expect(result.shouldStop).toBe(true);
        expect(result.stopReason).toBe('Take Profit reached');
    });

    it('processTradeResult: stop-loss reached returns shouldStop=true (mustStop flow ends the cycle)', () => {
        const config = { ...DEFAULT_CONFIG, mmType: 'none' as const, stopLoss: 3 };
        let session = { ...DEFAULT_SESSION, isRunning: true, currentStake: 0.35 };
        session = processTradeResult(-3, config, session, 100).session;
        const result = processTradeResult(-1, config, session, 100);
        expect(result.shouldStop).toBe(true);
        expect(result.stopReason).toBe('Stop Loss reached');
    });
});

describe('Trading Lab Stake List money management', () => {
    const makeStakeListConfig = (overrides: Partial<ContractTypeConfig> = {}): ContractTypeConfig => ({
        ...DEFAULT_CONFIG,
        mmType: 'stake_list',
        stakeList: DEFAULT_STAKE_LIST,
        baseStake: 0.35,
        stakeMode: 'fixed',
        takeProfit: 0,
        stopLoss: 0,
        tradeLimit: 0,
        activationTrigger: 'loss',
        activationCount: 1,
        resetStakeEnabled: true,
        resetStakeTrigger: 'win',
        resetStakeCount: 1,
        ...overrides,
    });

    it('keeps the exact default list and applies the existing stake validation rules when parsing', () => {
        expect(DEFAULT_STAKE_LIST).toBe('0.7, 1.5, 3, 4, 6, 10, 15, 20, 30');
        expect(parseStakeList(DEFAULT_STAKE_LIST)).toEqual([0.7, 1.5, 3, 4, 6, 10, 15, 20, 30]);
        // Non-numeric tokens, empty tokens, and values below the 0.35
        // platform minimum are ignored — never silently re-priced.
        expect(parseStakeList('0.7, abc, , 0.1, 2')).toEqual([0.7, 2]);
        expect(parseStakeList('1e1, 0.349, 5.999')).toEqual([10, 0.35, 6]);
        expect(parseStakeList('')).toEqual([]);
        expect(parseStakeList('   ')).toEqual([]);
        expect(parseStakeList(undefined)).toEqual([]);
        expect(parseStakeList(null)).toEqual([]);
    });

    it('uses the basis stake until the activation condition is reached (Stake Model untouched)', () => {
        const config = makeStakeListConfig();
        expect(calculateNextStake(config, DEFAULT_SESSION, 100)).toBe(0.35);
        // A win with the default after-loss activation never activates the list.
        const settled = processTradeResult(0.2, config, DEFAULT_SESSION, 100);
        expect(settled.nextStake).toBe(0.35);
        expect(settled.session.stakeListPosition).toBe(0);
    });

    it('walks the configured list sequentially, one value per activated trade', () => {
        const config = makeStakeListConfig({ resetStakeEnabled: false });
        let session = DEFAULT_SESSION;
        const nextStakes: number[] = [];
        [-0.35, -0.7, -1.5, -3, -4, -6, -10, -15, -20, -30, -0.7, -1.5].forEach(profit => {
            const result = processTradeResult(profit, config, session, 100);
            session = result.session;
            nextStakes.push(result.nextStake);
        });
        // First activated trade uses the first value, then one value per
        // activated trade: 0.7 → 1.5 → 3 → 4 → 6 → 10 → 15 → 20 → 30.
        expect(nextStakes).toEqual([0.7, 1.5, 3, 4, 6, 10, 15, 20, 30, 0.7, 1.5, 3]);
    });

    it('recycles to the first value after the final list value while the activation condition keeps holding', () => {
        const config = makeStakeListConfig({ resetStakeEnabled: false });
        let session = DEFAULT_SESSION;
        for (let i = 0; i < 9; i += 1) {
            session = processTradeResult(-1, config, session, 100).session;
        }
        // The first 9 activated trades consumed exactly the 9 list values;
        // the next activated trade is still on the final value (30).
        expect(calculateNextStake(config, session, 100)).toBe(30);
        // The final value settles → the next one recycles to the first value.
        session = processTradeResult(-1, config, session, 100).session;
        expect(calculateNextStake(config, session, 100)).toBe(0.7);
        session = processTradeResult(-1, config, session, 100).session;
        expect(calculateNextStake(config, session, 100)).toBe(1.5);
    });

    it('returns to the basis stake and restarts the list when the configured reset rule fires', () => {
        const config = makeStakeListConfig(); // reset back to base after 1 win
        let session = DEFAULT_SESSION;
        session = processTradeResult(-0.35, config, session, 100).session; // next: 0.7
        session = processTradeResult(-0.7, config, session, 100).session; // next: 1.5
        const win = processTradeResult(0.5, config, session, 100);
        expect(win.mmCycleJustReset).toBe(true);
        expect(win.nextStake).toBe(0.35);
        expect(win.session.stakeListPosition).toBe(0);
        // The next activation starts again from the FIRST value — the list
        // does not need to be completed before a reset can occur.
        const relapse = processTradeResult(-0.35, config, win.session, 100);
        expect(relapse.nextStake).toBe(0.7);
    });

    it('keeps the list position across an activation lapse when no reset rule fires', () => {
        const config = makeStakeListConfig({ resetStakeEnabled: false });
        let session = DEFAULT_SESSION;
        session = processTradeResult(-0.35, config, session, 100).session; // consumed values[0]
        session = processTradeResult(-0.7, config, session, 100).session; // consumed values[1]
        // A win lapses the after-loss activation (basis stake next) but the
        // position is only ever reset by the configured reset rule.
        const win = processTradeResult(0.5, config, session, 100);
        expect(win.mmCycleJustReset).toBe(false);
        expect(win.nextStake).toBe(0.35);
        expect(win.session.stakeListPosition).toBe(2);
        const relapse = processTradeResult(-0.35, config, win.session, 100);
        expect(relapse.nextStake).toBe(3);
    });

    it('supports custom lists of any length, including a single value', () => {
        const single = makeStakeListConfig({ stakeList: '2', resetStakeEnabled: false });
        let session = DEFAULT_SESSION;
        session = processTradeResult(-1, single, session, 100).session;
        expect(calculateNextStake(single, session, 100)).toBe(2);
        session = processTradeResult(-1, single, session, 100).session;
        expect(calculateNextStake(single, session, 100)).toBe(2);

        const custom = makeStakeListConfig({ stakeList: '1.25, 0.5, 8', resetStakeEnabled: false });
        let customSession = DEFAULT_SESSION;
        customSession = processTradeResult(-1, custom, customSession, 100).session;
        expect(calculateNextStake(custom, customSession, 100)).toBe(1.25);
        customSession = processTradeResult(-1.25, custom, customSession, 100).session;
        expect(calculateNextStake(custom, customSession, 100)).toBe(0.5);
        customSession = processTradeResult(-0.5, custom, customSession, 100).session;
        expect(calculateNextStake(custom, customSession, 100)).toBe(8);
        customSession = processTradeResult(-8, custom, customSession, 100).session;
        expect(calculateNextStake(custom, customSession, 100)).toBe(1.25); // recycle
    });

    it('falls back to the basis stake when the list has no valid values', () => {
        const config = makeStakeListConfig({ stakeList: 'abc, 0.1, , ' });
        const afterLoss = processTradeResult(-0.35, config, DEFAULT_SESSION, 100);
        expect(afterLoss.nextStake).toBe(0.35);
        expect(afterLoss.session.stakeListPosition).toBe(0);
    });

    it('works with the existing activation triggers without any new trigger type', () => {
        const drawdown = makeStakeListConfig({
            activationTrigger: 'drawdown',
            activationCount: 0.5,
            resetStakeEnabled: false,
        });
        let session = DEFAULT_SESSION;
        session = processTradeResult(-1, drawdown, session, 100).session;
        expect(calculateNextStake(drawdown, session, 100)).toBe(0.7);
        session = processTradeResult(-0.7, drawdown, session, 100).session;
        expect(calculateNextStake(drawdown, session, 100)).toBe(1.5);

        const byTrades = makeStakeListConfig({
            activationTrigger: 'total_trades',
            activationCount: 1,
            resetStakeEnabled: false,
        });
        let tradesSession = DEFAULT_SESSION;
        tradesSession = processTradeResult(0.2, byTrades, tradesSession, 100).session;
        expect(calculateNextStake(byTrades, tradesSession, 100)).toBe(0.7);
        tradesSession = processTradeResult(0.2, byTrades, tradesSession, 100).session;
        expect(calculateNextStake(byTrades, tradesSession, 100)).toBe(1.5);
    });

    it('keeps Stake List state isolated per bot/session', () => {
        const config = makeStakeListConfig({ resetStakeEnabled: false });
        const sessionA = processTradeResult(-0.35, config, DEFAULT_SESSION, 100).session;
        const sessionB = processTradeResult(-0.35, config, DEFAULT_SESSION, 100).session;
        expect(calculateNextStake(config, sessionA, 100)).toBe(0.7);
        expect(calculateNextStake(config, sessionB, 100)).toBe(0.7);
        const advancedA = processTradeResult(-0.7, config, sessionA, 100).session;
        expect(calculateNextStake(config, advancedA, 100)).toBe(1.5);
        expect(calculateNextStake(config, sessionB, 100)).toBe(0.7);
    });

    it('applies list edits from the next purchase once the existing configuration lifecycle has saved them', () => {
        const config = makeStakeListConfig({ resetStakeEnabled: false });
        let session = DEFAULT_SESSION;
        session = processTradeResult(-0.35, config, session, 100).session;
        expect(calculateNextStake(config, session, 100)).toBe(0.7);
        // The in-flight trade is unchanged; the saved configuration drives
        // the next purchase.
        const updated = { ...config, stakeList: '9, 12' };
        expect(calculateNextStake(updated, session, 100)).toBe(9);
    });

    it('does not alter the other money-management types (regression)', () => {
        const martingale = makeStakeListConfig({
            mmType: 'martingale',
            mmParam: 2,
            stakeList: '5',
            resetStakeEnabled: false,
        });
        let session = DEFAULT_SESSION;
        session = processTradeResult(-0.35, martingale, session, 100).session;
        expect(session.currentStake).toBe(0.7);
        session = processTradeResult(-0.7, martingale, session, 100).session;
        expect(session.currentStake).toBe(1.4);
        expect(session.stakeListPosition).toBe(0);

        const fixed = makeStakeListConfig({ mmType: 'none', stakeList: '5' });
        expect(calculateNextStake(fixed, DEFAULT_SESSION, 100)).toBe(0.35);
    });

    it('persists the list through the existing config storage and defaults new configs', () => {
        localStorage.removeItem('digit_trading_lab_config');
        const fresh = loadAllConfigs();
        expect(fresh.over_under.stakeList).toBe(DEFAULT_STAKE_LIST);
        saveConfig('over_under', { ...fresh.over_under, stakeList: '1, 2, 3' });
        const reloaded = loadAllConfigs();
        expect(reloaded.over_under.stakeList).toBe('1, 2, 3');
        localStorage.removeItem('digit_trading_lab_config');
    });

    describe('applyTradingLabDefaultsV4 — Hybrid UNDER minimum-digits 2 → 3 (one-time)', () => {
        beforeEach(() => {
            localStorage.clear();
        });

        it('migrates the old shipped default 2 to 3 and records the marker', () => {
            localStorage.setItem(
                'digit_trading_lab_config',
                JSON.stringify({ hybrid_automation: { hybridUnderMinDigits: 2 } })
            );
            applyTradingLabDefaultsV4();
            const blob = JSON.parse(localStorage.getItem('digit_trading_lab_config') as string);
            expect(blob.hybrid_automation.hybridUnderMinDigits).toBe(3);
            expect(blob.dtl_defaults_v4_applied).toBe(true);
        });

        it('preserves deliberate non-default choices (1, 4) untouched', () => {
            localStorage.setItem(
                'digit_trading_lab_config',
                JSON.stringify({ hybrid_automation: { hybridUnderMinDigits: 4 } })
            );
            applyTradingLabDefaultsV4();
            const blob = JSON.parse(localStorage.getItem('digit_trading_lab_config') as string);
            expect(blob.hybrid_automation.hybridUnderMinDigits).toBe(4);
        });

        it('never runs twice: a later explicit 2 is a user choice and stays', () => {
            localStorage.setItem(
                'digit_trading_lab_config',
                JSON.stringify({ hybrid_automation: { hybridUnderMinDigits: 2 }, dtl_defaults_v4_applied: true })
            );
            applyTradingLabDefaultsV4();
            const blob = JSON.parse(localStorage.getItem('digit_trading_lab_config') as string);
            expect(blob.hybrid_automation.hybridUnderMinDigits).toBe(2);
        });

        it('records the marker on a fresh install and never throws on malformed storage', () => {
            localStorage.setItem('digit_trading_lab_config', 'not-json');
            expect(() => applyTradingLabDefaultsV4()).not.toThrow();
            localStorage.removeItem('digit_trading_lab_config');
            expect(() => applyTradingLabDefaultsV4()).not.toThrow();
            expect(JSON.parse(localStorage.getItem('digit_trading_lab_config') as string).dtl_defaults_v4_applied).toBe(
                true
            );
        });

        it('DEFAULT_CONFIG exposes the 3/3 minimum-digit defaults', () => {
            expect(DEFAULT_CONFIG.hybridOverMinDigits).toBe(3);
            expect(DEFAULT_CONFIG.hybridUnderMinDigits).toBe(3);
        });
    });
});

describe('Entry Point — Candle Sniper Entry migration and defaults', () => {
    it('keeps Entry Point OFF by default with the Manual Trigger mode', () => {
        expect(DEFAULT_ENTRY_POINT.enabled).toBe(false);
        expect(DEFAULT_ENTRY_POINT.mode).toBe('manual');
        expect(DEFAULT_ENTRY_POINT.sniperMode).toBe('opening');
        expect(DEFAULT_ENTRY_POINT.candleDirection).toBe('bullish');
    });

    it('migrates a saved Smart Trigger config to the Candle Sniper Entry on load', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                rise_fall: {
                    prediction: 'rise',
                    entryPoint: {
                        enabled: true,
                        mode: 'smart',
                        analysisWindowSeconds: 30,
                        source: 'candles',
                        candleCount: 3,
                        candleDirection: 'bearish',
                    },
                },
            })
        );
        const restored = loadAllConfigs().rise_fall.entryPoint;
        // The retired 'smart' mode becomes the Candle Sniper engine.
        expect(restored.mode).toBe('sniper');
        expect(restored.sniperMode).toBe('opening');
        // Every unrelated saved value passes through untouched.
        expect(restored.enabled).toBe(true);
        expect(restored.source).toBe('candles');
        expect(restored.candleCount).toBe(3);
        expect(restored.candleDirection).toBe('bearish');
        expect(restored.analysisWindowSeconds).toBe(30);
    });

    it('falls back to safe defaults for invalid sniper fields and keeps valid ones', () => {
        expect(
            normalizeFixedEntryPoint({
                ...DEFAULT_ENTRY_POINT,
                mode: 'sniper',
                sniperMode: 'closed',
                candleDirection: 'any',
            })
        ).toMatchObject({ mode: 'sniper', sniperMode: 'closed', candleDirection: 'any' });
        expect(normalizeFixedEntryPoint({ ...DEFAULT_ENTRY_POINT, mode: 'nonsense' as never }).mode).toBe('manual');
        expect(normalizeFixedEntryPoint({ ...DEFAULT_ENTRY_POINT, sniperMode: 'nonsense' as never }).sniperMode).toBe(
            'opening'
        );
        expect(
            normalizeFixedEntryPoint({ ...DEFAULT_ENTRY_POINT, candleDirection: 'sideways' as never }).candleDirection
        ).toBe('bullish');
    });
});
