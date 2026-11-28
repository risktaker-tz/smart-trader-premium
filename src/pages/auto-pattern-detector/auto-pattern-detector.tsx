import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowLeft, Plus, Radar, RotateCcw, ShieldCheck, Square, Trash2, X } from 'lucide-react';
import { reaction } from 'mobx';
import { observer as mobxObserver } from 'mobx-react-lite';
import Text from '@/components/shared_ui/text';
import { contract_stages } from '@/constants/contract-stage';
import { LogTypes } from '@/external/bot-skeleton/constants/messages';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { observer } from '@/external/bot-skeleton/utils';
import { useStore } from '@/hooks/useStore';
import {
    ACTIVATION_OPTIONS,
    CWR_RECOVERY_OPTIONS,
    getCwrRecoveryDefaultParam,
    getCwrRecoveryParamLabel,
    getMmDefaultParam,
    getMmParamLabel,
    MM_TYPE_OPTIONS,
} from '../digit-trading-lab/digit-trading-engine';
import type { AnyDigitTrendState, DiffersTrendEvidence } from './trend/types';
import APDModeGateway from './apd-mode-gateway';
import { APDRuntime, type DerivApi } from './apd-runtime';
import {
    type APDAutoModeConfig,
    buildAutoModeRuntimeConfig,
    loadAPDAutoModeConfig,
    mergeAPDAutoModeConfig,
    saveAPDAutoModeConfig,
    validateAPDAutoModeConfig,
} from './auto-mode';
import AutoModePanel from './auto-mode-panel';
import {
    APD_MARKET_GROUP_OPTIONS,
    APD_MAX_HISTORY,
    APD_MIN_HISTORY,
    APD_MIN_STAKE,
    DEFAULT_APD_CONFIG,
    DEFAULT_APD_PREDICTIONS,
    getSignalQualificationOptions,
    loadAPDConfig,
    mergeAPDConfig,
    predictionLabel,
    saveAPDConfig,
    validateAPDConfig,
} from './configuration';
import type {
    APDConfig,
    APDDiffersRank,
    APDEvent,
    APDOperatingMode,
    APDPredictionKind,
    APDPredictionTarget,
    APDSessionSummary,
} from './types';
import '../analysis-tool/tabs/advanced-candle-master-filters/advanced-candle-master-filters.scss';
import './auto-pattern-detector.scss';

const formatTrendType = (trend: AnyDigitTrendState | null): string => {
    if (!trend) return 'No enabled trend family';
    if (trend.direction === 'insufficient') return 'Insufficient data';
    if (trend.direction === 'consolidation') return `Consolidation · ${Math.round(trend.confidence * 100)}%`;
    const target = trend.family === 'differs' ? ` ${(trend.evidence as DiffersTrendEvidence).targetDigit}` : '';
    return `${trend.direction.toUpperCase()}${target} · ${trend.strength.toUpperCase()} · ${Math.round(
        trend.confidence * 100
    )}%`;
};

const INITIAL_SUMMARY: APDSessionSummary = {
    runState: 'stopped',
    sessionId: null,
    startedAt: null,
    stoppedAt: null,
    stopReason: null,
    markets: [],
    activeTrades: 0,
    totalTrades: 0,
    wins: 0,
    losses: 0,
    sessionPnl: 0,
};

const cloneDefaults = (): APDConfig => JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG)) as APDConfig;

const safeEmit = (event: string, data?: unknown) => {
    try {
        observer.emit(event, data);
    } catch {
        /* Drawer output must never break APD execution. */
    }
};

const rankOptions: { value: APDDiffersRank; label: string }[] = Array.from({ length: 10 }, (_, index) => {
    const position = index + 1;
    const suffix = position === 1 ? 'st' : position === 2 ? 'nd' : position === 3 ? 'rd' : 'th';
    return [
        { value: `least_${position}` as APDDiffersRank, label: `${position}${suffix} least appearing` },
        { value: `most_${position}` as APDDiffersRank, label: `${position}${suffix} most appearing` },
    ];
}).flat();

const numericValue = (value: string, fallback = 0): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
};

const APDNumericInput = ({
    value,
    onChange,
    onBlur,
    onFocus,
    ...props
}: React.InputHTMLAttributes<HTMLInputElement>) => {
    const [draft, setDraft] = useState(value === undefined || value === null ? '' : String(value));
    const isFocusedRef = useRef(false);

    useEffect(() => {
        if (!isFocusedRef.current) setDraft(value === undefined || value === null ? '' : String(value));
    }, [value]);

    return (
        <input
            {...props}
            type='number'
            value={draft}
            onFocus={event => {
                isFocusedRef.current = true;
                onFocus?.(event);
            }}
            onChange={event => {
                const nextDraft = event.target.value;
                setDraft(nextDraft);
                if (nextDraft.trim() !== '' && Number.isFinite(Number(nextDraft))) onChange?.(event);
            }}
            onBlur={event => {
                isFocusedRef.current = false;
                if (event.target.value.trim() === '') {
                    setDraft(value === undefined || value === null ? '' : String(value));
                }
                onBlur?.(event);
            }}
        />
    );
};

const getPredictionDefaultMmParameter = (kind: APDPredictionKind, barrier?: number): number => {
    const configuredDefault = DEFAULT_APD_PREDICTIONS.find(
        target => target.kind === kind && (target.barrier === undefined || target.barrier === barrier)
    );
    if (configuredDefault) return configuredDefault.moneyManagement.parameter;
    if (kind === 'differs') return 15;
    if (kind === 'even' || kind === 'odd') return 1.5;
    return 2;
};

