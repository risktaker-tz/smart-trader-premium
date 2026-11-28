import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Bot, Check, Radar, Radio, ShieldCheck, Square, Volume2 } from 'lucide-react';
import {
    ACTIVATION_OPTIONS,
    CWR_RECOVERY_OPTIONS,
    getCwrRecoveryDefaultParam,
    getCwrRecoveryParamLabel,
    getMmDefaultParam,
    getMmParamLabel,
    MM_TYPE_OPTIONS,
} from '../digit-trading-lab/digit-trading-engine';
import { type APDAutoModeConfig, type APDAutoSetupStep, mergeAPDAutoModeConfig } from './auto-mode';
import type { APDEvent, APDSessionSummary } from './types';

type AutoModePanelProps = {
    config: APDAutoModeConfig;
    onChange: (config: APDAutoModeConfig) => void;
    summary: APDSessionSummary;
    events: APDEvent[];
    isRunning: boolean;
    isStarting: boolean;
    controlsLocked: boolean;
    errors: string[];
    activeRunMode: 'manual' | 'auto' | null;
    historySize: number;
    enabledMarketGroups: string[];
    onStart: () => void;
    onStop: () => void;
    onLiveTrendFilterChange: (enabled: boolean) => void;
};

const STEPS: { value: APDAutoSetupStep; label: string }[] = [
    { value: 'stake', label: 'Stake' },
    { value: 'money_management', label: 'Money Management' },
    { value: 'recovery', label: 'Recovery' },
    { value: 'recovery_attempts', label: 'Recovery Attempts' },
    { value: 'limits', label: 'Limits' },
    { value: 'risk', label: 'Risk' },
    { value: 'review', label: 'Review' },
];

const NumericField = ({
    value,
    onCommit,
    ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
    value: number;
    onCommit: (value: number) => void;
}) => {
    const [draft, setDraft] = useState(String(value));
    const focused = useRef(false);

    useEffect(() => {
        if (!focused.current) setDraft(String(value));
    }, [value]);

    return (
        <input
            {...props}
            type='number'
            value={draft}
            onFocus={() => {
                focused.current = true;
            }}
            onChange={event => {
                setDraft(event.target.value);
                const parsed = Number(event.target.value);
                if (event.target.value !== '' && Number.isFinite(parsed)) onCommit(parsed);
            }}
            onBlur={() => {
                focused.current = false;
                if (draft === '' || !Number.isFinite(Number(draft))) setDraft(String(value));
            }}
        />
    );
};

