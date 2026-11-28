/* eslint-disable no-promise-executor-return */
import debounce from 'lodash.debounce';
import { localize } from '@deriv-com/translations';
import { getLast } from '../../../utils/binary-utils';
import { observer as globalObserver } from '../../../utils/observer';
import { api_base } from '../../api/api-base';
import { getDirection, getLastDigit } from '../utils/helpers';
import { notify } from '../utils/broadcast';
import { consumeDefaultBotSignal, createDefaultBotSignal } from '../utils/default-bot-signal-lifecycle';
import { defaultBotStrategyHasActionablePaths } from '../utils/default-bot-strategy';
import {
    combinePredictionHedgeConditionResults,
    matchesPredictionHedgeDigitCondition,
    matchesPredictionHedgeLandingRule,
    normalizePredictionHedgeCondition,
    resolveRankedDigitMatch,
} from '../utils/prediction-hedge-runtime';
import { expectPositiveInteger } from '../utils/sanitize';
import * as constants from './state/constants';

const parseDigitList = value => {
    if (Array.isArray(value)) {
        return value.map(Number).filter(Number.isFinite).map(String);
    }

    if (typeof value === 'number') {
        return [String(value)];
    }

    if (typeof value === 'string') {
        return value
            .split(/[^0-9.-]+/)
            .map(item => item.trim())
            .filter(item => item !== '')
            .map(Number)
            .filter(Number.isFinite)
            .map(String);
    }

    return [];
};

const normalizeCount = (value, fallback = 1) => {
    const count = Number(value);
    return Number.isFinite(count) && count > 0 ? Math.floor(count) : fallback;
};

const CONTRACT_SIDE_LABELS = {
    CALL: 'Rise',
    PUT: 'Fall',
    CALLE: 'Rise Equals',
    PUTE: 'Fall Equals',
    DIGITEVEN: 'Even',
    DIGITODD: 'Odd',
    DIGITOVER: 'Over',
    DIGITUNDER: 'Under',
    DIGITMATCH: 'Matches',
    DIGITDIFF: 'Differs',
    TICKHIGH: 'High Tick',
    TICKLOW: 'Low Tick',
    RESETCALL: 'Reset Call',
    RESETPUT: 'Reset Put',
    CALLSPREAD: 'Call Spread',
    PUTSPREAD: 'Put Spread',
    MULTUP: 'Multiplier Up',
    MULTDOWN: 'Multiplier Down',
};

const getContractSideLabel = contractType => {
    const normalizedContractType = String(contractType || '').toUpperCase();
    return CONTRACT_SIDE_LABELS[normalizedContractType] || normalizedContractType || 'Rise';
};

const getRankedDigits = (digits, mode = 'top') => {
    const frequency = Array.from({ length: 10 }, (_, digit) => ({
        digit: String(digit),
        count: digits.filter(item => String(item) === String(digit)).length,
    }));

    return frequency.sort((a, b) => {
        const countSort = mode === 'least' ? a.count - b.count : b.count - a.count;
        return countSort || Number(a.digit) - Number(b.digit);
    });
};

const formatDigitList = digits => (Array.isArray(digits) && digits.length ? digits.join(',') : '-');

const getParity = digit => (Number(digit) % 2 === 0 ? 'even' : 'odd');

const formatCandleInterval = seconds => {
    const value = Math.max(1, Math.floor(Number(seconds) || 1));

    if (value % 3600 === 0) return `${value / 3600}h`;
    if (value % 60 === 0) return `${value / 60}m`;
    return `${value}s`;
};

const getSecondsToCandleClose = (epoch, granularity) => {
    const tickEpoch = Math.floor(Number(epoch) || 0);
    const interval = Math.max(1, Math.floor(Number(granularity) || 1));

    if (!tickEpoch) return interval;

    const secondsIntoCandle = getSecondsIntoCandle(tickEpoch, interval);

    return secondsIntoCandle === 0 ? interval : interval - secondsIntoCandle;
};

const getSecondsIntoCandle = (epoch, granularity) => {
    const tickEpoch = Math.floor(Number(epoch) || 0);
    const interval = Math.max(1, Math.floor(Number(granularity) || 1));

    if (!tickEpoch) return 0;

    return ((tickEpoch % interval) + interval) % interval;
};

const getCandleEntryWindowSeconds = granularity => {
    const interval = Math.max(1, Math.floor(Number(granularity) || 1));

    return Math.max(1, Math.min(5, Math.floor(interval * 0.08) || 1));
};

const getStableCandleClock = (epoch, granularity) => {
    const tickEpoch = Math.floor(Number(epoch) || 0);
    const timeframeSeconds = Math.max(1, Math.floor(Number(granularity) || 1));
    const candleKey = tickEpoch ? Math.floor(tickEpoch / timeframeSeconds) : 0;
    const currentCandleOpen = candleKey * timeframeSeconds;
    const nextCandleOpen = currentCandleOpen + timeframeSeconds;
    const secondsIntoCandle = tickEpoch ? Math.max(0, tickEpoch - currentCandleOpen) : 0;
    const secondsToNextCandle = tickEpoch ? Math.max(1, nextCandleOpen - tickEpoch) : timeframeSeconds;
    const entryWindowSeconds = getCandleEntryWindowSeconds(timeframeSeconds);

    return {
        candleKey,
        currentCandleOpen,
        entryWindowSeconds,
        isInsideEntryWindow: tickEpoch > 0 && secondsIntoCandle <= entryWindowSeconds,
        nextCandleOpen,
        secondsIntoCandle,
        secondsToNextCandle,
        timeframeSeconds,
    };
};

const shouldPublishCountdownSecond = (seconds, previousSecond) =>
    previousSecond === null || previousSecond === undefined || seconds <= 5 || seconds % 5 === 0;

const getCandleIntervalFromConfig = (rawConfig, defaultInterval) => {
    const mode = rawConfig.mode || 'DEFAULT';
    const configuredInterval = Number(rawConfig.customInterval);
    const presetInterval = Number(mode);
    const interval =
        mode === 'CUSTOM'
            ? Number.isFinite(configuredInterval) && configuredInterval >= 0
                ? configuredInterval
                : defaultInterval
            : mode === 'DEFAULT'
              ? defaultInterval
              : Number.isFinite(presetInterval) && presetInterval > 0
                ? presetInterval
                : defaultInterval;

    return mode === 'CUSTOM'
        ? Math.max(0, Math.floor(Number.isFinite(interval) ? interval : 0))
        : Math.max(1, Math.floor(Number.isFinite(interval) && interval > 0 ? interval : 60));
};

const SYNCHRONIZED_SNIPER_TIMING_MODES = new Set([
    'beginning',
    'beginning_seconds',
    'beginning_minutes',
    'beginning_ticks',
    'end_seconds',
    'end_minutes',
    'end_final_tick_window',
]);

export const normalizeSynchronizedSniperConfig = rawConfig => {
    const rawSniper = rawConfig?.sniperWindow || {};
    const rawValue = Number(rawSniper.value);

    return {
        enabled: Boolean(rawConfig?.enabled && rawSniper.enabled),
        timing: SYNCHRONIZED_SNIPER_TIMING_MODES.has(rawSniper.timing) ? rawSniper.timing : 'beginning',
        value: Number.isInteger(rawValue) && rawValue > 0 ? rawValue : null,
    };
};

export const evaluateSynchronizedSniperWindow = ({ epoch, granularity, sniper, tickOrdinal = null }) => {
    const serverEpoch = Math.floor(Number(epoch) || 0);
    const timeframeSeconds = Math.max(1, Math.floor(Number(granularity) || 1));
    const normalizedSniper = normalizeSynchronizedSniperConfig({ enabled: true, sniperWindow: sniper });
    const timing = normalizedSniper.timing;
    const value = timing === 'beginning' ? 1 : normalizedSniper.value;
    const candleKey = serverEpoch ? Math.floor(serverEpoch / timeframeSeconds) : 0;
    const secondsIntoCandle = getSecondsIntoCandle(serverEpoch, timeframeSeconds);
    const secondsToClose = getSecondsToCandleClose(serverEpoch, timeframeSeconds);
    const result = {
        candleKey,
        open: false,
        phase: 'waiting_for_synchronized_candle',
        reason: '',
        secondsIntoCandle,
        secondsToClose,
        secondsToWindow: null,
        ticksToWindow: null,
        valid: true,
        waitingLabel: '',
        windowKey: `${candleKey}:${timing}`,
    };

    if (!serverEpoch) {
        return { ...result, valid: false, reason: 'Waiting for server time.' };
    }
    if (!value) {
        return { ...result, valid: false, reason: 'Sniper window X must be a positive whole number.' };
    }

    const validateTimeWindow = windowSeconds => {
        if (windowSeconds > timeframeSeconds) {
            return {
                ...result,
                valid: false,
                reason: `Sniper window (${windowSeconds}s) cannot exceed its ${timeframeSeconds}s parent timeframe.`,
            };
        }
        return null;
    };

    if (timing === 'beginning') {
        const windowSeconds = getCandleEntryWindowSeconds(timeframeSeconds);
        const open = secondsIntoCandle <= windowSeconds;
        return {
            ...result,
            open,
            phase: open ? 'active' : 'expired',
            waitingLabel: 'the next candle beginning',
        };
    }

    if (timing === 'beginning_ticks') {
        if (!Number.isInteger(tickOrdinal) || tickOrdinal < 1) {
            return {
                ...result,
                waitingLabel: `the first ${value} server tick${value === 1 ? '' : 's'} of a fully observed candle`,
            };
        }
        const open = tickOrdinal === value;
        return {
            ...result,
            open,
            phase: open ? 'active' : tickOrdinal < value ? 'waiting_for_sniper_window' : 'expired',
            ticksToWindow: Math.max(0, value - tickOrdinal),
            waitingLabel: `server tick ${value} of the synchronized candle`,
        };
    }

    const usesMinutes = timing === 'beginning_minutes' || timing === 'end_minutes';
    const windowSeconds = value * (usesMinutes ? 60 : 1);
    const validationError = validateTimeWindow(windowSeconds);
    if (validationError) return validationError;

    if (timing === 'beginning_seconds' || timing === 'beginning_minutes') {
        const targetSecond = Math.min(windowSeconds, timeframeSeconds - 1);
        const executionWindowSeconds = getCandleEntryWindowSeconds(timeframeSeconds);
        const open =
            secondsIntoCandle >= targetSecond && secondsIntoCandle <= targetSecond + executionWindowSeconds;
        return {
            ...result,
            open,
            phase: open ? 'active' : secondsIntoCandle < targetSecond ? 'waiting_for_sniper_window' : 'expired',
            secondsToWindow: Math.max(0, targetSecond - secondsIntoCandle),
            waitingLabel: `${value} ${usesMinutes ? 'minute' : 'second'}${value === 1 ? '' : 's'} after candle open`,
        };
    }

    const finalTickWindow = timing === 'end_final_tick_window';
    const open = secondsToClose <= windowSeconds;
    return {
        ...result,
        open,
        phase: open ? 'active' : 'waiting_for_sniper_window',
        secondsToWindow: Math.max(0, secondsToClose - windowSeconds),
        waitingLabel: finalTickWindow
            ? `the final tick window (${value} second${value === 1 ? '' : 's'})`
            : `the final ${value} ${usesMinutes ? 'minute' : 'second'}${value === 1 ? '' : 's'}`,
    };
};