const AutoPatternDetector = mobxObserver(() => {
    const { client, journal, run_panel, summary_card, transactions } = useStore();
    const [config, setConfig] = useState<APDConfig>(() => loadAPDConfig());
    const [operatingMode, setOperatingMode] = useState<APDOperatingMode | null>(null);
    const [autoConfig, setAutoConfig] = useState<APDAutoModeConfig>(() => loadAPDAutoModeConfig());
    const [activeRunMode, setActiveRunMode] = useState<APDOperatingMode | null>(null);
    const [summary, setSummary] = useState<APDSessionSummary>(INITIAL_SUMMARY);
    const [events, setEvents] = useState<APDEvent[]>([]);
    const [error, setError] = useState('');
    const [isStarting, setIsStarting] = useState(false);
    const [newKind, setNewKind] = useState<APDPredictionKind>('over');
    const [newBarrier, setNewBarrier] = useState(4);
    const [newRank, setNewRank] = useState<APDDiffersRank>('least_2');
    const [isContractPickerOpen, setIsContractPickerOpen] = useState(false);
    const runtimeRef = useRef<APDRuntime | null>(null);
    const runningRef = useRef(false);
    const activeRunModeRef = useRef<APDOperatingMode | null>(null);
    const activeRunConfigRef = useRef<APDConfig | null>(null);
    const autoDrawerRevealedRef = useRef(false);
    const isRunning = summary.runState !== 'stopped';
    const controlsLocked = isRunning;
    const configErrors = useMemo(() => validateAPDConfig(config), [config]);
    const autoConfigErrors = useMemo(() => validateAPDAutoModeConfig(autoConfig, config), [autoConfig, config]);
    const enabledAutoMarketGroups = useMemo(
        () => APD_MARKET_GROUP_OPTIONS.filter(option => config.marketGroups[option.value]).map(option => option.label),
        [config.marketGroups]
    );
    const armedPatterns = useMemo(
        () =>
            summary.markets.reduce(
                (total, market) => total + market.patterns.filter(pattern => pattern.state === 'armed').length,
                0
            ),
        [summary.markets]
    );

    const stopDrawer = useCallback(
        (reason: string) => {
            try {
                run_panel?.setIsRunning(false);
                run_panel?.setHasOpenContract(false);
                run_panel?.setContractStage(contract_stages.NOT_RUNNING);
            } catch {
                /* The APD runtime remains authoritative even if drawer state fails. */
            }
            safeEmit('bot.trade_again', false);
            if (reason) safeEmit('ui.log.success', { log_type: LogTypes.SELL, extra: { sold_for: reason } });
        },
        [run_panel]
    );

    useEffect(() => {
        const runtime = new APDRuntime({
            api: () => api_base.api as unknown as DerivApi,
            getBalance: () => Number(client.balance) || 0,
            getCurrency: () => client.currency || 'USD',
            getLoginId: () => client.loginid || '',
            onSummary: nextSummary => {
                setSummary(nextSummary);
                runningRef.current = nextSummary.runState !== 'stopped';
                if (nextSummary.runState === 'stopped') {
                    setActiveRunMode(null);
                    activeRunModeRef.current = null;
                    activeRunConfigRef.current = null;
                    autoDrawerRevealedRef.current = false;
                    stopDrawer(nextSummary.stopReason || 'APD stopped.');
                } else {
                    try {
                        run_panel?.setHasOpenContract(nextSummary.activeTrades > 0);
                    } catch {
                        /* non-critical */
                    }
                }
            },
            onEvent: event => {
                setEvents(previous => [event, ...previous].slice(0, 200));
                if (event.name === 'APD_EXECUTION_PURCHASED') {
                    if (activeRunModeRef.current === 'auto' && !autoDrawerRevealedRef.current) {
                        autoDrawerRevealedRef.current = true;
                        run_panel?.toggleDrawer(true);
                    }
                    safeEmit('ui.log.success', {
                        log_type: LogTypes.PURCHASE,
                        extra: {
                            longcode: event.details?.longcode || event.message,
                            transaction_id: event.details?.transactionId || event.details?.contractId,
                        },
                    });
                } else if (event.name === 'APD_TRADE_SETTLED') {
                    safeEmit('ui.log.success', { log_type: LogTypes.SELL, extra: { message: event.message } });
                    if (activeRunModeRef.current === 'auto') {
                        const profit = Number(event.details?.profit ?? 0);
                        const soundId = profit > 0 ? 'earned-money' : profit < 0 ? 'error' : '';
                        const sound = soundId ? document.getElementById(soundId) : null;
                        if (sound instanceof HTMLAudioElement) {
                            sound.currentTime = 0;
                            try {
                                const playback = sound.play();
                                if (playback) void playback.catch(() => undefined);
                            } catch {
                                /* Audio is optional and must never affect settlement routing. */
                            }
                        }
                    }
                } else if (event.name === 'APD_EXECUTION_REJECTED' && !/dry run/i.test(event.message)) {
                    journal?.onError(event.message);
                }
            },
            onContract: contract => safeEmit('bot.contract', contract),
            onContractStatus: contract => safeEmit('contract.status', contract),
        });
        runtimeRef.current = runtime;
        return () => {
            const wasRunning = runningRef.current;
            runningRef.current = false;
            runtime.dispose();
            runtimeRef.current = null;
            if (wasRunning) stopDrawer('APD workspace closed.');
        };
    }, [client, journal, run_panel, stopDrawer]);

    useEffect(() => {
        const timer = setTimeout(() => saveAPDConfig(config), 150);
        return () => clearTimeout(timer);
    }, [config]);

    useEffect(() => {
        const timer = setTimeout(() => saveAPDAutoModeConfig(autoConfig), 150);
        return () => clearTimeout(timer);
    }, [autoConfig]);

    useEffect(() => {
        if (!run_panel) return;
        const stopFromRunning = reaction(
            () => run_panel.is_running,
            active => {
                if (!active && runningRef.current) runtimeRef.current?.stop('Stopped from the execution drawer.');
            }
        );
        const stopFromStage = reaction(
            () => run_panel.contract_stage,
            stage => {
                if (stage === contract_stages.IS_STOPPING && runningRef.current) {
                    runtimeRef.current?.stop('Stopped from the execution drawer.');
                }
            }
        );
        return () => {
            stopFromRunning();
            stopFromStage();
        };
    }, [run_panel]);

    const updateConfig = <K extends keyof APDConfig>(key: K, value: APDConfig[K]) => {
        if (controlsLocked) return;
        setConfig(previous => mergeAPDConfig({ ...previous, [key]: value }));
        setError('');
    };

    const updatePrediction = (index: number, updater: (target: APDPredictionTarget) => APDPredictionTarget) => {
        if (controlsLocked) return;
        setConfig(previous => ({
            ...previous,
            predictions: previous.predictions.map((target, targetIndex) =>
                targetIndex === index ? updater(target) : target
            ),
        }));
        setError('');
    };

    const togglePrediction = (index: number) => {
        const target = config.predictions[index];
        if (target.enabled && config.predictions.filter(item => item.enabled).length === 1) {
            setError('APD requires at least one enabled prediction.');
            return;
        }
        updatePrediction(index, item => ({ ...item, enabled: !item.enabled }));
    };

    const removePrediction = (index: number) => {
        const target = config.predictions[index];
        if (target.enabled && config.predictions.filter(item => item.enabled).length === 1) {
            setError('Enable another prediction before removing the last active target.');
            return;
        }
        updateConfig(
            'predictions',
            config.predictions.filter((_, targetIndex) => targetIndex !== index)
        );
    };

    const addPrediction = (event?: React.FormEvent<HTMLFormElement>) => {
        event?.preventDefault();
        const barrier = Math.round(newBarrier);
        if (
            (newKind === 'over' && (!Number.isFinite(barrier) || barrier < 0 || barrier > 8)) ||
            (newKind === 'under' && (!Number.isFinite(barrier) || barrier < 1 || barrier > 9))
        ) {
            setError(
                newKind === 'over' ? 'Over requires a barrier from 0 to 8.' : 'Under requires a barrier from 1 to 9.'
            );
            return;
        }
        const id =
            newKind === 'over' || newKind === 'under'
                ? `${newKind}:${barrier}`
                : newKind === 'differs'
                  ? `differs:${newRank}`
                  : newKind;
        const existingIndex = config.predictions.findIndex(target => target.id === id);
        if (existingIndex >= 0) {
            if (!config.predictions[existingIndex].enabled) {
                updatePrediction(existingIndex, target => ({ ...target, enabled: true }));
                setIsContractPickerOpen(false);
                return;
            }
            setError(`${predictionLabel(config.predictions[existingIndex])} is already configured.`);
            return;
        }
        const target: APDPredictionTarget = {
            id,
            enabled: true,
            kind: newKind,
            barrier: newKind === 'over' || newKind === 'under' ? barrier : undefined,
            rank: newKind === 'differs' ? newRank : undefined,
            moneyManagement: {
                enabled: false,
                type: 'none',
                parameter: getPredictionDefaultMmParameter(newKind, barrier),
                activationTrigger: 'loss',
                activationCount: 1,
                cwrRecoveryMode: 'martingale',
                cwrRecoveryParameter: 2,
            },
        };
        updateConfig('predictions', [...config.predictions, target]);
        setIsContractPickerOpen(false);
    };

    const handleStart = async (mode: APDOperatingMode) => {
        if (!runtimeRef.current || isRunning || isStarting) return;
        const runtimeConfig = mode === 'auto' ? buildAutoModeRuntimeConfig(autoConfig, config) : config;
        const errors = mode === 'auto' ? validateAPDAutoModeConfig(autoConfig, config) : validateAPDConfig(config);
        if (errors.length) {
            setError(errors[0]);
            return;
        }
        setError('');
        setEvents([]);
        setIsStarting(true);
        try {
            summary_card?.clear?.();
            const summaryHandler = summary_card?.onBotContractEvent;
            const transactionHandler = transactions?.onBotContractEvent;
            if (summaryHandler) {
                observer.unregister('bot.contract', summaryHandler);
                observer.register('bot.contract', summaryHandler);
            }
            if (transactionHandler) {
                observer.unregister('bot.contract', transactionHandler);
                observer.register('bot.contract', transactionHandler);
            }
            run_panel?.setIsRunning(true);
            run_panel?.setHasOpenContract(false);
            run_panel?.setContractStage(contract_stages.RUNNING);
            if (mode === 'manual') run_panel?.toggleDrawer(true);
            autoDrawerRevealedRef.current = false;
            activeRunModeRef.current = mode;
            activeRunConfigRef.current = runtimeConfig;
            setActiveRunMode(mode);
            runningRef.current = true;
            await runtimeRef.current.start(runtimeConfig);
        } catch (startError) {
            const message = startError instanceof Error ? startError.message : 'APD could not start.';
            setError(message);
            runtimeRef.current.stop(message);
        } finally {
            setIsStarting(false);
        }
    };

    const handleStop = () => {
        const reason = 'Stopped by user.';
        setIsStarting(false);
        const runtime = runtimeRef.current;
        runtime?.stop(reason);
        if (runtime) setSummary(runtime.getSummary());
        if (runningRef.current) {
            runningRef.current = false;
            stopDrawer(reason);
        }
    };

    const handleResetActivity = () => {
        if (isRunning || isStarting || summary.activeTrades > 0) return;
        setSummary({ ...INITIAL_SUMMARY });
        setEvents([]);
        setError('');
        run_panel?.setActiveTabIndex(0);
    };

    const handleChangeMode = () => {
        if (isRunning || isStarting || summary.activeTrades > 0) return;
        setOperatingMode(null);
        setError('');
    };

    const handleAutoLiveTrendFilterChange = (enabled: boolean) => {
        if (activeRunModeRef.current !== 'auto' || !runtimeRef.current?.setTrendFilterEnabled(enabled)) {
            setError('Digit Trend Filter can only change while Auto APD is scanning without an active contract.');
            return;
        }
        setAutoConfig(current => mergeAPDAutoModeConfig({ ...current, trendFilterEnabled: enabled }));
        if (activeRunConfigRef.current) {
            activeRunConfigRef.current = { ...activeRunConfigRef.current, trendFilterEnabled: enabled };
        }
        setError('');
    };

    const visibleConfigErrors = operatingMode === 'auto' ? autoConfigErrors : configErrors;
    const trendFilterActive = isRunning
        ? Boolean(
              activeRunConfigRef.current?.trendFilterEnabled ??
              (operatingMode === 'auto' ? autoConfig.trendFilterEnabled : config.trendFilterEnabled)
          )
        : operatingMode === 'auto'
          ? autoConfig.trendFilterEnabled
          : config.trendFilterEnabled;

    if (!operatingMode) return <APDModeGateway onSelect={setOperatingMode} />;

    const showAutoSessionData =
        operatingMode === 'auto' &&
        activeRunMode === 'auto' &&
        (isRunning || summary.markets.length > 0 || summary.totalTrades > 0);
    const liveMarketsTable = (
        <div className='apd-market-table' role='table'>
            <div className='apd-market-table__head' role='row'>
                <span>Market</span>
                <span>Ticks</span>
                <span>Digit</span>
                <span>State</span>
                <span>Trend Type</span>
                <span>Best pattern</span>
            </div>
            {summary.markets.length ? (
                summary.markets.map(market => {
                    const best = market.patterns[0];
                    return (
                        <div className='apd-market-table__row' role='row' key={market.symbol}>
                            <span>
                                <strong>{market.displayName}</strong>
                                <small>{market.symbol}</small>
                            </span>
                            <span>{market.tickCount}</span>
                            <span className='apd-digit'>{market.latestDigit ?? '-'}</span>
                            <span>{market.state.replace('_', ' ')}</span>
                            <span>{trendFilterActive ? formatTrendType(market.trend) : 'Off'}</span>
                            <span>
                                {best
                                    ? `${best.target.label} via ${best.trigger} · ${(best.confidence * 100).toFixed(1)}%`
                                    : 'Scanning'}
                            </span>
                        </div>
                    );
                })
            ) : (
                <div className='apd-empty'>Start APD to initialize independent market workers.</div>
            )}
        </div>
    );

    return (
        <main className='apd-workspace'>
            <header className='apd-workspace__header'>
                <div>
                    <span className='apd-workspace__eyebrow'>Auto pattern detector</span>
                    <h1>Auto Pattern Detector</h1>
                </div>
                <div className='apd-workspace__run-controls'>
                    <button
                        type='button'
                        className='apd-button apd-button--quiet'
                        onClick={handleChangeMode}
                        disabled={isRunning || isStarting || summary.activeTrades > 0}
                    >
                        <ArrowLeft size={16} /> Change mode
                    </button>
                    <span className={`apd-status apd-status--${summary.runState}`}>
                        {summary.runState.replace('_', ' ')}
                    </span>
                    {operatingMode === 'manual' && (
                        <button
                            type='button'
                            className='apd-button apd-button--quiet'
                            onClick={handleResetActivity}
                            disabled={isRunning || isStarting || summary.activeTrades > 0}
                        >
                            <RotateCcw size={16} /> Reset activity
                        </button>
                    )}
                    {isRunning && operatingMode === 'manual' ? (
                        <button type='button' className='apd-button apd-button--stop' onClick={handleStop}>
                            <Square size={16} fill='currentColor' /> Stop
                        </button>
                    ) : operatingMode === 'manual' ? (
                        <button
                            type='button'
                            className='apd-button apd-button--start'
                            onClick={() => void handleStart('manual')}
                            disabled={isStarting || configErrors.length > 0}
                        >
                            <Radar size={17} /> {isStarting ? 'Starting' : 'Start APD'}
                        </button>
                    ) : null}
                </div>
            </header>

            {(error || visibleConfigErrors.length > 0) && (
                <div className='apd-workspace__error' role='alert'>
                    {error || visibleConfigErrors[0]}
                </div>
            )}

            {operatingMode === 'manual' && (
                <section className='apd-metrics' aria-label='APD session status'>
                    <div>
                        <span>Markets</span>
                        <strong>{summary.markets.length}</strong>
                    </div>
                    <div>
                        <span>Armed</span>
                        <strong>{armedPatterns}</strong>
                    </div>
                    <div>
                        <span>Active</span>
                        <strong>{summary.activeTrades}</strong>
                    </div>
                    <div>
                        <span>Trades</span>
                        <strong>{summary.totalTrades}</strong>
                    </div>
                    <div>
                        <span>Wins / Losses</span>
                        <strong>
                            {summary.wins} / {summary.losses}
                        </strong>
                    </div>
                    <div>
                        <span>Session P/L</span>
                        <strong className={summary.sessionPnl < 0 ? 'is-negative' : 'is-positive'}>
                            {summary.sessionPnl.toFixed(2)}
                        </strong>
                    </div>
                </section>
            )}

            {operatingMode === 'manual' ? (
                <>
                    <section className='apd-section'>
                        <div className='apd-section__heading'>
                            <div>
                                <ShieldCheck size={20} />
                                <h2>Trade Settings</h2>
                            </div>
                            <label className='apd-toggle'>
                                <input
                                    type='checkbox'
                                    checked={config.dryRun}
                                    disabled={controlsLocked}
                                    onChange={event => updateConfig('dryRun', event.target.checked)}
                                />
                                <span /> Simulation only
                            </label>
                        </div>
                        <div className='apd-form-grid'>
                            <label>
                                Stake mode
                                <select
                                    value={config.stakeMode}
                                    disabled={controlsLocked}
                                    onChange={event =>
                                        updateConfig('stakeMode', event.target.value as APDConfig['stakeMode'])
                                    }
                                >
                                    <option value='fixed'>Fixed stake</option>
                                    <option value='percentage'>% of balance</option>
                                </select>
                            </label>
                            {config.stakeMode === 'fixed' ? (
                                <label>
                                    Base stake
                                    <APDNumericInput
                                        min={APD_MIN_STAKE}
                                        step='0.01'
                                        value={config.baseStake}
                                        disabled={controlsLocked}
                                        onChange={event => updateConfig('baseStake', numericValue(event.target.value))}
                                    />
                                </label>
                            ) : (
                                <label>
                                    Balance percentage
                                    <APDNumericInput
                                        min='0.01'
                                        max='100'
                                        step='0.01'
                                        value={config.percentageStake}
                                        disabled={controlsLocked}
                                        onChange={event =>
                                            updateConfig('percentageStake', numericValue(event.target.value))
                                        }
                                    />
                                </label>
                            )}
                            <label>
                                Duration (ticks)
                                <APDNumericInput
                                    min='1'
                                    max='10'
                                    step='1'
                                    value={config.duration}
                                    disabled={controlsLocked}
                                    onChange={event => updateConfig('duration', numericValue(event.target.value))}
                                />
                            </label>
                            <label>
                                Tick history
                                <APDNumericInput
                                    min={APD_MIN_HISTORY}
                                    max={APD_MAX_HISTORY}
                                    step='100'
                                    value={config.historySize}
                                    disabled={controlsLocked}
                                    onChange={event => updateConfig('historySize', numericValue(event.target.value))}
                                />
                            </label>
                            <label>
                                Take profit
                                <APDNumericInput
                                    min='0'
                                    step='0.01'
                                    value={config.takeProfit}
                                    disabled={controlsLocked}
                                    onChange={event => updateConfig('takeProfit', numericValue(event.target.value))}
                                />
                            </label>
                            <label>
                                Stop loss
                                <APDNumericInput
                                    min='0'
                                    step='0.01'
                                    value={config.stopLoss}
                                    disabled={controlsLocked}
                                    onChange={event => updateConfig('stopLoss', numericValue(event.target.value))}
                                />
                            </label>
                            <label>
                                Trade limit
                                <APDNumericInput
                                    min='0'
                                    step='1'
                                    value={config.tradeLimit}
                                    disabled={controlsLocked}
                                    onChange={event => updateConfig('tradeLimit', numericValue(event.target.value))}
                                />
                            </label>
                            <label>
                                Maximum active trades
                                <APDNumericInput
                                    min='0'
                                    step='1'
                                    value={config.maximumActiveTrades}
                                    disabled={controlsLocked}
                                    onChange={event =>
                                        updateConfig('maximumActiveTrades', numericValue(event.target.value))
                                    }
                                />
                            </label>
                            <label>
                                Recovery entry
                                <select
                                    value={config.recoveryMode}
                                    disabled={controlsLocked}
                                    onChange={event =>
                                        updateConfig('recoveryMode', event.target.value as APDConfig['recoveryMode'])
                                    }
                                >
                                    <option value='immediate'>Immediate recovery</option>
                                    <option value='matching_signal'>Wait for matching signal</option>
                                    <option value='systematic'>Systematic recovery</option>
                                </select>
                            </label>
                            {config.recoveryMode === 'immediate' && (
                                <label>
                                    Immediate recovery attempts
                                    <APDNumericInput
                                        min='1'
                                        max='20'
                                        step='1'
                                        value={config.maximumImmediateRecoveryAttempts}
                                        disabled={controlsLocked}
                                        onChange={event =>
                                            updateConfig(
                                                'maximumImmediateRecoveryAttempts',
                                                numericValue(event.target.value, 1)
                                            )
                                        }
                                    />
                                </label>
                            )}
                            <label>
                                Maximum normal rounds
                                <APDNumericInput
                                    min='1'
                                    max='3'
                                    step='1'
                                    value={config.maximumNormalRounds}
                                    disabled={controlsLocked}
                                    onChange={event =>
                                        updateConfig('maximumNormalRounds', numericValue(event.target.value))
                                    }
                                />
                            </label>
                            <div className='apd-toggle-control'>
                                <label className='apd-toggle'>
                                    <input
                                        type='checkbox'
                                        checked={config.trendFilterEnabled}
                                        disabled={controlsLocked}
                                        onChange={event => updateConfig('trendFilterEnabled', event.target.checked)}
                                    />
                                    <span />
                                    Use Digit Trend Filter
                                </label>
                            </div>
                            <div className='apd-toggle-control'>
                                <label className='apd-toggle'>
                                    <input
                                        type='checkbox'
                                        checked={config.signalQualityFilterEnabled}
                                        disabled={controlsLocked}
                                        onChange={event =>
                                            updateConfig('signalQualityFilterEnabled', event.target.checked)
                                        }
                                    />
                                    <span />
                                    Signal quality filter
                                </label>
                            </div>
                            <div className='apd-signal-quality-fields' hidden={!config.signalQualityFilterEnabled}>
                                <label>
                                    Minimum quality (%)
                                    <APDNumericInput
                                        min='1'
                                        max='100'
                                        step='0.1'
                                        value={config.signalQualityMinimumPercent}
                                        disabled={controlsLocked}
                                        onChange={event =>
                                            updateConfig(
                                                'signalQualityMinimumPercent',
                                                numericValue(event.target.value, 75)
                                            )
                                        }
                                    />
                                </label>
                                <label>
                                    Maximum quality (%)
                                    <APDNumericInput
                                        min='1'
                                        max='100'
                                        step='0.1'
                                        value={config.signalQualityMaximumPercent}
                                        disabled={controlsLocked}
                                        onChange={event =>
                                            updateConfig(
                                                'signalQualityMaximumPercent',
                                                numericValue(event.target.value, 80)
                                            )
                                        }
                                    />
                                </label>
                            </div>
                        </div>
                        <fieldset className='apd-market-groups'>
                            <legend>Markets to monitor</legend>
                            <div className='apd-market-groups__header'>
                                <Text size='xxs' color='less-prominent'>
                                    {
                                        APD_MARKET_GROUP_OPTIONS.filter(
                                            option => config.marketGroups?.[option.value] !== false
                                        ).length
                                    }{' '}
                                    of {APD_MARKET_GROUP_OPTIONS.length} market groups monitored — uncheck a group to
                                    exclude its markets.
                                </Text>
                            </div>
                            <div className='acf-panel__group-list'>
                                {APD_MARKET_GROUP_OPTIONS.map(option => {
                                    const isChecked = config.marketGroups?.[option.value] !== false;
                                    return (
                                        <div
                                            key={option.value}
                                            className={`acf-panel__group ${isChecked ? 'acf-panel__group--checked' : ''}`}
                                        >
                                            <label className='acf-panel__toggle'>
                                                <input
                                                    type='checkbox'
                                                    checked={isChecked}
                                                    disabled={controlsLocked}
                                                    onChange={event =>
                                                        updateConfig('marketGroups', {
                                                            ...DEFAULT_APD_CONFIG.marketGroups,
                                                            ...(config.marketGroups || {}),
                                                            [option.value]: event.target.checked,
                                                        })
                                                    }
                                                />
                                                <span>{option.label}</span>
                                            </label>
                                        </div>
                                    );
                                })}
                            </div>
                        </fieldset>
                    </section>

                    <details className='apd-section' open>
                        <summary>
                            <span>Contract Hunting Jobs</span>
                            <strong>{config.predictions.filter(target => target.enabled).length} active</strong>
                        </summary>
                        <div className='apd-target-actions'>
                            <button
                                type='button'
                                className='apd-button apd-button--secondary'
                                disabled={controlsLocked}
                                onClick={() => setIsContractPickerOpen(true)}
                            >
                                <Plus size={16} /> Add contract
                            </button>
                            <button
                                type='button'
                                className='apd-button apd-button--quiet'
                                disabled={controlsLocked}
                                onClick={() => setConfig(cloneDefaults())}
                            >
                                <RotateCcw size={16} /> Restore APD defaults
                            </button>
                        </div>
                        {isContractPickerOpen && (
                            <form
                                className='apd-target-add'
                                role='group'
                                aria-label='Add contract configuration'
                                onSubmit={addPrediction}
                            >
                                <label>
                                    Contract type
                                    <select
                                        aria-label='Contract type'
                                        value={newKind}
                                        disabled={controlsLocked}
                                        onChange={event => setNewKind(event.target.value as APDPredictionKind)}
                                    >
                                        <option value='over'>Over</option>
                                        <option value='under'>Under</option>
                                        <option value='differs'>Differs</option>
                                        <option value='even'>Even</option>
                                        <option value='odd'>Odd</option>
                                    </select>
                                </label>
                                {(newKind === 'over' || newKind === 'under') && (
                                    <label>
                                        Barrier
                                        <APDNumericInput
                                            aria-label='New barrier'
                                            min={newKind === 'over' ? 0 : 1}
                                            max={newKind === 'over' ? 8 : 9}
                                            value={newBarrier}
                                            disabled={controlsLocked}
                                            onChange={event => setNewBarrier(numericValue(event.target.value))}
                                        />
                                    </label>
                                )}
                                {newKind === 'differs' && (
                                    <label>
                                        Ranked digit
                                        <select
                                            aria-label='Ranked digit target'
                                            value={newRank}
                                            disabled={controlsLocked}
                                            onChange={event => setNewRank(event.target.value as APDDiffersRank)}
                                        >
                                            {rankOptions.map(option => (
                                                <option value={option.value} key={option.value}>
                                                    {option.label}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                )}
                                <button
                                    type='submit'
                                    className='apd-button apd-button--secondary'
                                    disabled={controlsLocked}
                                >
                                    <Plus size={16} /> Add selected contract
                                </button>
                                <button
                                    type='button'
                                    className='apd-icon-button'
                                    title='Close contract chooser'
                                    aria-label='Close contract chooser'
                                    disabled={controlsLocked}
                                    onClick={() => setIsContractPickerOpen(false)}
                                >
                                    <X size={17} />
                                </button>
                            </form>
                        )}
                        <div className='apd-target-list'>
                            {config.predictions.map((target, index) => (
                                <article
                                    className={`apd-target ${target.enabled ? '' : 'apd-target--disabled'}`}
                                    key={`${target.id}:${index}`}
                                >
                                    <div className='apd-target__identity'>
                                        <label className='apd-toggle apd-toggle--compact'>
                                            <input
                                                aria-label={`${target.enabled ? 'Disable' : 'Enable'} ${predictionLabel(target)}`}
                                                type='checkbox'
                                                checked={target.enabled}
                                                disabled={controlsLocked}
                                                onChange={() => togglePrediction(index)}
                                            />
                                            <span />
                                        </label>
                                        <strong>{predictionLabel(target)}</strong>
                                        <button
                                            type='button'
                                            className='apd-icon-button'
                                            title='Remove prediction'
                                            disabled={controlsLocked}
                                            onClick={() => removePrediction(index)}
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                    </div>
                                    {target.kind === 'over' || target.kind === 'under' ? (
                                        <>
                                            <label>
                                                Barrier
                                                <APDNumericInput
                                                    min={target.kind === 'over' ? 0 : 1}
                                                    max={target.kind === 'over' ? 8 : 9}
                                                    step='1'
                                                    value={target.barrier}
                                                    disabled={controlsLocked}
                                                    onChange={event => {
                                                        const barrier = numericValue(event.target.value);
                                                        updatePrediction(index, item => ({
                                                            ...item,
                                                            barrier,
                                                            id: `${item.kind}:${barrier}`,
                                                        }));
                                                    }}
                                                />
                                            </label>
                                            <label>
                                                Signal qualification digit
                                                <select
                                                    value={
                                                        target.signalQualificationDigit !== undefined
                                                            ? `${target.signalQualificationKind ?? target.kind}:${target.signalQualificationDigit}`
                                                            : ''
                                                    }
                                                    disabled={controlsLocked}
                                                    onChange={event => {
                                                        const raw = event.target.value;
                                                        const [qualificationKind, qualificationDigit] = raw.split(':');
                                                        updatePrediction(index, item => ({
                                                            ...item,
                                                            signalQualificationKind:
                                                                raw === ''
                                                                    ? undefined
                                                                    : (qualificationKind as 'over' | 'under'),
                                                            signalQualificationDigit:
                                                                raw === ''
                                                                    ? undefined
                                                                    : numericValue(qualificationDigit),
                                                        }));
                                                    }}
                                                >
                                                    <option value=''>Same as prediction</option>
                                                    {(['over', 'under'] as const).map(kind => (
                                                        <optgroup label={kind === 'over' ? 'Over' : 'Under'} key={kind}>
                                                            {getSignalQualificationOptions(target)
                                                                .filter(option => option.kind === kind)
                                                                .map(option => (
                                                                    <option
                                                                        value={`${option.kind}:${option.digit}`}
                                                                        key={`${option.kind}:${option.digit}`}
                                                                    >
                                                                        {option.kind === 'over' ? 'Over' : 'Under'}{' '}
                                                                        {option.digit}
                                                                    </option>
                                                                ))}
                                                        </optgroup>
                                                    ))}
                                                </select>
                                            </label>
                                        </>
                                    ) : target.kind === 'differs' ? (
                                        <label>
                                            Ranked digit
                                            <select
                                                value={target.rank}
                                                disabled={controlsLocked}
                                                onChange={event => {
                                                    const rank = event.target.value as APDDiffersRank;
                                                    updatePrediction(index, item => ({
                                                        ...item,
                                                        rank,
                                                        id: `differs:${rank}`,
                                                    }));
                                                }}
                                            >
                                                {rankOptions.map(option => (
                                                    <option value={option.value} key={option.value}>
                                                        {option.label}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                    ) : (
                                        <div />
                                    )}
                                    <label>
                                        MM type
                                        <select
                                            value={
                                                target.moneyManagement.enabled ? target.moneyManagement.type : 'none'
                                            }
                                            disabled={controlsLocked}
                                            onChange={event => {
                                                const type = event.target
                                                    .value as APDPredictionTarget['moneyManagement']['type'];
                                                updatePrediction(index, item => ({
                                                    ...item,
                                                    moneyManagement: {
                                                        ...item.moneyManagement,
                                                        enabled: type !== 'none',
                                                        type,
                                                        parameter:
                                                            type === item.moneyManagement.type
                                                                ? item.moneyManagement.parameter
                                                                : getMmDefaultParam(type),
                                                    },
                                                }));
                                            }}
                                        >
                                            {MM_TYPE_OPTIONS.map(option => (
                                                <option value={option.value} key={option.value}>
                                                    {option.label}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    {!['none', 'compound_win', 'compound_loss'].includes(
                                        target.moneyManagement.type
                                    ) && (
                                        <label>
                                            {getMmParamLabel(target.moneyManagement.type)}
                                            <APDNumericInput
                                                min='0'
                                                step='0.01'
                                                value={target.moneyManagement.parameter}
                                                disabled={controlsLocked}
                                                onChange={event =>
                                                    updatePrediction(index, item => ({
                                                        ...item,
                                                        moneyManagement: {
                                                            ...item.moneyManagement,
                                                            parameter: numericValue(event.target.value),
                                                        },
                                                    }))
                                                }
                                            />
                                        </label>
                                    )}
                                    {target.moneyManagement.type !== 'none' && (
                                        <label>
                                            Apply
                                            <select
                                                value={target.moneyManagement.activationTrigger}
                                                disabled={controlsLocked}
                                                onChange={event =>
                                                    updatePrediction(index, item => ({
                                                        ...item,
                                                        moneyManagement: {
                                                            ...item.moneyManagement,
                                                            activationTrigger: event.target
                                                                .value as APDPredictionTarget['moneyManagement']['activationTrigger'],
                                                        },
                                                    }))
                                                }
                                            >
                                                {ACTIVATION_OPTIONS.map(option => (
                                                    <option value={option.value} key={option.value}>
                                                        {option.label}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                    )}
                                    {target.moneyManagement.type !== 'none' && (
                                        <label>
                                            {target.moneyManagement.activationTrigger === 'drawdown' ||
                                            target.moneyManagement.activationTrigger === 'profit_target'
                                                ? 'Activation amount ($)'
                                                : 'Activation count'}
                                            <APDNumericInput
                                                min={
                                                    target.moneyManagement.activationTrigger === 'drawdown' ||
                                                    target.moneyManagement.activationTrigger === 'profit_target'
                                                        ? '0.01'
                                                        : '1'
                                                }
                                                step={
                                                    target.moneyManagement.activationTrigger === 'drawdown' ||
                                                    target.moneyManagement.activationTrigger === 'profit_target'
                                                        ? '0.01'
                                                        : '1'
                                                }
                                                value={target.moneyManagement.activationCount}
                                                disabled={controlsLocked}
                                                onChange={event =>
                                                    updatePrediction(index, item => ({
                                                        ...item,
                                                        moneyManagement: {
                                                            ...item.moneyManagement,
                                                            activationCount:
                                                                item.moneyManagement.activationTrigger === 'drawdown' ||
                                                                item.moneyManagement.activationTrigger ===
                                                                    'profit_target'
                                                                    ? Math.max(
                                                                          0.01,
                                                                          numericValue(event.target.value, 0.01)
                                                                      )
                                                                    : Math.max(
                                                                          1,
                                                                          Math.floor(
                                                                              numericValue(event.target.value, 1)
                                                                          )
                                                                      ),
                                                        },
                                                    }))
                                                }
                                            />
                                        </label>
                                    )}
                                    {target.moneyManagement.type === 'cwr' && (
                                        <>
                                            <label>
                                                Recovery method
                                                <select
                                                    value={target.moneyManagement.cwrRecoveryMode}
                                                    disabled={controlsLocked}
                                                    onChange={event => {
                                                        const cwrRecoveryMode = event.target
                                                            .value as APDPredictionTarget['moneyManagement']['cwrRecoveryMode'];
                                                        updatePrediction(index, item => ({
                                                            ...item,
                                                            moneyManagement: {
                                                                ...item.moneyManagement,
                                                                cwrRecoveryMode,
                                                                cwrRecoveryParameter:
                                                                    getCwrRecoveryDefaultParam(cwrRecoveryMode),
                                                            },
                                                        }));
                                                    }}
                                                >
                                                    {CWR_RECOVERY_OPTIONS.map(option => (
                                                        <option value={option.value} key={option.value}>
                                                            {option.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                            {target.moneyManagement.cwrRecoveryMode !== 'none' && (
                                                <label>
                                                    {getCwrRecoveryParamLabel(target.moneyManagement.cwrRecoveryMode)}
                                                    <APDNumericInput
                                                        min='0'
                                                        step='0.01'
                                                        value={target.moneyManagement.cwrRecoveryParameter}
                                                        disabled={controlsLocked}
                                                        onChange={event =>
                                                            updatePrediction(index, item => ({
                                                                ...item,
                                                                moneyManagement: {
                                                                    ...item.moneyManagement,
                                                                    cwrRecoveryParameter: numericValue(
                                                                        event.target.value
                                                                    ),
                                                                },
                                                            }))
                                                        }
                                                    />
                                                </label>
                                            )}
                                        </>
                                    )}
                                </article>
                            ))}
                        </div>
                    </details>

                    <details className='apd-section'>
                        <summary>
                            <span>Pattern Detection</span>
                            <strong>Calibrated</strong>
                        </summary>
                        <div className='apd-form-grid'>
                            <label>
                                Minimum observations
                                <APDNumericInput
                                    min='10'
                                    max={config.historySize}
                                    value={config.detector.minimumObservations}
                                    disabled={controlsLocked}
                                    onChange={event =>
                                        updateConfig('detector', {
                                            ...config.detector,
                                            minimumObservations: numericValue(event.target.value),
                                        })
                                    }
                                />
                            </label>
                            <label>
                                Confidence threshold
                                <APDNumericInput
                                    min='0.5'
                                    max='0.99'
                                    step='0.005'
                                    value={config.detector.confidenceThreshold}
                                    disabled={controlsLocked}
                                    onChange={event =>
                                        updateConfig('detector', {
                                            ...config.detector,
                                            confidenceThreshold: numericValue(event.target.value),
                                        })
                                    }
                                />
                            </label>
                            <label>
                                Minimum edge
                                <APDNumericInput
                                    min='0'
                                    max='0.5'
                                    step='0.005'
                                    value={config.detector.minimumEdge}
                                    disabled={controlsLocked}
                                    onChange={event =>
                                        updateConfig('detector', {
                                            ...config.detector,
                                            minimumEdge: numericValue(event.target.value),
                                        })
                                    }
                                />
                            </label>
                            <label>
                                Context depth
                                <APDNumericInput
                                    min='1'
                                    max='3'
                                    step='1'
                                    value={config.detector.maximumContextDepth}
                                    disabled={controlsLocked}
                                    onChange={event =>
                                        updateConfig('detector', {
                                            ...config.detector,
                                            maximumContextDepth: numericValue(event.target.value),
                                        })
                                    }
                                />
                            </label>
                            <label>
                                Pattern age (ticks)
                                <APDNumericInput
                                    min='10'
                                    max='1000'
                                    step='10'
                                    value={config.detector.maximumPatternAgeTicks}
                                    disabled={controlsLocked}
                                    onChange={event =>
                                        updateConfig('detector', {
                                            ...config.detector,
                                            maximumPatternAgeTicks: numericValue(event.target.value),
                                        })
                                    }
                                />
                            </label>
                            <label>
                                Regime drift limit
                                <APDNumericInput
                                    min='0.01'
                                    max='1'
                                    step='0.01'
                                    value={config.detector.regimeChangeThreshold}
                                    disabled={controlsLocked}
                                    onChange={event =>
                                        updateConfig('detector', {
                                            ...config.detector,
                                            regimeChangeThreshold: numericValue(event.target.value),
                                        })
                                    }
                                />
                            </label>
                        </div>
                    </details>
                </>
            ) : (
                <AutoModePanel
                    config={autoConfig}
                    onChange={nextConfig => {
                        if (controlsLocked) return;
                        setAutoConfig(nextConfig);
                        setError('');
                    }}
                    summary={summary}
                    events={events}
                    isRunning={isRunning}
                    isStarting={isStarting}
                    controlsLocked={controlsLocked}
                    errors={autoConfigErrors}
                    activeRunMode={activeRunMode}
                    historySize={activeRunConfigRef.current?.historySize ?? config.historySize}
                    enabledMarketGroups={enabledAutoMarketGroups}
                    onStart={() => void handleStart('auto')}
                    onStop={handleStop}
                    onLiveTrendFilterChange={handleAutoLiveTrendFilterChange}
                />
            )}

            {operatingMode === 'manual' && (
                <section className='apd-section'>
                    <div className='apd-section__heading'>
                        <div>
                            <Activity size={20} />
                            <h2>Live Markets</h2>
                        </div>
                        <span>
                            {summary.markets.filter(market => market.state !== 'disconnected').length} connected
                        </span>
                    </div>
                    {liveMarketsTable}
                </section>
            )}

            {showAutoSessionData && (
                <details className='apd-section apd-section--auto-markets'>
                    <summary>
                        <span>
                            <Activity size={20} /> Live Markets
                        </span>
                        <strong>
                            {summary.markets.filter(market => market.state !== 'disconnected').length} connected
                        </strong>
                    </summary>
                    {liveMarketsTable}
                </details>
            )}

            {(operatingMode === 'manual' || showAutoSessionData) && (
                <details className='apd-section'>
                    <summary>
                        <span>Activity Log</span>
                        <strong>{events.length}</strong>
                    </summary>
                    <div className='apd-event-list'>
                        {events.length ? (
                            events.map((event, index) => (
                                <div key={`${event.timestamp}:${event.name}:${index}`}>
                                    <time>{new Date(event.timestamp).toLocaleTimeString()}</time>
                                    <span>{event.message}</span>
                                </div>
                            ))
                        ) : (
                            <div className='apd-empty'>No APD activity yet.</div>
                        )}
                    </div>
                </details>
            )}
        </main>
    );
});

export default AutoPatternDetector;