const AutoModePanel = ({
    config,
    onChange,
    summary,
    events,
    isRunning,
    isStarting,
    controlsLocked,
    errors,
    activeRunMode,
    historySize,
    enabledMarketGroups,
    onStart,
    onStop,
    onLiveTrendFilterChange,
}: AutoModePanelProps) => {
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const stepIndex = Math.max(
        0,
        STEPS.findIndex(step => step.value === config.lastStep)
    );
    const autoIsActive = isRunning && activeRunMode === 'auto';
    const latestEvent = events[0];
    const finalSignalInProgress =
        summary.runState === 'executing' ||
        summary.activeTrades > 0 ||
        latestEvent?.name === 'APD_EXECUTION_REQUESTED' ||
        latestEvent?.name === 'APD_EXECUTION_PURCHASED';
    const isSearching = autoIsActive && !finalSignalInProgress && summary.runState !== 'stopping';
    const canAdjustTrend =
        autoIsActive &&
        summary.activeTrades === 0 &&
        (summary.runState === 'warming_up' || summary.runState === 'scanning');
    const armedMarkets = useMemo(
        () =>
            summary.markets
                .map(market => ({
                    symbol: market.symbol,
                    displayName: market.displayName,
                    patterns: market.patterns.filter(pattern => pattern.state === 'armed'),
                }))
                .filter(market => market.patterns.length > 0),
        [summary.markets]
    );

    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;
        if (isSearching) {
            audio.loop = false;
            audio.currentTime = 0;
            try {
                const playback = audio.play();
                if (playback) void playback.catch(() => undefined);
            } catch {
                // Audio is optional and must never affect Auto execution.
            }
        } else {
            audio.pause();
            audio.currentTime = 0;
        }
        return () => {
            audio.pause();
            audio.currentTime = 0;
        };
    }, [isSearching]);

    const update = (patch: Partial<APDAutoModeConfig>) => onChange(mergeAPDAutoModeConfig({ ...config, ...patch }));
    const goToStep = (step: APDAutoSetupStep) => update({ lastStep: step });
    const goRelative = (offset: number) =>
        goToStep(STEPS[Math.max(0, Math.min(STEPS.length - 1, stepIndex + offset))].value);
    const mm = config.moneyManagement;
    const updateMm = (patch: Partial<APDAutoModeConfig['moneyManagement']>) =>
        update({ moneyManagement: { ...mm, ...patch } });

    const latestExecutionEvent = events.find(event =>
        ['APD_EXECUTION_REQUESTED', 'APD_EXECUTION_PURCHASED', 'APD_EXECUTION_REJECTED', 'APD_TRADE_SETTLED'].includes(event.name)
    );
    const stage = finalSignalInProgress
        ? latestExecutionEvent?.name === 'APD_EXECUTION_PURCHASED'
            ? 'Waiting for settlement'
            : 'Submitting trade'
        : armedMarkets.length
          ? 'Evaluating'
          : summary.runState === 'warming_up' || summary.runState === 'starting'
            ? 'Waiting for Data'
            : 'Scanning';

    return (
        <section className='apd-auto' aria-label='Guided Auto Mode'>
            <audio
                ref={audioRef}
                src={`${window.__webpack_public_path__ || ''}assets/media/scanning.mp3`}
                preload='auto'
                aria-label='Auto Mode scanning audio'
            />

            {autoIsActive ? (
                <div className={`apd-auto__live ${isSearching ? 'is-searching' : 'is-executing'}`}>
                    <div className='apd-auto__live-header'>
                        <div>
                            <span>Autonomous pattern research</span>
                            <h2>Auto APD is active</h2>
                        </div>
                        <button type='button' className='apd-button apd-button--stop' onClick={onStop}>
                            <Square size={16} fill='currentColor' /> Stop Auto
                        </button>
                    </div>

                    <div className='apd-auto__science-stage'>
                        <div className='apd-auto__radar-field' aria-hidden='true'>
                            <span className='apd-auto__orbit apd-auto__orbit--one' />
                            <span className='apd-auto__orbit apd-auto__orbit--two' />
                            <span className='apd-auto__orbit apd-auto__orbit--three' />
                            <span className='apd-auto__sweep' />
                            <span className='apd-auto__target apd-auto__target--one' />
                            <span className='apd-auto__target apd-auto__target--two' />
                            <div className='apd-auto__core'>
                                <Bot size={44} strokeWidth={1.5} />
                                <span>{isSearching ? 'ANALYZING' : 'EXECUTING'}</span>
                            </div>
                        </div>

                        <div className='apd-auto__science-copy' role='status' aria-live='polite' aria-atomic='true'>
                            <span className='apd-auto__signal-label'>
                                <Radio size={15} /> Live system state
                            </span>
                            <h3>{stage}</h3>
                            <p>
                                {finalSignalInProgress
                                    ? latestEvent?.message ||
                                      'A qualified contract is entering the protected execution path.'
                                    : armedMarkets.length
                                      ? `${armedMarkets.length} market${armedMarkets.length === 1 ? '' : 's'} armed. Current evidence is being validated.`
                                      : 'Independent market workers are evaluating current Over and Under evidence.'}
                            </p>
                            <div className='apd-auto__sound-state'>
                                <Volume2 size={15} />
                                <span>{isSearching ? 'Scanning sound active' : 'Scanning sound paused for execution'}</span>
                            </div>
                        </div>
                    </div>

                    <dl className='apd-auto__telemetry' aria-label='Auto APD live telemetry'>
                        <div>
                            <dt>Markets online</dt>
                            <dd>{summary.markets.length}</dd>
                        </div>
                        <div>
                            <dt>Armed now</dt>
                            <dd>{armedMarkets.length}</dd>
                        </div>
                        <div>
                            <dt>Completed trades</dt>
                            <dd>{summary.totalTrades}</dd>
                        </div>
                        <div>
                            <dt>Session P/L</dt>
                            <dd className={summary.sessionPnl >= 0 ? 'is-positive' : 'is-negative'}>
                                {summary.sessionPnl.toFixed(2)}
                            </dd>
                        </div>
                    </dl>

                    <div className='apd-auto__live-controls'>
                        <label
                            className={`apd-auto__live-trend ${config.trendFilterEnabled ? 'is-active' : 'is-off'}`}
                        >
                            <input
                                type='checkbox'
                                aria-label='Use Digit Trend Filter'
                                checked={config.trendFilterEnabled}
                                disabled={!canAdjustTrend}
                                onChange={event => onLiveTrendFilterChange(event.target.checked)}
                            />
                            <span>
                                <strong>Use Digit Trend Filter</strong>
                                <small>
                                    {canAdjustTrend
                                        ? 'May be changed while scanning. Existing market histories are reused.'
                                        : 'Available again when the current execution returns to scanning.'}
                                </small>
                            </span>
                            <strong className='apd-auto__trend-state' aria-live='polite'>
                                {config.trendFilterEnabled ? (
                                    <>
                                        <Check size={14} /> Active
                                    </>
                                ) : (
                                    'Off'
                                )}
                            </strong>
                        </label>
                        <p>
                            After settlement, Auto APD returns to fresh scanning automatically until you stop it or a
                            configured session limit is reached.
                        </p>
                    </div>
                </div>
            ) : isRunning ? (
                <div className='apd-auto__other-run'>
                    <ShieldCheck size={22} />
                    <div>
                        <strong>Manual APD is currently running</strong>
                        <span>Stop that session before starting a separate Auto session.</span>
                    </div>
                </div>
            ) : (
                <>
                    <div className='apd-auto__intro'>
                        <div>
                            <span>Guided operation</span>
                            <h2>Configure Auto Mode</h2>
                            <p>Auto Mode hunts only Over and Under opportunities through the existing APD engine.</p>
                        </div>
                        <strong>
                            {stepIndex + 1} / {STEPS.length}
                        </strong>
                    </div>

                    <ol className='apd-auto__steps' aria-label='Auto Mode setup progress'>
                        {STEPS.map((step, index) => (
                            <li key={step.value}>
                                <button
                                    type='button'
                                    className={config.lastStep === step.value ? 'is-active' : ''}
                                    onClick={() => goToStep(step.value)}
                                    disabled={controlsLocked}
                                    aria-current={config.lastStep === step.value ? 'step' : undefined}
                                >
                                    {index < stepIndex ? <Check size={14} /> : index + 1}
                                    <span>{step.label}</span>
                                </button>
                            </li>
                        ))}
                    </ol>

                    <div className='apd-auto__form' key={config.lastStep}>
                        {config.lastStep === 'stake' && (
                            <fieldset>
                                <legend>Stake and duration</legend>
                                <div className='apd-auto__choice-row'>
                                    <button
                                        type='button'
                                        className={config.stakeMode === 'fixed' ? 'is-active' : ''}
                                        onClick={() => update({ stakeMode: 'fixed' })}
                                    >
                                        Fixed stake
                                    </button>
                                    <button
                                        type='button'
                                        className={config.stakeMode === 'percentage' ? 'is-active' : ''}
                                        onClick={() => update({ stakeMode: 'percentage' })}
                                    >
                                        % of balance
                                    </button>
                                </div>
                                <div className='apd-auto__fields'>
                                    {config.stakeMode === 'fixed' ? (
                                        <label>
                                            Base stake
                                            <NumericField
                                                min={0.35}
                                                step={0.01}
                                                value={config.baseStake}
                                                onCommit={baseStake => update({ baseStake })}
                                            />
                                        </label>
                                    ) : (
                                        <label>
                                            Balance percentage
                                            <NumericField
                                                min={0.01}
                                                max={100}
                                                step={0.01}
                                                value={config.percentageStake}
                                                onCommit={percentageStake => update({ percentageStake })}
                                            />
                                        </label>
                                    )}
                                    <label>
                                        Contract duration (ticks)
                                        <NumericField
                                            min={1}
                                            max={10}
                                            step={1}
                                            value={config.duration}
                                            onCommit={duration => update({ duration })}
                                        />
                                    </label>
                                    <label className='apd-auto__check'>
                                        <input
                                            type='checkbox'
                                            checked={config.dryRun}
                                            onChange={event => update({ dryRun: event.target.checked })}
                                        />
                                        <span>Simulation only</span>
                                    </label>
                                </div>
                            </fieldset>
                        )}

                        {config.lastStep === 'money_management' && (
                            <fieldset>
                                <legend>Money management</legend>
                                <div className='apd-auto__fields'>
                                    <label>
                                        Method
                                        <select
                                            value={mm.type}
                                            onChange={event => {
                                                const type = event.target.value as typeof mm.type;
                                                updateMm({
                                                    type,
                                                    enabled: type !== 'none',
                                                    parameter: getMmDefaultParam(type),
                                                });
                                            }}
                                        >
                                            {MM_TYPE_OPTIONS.map(option => (
                                                <option key={option.value} value={option.value}>
                                                    {option.label}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    {mm.type !== 'none' && !['compound_win', 'compound_loss'].includes(mm.type) && (
                                        <label>
                                            {getMmParamLabel(mm.type)}
                                            <NumericField
                                                min={0}
                                                step={0.01}
                                                value={mm.parameter}
                                                onCommit={parameter => updateMm({ parameter })}
                                            />
                                        </label>
                                    )}
                                    {mm.type !== 'none' && (
                                        <>
                                            <label>
                                                Apply
                                                <select
                                                    value={mm.activationTrigger}
                                                    onChange={event =>
                                                        updateMm({
                                                            activationTrigger: event.target
                                                                .value as typeof mm.activationTrigger,
                                                        })
                                                    }
                                                >
                                                    {ACTIVATION_OPTIONS.map(option => (
                                                        <option key={option.value} value={option.value}>
                                                            {option.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                            <label>
                                                Activation value
                                                <NumericField
                                                    min={0.01}
                                                    step={0.01}
                                                    value={mm.activationCount}
                                                    onCommit={activationCount => updateMm({ activationCount })}
                                                />
                                            </label>
                                        </>
                                    )}
                                    {mm.type === 'cwr' && (
                                        <>
                                            <label>
                                                Recovery method
                                                <select
                                                    value={mm.cwrRecoveryMode}
                                                    onChange={event => {
                                                        const cwrRecoveryMode = event.target
                                                            .value as typeof mm.cwrRecoveryMode;
                                                        updateMm({
                                                            cwrRecoveryMode,
                                                            cwrRecoveryParameter:
                                                                getCwrRecoveryDefaultParam(cwrRecoveryMode),
                                                        });
                                                    }}
                                                >
                                                    {CWR_RECOVERY_OPTIONS.map(option => (
                                                        <option key={option.value} value={option.value}>
                                                            {option.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                            {mm.cwrRecoveryMode !== 'none' && (
                                                <label>
                                                    {getCwrRecoveryParamLabel(mm.cwrRecoveryMode)}
                                                    <NumericField
                                                        min={0}
                                                        step={0.01}
                                                        value={mm.cwrRecoveryParameter}
                                                        onCommit={cwrRecoveryParameter =>
                                                            updateMm({ cwrRecoveryParameter })
                                                        }
                                                    />
                                                </label>
                                            )}
                                        </>
                                    )}
                                </div>
                                <p>{MM_TYPE_OPTIONS.find(option => option.value === mm.type)?.description}</p>
                            </fieldset>
                        )}

                        {config.lastStep === 'recovery' && (
                            <fieldset>
                                <legend>Recovery</legend>
                                <label className='apd-auto__check'>
                                    <input
                                        type='checkbox'
                                        checked={config.recoveryEnabled}
                                        onChange={event => update({ recoveryEnabled: event.target.checked })}
                                    />
                                    <span>Enable recovery after a qualifying loss</span>
                                </label>
                                {config.recoveryEnabled && (
                                    <div className='apd-auto__fields'>
                                        <label>
                                            Recovery entry
                                            <select
                                                value={config.recoveryMode}
                                                onChange={event =>
                                                    update({
                                                        recoveryMode: event.target
                                                            .value as APDAutoModeConfig['recoveryMode'],
                                                    })
                                                }
                                            >
                                                <option value='immediate'>Immediate, same market</option>
                                                <option value='matching_signal'>Wait for matching signal</option>
                                                <option value='systematic'>Wait for a fresh qualified signal</option>
                                            </select>
                                        </label>
                                    </div>
                                )}
                            </fieldset>
                        )}

                        {config.lastStep === 'recovery_attempts' && (
                            <fieldset>
                                <legend>Maximum recovery attempts</legend>
                                {config.recoveryEnabled && config.recoveryMode === 'immediate' ? (
                                    <label>
                                        Attempt limit
                                        <NumericField
                                            min={1}
                                            max={20}
                                            step={1}
                                            value={config.maximumRecoveryAttempts}
                                            onCommit={maximumRecoveryAttempts => update({ maximumRecoveryAttempts })}
                                        />
                                    </label>
                                ) : (
                                    <p>
                                        {config.recoveryEnabled
                                            ? 'The selected recovery mode waits for a fresh signal and uses its existing recovery lifecycle.'
                                            : 'Recovery is off, so no recovery attempt limit will be used.'}
                                    </p>
                                )}
                            </fieldset>
                        )}

                        {config.lastStep === 'limits' && (
                            <fieldset>
                                <legend>Session limits</legend>
                                <div className='apd-auto__fields'>
                                    <label>
                                        Take profit
                                        <NumericField
                                            min={0}
                                            step={0.01}
                                            value={config.takeProfit}
                                            onCommit={takeProfit => update({ takeProfit })}
                                        />
                                    </label>
                                    <label>
                                        Stop loss
                                        <NumericField
                                            min={0}
                                            step={0.01}
                                            value={config.stopLoss}
                                            onCommit={stopLoss => update({ stopLoss })}
                                        />
                                    </label>
                                </div>
                                <p>
                                    Use zero to leave a limit disabled. Authoritative settlement decides when a limit is
                                    reached.
                                </p>
                            </fieldset>
                        )}

                        {config.lastStep === 'risk' && (
                            <fieldset>
                                <legend>Contract risk ceiling</legend>
                                <div className='apd-auto__choice-row'>
                                    {(['low', 'medium', 'high'] as const).map(riskPreference => (
                                        <button
                                            key={riskPreference}
                                            type='button'
                                            className={config.riskPreference === riskPreference ? 'is-active' : ''}
                                            onClick={() => update({ riskPreference })}
                                        >
                                            {riskPreference[0].toUpperCase() + riskPreference.slice(1)}
                                        </button>
                                    ))}
                                </div>
                                <label className='apd-auto__check'>
                                    <input
                                        type='checkbox'
                                        checked={config.trendFilterEnabled}
                                        onChange={event => update({ trendFilterEnabled: event.target.checked })}
                                    />
                                    <span>Use Digit Trend Filter</span>
                                </label>
                                <p>
                                    Off preserves the baseline APD qualification path. On lets the existing Trend state
                                    filter already-qualified opportunities.
                                </p>
                            </fieldset>
                        )}

                        {config.lastStep === 'review' && (
                            <fieldset>
                                <legend>Review and start</legend>
                                <dl className='apd-auto__review'>
                                    <div>
                                        <dt>Contracts</dt>
                                        <dd>Over and Under only</dd>
                                    </div>
                                    <div>
                                        <dt>Stake</dt>
                                        <dd>
                                            {config.stakeMode === 'fixed'
                                                ? `${config.baseStake.toFixed(2)} fixed`
                                                : `${config.percentageStake}% of balance`}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt>Duration</dt>
                                        <dd>
                                            {config.duration} tick{config.duration === 1 ? '' : 's'}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt>Money management</dt>
                                        <dd>
                                            {MM_TYPE_OPTIONS.find(option => option.value === mm.type)?.label || 'None'}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt>Recovery</dt>
                                        <dd>
                                            {config.recoveryEnabled ? config.recoveryMode.replace('_', ' ') : 'Off'}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt>Maximum recovery attempts</dt>
                                        <dd>
                                            {config.recoveryEnabled && config.recoveryMode === 'immediate'
                                                ? config.maximumRecoveryAttempts
                                                : 'Not applicable'}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt>Risk ceiling</dt>
                                        <dd>{config.riskPreference}</dd>
                                    </div>
                                    <div>
                                        <dt>Trend filter</dt>
                                        <dd>{config.trendFilterEnabled ? 'On' : 'Off'}</dd>
                                    </div>
                                    <div>
                                        <dt>Tick history</dt>
                                        <dd>{historySize.toLocaleString()} per market</dd>
                                    </div>
                                    <div>
                                        <dt>Market scope</dt>
                                        <dd>{enabledMarketGroups.join(', ') || 'No market group enabled'}</dd>
                                    </div>
                                </dl>
                                {errors.length > 0 && (
                                    <div className='apd-auto__error' role='alert'>
                                        {errors[0]}
                                    </div>
                                )}
                                <button
                                    type='button'
                                    className='apd-button apd-button--start apd-auto__start'
                                    onClick={onStart}
                                    disabled={isStarting || errors.length > 0}
                                >
                                    <Radar size={17} /> {isStarting ? 'Starting Auto APD' : 'Start Auto APD'}
                                </button>
                            </fieldset>
                        )}
                    </div>

                    <div className='apd-auto__navigation'>
                        <button
                            type='button'
                            className='apd-button apd-button--quiet'
                            onClick={() => goRelative(-1)}
                            disabled={stepIndex === 0 || controlsLocked}
                        >
                            <ArrowLeft size={16} /> Back
                        </button>
                        {stepIndex < STEPS.length - 1 && (
                            <button
                                type='button'
                                className='apd-button apd-button--start'
                                onClick={() => goRelative(1)}
                                disabled={controlsLocked}
                            >
                                Continue <ArrowRight size={16} />
                            </button>
                        )}
                    </div>
                </>
            )}
        </section>
    );
};

export default AutoModePanel;