export const getSynchronizedSniperCountdownStatus = ({
    granularity,
    signalHeld = false,
    sniper,
    tickOrdinal = null,
    windowState,
}) => {
    if (!windowState?.valid) return null;

    const timeframeLabel = formatCandleInterval(granularity);
    const secondsToClose = Math.max(0, Math.floor(Number(windowState.secondsToClose) || 0));
    const normalizedSniper = normalizeSynchronizedSniperConfig({ enabled: true, sniperWindow: sniper });
    const value = normalizedSniper.timing === 'beginning' ? 1 : normalizedSniper.value;
    const conditionLabel = signalHeld ? 'Qualified signal held.' : 'Waiting for a qualified entry condition.';
    let windowLabel = '';

    if (windowState.phase === 'waiting_for_synchronized_candle') {
        windowLabel = 'Waiting for synchronized candle tick data.';
    } else if (windowState.phase === 'expired') {
        windowLabel = `Sniper window expired. Next synchronized candle opens in ${secondsToClose}s.`;
    } else if (windowState.open) {
        if (normalizedSniper.timing === 'beginning_ticks') {
            const currentTick = Number.isInteger(tickOrdinal) && tickOrdinal > 0 ? tickOrdinal : 1;
            windowLabel = `Sniper window open at tick ${currentTick} of ${value}.`;
        } else {
            windowLabel = 'Sniper window open.';
        }
    } else {
        if (normalizedSniper.timing === 'beginning_ticks') {
            const ticksToWindow = Math.max(0, Number(windowState.ticksToWindow) || 0);
            windowLabel = `Waiting ${ticksToWindow} tick${ticksToWindow === 1 ? '' : 's'} for sniper execution.`;
        } else {
            const secondsToWindow = Math.max(0, Number(windowState.secondsToWindow) || 0);
            windowLabel = `Sniper execution in ${secondsToWindow}s.`;
        }
    }

    return {
        message: `${windowLabel} ${conditionLabel} Current ${timeframeLabel} candle closes in ${secondsToClose}s.`,
        statusKey: [
            'countdown',
            windowState.windowKey,
            windowState.phase,
            signalHeld ? 'armed' : 'idle',
            secondsToClose,
            windowState.secondsToWindow ?? '-',
            windowState.ticksToWindow ?? '-',
            Number.isInteger(tickOrdinal) ? tickOrdinal : '-',
        ].join(':'),
    };
};

const toRfTicks = prices =>
    prices.slice(1).map((price, index) => {
        const previous = Number(prices[index]);
        const current = Number(price);

        if (current > previous) return 'R';
        if (current < previous) return 'F';
        return '=';
    });

export default Engine =>
    class Ticks extends Engine {
        async watchTicks(symbol) {
            if (!symbol) return;

            const { ticksService } = this.$scope;
            const previousSymbol = this.symbol;
            const previousKey = this.tickListenerKey;
            const runtimeSessionId = this.getRuntimeSessionId?.() ?? this.runtimeSessionId ?? 0;

            // Change the analysis symbol synchronously. While the old listener is
            // being removed, evaluators must see an empty/new-market cache instead
            // of consuming the previous market's digits.
            this.symbol = symbol;

            if (previousSymbol && previousKey) {
                await ticksService.stopMonitor({
                    symbol: previousSymbol,
                    key: previousKey,
                });
            }

            const callback = ticks => {
                if ((this.getRuntimeSessionId?.() ?? this.runtimeSessionId ?? 0) !== runtimeSessionId) return;
                if (this.is_proposal_subscription_required) {
                    this.checkProposalReady();
                }
                const lastTick = ticks.slice(-1)[0];
                const epoch = Number(lastTick?.epoch || 0);
                if (!epoch) return;
                this.store.dispatch({ type: constants.NEW_TICK, payload: epoch });
            };

            const key = await ticksService.monitor({ symbol, callback });
            if ((this.getRuntimeSessionId?.() ?? this.runtimeSessionId ?? 0) !== runtimeSessionId) {
                await ticksService.stopMonitor({ symbol, key });
                return;
            }
            this.tickListenerKey = key;
        }

        checkTicksPromiseExists() {
            return this.$scope.ticksService.ticks_history_promise;
        }

        getTicks(toString = false) {
            return new Promise(resolve => {
                this.$scope.ticksService.request({ symbol: this.symbol }).then(ticks => {
                    const ticks_list = ticks.map(tick => {
                        if (toString) {
                            return tick.quote.toFixed(this.getPipSize());
                        }
                        return tick.quote;
                    });

                    resolve(ticks_list);
                });
            });
        }

        getLastTick(raw, toString = false) {
            return new Promise(resolve =>
                this.$scope.ticksService
                    .request({ symbol: this.symbol })
                    .then(ticks => {
                        const lastTick = getLast(ticks);
                        if (!lastTick) {
                            resolve(raw ? null : 0);
                            return;
                        }
                        let last_tick = raw ? lastTick : lastTick.quote;
                        if (!raw && toString) {
                            last_tick = last_tick.toFixed(this.getPipSize());
                        }
                        resolve(last_tick);
                    })
                    .catch(e => {
                        if (e.code === 'MarketIsClosed') {
                            globalObserver.emit('Error', e);
                            resolve(e.code);
                        }
                    })
            );
        }

        getLastDigit() {
            return new Promise(resolve => this.getLastTick(false, true).then(tick => resolve(getLastDigit(tick))));
        }

        getLastDigitList() {
            return new Promise(resolve => this.getTicks().then(ticks => resolve(this.getLastDigitsFromList(ticks))));
        }
        getCachedLastDigitList() {
            const ticks = this.$scope?.ticksService?.ticks?.get?.(this.symbol);
            return ticks ? this.getLastDigitsFromList(ticks) : [];
        }
        getLatestDigitChain(count = 10) {
            const chainCount = Math.max(1, Math.min(50, Math.floor(Number(count) || 10)));
            return formatDigitList(this.getCachedLastDigitList().slice(-chainCount));
        }
        isUniversalEntryTrigger(config = {}, runtime = {}) {
            const mode = String(config?.mode || 'none');
            const runtimeSymbol = runtime.symbol || this.predictionHedgeRecoveryController?.activeSymbol || '';
            if (this.shouldBypassPredictionHedgeEntry?.(runtimeSymbol)) {
                if (runtime.internalEvaluation) return false;
                if (mode === 'default_strategy') {
                    const hasImmediateRoute = Boolean(this.defaultBotStrategyImmediateExecution);
                    const staged = hasImmediateRoute
                        ? this.stageDefaultBotStrategyImmediateExecution?.()
                        : this.stagePredictionHedgeRecoveryStrategyExecution?.(runtimeSymbol);
                    if (!staged) return false;
                }
                if (config?.autoMarketMonitor) {
                    return this.stagePredictionHedgeRecoveryAutoMarketPurchase?.() === true;
                }
                return true;
            }
            if (this.canEvaluatePredictionHedgeSignal?.(runtimeSymbol) === false) return false;
            if (
                mode === 'default_strategy' &&
                config?.autoMarketMonitor &&
                !runtime.internalEvaluation &&
                this.stageDefaultBotStrategyImmediateExecution?.()
            ) {
                return true;
            }
            if (config?.autoMarketMonitor && !runtime.internalEvaluation) {
                const candidate = this.predictionHedgeAutoMarketCandidate;
                const monitor = this.predictionHedgeAutoMarketMonitor;
                if (!candidate || candidate.consumed || monitor?.purchasePending) return false;

                if (!candidate.expiresAt) {
                    Object.assign(
                        candidate,
                        createDefaultBotSignal({
                            runtimeSessionId: this.getRuntimeSessionId?.() ?? this.runtimeSessionId ?? 0,
                            signalKey: candidate.signalKey || candidate.tickKey,
                            symbol: candidate.symbol,
                            tickKey: candidate.tickKey,
                        })
                    );
                }
                const signalValidation = consumeDefaultBotSignal(candidate, {
                    now: Date.now(),
                    runtimeSessionId: this.getRuntimeSessionId?.() ?? this.runtimeSessionId ?? 0,
                    symbol: candidate.symbol,
                });
                if (!signalValidation.valid) {
                    this.logDefaultBotRuntime?.('signal-discarded', {
                        reason: signalValidation.reason,
                        symbol: candidate.symbol,
                        tickKey: candidate.tickKey,
                    });
                    notify(
                        'journal__text--info',
                        `${candidate.displayName || candidate.symbol}: the entry signal was ${signalValidation.reason.replace(/-/g, ' ')} and was discarded. Monitoring continues.`,
                        { replace_key: 'prediction-hedge-auto-market-selected' }
                    );
                    this.completePredictionHedgeAutoMarketPurchase?.(`signal-${signalValidation.reason}`);
                    return false;
                }
                this.predictionHedgeAutoMarketPurchaseContext = {
                    symbol: candidate.symbol,
                    displayName: candidate.displayName,
                    tickKey: candidate.tickKey,
                    digits: Array.isArray(candidate.digits) ? [...candidate.digits] : [],
                    actions: Array.isArray(candidate.actions) ? candidate.actions.map(action => ({ ...action })) : [],
                    actionIndex: candidate.actionIndex || 0,
                    pathId: candidate.pathId || '',
                    signalKey: candidate.signalKey || '',
                };
                if (Array.isArray(candidate.actions) && candidate.actions.length) {
                    this.defaultBotStrategyPendingExecution = {
                        actions: candidate.actions.map(action => ({ ...action })),
                        actionIndex: candidate.actionIndex || 0,
                        pathId: candidate.pathId || '',
                        signalKey: candidate.signalKey || candidate.tickKey,
                        symbol: candidate.symbol,
                    };
                }
                this.acceptPredictionHedgeEntrySignal?.(candidate.symbol);
                notify(
                    'journal__text--info',
                    `${candidate.displayName || candidate.symbol}: confirmed Auto-Market signal selected for execution.`,
                    { replace_key: 'prediction-hedge-auto-market-selected' }
                );
                return true;
            }
            if (mode === 'default_strategy') {
                const strategyConfig = config?.strategyConfig || this.defaultBotStrategyConfig;
                if (!defaultBotStrategyHasActionablePaths(strategyConfig)) {
                    // An enabled strategy without any executable trade action has
                    // no conditions or confirmations to wait for. Follow the
                    // established no-condition behavior and keep the cycle
                    // eligible instead of waiting forever.
                    if (runtime.remember !== false) {
                        this.acceptPredictionHedgeEntrySignal?.(runtimeSymbol);
                    }
                    return true;
                }
                const matched =
                    this.evaluateDefaultBotStrategyEntry?.(strategyConfig) === true;
                if (matched && runtime.remember !== false) {
                    this.acceptPredictionHedgeEntrySignal?.(runtimeSymbol);
                }
                return matched;
            }
            if (mode === 'none') {
                // Internal monitor evaluation only reports qualification; locking
                // happens when the loop consumes the armed candidate, so the first
                // ticking market cannot lock itself in ahead of the selection rules.
                if (runtime.remember !== false) {
                    this.acceptPredictionHedgeEntrySignal?.(runtimeSymbol);
                }
                return true;
            }
            if (
                config?.checkEachTrade === false &&
                this.predictionHedgeConfig?.enabled &&
                this.predictionHedgeConfig.entryTriggerSatisfied
            ) {
                return true;
            }

            const rememberTrigger = matched => {
                if (matched && runtime.remember !== false) {
                    this.acceptPredictionHedgeEntrySignal?.(runtimeSymbol);
                }
                if (
                    matched &&
                    runtime.remember !== false &&
                    config?.checkEachTrade === false &&
                    this.predictionHedgeConfig?.enabled
                ) {
                    this.predictionHedgeConfig.entryTriggerSatisfied = true;
                }
                return matched;
            };

            if (mode === 'rise_fall_streak') {
                return rememberTrigger(
                    this.areLatestRfTicks(
                        config?.riseFallDirection === 'fall' ? 'fall' : 'rise',
                        Math.max(1, Math.min(20, Math.floor(Number(config?.riseFallCount) || 2))),
                        runtime.quotes
                    )
                );
            }

            const lookback = Math.max(1, Math.min(20000, Math.floor(Number(config?.lookback) || 1000)));
            const sourceDigits = Array.isArray(runtime.digits)
                ? runtime.digits.map(String)
                : this.getCachedLastDigitList().map(String);
            const digits = sourceDigits.slice(-lookback);
            const currentDigit = digits[digits.length - 1];
            if (currentDigit === undefined) return false;

            if (mode === 'last_digit_equals') {
                return rememberTrigger(
                    currentDigit === String(Math.max(0, Math.min(9, Math.floor(Number(config?.digit) || 0))))
                );
            }

            if (mode === 'distribution_rank') {
                const order = config?.order === 'least' ? 'least' : 'top';
                const rank = Math.max(1, Math.min(10, Math.floor(Number(config?.rank) || 1)));
                return rememberTrigger(currentDigit === getRankedDigits(digits, order)[rank - 1]?.digit);
            }

            if (mode === 'ranked_group') {
                const order = config?.order === 'bottom' ? 'least' : 'top';
                const groupSize = Math.max(2, Math.min(10, Math.floor(Number(config?.groupSize) || 2)));
                return rememberTrigger(
                    getRankedDigits(digits, order)
                        .slice(0, groupSize)
                        .some(item => item.digit === currentDigit)
                );
            }

            if (mode === 'strategy_condition') {
                const conditions = (
                    Array.isArray(config?.conditions) && config.conditions.length ? config.conditions : [config?.condition]
                )
                    .filter(Boolean)
                    .slice(0, 20)
                    .map(normalizePredictionHedgeCondition);
                const conditionLogic = config?.conditionLogic === 'any' ? 'any' : 'all';
                const stateOwner = runtime.stateContainer || this;
                const statesProperty = runtime.stateContainer ? 'conditionStates' : 'universalEntryTriggerStates';
                if (!stateOwner[statesProperty] || typeof stateOwner[statesProperty] !== 'object') {
                    stateOwner[statesProperty] = {};
                }
                const conditionStates = stateOwner[statesProperty];
                const evaluateCondition = (condition, conditionIndex) => {
                const matchLookback = Math.max(
                    10,
                    Math.min(20000, Math.floor(Number(condition.matchLookback) || 1000))
                );
                const matchDigits = sourceDigits.slice(-matchLookback);
                const matchesDigit = (digit, operator, value) =>
                    matchesPredictionHedgeDigitCondition(digit, { ...condition, operator, value }, matchDigits);
                let setupMatched = false;
                let currentConditionMatched = false;

                if (condition.source === 'percentage') {
                    const percentageLookback = Math.max(
                        10,
                        Math.min(20000, Math.floor(Number(condition.percentageLookback) || 1000))
                    );
                    const percentageDigits = sourceDigits.slice(-percentageLookback);
                    const percentageOrder = condition.percentageOrder === 'least' ? 'least' : 'top';
                    const percentageRank = Math.max(1, Math.min(10, Math.floor(Number(condition.percentageRank) || 1)));
                    const rankedDigits = getRankedDigits(percentageDigits, percentageOrder);
                    const rankedEntry = rankedDigits[percentageRank - 1];
                    const rankedDigit = rankedEntry?.digit;
                    const percentageOperator = String(condition.percentageOperator || 'equal');

                    if (percentageOperator === 'match') {
                        const targets = resolveRankedDigitMatch(
                            percentageDigits,
                            condition.percentageTarget,
                            condition.percentageTargetGroupSize,
                            condition.percentageTargetDigit
                        );
                        setupMatched = targets.includes(String(rankedDigit));
                    } else if (percentageOperator === 'frequency_within') {
                        const targets = resolveRankedDigitMatch(
                            percentageDigits,
                            condition.percentageTarget,
                            condition.percentageTargetGroupSize,
                            condition.percentageTargetDigit
                        );
                        const tolerance = Math.max(0, Math.min(100, Number(condition.percentageTolerance) || 0.2));
                        const rankedPercentage = percentageDigits.length
                            ? (Number(rankedEntry?.count || 0) * 100) / percentageDigits.length
                            : 0;
                        setupMatched = targets.some(targetDigit => {
                            const targetEntry = rankedDigits.find(item => item.digit === String(targetDigit));
                            const targetPercentage = percentageDigits.length
                                ? (Number(targetEntry?.count || 0) * 100) / percentageDigits.length
                                : 0;
                            return Math.abs(rankedPercentage - targetPercentage) <= tolerance;
                        });
                    } else {
                        setupMatched = matchesDigit(rankedDigit, percentageOperator, condition.percentageValue);
                    }

                    if (condition.percentageLastDigitEnabled) {
                        const lastDigitTargets = resolveRankedDigitMatch(
                            percentageDigits,
                            condition.percentageLastDigitTarget,
                            condition.percentageLastDigitGroupSize,
                            condition.percentageLastDigitValue
                        );
                        setupMatched = setupMatched && lastDigitTargets.includes(String(currentDigit));
                    }
                    currentConditionMatched = setupMatched;
                } else {
                    const requiredCount = Math.max(1, Math.min(20000, Math.floor(Number(condition.count) || 2)));
                    const conditionDigits = sourceDigits.slice(-Math.max(requiredCount + 1, 2)).map(String);
                    let trailingMatches = 0;
                    for (let index = conditionDigits.length - 1; index >= 0; index--) {
                        if (!matchesDigit(conditionDigits[index], condition.operator, condition.value)) break;
                        trailingMatches += 1;
                    }
                    setupMatched =
                        condition.countMode === 'at_least'
                            ? trailingMatches >= requiredCount
                            : trailingMatches === requiredCount;
                    currentConditionMatched = matchesDigit(currentDigit, condition.operator, condition.value);
                }

                const confirmation = String(condition.confirmation || 'none');
                if (confirmation === 'none') {
                    return setupMatched;
                }

                const stateKey = JSON.stringify({
                    source: condition.source,
                    count: condition.count,
                    countMode: condition.countMode,
                    operator: condition.operator,
                    value: condition.value,
                    groupPreset: condition.groupPreset,
                    customGroup: condition.customGroup,
                    matchTarget: condition.matchTarget,
                    matchDigit: condition.matchDigit,
                    matchLookback: condition.matchLookback,
                    matchGroupSize: condition.matchGroupSize,
                    percentageLookback: condition.percentageLookback,
                    percentageOrder: condition.percentageOrder,
                    percentageRank: condition.percentageRank,
                    percentageOperator: condition.percentageOperator,
                    percentageValue: condition.percentageValue,
                    percentageTarget: condition.percentageTarget,
                    percentageTargetDigit: condition.percentageTargetDigit,
                    percentageTargetGroupSize: condition.percentageTargetGroupSize,
                    percentageTolerance: condition.percentageTolerance,
                    percentageLastDigitEnabled: condition.percentageLastDigitEnabled,
                    percentageLastDigitTarget: condition.percentageLastDigitTarget,
                    percentageLastDigitValue: condition.percentageLastDigitValue,
                    percentageLastDigitGroupSize: condition.percentageLastDigitGroupSize,
                    confirmation,
                    breakoutTicks: condition.breakoutTicks,
                    reappearanceTicks: condition.reappearanceTicks,
                    breakoutLandingEnabled: condition.breakoutLandingEnabled,
                    breakoutLanding: condition.breakoutLanding,
                    reappearanceLandingEnabled: condition.reappearanceLandingEnabled,
                    reappearanceLanding: condition.reappearanceLanding,
                });
                if (!conditionStates[conditionIndex] || conditionStates[conditionIndex].key !== stateKey) {
                    conditionStates[conditionIndex] = { key: stateKey, phase: 'setup' };
                }
                const triggerState = conditionStates[conditionIndex];
                const rawTick = this.getCachedLastTickRaw();
                const tickKey = runtime.tickKey || `${rawTick?.epoch || ''}:${rawTick?.quote ?? currentDigit}`;
                const resetTriggerState = () => {
                    delete conditionStates[conditionIndex];
                };
                const breakoutTicks = Math.max(1, Math.min(20, Math.floor(Number(condition.breakoutTicks) || 1)));
                const reappearanceTicks = Math.max(
                    1,
                    Math.min(20, Math.floor(Number(condition.reappearanceTicks) || 1))
                );
                const isNewTick = triggerState.lastTickKey !== tickKey;

                if (triggerState.phase === 'setup') {
                    if (setupMatched) {
                        triggerState.phase = 'breakout';
                        triggerState.remaining = breakoutTicks;
                        triggerState.lastTickKey = tickKey;
                    }
                    return false;
                }
                if (triggerState.phase === 'breakout') {
                    const breakoutMatched =
                        condition.source === 'percentage' ? !setupMatched : !currentConditionMatched;
                    if (breakoutMatched) {
                        if (
                            condition.breakoutLandingEnabled &&
                            !matchesPredictionHedgeLandingRule(condition.breakoutLanding, sourceDigits)
                        ) {
                            notify(
                                'journal__text--info',
                                `${runtime.symbol || this.symbol}: breakout landing ${currentDigit} rejected by the configured landing rule.`,
                                { replace_key: `hedge-breakout-landing:${runtime.symbol || this.symbol}` }
                            );
                            resetTriggerState();
                            return false;
                        }
                        if (confirmation === 'breakout') {
                            resetTriggerState();
                            return true;
                        }
                        triggerState.phase = 'reappearance';
                        triggerState.remaining = reappearanceTicks;
                        triggerState.lastTickKey = tickKey;
                        return false;
                    }
                    if (isNewTick) {
                        triggerState.lastTickKey = tickKey;
                        triggerState.remaining -= 1;
                        if (triggerState.remaining <= 0) {
                            resetTriggerState();
                        }
                    }
                    return false;
                }
                if (triggerState.phase === 'reappearance') {
                    const reappearanceMatched =
                        condition.source === 'percentage' ? setupMatched : currentConditionMatched;
                    if (reappearanceMatched) {
                        if (
                            condition.reappearanceLandingEnabled &&
                            !matchesPredictionHedgeLandingRule(condition.reappearanceLanding, sourceDigits)
                        ) {
                            notify(
                                'journal__text--info',
                                `${runtime.symbol || this.symbol}: reappearance landing ${currentDigit} rejected by the configured landing rule.`,
                                { replace_key: `hedge-reappearance-landing:${runtime.symbol || this.symbol}` }
                            );
                            resetTriggerState();
                            return false;
                        }
                        resetTriggerState();
                        return true;
                    }
                    if (isNewTick) {
                        triggerState.lastTickKey = tickKey;
                        triggerState.remaining -= 1;
                        if (triggerState.remaining <= 0) {
                            resetTriggerState();
                        }
                    }
                }
                return false;
                };

                const conditionResults = conditions.map(evaluateCondition);
                const matched = combinePredictionHedgeConditionResults(conditionResults, conditionLogic);
                if (matched) {
                    stateOwner[statesProperty] = {};
                }
                return rememberTrigger(matched);
            }

            return true;
        }
        getLastDigitsFromList(ticks) {
            const digits = ticks.map(tick => {
                const quote = typeof tick === 'object' && tick !== null ? tick.quote : tick;
                return getLastDigit(Number(quote).toFixed(this.getPipSize()));
            });
            return digits;
        }

        getCachedTickQuotes() {
            const ticks = this.$scope?.ticksService?.ticks?.get?.(this.symbol) || [];

            return ticks
                .map(tick => Number(typeof tick === 'object' && tick !== null ? tick.quote : tick))
                .filter(Number.isFinite);
        }

        getCachedLastTickRaw() {
            const ticks = this.$scope?.ticksService?.ticks?.get?.(this.symbol) || [];
            return ticks[ticks.length - 1] || null;
        }

        waitForNextTick(previousTickKey = '') {
            const symbol = this.symbol;
            const previousKey = String(previousTickKey || '');
            const getTickKey = tick => {
                const epoch = Math.floor(Number(tick?.epoch) || 0);
                if (!epoch) return '';
                return `${epoch}:${tick?.quote ?? ''}`;
            };
            const getCurrentKey = () => {
                const latestTick = this.getCachedLastTickRaw();
                return getTickKey(latestTick);
            };

            if (!symbol) {
                return Promise.resolve(getCurrentKey());
            }

            const currentKey = getCurrentKey();
            if (currentKey && currentKey !== previousKey) {
                return Promise.resolve(currentKey);
            }

            return new Promise(resolve => {
                let settled = false;
                const settle = epoch => {
                    if (settled) return;
                    settled = true;
                    resolve(epoch || getCurrentKey() || previousKey);
                };

                const callback = ticks => {
                    const latestTick = ticks.slice(-1)[0];
                    const key = getTickKey(latestTick);
                    if (key && key !== previousKey) {
                        settle(key);
                    }
                };

                const tickTimeout = this.options?.fastTickExecutionEnabled ? 150 : 1200;
                this.$scope.ticksService
                    .waitForNextTick(symbol, tickTimeout)
                    .then(callback)
                    .catch(() => settle(getCurrentKey()));
            });
        }

        getCandleOpenEntryDirectionLabel(fallbackDirection) {
            if (Boolean(window.BinaryBotPurchaseAllConfiguredContracts)) {
                return 'Hedging';
            }

            const configuredContractTypes = Array.isArray(this.options?.contractTypes)
                ? this.options.contractTypes.filter(Boolean)
                : [];
            const singleContractType =
                window.BinaryBotDynamicPurchaseContract || configuredContractTypes[0] || fallbackDirection;
            const fallbackLabel = getContractSideLabel(singleContractType);

            const multiMarketConfig = this.getMultiMarketSynchronizedEntryConfig?.();
            const bollingerConfig = this.getBollingerSideFilterConfig?.();

            if (
                !multiMarketConfig?.enabled ||
                !multiMarketConfig?.bollingerFilterEnabled ||
                !bollingerConfig?.enabled
            ) {
                return fallbackLabel;
            }

            if (bollingerConfig.mode === 'rise') {
                return 'Rise';
            }

            if (bollingerConfig.mode === 'fall') {
                return 'Fall';
            }

            const lastSide = this.multiMarketSynchronizedEntry?.lastEffectiveSide;

            if (lastSide === 'rise') {
                return 'Rise';
            }

            if (lastSide === 'fall') {
                return 'Fall';
            }

            return 'evaluating market strength';
        }

        getCurrentCountdownEpoch(fallbackEpoch = 0) {
            const tickEpoch = Math.floor(Number(this.getCachedLastTickRaw()?.epoch || fallbackEpoch || 0));
            const wallEpoch = Math.floor(Date.now() / 1000);

            return Math.max(tickEpoch || 0, wallEpoch || 0);
        }

        publishCandleOpenMonitorCountdown(countdown = {}) {
            if (this.isRuntimeMonitorStopped?.()) {
                this.clearCandleOpenMonitorCountdown();
                return;
            }

            let nextOpenEpoch = Number(countdown.nextOpenEpoch || 0);
            let secondsToOpen = Math.ceil(nextOpenEpoch - this.getCurrentCountdownEpoch());

            if (countdown.keepFutureOpen && countdown.granularity && secondsToOpen <= 0) {
                const interval = Math.max(1, Math.floor(Number(countdown.granularity) || 1));
                const currentEpoch = this.getCurrentCountdownEpoch();
                const missedIntervals = Math.floor(Math.max(0, currentEpoch - nextOpenEpoch) / interval) + 1;
                nextOpenEpoch += missedIntervals * interval;
                countdown.nextOpenEpoch = nextOpenEpoch;
                secondsToOpen = Math.max(1, Math.ceil(nextOpenEpoch - currentEpoch));
            } else {
                secondsToOpen = Math.max(0, secondsToOpen);
            }

            if (countdown.lastSecond === secondsToOpen) {
                return;
            }

            countdown.lastSecond = secondsToOpen;
            notify(
                'journal__text--info',
                countdown.simpleMessage
                    ? `Candle-open monitor (${countdown.intervalLabel}): next candle opens in ${secondsToOpen}s.`
                    : secondsToOpen <= 0
                      ? `Candle-open monitor (${countdown.intervalLabel}): new candle opening now. Direction check: ${countdown.directionLabel}.`
                      : `Candle-open monitor (${countdown.intervalLabel}): next candle opens in ${secondsToOpen}s. Direction check: ${countdown.directionLabel}.`,
                {
                    block_id: countdown.blockId,
                    replace_key: countdown.replaceKey,
                }
            );
        }

        startCandleOpenMonitorCountdown(countdown = {}) {
            if (this.isRuntimeMonitorStopped?.()) {
                this.clearCandleOpenMonitorCountdown();
                return;
            }

            const existing = this.activeCandleOpenMonitorCountdown;
            const sameCountdown =
                existing?.replaceKey === countdown.replaceKey && existing?.nextOpenEpoch === countdown.nextOpenEpoch;

            if (!sameCountdown) {
                this.clearCandleOpenMonitorCountdown();
                this.activeCandleOpenMonitorCountdown = {
                    ...countdown,
                    lastSecond: null,
                };
            } else {
                this.activeCandleOpenMonitorCountdown = {
                    ...existing,
                    ...countdown,
                };
            }

            this.publishCandleOpenMonitorCountdown(this.activeCandleOpenMonitorCountdown);

            if (!this.candleOpenMonitorCountdownTimer) {
                this.candleOpenMonitorCountdownTimer = setInterval(() => {
                    if (!this.activeCandleOpenMonitorCountdown) {
                        this.clearCandleOpenMonitorCountdown();
                        return;
                    }
                    this.publishCandleOpenMonitorCountdown(this.activeCandleOpenMonitorCountdown);
                }, 1000);
            }
        }

        clearCandleOpenMonitorCountdown() {
            if (this.candleOpenMonitorCountdownTimer) {
                clearInterval(this.candleOpenMonitorCountdownTimer);
                this.candleOpenMonitorCountdownTimer = null;
            }
            this.activeCandleOpenMonitorCountdown = null;
        }

        clearCandleOpenRuntimeMonitors() {
            this.clearCandleOpenMonitorCountdown();
            this.clearCandleOpenTradeCountdown();
            this.candleOpenEntryStates = {};
            this.candleOpenWaitingForEntry = false;
        }

        isCandleOpenWaitingForEntry() {
            return Boolean(this.candleOpenWaitingForEntry);
        }

        clearSynchronizedSniperRuntime() {
            this.synchronizedSniperStates = new Map();
        }

        configureSynchronizedEntry(rawConfig = {}) {
            const normalizedConfig = {
                enabled: Boolean(rawConfig?.enabled),
                mode: rawConfig?.mode || 'DEFAULT',
                customInterval: Math.max(1, Math.floor(Number(rawConfig?.customInterval) || 60)),
                blockId: rawConfig?.blockId || 'default-synchronized-entry',
                strategySignature: String(rawConfig?.strategySignature || ''),
                sniperWindow: normalizeSynchronizedSniperConfig(rawConfig),
            };
            const signature = JSON.stringify({
                ...normalizedConfig,
                symbol: this.options?.symbol || this.symbol || '',
            });

            if (signature === this.synchronizedEntryRuntimeSignature) return this.synchronizedEntryConfig;

            if (this.synchronizedEntryRuntimeSignature) {
                this.beginRuntimeSession?.('synchronized-entry-configuration');
                if (this.symbol) void this.watchTicks(this.symbol);
            } else {
                this.clearSynchronizedSniperRuntime();
            }
            this.synchronizedEntryRuntimeSignature = signature;
            this.synchronizedEntryConfig = normalizedConfig;
            this.runtimePlan = {
                ...(this.runtimePlan || {}),
                synchronizedEntry: normalizedConfig.enabled,
                synchronizedSniperEntry: normalizedConfig.sniperWindow.enabled,
            };
            if (normalizedConfig.sniperWindow.enabled) {
                notify('journal__text--info', 'Sniper window enabled. Entry timing now follows live server ticks.', {
                    block_id: normalizedConfig.blockId,
                    replace_key: `synchronized-sniper-enabled:${normalizedConfig.blockId}`,
                });
            }
            return normalizedConfig;
        }

        getSynchronizedSniperMarketContext() {
            const stagedContext = this.predictionHedgeAutoMarketPurchaseContext;
            const candidate = this.predictionHedgeAutoMarketCandidate;
            const symbol =
                stagedContext?.symbol ||
                candidate?.symbol ||
                this.predictionHedgeRecoveryController?.activeSymbol ||
                this.symbol ||
                this.options?.symbol ||
                'unknown';
            const monitorState = this.predictionHedgeAutoMarketMonitor?.marketStatesBySymbol?.get?.(symbol);
            const cachedTicks = this.$scope?.ticksService?.ticks?.get?.(symbol) || [];
            const tickKey = monitorState?.lastTickKey || stagedContext?.tickKey || candidate?.tickKey || '';
            const tickEpoch = Number(String(tickKey).split(':')[0]);
            const cachedEpoch = Number(cachedTicks[cachedTicks.length - 1]?.epoch || 0);
            const epoch = Number.isFinite(tickEpoch) && tickEpoch > 0 ? tickEpoch : cachedEpoch;
            const tickEpochs = Array.isArray(monitorState?.tickEpochs)
                ? monitorState.tickEpochs
                : cachedTicks.map(tick => Number(tick?.epoch || 0)).filter(item => item > 0);

            return { epoch, monitorState, symbol, tickEpochs, tickKey: tickKey || `${epoch}:` };
        }

        getSynchronizedSniperTickOrdinal(context, candleKey, granularity) {
            const candleOpen = candleKey * granularity;
            const epochs = (context.tickEpochs || []).map(Number).filter(item => Number.isFinite(item) && item > 0);
            if (!epochs.length || Math.min(...epochs) > candleOpen) return null;
            return epochs.filter(epoch => epoch >= candleOpen && epoch <= context.epoch).length || null;
        }

        logSynchronizedSniperState(state, statusKey, message, rawConfig, level = 'info') {
            if (state.lastStatusKey === statusKey) return;
            state.lastStatusKey = statusKey;
            const statusPhase = String(statusKey).split(':')[0] || 'status';
            notify(`journal__text--${level}`, message, {
                block_id: rawConfig.blockId,
                replace_key: `synchronized-sniper:${rawConfig.blockId || 'default'}:${state.symbol}:${statusPhase}`,
            });
        }

        recheckSynchronizedSniperEntry(entryConfig = {}, context = {}) {
            if (String(entryConfig?.mode || 'none') === 'none') return true;
            if (entryConfig?.autoMarketMonitor) {
                const marketState = context.monitorState;
                if (!marketState) return false;
                return this.isUniversalEntryTrigger(
                    { ...entryConfig, autoMarketMonitor: false },
                    {
                        digits: marketState.digits,
                        internalEvaluation: true,
                        remember: false,
                        stateContainer: marketState.runtime,
                        symbol: context.symbol,
                        tickKey: marketState.lastTickKey,
                    }
                );
            }
            return this.isUniversalEntryTrigger(entryConfig, { remember: false, symbol: context.symbol });
        }

        releaseRejectedSynchronizedSniperSignal(context = {}) {
            const candidate = this.predictionHedgeAutoMarketCandidate;
            if (candidate?.symbol === context.symbol && !this.predictionHedgeAutoMarketMonitor?.purchasePending) {
                this.completePredictionHedgeAutoMarketPurchase?.('sniper-window-recheck-failed');
            }
        }

        isSynchronizedSniperEntry(
            rawConfig,
            entryConfig,
            entryConditionMatched,
            marketContext = null,
            reserveForAutoMarket = false
        ) {
            if (this.isRuntimeMonitorStopped?.()) {
                this.clearSynchronizedSniperRuntime();
                return false;
            }

            const defaultInterval = Number(this.options?.candleInterval || window.BinaryBotPrivateCandleInterval || 60);
            const granularity = getCandleIntervalFromConfig(rawConfig, defaultInterval);
            const context = marketContext || this.getSynchronizedSniperMarketContext();
            if (!context.epoch) return false;

            const sessionId = this.getRuntimeSessionId?.() ?? this.runtimeSessionId ?? 0;
            const stateKey = `${sessionId}|${context.symbol}|${granularity}`;
            if (!this.synchronizedSniperStates) this.synchronizedSniperStates = new Map();
            if (!this.synchronizedSniperStates.has(stateKey)) {
                this.synchronizedSniperStates.set(stateKey, {
                    lastEntryWindowKey: '',
                    lastStatusKey: '',
                    sessionId,
                    signalHeld: false,
                    symbol: context.symbol,
                });
            }
            const state = this.synchronizedSniperStates.get(stateKey);
            const preliminaryWindow = evaluateSynchronizedSniperWindow({
                epoch: context.epoch,
                granularity,
                sniper: rawConfig.sniperWindow,
            });
            const tickOrdinal =
                preliminaryWindow.valid && rawConfig.sniperWindow?.timing === 'beginning_ticks'
                    ? this.getSynchronizedSniperTickOrdinal(context, preliminaryWindow.candleKey, granularity)
                    : null;
            const windowState = evaluateSynchronizedSniperWindow({
                epoch: context.epoch,
                granularity,
                sniper: rawConfig.sniperWindow,
                tickOrdinal,
            });

            if (!windowState.valid) {
                this.candleOpenWaitingForEntry = true;
                this.logSynchronizedSniperState(
                    state,
                    `invalid:${windowState.reason}`,
                    windowState.reason,
                    rawConfig,
                    'warn'
                );
                return false;
            }

            if (entryConditionMatched) state.signalHeld = true;
            const countdownStatus = getSynchronizedSniperCountdownStatus({
                granularity,
                signalHeld: state.signalHeld,
                sniper: rawConfig.sniperWindow,
                tickOrdinal,
                windowState,
            });
            if (countdownStatus) {
                this.logSynchronizedSniperState(
                    state,
                    countdownStatus.statusKey,
                    `${context.symbol}: ${countdownStatus.message}`,
                    rawConfig
                );
            }
            if (!windowState.open) {
                this.candleOpenWaitingForEntry = true;
                return false;
            }

            if (state.lastEntryWindowKey === windowState.windowKey) return false;
            if (!entryConditionMatched && !state.signalHeld) return false;

            this.logSynchronizedSniperState(
                state,
                `open:${windowState.windowKey}`,
                `${context.symbol}: sniper window open.`,
                rawConfig,
                'success'
            );
            const mustRecheck = entryConfig?.checkEachTrade !== false && state.signalHeld && !entryConditionMatched;
            const recheckMatched =
                !mustRecheck ||
                (!context.currentConditionEvaluated && this.recheckSynchronizedSniperEntry(entryConfig, context));
            if (!recheckMatched) {
                state.signalHeld = false;
                this.releaseRejectedSynchronizedSniperSignal(context);
                this.logSynchronizedSniperState(
                    state,
                    `recheck-failed:${windowState.windowKey}:${context.tickKey}`,
                    `${context.symbol}: window is open, but the entry condition no longer matches. Waiting for a fresh signal.`,
                    rawConfig,
                    'warn'
                );
                return false;
            }

            if (reserveForAutoMarket) {
                this.logSynchronizedSniperState(
                    state,
                    `candidate-ready:${windowState.windowKey}`,
                    `${context.symbol}: sniper window and entry checks passed. Market is ready for synchronized execution.`,
                    rawConfig,
                    'success'
                );
                return true;
            }

            state.lastEntryWindowKey = windowState.windowKey;
            state.signalHeld = false;
            this.candleOpenWaitingForEntry = false;
            this.logSynchronizedSniperState(
                state,
                `executing:${windowState.windowKey}`,
                `${context.symbol}: sniper timing and entry checks passed. Executing now.`,
                rawConfig,
                'success'
            );
            return true;
        }

        isSynchronizedEntry(rawConfig = {}, selectedContract = 'CALL', entryConfig = {}, entryConditionMatched = true) {
            if (!rawConfig?.enabled) {
                return Boolean(entryConditionMatched);
            }

            const runtimeSymbol =
                this.predictionHedgeAutoMarketPurchaseContext?.symbol ||
                this.predictionHedgeRecoveryController?.activeSymbol ||
                this.symbol ||
                this.options?.symbol ||
                '';

            // Recover-first owns execution timing while an actual recovery cycle is active.
            // Normal synchronized entries still pass through the configured sniper window below.
            if (this.isPredictionHedgeRecoveryActive?.(runtimeSymbol)) {
                return Boolean(entryConditionMatched);
            }

            if (entryConfig?.autoMarketMonitor && this.predictionHedgeAutoMarketPurchaseContext?.symbol) {
                return Boolean(entryConditionMatched);
            }

            if (normalizeSynchronizedSniperConfig(rawConfig).enabled) {
                return this.isSynchronizedSniperEntry(rawConfig, entryConfig, Boolean(entryConditionMatched));
            }

            if (!entryConditionMatched) return false;

            return this.isCandleOpenEntry({
                mode: rawConfig.mode || 'DEFAULT',
                customInterval: rawConfig.customInterval || 60,
                blockId: rawConfig.blockId || 'default-synchronized-entry',
                direction: selectedContract || 'CALL',
            });
        }

        getStrictCandleOpenResolvedDirection(direction = 'CALL') {
            return direction === 'PUT' ? 'PUT' : 'CALL';
        }

        getPersistentCandleOpenResolvedDirection(direction = 'CALL') {
            return direction === 'PUT' ? 'PUT' : 'CALL';
        }

        isPersistentCandleOpenEntry(rawConfig = {}) {
            const direction = this.getPersistentCandleOpenResolvedDirection(rawConfig.direction);
            if (this.isRuntimeMonitorStopped?.()) {
                this.clearCandleOpenRuntimeMonitors();
                return false;
            }

            const defaultInterval = Number(this.options?.candleInterval || window.BinaryBotPrivateCandleInterval || 60);
            const granularity = getCandleIntervalFromConfig(rawConfig, defaultInterval);
            if (granularity <= 0) {
                this.candleOpenWaitingForEntry = false;
                this.clearCandleOpenMonitorCountdown();
                return true;
            }
            const lastTick = this.getCachedLastTickRaw();
            const epoch = Number(lastTick?.epoch || 0);

            if (!epoch) {
                this.candleOpenWaitingForEntry = true;
                return false;
            }

            const stateKey = `persistent|${this.symbol || 'unknown'}|${granularity}|${rawConfig.blockId || 'entry'}`;
            if (!this.candleOpenEntryStates) {
                this.candleOpenEntryStates = {};
            }
            if (!this.candleOpenEntryStates[stateKey]) {
                this.candleOpenEntryStates[stateKey] = {
                    armedCandleKey: null,
                    lastEntryCandleKey: null,
                    lastMissedCandleKey: null,
                };
            }

            const state = this.candleOpenEntryStates[stateKey];
            const candleClock = getStableCandleClock(epoch, granularity);
            const {
                candleKey,
                currentCandleOpen,
                entryWindowSeconds,
                isInsideEntryWindow,
                nextCandleOpen,
                secondsIntoCandle,
                timeframeSeconds,
            } = candleClock;
            const intervalLabel = formatCandleInterval(granularity);
            const replaceKey = `persistent-candle-open-entry:${rawConfig.blockId || stateKey}`;
            const directionLabel = direction === 'PUT' ? 'Fall' : 'Rise';

            this.clearExpiredCandleOpenTradeCountdown(epoch);

            const armNextCandle = () => {
                this.candleOpenWaitingForEntry = true;
                state.armedCandleKey = candleKey + 1;
                this.startCandleOpenMonitorCountdown({
                    blockId: rawConfig.blockId,
                    direction,
                    directionLabel,
                    granularity: timeframeSeconds,
                    intervalLabel,
                    keepFutureOpen: true,
                    nextOpenEpoch: nextCandleOpen,
                    replaceKey,
                    simpleMessage: true,
                });
                return false;
            };

            const prepareCandleEntry = () => {
                this.candleOpenWaitingForEntry = false;
                state.lastEntryCandleKey = candleKey;
                state.armedCandleKey = candleKey + 1;
                state.lastMissedCandleKey = null;
                this.clearCandleOpenMonitorCountdown();
                this.activeCandleOpenTradeCountdown = {
                    blockId: rawConfig.blockId,
                    candleKey,
                    direction,
                    directionLabel,
                    granularity: timeframeSeconds,
                    replaceKey: `persistent-candle-open-trade:${rawConfig.blockId || stateKey}`,
                    stateKey,
                    closeEpoch: currentCandleOpen + timeframeSeconds,
                    lastSecond: null,
                };
                this.startCandleOpenTradeCountdownTimer();
                notify('journal__text--success', `New ${intervalLabel} candle opened: selected ${directionLabel}.`, {
                    block_id: rawConfig.blockId,
                    replace_key: replaceKey,
                });

                return true;
            };

            if (state.armedCandleKey === null) {
                state.armedCandleKey = secondsIntoCandle === 0 ? candleKey : candleKey + 1;
            }

            if (candleKey < state.armedCandleKey) {
                return armNextCandle();
            }

            if (state.lastEntryCandleKey === candleKey) {
                return armNextCandle();
            }

            if (isInsideEntryWindow) {
                return prepareCandleEntry();
            }

            if (state.lastMissedCandleKey !== candleKey) {
                state.lastMissedCandleKey = candleKey;
                notify(
                    'journal__text--warn',
                    `Candle entry window missed for this ${intervalLabel} candle; armed for the next candle open.`,
                    {
                        block_id: rawConfig.blockId,
                        replace_key: replaceKey,
                    }
                );
            }

            return armNextCandle();
        }

        isStrictCandleOpenEntry(rawConfig = {}) {
            const direction = this.getStrictCandleOpenResolvedDirection(rawConfig.direction);
            if (this.isRuntimeMonitorStopped?.()) {
                this.clearCandleOpenRuntimeMonitors();
                return false;
            }

            const defaultInterval = Number(this.options?.candleInterval || window.BinaryBotPrivateCandleInterval || 60);
            const granularity = getCandleIntervalFromConfig(rawConfig, defaultInterval);
            if (granularity <= 0) {
                this.candleOpenWaitingForEntry = false;
                this.clearCandleOpenMonitorCountdown();
                return true;
            }
            const lastTick = this.getCachedLastTickRaw();
            const epoch = Number(lastTick?.epoch || 0);

            if (!epoch) {
                return false;
            }

            const stateKey = `strict|${this.symbol || 'unknown'}|${granularity}|${rawConfig.blockId || 'entry'}`;
            if (!this.candleOpenEntryStates) {
                this.candleOpenEntryStates = {};
            }
            if (!this.candleOpenEntryStates[stateKey]) {
                this.candleOpenEntryStates[stateKey] = {
                    armedCandleKey: null,
                    lastEntryCandleKey: null,
                };
            }

            const state = this.candleOpenEntryStates[stateKey];
            const candleKey = Math.floor(epoch / granularity);
            const candleOpenEpoch = candleKey * granularity;
            const secondsToNextCandle = getSecondsToCandleClose(epoch, granularity);
            const secondsIntoCandle = getSecondsIntoCandle(epoch, granularity);
            const entryWindowSeconds = getCandleEntryWindowSeconds(granularity);
            const intervalLabel = formatCandleInterval(granularity);
            const replaceKey = `strict-candle-open-entry:${rawConfig.blockId || stateKey}`;
            const directionLabel = direction === 'PUT' ? 'Fall' : 'Rise';

            this.clearExpiredCandleOpenTradeCountdown(epoch);

            const notifyWaitingCountdown = () => {
                this.candleOpenWaitingForEntry = true;
                state.armedCandleKey = candleKey + 1;
                this.startCandleOpenMonitorCountdown({
                    blockId: rawConfig.blockId,
                    direction,
                    directionLabel,
                    granularity,
                    intervalLabel,
                    nextOpenEpoch: candleOpenEpoch + granularity,
                    replaceKey,
                    simpleMessage: true,
                });
            };

            const prepareCandleEntry = () => {
                this.candleOpenWaitingForEntry = false;
                state.lastEntryCandleKey = candleKey;
                state.armedCandleKey = candleKey + 1;
                this.clearCandleOpenMonitorCountdown();
                this.activeCandleOpenTradeCountdown = {
                    blockId: rawConfig.blockId,
                    candleKey,
                    direction,
                    directionLabel,
                    granularity,
                    replaceKey: `strict-candle-open-trade:${rawConfig.blockId || stateKey}`,
                    stateKey,
                    closeEpoch: candleOpenEpoch + granularity,
                    lastSecond: null,
                };
                this.startCandleOpenTradeCountdownTimer();
                notify('journal__text--success', `New ${intervalLabel} candle opened: selected ${directionLabel}.`, {
                    block_id: rawConfig.blockId,
                    replace_key: replaceKey,
                });

                return true;
            };

            if (state.armedCandleKey === null) {
                state.armedCandleKey = secondsIntoCandle === 0 ? candleKey : candleKey + 1;
            }

            if (
                candleKey >= state.armedCandleKey &&
                state.lastEntryCandleKey !== candleKey &&
                secondsIntoCandle <= entryWindowSeconds
            ) {
                return prepareCandleEntry();
            }

            notifyWaitingCountdown();
            return false;
        }

        isCandleOpenEntry(rawConfig = {}) {
            const direction = String(rawConfig.direction || 'CALL').toUpperCase();
            if (this.isRuntimeMonitorStopped?.()) {
                this.clearCandleOpenRuntimeMonitors();
                return false;
            }

            const defaultInterval = Number(this.options?.candleInterval || window.BinaryBotPrivateCandleInterval || 60);
            const granularity = getCandleIntervalFromConfig(rawConfig, defaultInterval);
            if (granularity <= 0) {
                this.candleOpenWaitingForEntry = false;
                this.clearCandleOpenMonitorCountdown();
                return true;
            }
            const lastTick = this.getCachedLastTickRaw();
            const epoch = Number(lastTick?.epoch || 0);

            if (!epoch) {
                return false;
            }

            const stateKey = `${this.symbol || 'unknown'}|${granularity}`;
            if (!this.candleOpenEntryStates) {
                this.candleOpenEntryStates = {};
            }
            if (!this.candleOpenEntryStates[stateKey]) {
                this.candleOpenEntryStates[stateKey] = {
                    lastCandleKey: null,
                    lastEntryCandleKey: null,
                    lastWaitingNotifyAt: 0,
                };
            }

            const state = this.candleOpenEntryStates[stateKey];
            const candleKey = Math.floor(epoch / granularity);
            const candleOpenEpoch = candleKey * granularity;
            const secondsToNextCandle = getSecondsToCandleClose(epoch, granularity);
            const secondsIntoCandle = getSecondsIntoCandle(epoch, granularity);
            const entryWindowSeconds = getCandleEntryWindowSeconds(granularity);
            const intervalLabel = formatCandleInterval(granularity);
            const replaceKey = `candle-open-entry:${rawConfig.blockId || stateKey}`;
            const directionLabel = this.getCandleOpenEntryDirectionLabel(direction);
            const isInsideEntryWindow = secondsIntoCandle <= entryWindowSeconds;
            this.clearExpiredCandleOpenTradeCountdown(epoch);
            const prepareNextCandleMarketEvaluation = () => {
                const totalMinutePhases = Math.max(1, Math.ceil(granularity / 60));
                const phaseRemaining = Math.max(1, Math.min(totalMinutePhases, Math.ceil(secondsToNextCandle / 60)));
                const nextCandleKey = candleKey + 1;
                const phaseKey = `${nextCandleKey}:${phaseRemaining}`;

                if (state.lastPreparedPhaseKey === phaseKey) {
                    return;
                }

                state.lastPreparedPhaseKey = phaseKey;
                Promise.resolve(
                    this.prepareMultiMarketSynchronizedEntryScan?.({
                        granularity,
                        secondsToNextCandle,
                        phaseRemaining,
                        totalMinutePhases,
                    })
                ).catch(error => {
                    notify(
                        'journal__text--warn',
                        `Market evaluation waiting: ${error?.message || 'market data is still preparing.'}`,
                        {
                            block_id: rawConfig.blockId,
                            replace_key: 'multi-market-pre-entry-scan',
                        }
                    );
                });
            };
            const notifyWaitingCountdown = () => {
                this.candleOpenWaitingForEntry = true;
                prepareNextCandleMarketEvaluation();

                state.lastWaitingCountdownSecond = secondsToNextCandle;
                this.startCandleOpenMonitorCountdown({
                    blockId: rawConfig.blockId,
                    direction,
                    directionLabel,
                    granularity,
                    intervalLabel,
                    nextOpenEpoch: candleOpenEpoch + granularity,
                    replaceKey,
                });
            };
            const markMissedAndWait = () => {
                if (state.lastMissedCandleKey !== candleKey) {
                    state.lastMissedCandleKey = candleKey;
                    state.lastWaitingCountdownSecond = null;
                    notify(
                        'journal__text--warn',
                        `Candle entry window missed for this ${intervalLabel} candle; armed for the next candle open.`,
                        {
                            block_id: rawConfig.blockId,
                            replace_key: replaceKey,
                        }
                    );
                } else {
                    notifyWaitingCountdown();
                }
            };
            const prepareCandleEntry = () => {
                this.candleOpenWaitingForEntry = false;
                state.lastEntryCandleKey = candleKey;
                state.lastWaitingCountdownSecond = null;
                this.clearCandleOpenMonitorCountdown();
                this.activeCandleOpenTradeCountdown = {
                    blockId: rawConfig.blockId,
                    candleKey,
                    direction,
                    directionLabel,
                    granularity,
                    replaceKey: `candle-open-trade:${rawConfig.blockId || stateKey}`,
                    stateKey,
                    closeEpoch: candleOpenEpoch + granularity,
                    lastSecond: null,
                };
                this.startCandleOpenTradeCountdownTimer();
                notify(
                    'journal__text--success',
                    `New ${intervalLabel} candle opened: selected ${directionLabel}. Candle closes in ${granularity}s.`,
                    {
                        block_id: rawConfig.blockId,
                        replace_key: replaceKey,
                    }
                );

                return true;
            };

            if (state.lastCandleKey === null) {
                state.lastCandleKey = candleKey;
                if (isInsideEntryWindow && state.lastEntryCandleKey !== candleKey) {
                    return prepareCandleEntry();
                }
                notifyWaitingCountdown();
                return false;
            }

            if (state.lastCandleKey === candleKey) {
                notifyWaitingCountdown();
                return false;
            }

            state.lastCandleKey = candleKey;
            if (state.lastEntryCandleKey === candleKey) {
                return false;
            }

            if (!isInsideEntryWindow) {
                markMissedAndWait();
                return false;
            }

            return prepareCandleEntry();
        }

        updateCandleOpenTradeCountdown(contract = {}) {
            this.publishCandleOpenTradeCountdown(contract);
        }

        publishCandleOpenTradeCountdown(contract = {}) {
            const countdown = this.activeCandleOpenTradeCountdown;

            if (!countdown) {
                return;
            }

            const contractEpoch = Math.floor(
                Number(contract.current_spot_time || contract.exit_tick_time || contract.date_expiry || 0)
            );
            const epoch = this.getCurrentCountdownEpoch(contractEpoch);
            const secondsToClose = Math.max(0, Math.ceil(Number(countdown.closeEpoch || 0) - epoch));
            const isClosed = Boolean(
                contract.is_sold || contract.is_expired || contract.exit_tick || contract.exit_tick_time
            );

            if (countdown.lastSecond === secondsToClose) {
                if (secondsToClose <= 0 && isClosed) {
                    this.clearCandleOpenTradeCountdown();
                }
                return;
            }

            countdown.lastSecond = secondsToClose;
            const liveDirectionLabel = this.getCandleOpenEntryDirectionLabel(countdown.direction);
            notify(
                'journal__text--info',
                secondsToClose <= 0
                    ? `Trade window completed on ${formatCandleInterval(
                          countdown.granularity
                      )} candle for ${liveDirectionLabel}; waiting for settlement and next restart.`
                    : `Trade active on ${formatCandleInterval(
                          countdown.granularity
                      )} candle: ${liveDirectionLabel} contract active, candle closes in ${secondsToClose}s.`,
                {
                    block_id: countdown.blockId,
                    replace_key: countdown.replaceKey,
                }
            );

            if (secondsToClose <= 0 && isClosed) {
                this.clearCandleOpenTradeCountdown();
            }
        }

        startCandleOpenTradeCountdownTimer() {
            if (this.isRuntimeMonitorStopped?.()) {
                this.clearCandleOpenTradeCountdown();
                return;
            }

            this.publishCandleOpenTradeCountdown();

            if (!this.candleOpenTradeCountdownTimer) {
                this.candleOpenTradeCountdownTimer = setInterval(() => {
                    if (!this.activeCandleOpenTradeCountdown) {
                        this.clearCandleOpenTradeCountdown();
                        return;
                    }
                    this.publishCandleOpenTradeCountdown();
                }, 1000);
            }
        }

        clearExpiredCandleOpenTradeCountdown(epoch) {
            const countdown = this.activeCandleOpenTradeCountdown;

            if (!countdown) {
                return;
            }

            const currentEpoch = Math.floor(Number(epoch || this.getCachedLastTickRaw()?.epoch || Date.now() / 1000));
            const closeEpoch = Number(countdown.closeEpoch || 0);

            if (!closeEpoch || currentEpoch < closeEpoch) {
                return;
            }

            notify(
                'journal__text--info',
                `Trade window completed on ${formatCandleInterval(
                    countdown.granularity
                )} candle; restart monitor is armed for the next opportunity.`,
                {
                    block_id: countdown.blockId,
                    replace_key: countdown.replaceKey,
                }
            );
            this.clearCandleOpenTradeCountdown();
        }

        clearCandleOpenTradeCountdown() {
            if (this.candleOpenTradeCountdownTimer) {
                clearInterval(this.candleOpenTradeCountdownTimer);
                this.candleOpenTradeCountdownTimer = null;
            }
            this.activeCandleOpenTradeCountdown = null;
        }

        getLatestRfTicks(count = 20) {
            const limit = Math.max(1, Math.min(100, Math.floor(Number(count) || 20)));

            return toRfTicks(this.getCachedTickQuotes()).slice(-limit).join(' ');
        }

        areLatestRfTicks(direction = 'rise', count = 2, quotes = null) {
            const expected = String(direction).toLowerCase() === 'fall' ? 'F' : 'R';
            const limit = Math.max(1, Math.min(20, Math.floor(Number(count) || 2)));
            const sourceQuotes = Array.isArray(quotes) ? quotes.map(Number).filter(Number.isFinite) : null;
            const recent = toRfTicks(sourceQuotes || this.getCachedTickQuotes()).slice(-limit);

            return recent.length >= limit && recent.every(item => item === expected);
        }

        areLastDigitsInList(count, digitList) {
            const repeatCount = normalizeCount(count, 1);
            const watchedDigits = parseDigitList(digitList);

            if (!watchedDigits.length) {
                return false;
            }

            const digits = this.getCachedLastDigitList();
            const recentDigits = digits.slice(-repeatCount).map(String);

            if (recentDigits.length < repeatCount) {
                return false;
            }

            return recentDigits.every(digit => watchedDigits.includes(digit));
        }

        getDigitPatternState(key) {
            if (!this.digitPatternStates) {
                this.digitPatternStates = {};
            }

            if (!this.digitPatternStates[key]) {
                this.digitPatternStates[key] = {
                    armed: false,
                    lastBreakoutDigit: '',
                    lastBreakoutSignature: '',
                };
            }

            return this.digitPatternStates[key];
        }

        setDigitZoneEvent(event) {
            this.lastDigitZoneEvent = event;
            this.activeDigitZoneEvent = event;
        }

        getDigitZoneEvent() {
            return (
                this.activeDigitZoneEvent ||
                this.lastDigitZoneEvent || {
                    type: '',
                    title: '',
                    details: '',
                    setupDigits: [],
                    latestDigits: [],
                    watchedDigits: [],
                    breakoutDigit: '',
                    allowedBreakoutDigits: [],
                }
            );
        }

        consumeDigitZoneEvent() {
            const event = this.getDigitZoneEvent();
            this.activeDigitZoneEvent = event;
            this.lastDigitZoneEvent = null;
            return event.type || '';
        }

        getDigitZoneEventTitle() {
            return this.getDigitZoneEvent().title || '';
        }

        getDigitZoneEventDetails() {
            return this.getDigitZoneEvent().details || '';
        }

        getDigitZoneSetupDigits() {
            return formatDigitList(this.getDigitZoneEvent().setupDigits);
        }

        getDigitZoneLatestDigits() {
            return formatDigitList(this.getDigitZoneEvent().latestDigits);
        }

        getDigitZoneWatchedDigits() {
            return formatDigitList(this.getDigitZoneEvent().watchedDigits);
        }

        getDigitZoneBreakoutDigit() {
            return this.getDigitZoneEvent().breakoutDigit || '-';
        }

        getDigitZoneAllowedBreakoutDigits() {
            return formatDigitList(this.getDigitZoneEvent().allowedBreakoutDigits);
        }

        getEvenOddStreakEvent() {
            return (
                this.activeEvenOddStreakEvent ||
                this.lastEvenOddStreakEvent || {
                    type: '',
                    title: '',
                    details: '',
                    latestDigits: [],
                    latestParity: [],
                    streakParity: '',
                    breakoutParity: '',
                }
            );
        }

        setEvenOddStreakEvent(event) {
            this.lastEvenOddStreakEvent = event;
            this.activeEvenOddStreakEvent = event;
        }

        consumeEvenOddStreakEvent() {
            const event = this.getEvenOddStreakEvent();
            this.activeEvenOddStreakEvent = event;
            this.lastEvenOddStreakEvent = null;
            return event.type || '';
        }

        getEvenOddStreakEventTitle() {
            return this.getEvenOddStreakEvent().title || '';
        }

        getEvenOddStreakEventDetails() {
            return this.getEvenOddStreakEvent().details || '';
        }

        getEvenOddLatestDigits() {
            return formatDigitList(this.getEvenOddStreakEvent().latestDigits);
        }

        getEvenOddLatestParityChain() {
            return formatDigitList(this.getEvenOddStreakEvent().latestParity);
        }

        isEvenOddStreakBreakout(count = 5) {
            const streakCount = Math.max(1, Math.min(20, Math.floor(Number(count) || 5)));
            const digits = this.getCachedLastDigitList().map(String);
            const latestDigits = digits.slice(-20);
            const latestParity = latestDigits.map(digit => (getParity(digit) === 'even' ? 'E' : 'O'));
            const currentDigit = digits[digits.length - 1];
            const setupDigits = digits.slice(-(streakCount + 1), -1);
            const key = `even-odd-streak|${streakCount}`;
            const state = this.getDigitPatternState(key);

            if (!currentDigit || setupDigits.length < streakCount) {
                this.setEvenOddStreakEvent({
                    type: 'monitoring',
                    title: 'Even/Odd streak monitor',
                    details: `Latest 20 digits: ${formatDigitList(latestDigits)} | chain: ${formatDigitList(
                        latestParity
                    )} | waiting for ${streakCount} one-sided even/odd digits.`,
                    latestDigits,
                    latestParity,
                    streakParity: '',
                    breakoutParity: '',
                });
                return false;
            }

            const setupParity = setupDigits.map(getParity);
            const firstParity = setupParity[0];
            const isOneSidedSetup = setupParity.every(parity => parity === firstParity);
            const currentParity = getParity(currentDigit);
            const signature = `${setupDigits.join(',')}|${currentDigit}|${digits.length}`;

            if (isOneSidedSetup && currentParity === firstParity) {
                state.armedParity = firstParity;
                state.setupDigits = setupDigits;
                this.setEvenOddStreakEvent({
                    type: 'armed',
                    title: 'Even/Odd streak armed',
                    details: `Streak armed: ${firstParity.toUpperCase()} | latest 20 digits: ${formatDigitList(
                        latestDigits
                    )} | chain: ${formatDigitList(latestParity)}`,
                    latestDigits,
                    latestParity,
                    streakParity: firstParity,
                    breakoutParity: '',
                });
                return false;
            }

            if (!isOneSidedSetup || currentParity === firstParity || state.lastBreakoutSignature === signature) {
                this.setEvenOddStreakEvent({
                    type: 'monitoring',
                    title: 'Even/Odd streak monitor',
                    details: `Latest 20 digits: ${formatDigitList(latestDigits)} | chain: ${formatDigitList(
                        latestParity
                    )} | waiting for ${streakCount} same-side digits then opposite breakout.`,
                    latestDigits,
                    latestParity,
                    streakParity: '',
                    breakoutParity: '',
                });
                return false;
            }

            state.lastBreakoutSignature = signature;
            state.armedParity = '';
            this.setEvenOddStreakEvent({
                type: 'breakout',
                title: 'Even/Odd breakout confirmed',
                details: `Breakout confirmed from ${firstParity.toUpperCase()} to ${currentParity.toUpperCase()} | latest 20 digits: ${formatDigitList(
                    latestDigits
                )} | chain: ${formatDigitList(latestParity)}`,
                latestDigits,
                latestParity,
                streakParity: firstParity,
                breakoutParity: currentParity,
            });
            return true;
        }

        isDigitBreakoutFromList(count, digitList, breakoutDigitList = '') {
            const repeatCount = normalizeCount(count, 1);
            const watchedDigits = parseDigitList(digitList);
            const allowedBreakoutDigits = parseDigitList(breakoutDigitList);

            if (!watchedDigits.length) {
                return false;
            }

            const digits = this.getCachedLastDigitList();
            const recentSetupDigits = digits.slice(-repeatCount).map(String);
            const latestDigits = digits.slice(-10).map(String);
            const currentDigit = String(digits[digits.length - 1]);
            const signature = digits.slice(-(repeatCount + 1)).join(',');
            const key = `${repeatCount}|${watchedDigits.join(',')}|${allowedBreakoutDigits.join(',')}`;
            const state = this.getDigitPatternState(key);

            if (recentSetupDigits.length < repeatCount || !currentDigit) {
                this.setDigitZoneEvent({
                    type: 'monitoring',
                    title: 'Monitoring digit zone',
                    details: `Latest digits: ${formatDigitList(latestDigits)} | need last ${repeatCount} inside ${formatDigitList(
                        watchedDigits
                    )}`,
                    setupDigits: recentSetupDigits,
                    latestDigits,
                    watchedDigits,
                    breakoutDigit: '',
                    allowedBreakoutDigits,
                });
                return false;
            }

            if (recentSetupDigits.every(digit => watchedDigits.includes(digit))) {
                state.armed = true;
                this.setDigitZoneEvent({
                    type: 'armed',
                    title: 'Digit zone armed',
                    details: `Zone armed | latest digits: ${formatDigitList(latestDigits)} | setup: ${formatDigitList(
                        recentSetupDigits
                    )} | watched zone: ${formatDigitList(watchedDigits)}`,
                    setupDigits: recentSetupDigits,
                    latestDigits,
                    watchedDigits,
                    breakoutDigit: '',
                    allowedBreakoutDigits,
                });
                return false;
            }

            if (!state.armed || watchedDigits.includes(currentDigit)) {
                this.setDigitZoneEvent({
                    type: 'monitoring',
                    title: 'Monitoring digit zone',
                    details: `Latest digits: ${formatDigitList(latestDigits)} | watching for last ${repeatCount} inside ${formatDigitList(
                        watchedDigits
                    )}`,
                    setupDigits: recentSetupDigits,
                    latestDigits,
                    watchedDigits,
                    breakoutDigit: '',
                    allowedBreakoutDigits,
                });
                return false;
            }

            if (allowedBreakoutDigits.length && !allowedBreakoutDigits.includes(currentDigit)) {
                this.setDigitZoneEvent({
                    type: 'ignored',
                    title: 'Breakout ignored',
                    details: `Breakout ignored | latest digits: ${formatDigitList(
                        latestDigits
                    )} | breakout ${currentDigit} is not in allowed list: ${formatDigitList(allowedBreakoutDigits)}`,
                    setupDigits: digits.slice(-(repeatCount + 1), -1).map(String),
                    latestDigits,
                    watchedDigits,
                    breakoutDigit: currentDigit,
                    allowedBreakoutDigits,
                });
                return false;
            }

            if (state.lastBreakoutSignature === signature) {
                return false;
            }

            state.armed = false;
            state.lastBreakoutDigit = currentDigit;
            state.lastBreakoutSignature = signature;
            this.lastDigitBreakout = {
                digit: currentDigit,
                watchedDigits,
                allowedBreakoutDigits,
                setupDigits: digits.slice(-(repeatCount + 1), -1).map(String),
                latestDigits,
                signature,
            };
            this.setDigitZoneEvent({
                type: 'breakout',
                title: 'Breakout confirmed',
                details: `Breakout confirmed | latest digits: ${formatDigitList(
                    latestDigits
                )} | setup: ${formatDigitList(this.lastDigitBreakout.setupDigits)} | breakout digit: ${currentDigit}`,
                setupDigits: this.lastDigitBreakout.setupDigits,
                latestDigits,
                watchedDigits,
                breakoutDigit: currentDigit,
                allowedBreakoutDigits,
            });

            return true;
        }

        isDistinctDigitBreakoutFromList(count, digitList, breakoutDigitList = '') {
            const distinctCount = normalizeCount(count, 1);
            const watchedDigits = parseDigitList(digitList);
            const allowedBreakoutDigits = parseDigitList(breakoutDigitList);

            if (!watchedDigits.length) {
                return false;
            }

            const digits = this.getCachedLastDigitList().map(String);
            const latestDigits = digits.slice(-10);
            const currentDigit = digits[digits.length - 1];
            const key = `distinct|${distinctCount}|${watchedDigits.join(',')}|${allowedBreakoutDigits.join(',')}`;
            const state = this.getDigitPatternState(key);

            if (!currentDigit) {
                this.setDigitZoneEvent({
                    type: 'monitoring',
                    title: 'Monitoring distinct digit zone',
                    details: `Latest digits: ${formatDigitList(latestDigits)} | need ${distinctCount} different digits inside ${formatDigitList(
                        watchedDigits
                    )}`,
                    setupDigits: [],
                    latestDigits,
                    watchedDigits,
                    breakoutDigit: '',
                    allowedBreakoutDigits,
                });
                return false;
            }

            const setupRun = [];
            for (let index = digits.length - 1; index >= 0; index--) {
                const digit = digits[index];

                if (!watchedDigits.includes(digit)) {
                    break;
                }

                setupRun.unshift(digit);
            }

            const uniqueSetupDigits = [...new Set(setupRun)];

            if (watchedDigits.includes(currentDigit)) {
                state.armed = uniqueSetupDigits.length >= distinctCount;
                state.setupDigits = setupRun;

                this.setDigitZoneEvent({
                    type: state.armed ? 'armed' : 'monitoring',
                    title: state.armed ? 'Distinct digit zone armed' : 'Monitoring distinct digit zone',
                    details: `${state.armed ? 'Zone armed' : 'Monitoring'} | latest digits: ${formatDigitList(
                        latestDigits
                    )} | distinct setup: ${formatDigitList(uniqueSetupDigits)} | need ${distinctCount} different digits inside ${formatDigitList(
                        watchedDigits
                    )}`,
                    setupDigits: setupRun,
                    latestDigits,
                    watchedDigits,
                    breakoutDigit: '',
                    allowedBreakoutDigits,
                });
                return false;
            }

            if (!state.armed) {
                this.setDigitZoneEvent({
                    type: 'monitoring',
                    title: 'Monitoring distinct digit zone',
                    details: `Latest digits: ${formatDigitList(latestDigits)} | waiting for ${distinctCount} different digits inside ${formatDigitList(
                        watchedDigits
                    )}`,
                    setupDigits: state.setupDigits || [],
                    latestDigits,
                    watchedDigits,
                    breakoutDigit: '',
                    allowedBreakoutDigits,
                });
                return false;
            }

            if (allowedBreakoutDigits.length && !allowedBreakoutDigits.includes(currentDigit)) {
                state.armed = false;
                this.setDigitZoneEvent({
                    type: 'ignored',
                    title: 'Distinct breakout ignored',
                    details: `Breakout ignored | latest digits: ${formatDigitList(
                        latestDigits
                    )} | breakout ${currentDigit} is not in allowed list: ${formatDigitList(allowedBreakoutDigits)}`,
                    setupDigits: state.setupDigits || [],
                    latestDigits,
                    watchedDigits,
                    breakoutDigit: currentDigit,
                    allowedBreakoutDigits,
                });
                return false;
            }

            const setupSignature = (state.setupDigits || []).join(',');
            const signature = `${setupSignature}|${currentDigit}|${digits.length}`;

            if (state.lastBreakoutSignature === signature) {
                return false;
            }

            state.armed = false;
            state.lastBreakoutDigit = currentDigit;
            state.lastBreakoutSignature = signature;
            this.lastDigitBreakout = {
                digit: currentDigit,
                watchedDigits,
                allowedBreakoutDigits,
                setupDigits: state.setupDigits || [],
                latestDigits,
                signature,
            };
            this.setDigitZoneEvent({
                type: 'breakout',
                title: 'Distinct breakout confirmed',
                details: `Distinct breakout confirmed | latest digits: ${formatDigitList(
                    latestDigits
                )} | setup: ${formatDigitList(this.lastDigitBreakout.setupDigits)} | breakout digit: ${currentDigit}`,
                setupDigits: this.lastDigitBreakout.setupDigits,
                latestDigits,
                watchedDigits,
                breakoutDigit: currentDigit,
                allowedBreakoutDigits,
            });

            return true;
        }

        isLastDigitBreakoutInList(digitList) {
            const allowedDigits = parseDigitList(digitList);

            if (!allowedDigits.length || !this.lastDigitBreakout?.digit) {
                return false;
            }

            return allowedDigits.includes(String(this.lastDigitBreakout.digit));
        }

        resetDigitBreakoutState() {
            this.digitPatternStates = {};
            this.lastDigitBreakout = null;
            this.lastDigitZoneEvent = null;
            this.activeDigitZoneEvent = null;
        }

        areDigitsInDistributionRank(digitList, count, mode = 'top') {
            const watchedDigits = parseDigitList(digitList);
            const rankCount = normalizeCount(count, 3);

            if (!watchedDigits.length) {
                return false;
            }

            const digits = this.getCachedLastDigitList();
            const rankedDigits = getRankedDigits(digits, mode)
                .slice(0, rankCount)
                .map(item => item.digit);

            return watchedDigits.some(digit => rankedDigits.includes(String(digit)));
        }

        isLastDigitBreakoutInDistributionRank(count, mode = 'top') {
            const breakoutDigit = this.lastDigitBreakout?.digit;

            if (!breakoutDigit) {
                return false;
            }

            const rankCount = normalizeCount(count, 3);
            const digits = this.getCachedLastDigitList();
            const rankedDigits = getRankedDigits(digits, mode)
                .slice(0, rankCount)
                .map(item => item.digit);

            return rankedDigits.includes(String(breakoutDigit));
        }

        checkDirection(dir) {
            return new Promise(resolve =>
                this.$scope.ticksService
                    .request({ symbol: this.symbol })
                    .then(ticks => resolve(getDirection(ticks) === dir))
            );
        }

        getOhlc(args) {
            const { granularity = this.options.candleInterval || 60, field } = args || {};

            return new Promise(resolve =>
                this.$scope.ticksService
                    .request({ symbol: this.symbol, granularity })
                    .then(ohlc => resolve(field ? ohlc.map(o => o[field]) : ohlc))
            );
        }

        getOhlcFromEnd(args) {
            const { index: i = 1 } = args || {};

            const index = expectPositiveInteger(Number(i), localize('Index must be a positive integer'));

            return new Promise(resolve => this.getOhlc(args).then(ohlc => resolve(ohlc.slice(-index)[0])));
        }

        getPipSize() {
            return this.$scope.ticksService.pipSizes[this.symbol];
        }

        async requestAccumulatorStats() {
            const { underlying_symbol: _legacyUnderlyingSymbol, ...accumulatorsRequest } =
                window.Blockly.accumulators_request || {};
            const req_id = Math.floor(Date.now() % 1000000000);
            this.accumulator_stats_req_id = req_id;
            const configuredGrowthRate = accumulatorsRequest.growth_rate ?? this?.tradeOptions?.growth_rate;
            const proposal_request = {
                ...accumulatorsRequest,
                amount: this?.tradeOptions?.amount,
                basis: this?.tradeOptions?.basis,
                contract_type: 'ACCU',
                currency: this?.tradeOptions?.currency,
                growth_rate:
                    typeof this.normalizeAccumulatorGrowthRate === 'function'
                        ? this.normalizeAccumulatorGrowthRate(configuredGrowthRate)
                        : configuredGrowthRate,
                proposal: 1,
                req_id,
                subscribe: 1,
                symbol: this?.tradeOptions?.symbol,
            };
            this.is_proposal_requested_for_accumulators = true;
            if (proposal_request) {
                await api_base?.api?.send(proposal_request);
            }
        }

        async handleOnMessageForAccumulators(targetCount = 20) {
            let ticks_stayed_in_list = [];
            const normalizeStats = stats =>
                stats
                    .map(item => Number(item || 0))
                    .filter(item => Number.isFinite(item))
                    .slice(0, Math.max(Number(targetCount || 20), 1));

            return new Promise(resolve => {
                let has_resolved = false;
                const finish = () => {
                    if (has_resolved) {
                        return;
                    }
                    has_resolved = true;
                    resolve(ticks_stayed_in_list.slice(0, Math.max(Number(targetCount || 20), 1)));
                };
                const timeout = setTimeout(finish, 2200);
                const subscription = api_base.api.onMessage().subscribe(({ data }) => {
                    if (data.msg_type === 'proposal') {
                        if (this.accumulator_stats_req_id && data.req_id !== this.accumulator_stats_req_id) {
                            return;
                        }
                        try {
                            this.subscription_id_for_accumulators = data.subscription.id;
                            if (typeof this.ensureAccumulatorRuntime === 'function') {
                                this.ensureAccumulatorRuntime().latestStatsProposal = data.proposal;
                            }
                            // this was done because we can multile arrays in the respone and the list comes in reverse order
                            const stat_list = (data.proposal.contract_details.ticks_stayed_in || []).flat().reverse();
                            ticks_stayed_in_list = normalizeStats(stat_list);
                            if (ticks_stayed_in_list.length >= Number(targetCount || 20)) {
                                clearTimeout(timeout);
                                finish();
                            }
                        } catch (error) {
                            globalObserver.emit('Unexpected message type or no proposal found:', error);
                        }
                    }
                });
                api_base.pushSubscription(subscription);
            });
        }

        async fetchStatsForAccumulators(targetCount = 20) {
            // Capture the runtime session before awaiting: a stop (or a quick
            // restart) must not let this stale cleanup tear down the NEXT
            // run's proposal subscriptions.
            const runtimeSessionId = this.getRuntimeSessionId?.() ?? this.runtimeSessionId ?? 0;
            try {
                // request stats for accumulators
                const debouncedAccumulatorsRequest = debounce(() => this.requestAccumulatorStats(), 300);
                debouncedAccumulatorsRequest();
                // wait for proposal response
                const ticks_stayed_in_list = await this.handleOnMessageForAccumulators(targetCount);
                return ticks_stayed_in_list;
            } catch (error) {
                globalObserver.emit('Error in subscription promise:', error);
                throw error;
            } finally {
                // forget all proposal subscriptions so we can fetch new stats data on new call —
                // but only while the session that requested them is still current.
                if ((this.getRuntimeSessionId?.() ?? this.runtimeSessionId ?? 0) === runtimeSessionId) {
                    await api_base?.api?.send({ forget_all: 'proposal' });
                }
                this.is_proposal_requested_for_accumulators = false;
                this.subscription_id_for_accumulators = null;
                this.accumulator_stats_req_id = null;
            }
        }

        async getCurrentStat() {
            try {
                const ticks_stayed_in = await this.fetchStatsForAccumulators();
                return ticks_stayed_in?.[0];
            } catch (error) {
                globalObserver.emit('Error fetching current stat:', error);
            }
        }

        async getStatList() {
            try {
                const ticks_stayed_in = await this.fetchStatsForAccumulators(100);
                // we need to send only lastest 100 ticks
                return ticks_stayed_in?.slice(0, 100);
            } catch (error) {
                globalObserver.emit('Error fetching current stat:', error);
            }
        }

        async getDelayTickValue(tick_value) {
            return new Promise((resolve, reject) => {
                try {
                    const ticks = [];
                    const symbol = this.symbol;
                    let monitorKey = null;
                    let resolved = false;

                    const resolveAndExit = () => {
                        resolved = true;
                        // The monitor key is a UUID returned by monitor(); a
                        // stale key ('') never matched, so this listener (and
                        // the symbol's tick stream) leaked for the whole
                        // session on every call.
                        if (monitorKey) {
                            this.$scope.ticksService.stopMonitor({ symbol, key: monitorKey });
                        }
                        resolve(ticks);
                        ticks.length = 0;
                    };

                    const watchTicks = tick_list => {
                        if (resolved) return;
                        ticks.push(tick_list);
                        const current_tick = ticks.length;
                        if (current_tick === tick_value) {
                            resolveAndExit();
                        }
                    };

                    const delayExecution = tick_list => watchTicks(tick_list);

                    this.$scope.ticksService
                        .monitor({ symbol, callback: delayExecution })
                        .then(key => {
                            monitorKey = key;
                            if (resolved) {
                                // tick_value <= 0 resolved before the listener
                                // registered; remove it now.
                                this.$scope.ticksService.stopMonitor({ symbol, key: monitorKey });
                            }
                        })
                        .catch(error => {
                            if (!resolved) {
                                reject(new Error(`Failed to start tick monitoring: ${error.message}`));
                            }
                        });

                    if (Number(tick_value) <= 0) resolveAndExit();
                } catch (error) {
                    reject(new Error(`Failed to start tick monitoring: ${error.message}`));
                }
            });
        }
    };
