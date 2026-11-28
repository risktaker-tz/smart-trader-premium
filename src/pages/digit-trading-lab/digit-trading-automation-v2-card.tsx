// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — DIGIT TRADING AUTOMATION V2 UI CARDS
//
// Presentation-only components for the V2 tool, mirroring the existing
// card conventions (the same classes, collapsible cards, form fields and
// status grids the Hybrid Automation / Digit Trading Automation tools
// render):
//   1. `Dtv2StatusWorkspace` ("Digit Trading Automation V2") — live run
//      status, rotation exclusion, recovery-cycle state and trade log,
//      plus the tool-scoped Reset to Defaults control.
//   2. `Dtv2SequenceCard` ("Digit Trading") — the EDITABLE sequence
//      editor (Differs / Over / Under rows; stable ids; add, remove,
//      reorder; per-row prediction with the dynamic least-digit Differs).
//   3. `Dtv2StrategyConfigCard` ("Strategy Configuration") — the V2-only
//      editable Hybrid rules: A/B/C pattern toggles, the Over/Under
//      streak + breakout digit sets and minima, the recovery completion
//      policy (factory: first recovery win).
//   4. `Dtv2MonitorCard` ("Auto Market Monitor") — the live per-market
//      qualification rows (status ladder, top-three, least digit,
//      streaks, waiting/exclusion reasons).
//   5. `Dtv2HelpControl` — the small question-mark help control placed
//      BELOW the last card (spec §12). Purely informational: it can
//      never start/stop trading or mutate settings.
//
// Execution state lives in the controller; money management stays in the
// shared Trade Settings card.
// ═══════════════════════════════════════════════════════════════════════

import React, { useEffect, useRef, useState } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import CollapsibleCard from './collapsible-card';
import type { Dtv2ControllerSnapshot } from './digit-trading-automation-v2-controller';
import {
    clampDtv2Barrier,
    createDtv2SequenceEntryId,
    describeDtv2SequenceEntry,
    DTV2_BARRIER_RANGE,
    DTV2_DEFAULT_SEQUENCE,
    DTV2_MONITOR_STATUS_LABELS,
    DTV2_RECOVERY_POLICY_OPTIONS,
    DTV2_SEQUENCE_KIND_OPTIONS,
    type Dtv2Detection,
    type Dtv2EnabledPatterns,
    type Dtv2MonitorEntry,
    type Dtv2RecoveryPolicy,
    type Dtv2SequenceEntry,
    type Dtv2SequenceKind,
} from './digit-trading-automation-v2-engine';
import { DropdownField, NumberField } from './form-fields';

const formatSignedProfit = (profit: number): string => `${profit >= 0 ? '+' : ''}${profit.toFixed(2)}`;

const ALL_DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

const STATE_BADGE_CLASS: Record<string, string> = {
    STOPPED: 'dtl__ss-badge--idle',
    SCANNING_DIFFERS: 'dtl__ss-badge--queued',
    DIFFERS_OPEN: 'dtl__ss-badge--active_trading',
    SCANNING_RECOVERY: 'dtl__ss-badge--active_paused',
    RECOVERY_OPEN: 'dtl__ss-badge--active_trading',
};

// ───────────── Status workspace ─────────────

export interface Dtv2StatusWorkspaceProps {
    /** The live controller snapshot; null (before the first run) renders
     * the honest idle state — never a fabricated one. */
    snapshot: Dtv2ControllerSnapshot | null;
    currency: string;
    onReset: () => void;
    resetBlocked: boolean;
    foldPersistenceKey?: string;
    foldLegacyKeys?: string[];
    foldDefaultOpen?: boolean;
    /** Presentation-only movable identity (slot 'dtv2_status'). */
    wrapCard?: (node: React.ReactNode, slot: string) => React.ReactNode;
}

const buildIdleSnapshot = (): Dtv2ControllerSnapshot => ({
    running: false,
    phase: 'STOPPED',
    runState: 'Stopped',
    marketSymbol: null,
    marketName: null,
    contractType: null,
    barrier: null,
    stake: null,
    rowLabel: null,
    waitingForSettlement: false,
    purchaseInFlight: false,
    lastResult: null,
    recent: [],
    eligibleCount: 0,
    excludedMarket: null,
    reason: null,
    lastDigit: null,
    lastSignal: null,
    recovery: null,
});

export const Dtv2StatusWorkspace: React.FC<Dtv2StatusWorkspaceProps> = ({
    snapshot: snapshotProp,
    currency,
    onReset,
    resetBlocked,
    foldPersistenceKey,
    foldLegacyKeys,
    foldDefaultOpen,
    wrapCard,
}) => {
    const snapshot = snapshotProp ?? buildIdleSnapshot();
    const card = (
        <CollapsibleCard
            title='Digit Trading Automation V2'
            subtitle='Least-digit Differs with Over/Under recovery on rotating qualified markets — one qualified trade at a time'
            persistenceKey={foldPersistenceKey}
            legacyKeys={foldLegacyKeys}
            defaultOpen={foldDefaultOpen}
        >
            <div className='dtl__ss-section'>
                <div className='dtl__ss-status-row'>
                    <span
                        className={classNames(
                            'dtl__ss-badge',
                            STATE_BADGE_CLASS[snapshot.phase] ?? 'dtl__ss-badge--idle'
                        )}
                    >
                        {snapshot.runState.toUpperCase()}
                    </span>
                    <span className='dtl__hy-market'>
                        {snapshot.marketName
                            ? `${snapshot.marketName}${snapshot.marketSymbol !== snapshot.marketName ? ` (${snapshot.marketSymbol})` : ''}`
                            : 'No market selected — monitoring enabled markets'}
                    </span>
                </div>
                <div className='dtl__ss-grid'>
                    <div className='dtl__ss-cell'>
                        <small>Current contract</small>
                        <strong>
                            {snapshot.contractType
                                ? `${snapshot.contractType} ${snapshot.barrier ?? ''}${snapshot.rowLabel ? ` · ${snapshot.rowLabel}` : ''}`
                                : '—'}
                        </strong>
                    </div>
                    <div className='dtl__ss-cell'>
                        <small>Stake</small>
                        <strong>
                            {snapshot.stake !== null ? `${formatSignedProfit(snapshot.stake)} ${currency}` : '—'}
                        </strong>
                    </div>
                    <div className='dtl__ss-cell'>
                        <small>Last outcome</small>
                        <strong>
                            {snapshot.lastResult
                                ? `${snapshot.lastResult.outcome} ${formatSignedProfit(snapshot.lastResult.profit)} ${currency} · ${snapshot.lastResult.symbol}`
                                : '—'}
                        </strong>
                    </div>
                    <div className='dtl__ss-cell'>
                        <small>Rotation excludes</small>
                        <strong>
                            {snapshot.excludedMarket
                                ? (snapshot.recent.find(trade => trade.symbol === snapshot.excludedMarket)
                                      ?.marketName ?? snapshot.excludedMarket)
                                : '—'}
                        </strong>
                    </div>
                </div>
                {snapshot.recovery && (
                    <div className='dtl__hy-reason dtl__dtv2-recovery-line'>
                        Recovery ({snapshot.recovery.policy}
                        {snapshot.recovery.policy === 'manual'
                            ? ` ${snapshot.recovery.attemptsCompleted}/${snapshot.recovery.attemptsTotal}`
                            : ''}
                        ): net {formatSignedProfit(snapshot.recovery.cycleNetPl)} {currency} — a recovery win returns to
                        Differs{snapshot.recovery.policy === 'first_win' ? '' : ' per the selected policy'}
                    </div>
                )}
                {snapshot.lastSignal && <div className='dtl__hy-reason'>Last signal: {snapshot.lastSignal}</div>}
                {snapshot.reason && <div className='dtl__hy-reason'>{snapshot.reason}</div>}
            </div>
            <div className='dtl__ss-section'>
                <div className='dtl__hy-log-head'>
                    <Text size='xs' color='prominent'>
                        Trade log
                    </Text>
                    <button
                        type='button'
                        className='dtl__hy-reset'
                        disabled={resetBlocked}
                        title='Restore the V2 factory configuration (sequence, rules and tool defaults)'
                        onClick={onReset}
                    >
                        Reset to Defaults
                    </button>
                </div>
                <div className='dtl__ss-log'>
                    {[...snapshot.recent].reverse().map(trade => (
                        <div key={`${trade.seq}-${trade.symbol}`} className='dtl__ss-log-row'>
                            <span className='dtl__ss-log-main'>
                                #{trade.seq} {trade.contractType} {trade.barrier} · {trade.marketName}
                                {trade.pattern ? ` · Pattern ${trade.pattern}` : ''}
                                {trade.streakLength ? ` · streak ${trade.streakLength}` : ''}
                            </span>
                            <span
                                className={classNames(
                                    'dtl__ss-log-meta',
                                    trade.outcome === 'WIN'
                                        ? 'dtl__dta-win'
                                        : trade.outcome === 'LOSS'
                                          ? 'dtl__dta-loss'
                                          : undefined
                                )}
                            >
                                {trade.outcome === 'PENDING'
                                    ? 'PENDING'
                                    : `${trade.outcome} ${formatSignedProfit(trade.profit ?? 0)} ${currency}`}
                            </span>
                        </div>
                    ))}
                    {!snapshot.recent.length && (
                        <Text size='xxs' color='less-prominent'>
                            No trades yet this run.
                        </Text>
                    )}
                </div>
            </div>
        </CollapsibleCard>
    );
    return wrapCard ? <>{wrapCard(card, 'dtv2_status')}</> : card;
};

// ───────────── Sequence editor ("Digit Trading") ─────────────

export interface Dtv2SequenceCardProps {
    sequence: Dtv2SequenceEntry[];
    onChange: (sequence: Dtv2SequenceEntry[]) => void;
    /** The row label currently executing (from the snapshot). */
    activeRowLabel: string | null;
    running: boolean;
    foldPersistenceKey?: string;
}

const Dtv2SequenceRow: React.FC<{
    entry: Dtv2SequenceEntry;
    index: number;
    total: number;
    isActive: boolean;
    onChange: (next: Dtv2SequenceEntry) => void;
    onRemove: () => void;
    onMove: (direction: -1 | 1) => void;
}> = ({ entry, index, total, isActive, onChange, onRemove, onMove }) => {
    const supported = entry.kind !== 'matches';
    const range = entry.kind !== 'matches' ? DTV2_BARRIER_RANGE[entry.kind] : null;
    const predictionValue =
        entry.kind === 'differs'
            ? entry.barrier === null
                ? 'auto'
                : String(entry.barrier)
            : entry.barrier === null
              ? ''
              : String(entry.barrier);
    const predictionOptions =
        entry.kind === 'differs'
            ? [
                  { value: 'auto', label: 'Auto (least frequent)' },
                  ...ALL_DIGITS.map(digit => ({ value: String(digit), label: String(digit) })),
              ]
            : range
              ? Array.from({ length: range.max - range.min + 1 }, (_, offset) => {
                    const digit = range.min + offset;
                    return { value: String(digit), label: String(digit) };
                })
              : [{ value: '', label: '—' }];
    return (
        <div
            className={classNames('dtl__dta-seq-row', 'dtl__dtv2-seq-row', {
                'dtl__dta-seq-row--active': isActive,
                'dtl__dtv2-seq-row--invalid': !supported,
            })}
        >
            <span className='dtl__step-hedging-seq-index'>{index + 1}</span>
            <div className='dtl__dta-seq-kind'>
                <DropdownField
                    label=''
                    value={entry.kind}
                    options={[
                        ...DTV2_SEQUENCE_KIND_OPTIONS,
                        ...(supported
                            ? []
                            : [{ value: 'matches' as Dtv2SequenceKind, label: 'Matches (unsupported in V2)' }]),
                    ]}
                    onChange={value => {
                        const kind = value as Dtv2SequenceKind;
                        if (kind === 'matches') return; // never offered to a new row
                        const fallback = kind === 'differs' ? null : kind === 'over' ? 2 : 7;
                        onChange({
                            ...entry,
                            kind,
                            barrier:
                                entry.barrier === null && kind !== 'differs'
                                    ? fallback
                                    : clampDtv2Barrier(kind, entry.barrier),
                        });
                    }}
                    disabled={false}
                    noLabel
                />
            </div>
            <div className='dtl__dta-seq-barrier dtl__dtv2-seq-prediction'>
                {supported ? (
                    <DropdownField
                        label=''
                        value={predictionValue || String(range?.min ?? '')}
                        options={predictionOptions}
                        onChange={value =>
                            onChange({
                                ...entry,
                                barrier:
                                    entry.kind === 'differs' && value === 'auto'
                                        ? null
                                        : clampDtv2Barrier(entry.kind as 'differs' | 'over' | 'under', Number(value)),
                            })
                        }
                        noLabel
                    />
                ) : (
                    <Text size='xxs' color='less-prominent'>
                        Not executable — remove this row
                    </Text>
                )}
            </div>
            <div className='dtl__dta-seq-actions'>
                <button
                    type='button'
                    className='dtl__dta-seq-btn'
                    aria-label={`Move ${describeDtv2SequenceEntry(entry)} up`}
                    disabled={index === 0}
                    onClick={() => onMove(-1)}
                >
                    ↑
                </button>
                <button
                    type='button'
                    className='dtl__dta-seq-btn'
                    aria-label={`Move ${describeDtv2SequenceEntry(entry)} down`}
                    disabled={index === total - 1}
                    onClick={() => onMove(1)}
                >
                    ↓
                </button>
                <button
                    type='button'
                    className='dtl__dta-seq-btn dtl__dta-seq-btn--remove'
                    aria-label={`Remove ${describeDtv2SequenceEntry(entry)}`}
                    title='Remove this contract'
                    onClick={onRemove}
                >
                    −
                </button>
            </div>
        </div>
    );
};

export const Dtv2SequenceCard: React.FC<Dtv2SequenceCardProps> = ({
    sequence,
    onChange,
    activeRowLabel,
    running,
    foldPersistenceKey,
}) => {
    const updateEntry = (index: number, next: Dtv2SequenceEntry) => {
        onChange(sequence.map((entry, position) => (position === index ? next : entry)));
    };
    const removeEntry = (index: number) => {
        // The final remaining entry can never be removed (minimum one).
        if (sequence.length <= 1) return;
        onChange(sequence.filter((_, position) => position !== index));
    };
    const moveEntry = (index: number, direction: -1 | 1) => {
        const target = index + direction;
        if (target < 0 || target >= sequence.length) return;
        const nextSequence = [...sequence];
        const [moved] = nextSequence.splice(index, 1);
        nextSequence.splice(target, 0, moved);
        onChange(nextSequence);
    };
    const addEntry = () => {
        if (sequence.length >= 200) return;
        // New rows default to the dynamic Differs — an always-valid primary
        // entry; the user can switch the kind and prediction per row.
        onChange([...sequence, { id: createDtv2SequenceEntryId(), kind: 'differs', barrier: null }]);
    };
    return (
        <CollapsibleCard
            title='Digit Trading'
            subtitle='Differs scans first; Over/Under are recovery alternatives after a Differs loss — the saved sequence drives execution'
            persistenceKey={foldPersistenceKey}
        >
            <div className='dtl__dta-seq-list'>
                {sequence.map((entry, index) => (
                    <Dtv2SequenceRow
                        key={entry.id}
                        entry={entry}
                        index={index}
                        total={sequence.length}
                        isActive={running && activeRowLabel === describeDtv2SequenceEntry(entry)}
                        onChange={next => updateEntry(index, next)}
                        onRemove={() => removeEntry(index)}
                        onMove={direction => moveEntry(index, direction)}
                    />
                ))}
            </div>
            <div className='dtl__dta-seq-toolbar'>
                <button
                    type='button'
                    className='dtl__dta-seq-add'
                    onClick={addEntry}
                    disabled={sequence.length >= 200}
                    aria-label='Add contract to the sequence'
                >
                    + Add contract
                </button>
                <button
                    type='button'
                    className='dtl__dta-seq-reset'
                    onClick={() => onChange(DTV2_DEFAULT_SEQUENCE.map(entry => ({ ...entry })))}
                    disabled={running}
                    title='Restore the factory Differs / Over 2 / Under 7 sequence'
                >
                    Reset to defaults
                </button>
            </div>
            <p className='dtl__dta-note'>
                {running
                    ? 'Sequence edits apply at the next safe trade boundary. A Differs win repeats Differs on the next row; a Differs loss hands over to the Over/Under recovery rows (in list order, whichever qualifies first).'
                    : 'Execution: the top Differs row scans all enabled markets for the least-digit breakout; after a settled Differs loss the Over/Under rows scan for their streak-breakout entries. Every next trade runs on a different market.'}
            </p>
        </CollapsibleCard>
    );
};

// ───────────── Strategy Configuration ─────────────

export interface Dtv2StrategyConfigCardProps {
    patterns: Dtv2EnabledPatterns;
    overDetection: Dtv2Detection;
    underDetection: Dtv2Detection;
    recoveryPolicy: Dtv2RecoveryPolicy;
    recoveryAttempts: number;
    onPatternsChange: (patterns: Dtv2EnabledPatterns) => void;
    onOverDetectionChange: (detection: Dtv2Detection) => void;
    onUnderDetectionChange: (detection: Dtv2Detection) => void;
    onRecoveryPolicyChange: (policy: Dtv2RecoveryPolicy) => void;
    onRecoveryAttemptsChange: (attempts: number) => void;
    onRestoreFactoryRules: () => void;
    foldPersistenceKey?: string;
}

const DigitSetEditor: React.FC<{
    label: string;
    digits: number[];
    onChange: (digits: number[]) => void;
    ariaLabel: string;
}> = ({ label, digits, onChange, ariaLabel }) => (
    <div className='dtl__dtv2-digitset' role='group' aria-label={ariaLabel}>
        <Text size='xxs' color='less-prominent'>
            {label}
        </Text>
        <div className='dtl__dtv2-digitset-chips'>
            {ALL_DIGITS.map(digit => {
                const active = digits.includes(digit);
                return (
                    <button
                        key={digit}
                        type='button'
                        className={classNames('dtl__dtv2-chip', { 'dtl__dtv2-chip--active': active })}
                        aria-pressed={active}
                        aria-label={`${ariaLabel} digit ${digit}`}
                        onClick={() => {
                            // At least one digit must stay selected — an
                            // empty set would be an unexecutable rule.
                            if (active && digits.length <= 1) return;
                            onChange(
                                active
                                    ? digits.filter(value => value !== digit)
                                    : [...digits, digit].sort((left, right) => left - right)
                            );
                        }}
                    >
                        {digit}
                    </button>
                );
            })}
        </div>
    </div>
);

const DetectionEditor: React.FC<{
    sideLabel: string;
    detection: Dtv2Detection;
    onChange: (detection: Dtv2Detection) => void;
}> = ({ sideLabel, detection, onChange }) => (
    <div className='dtl__dtv2-detection'>
        <Text size='xs' color='prominent'>
            {sideLabel}
        </Text>
        <DigitSetEditor
            label='Streak digits (pre-breakout set)'
            digits={detection.streakDigits}
            onChange={streakDigits => onChange({ ...detection, streakDigits })}
            ariaLabel={`${sideLabel} streak digits`}
        />
        <div className='dtl__dtv2-detection-min'>
            <NumberField
                label='Minimum consecutive streak'
                value={detection.minStreak}
                min={1}
                max={10}
                step={1}
                onChange={value =>
                    onChange({
                        ...detection,
                        minStreak: Math.min(10, Math.max(1, Math.round(Number(value)) || 1)),
                    })
                }
            />
        </div>
        <DigitSetEditor
            label='Breakout digits (entry set)'
            digits={detection.breakoutDigits}
            onChange={breakoutDigits => onChange({ ...detection, breakoutDigits })}
            ariaLabel={`${sideLabel} breakout digits`}
        />
    </div>
);

export const Dtv2StrategyConfigCard: React.FC<Dtv2StrategyConfigCardProps> = ({
    patterns,
    overDetection,
    underDetection,
    recoveryPolicy,
    recoveryAttempts,
    onPatternsChange,
    onOverDetectionChange,
    onUnderDetectionChange,
    onRecoveryPolicyChange,
    onRecoveryAttemptsChange,
    onRestoreFactoryRules,
    foldPersistenceKey,
}) => (
    <CollapsibleCard
        title='Strategy Configuration'
        subtitle='The V2 entry rules: Differs equality patterns, Over/Under streak and breakout digit sets, recovery completion'
        persistenceKey={foldPersistenceKey}
    >
        <div className='dtl__dtv2-config'>
            <Text size='xs' color='prominent'>
                Differs equality patterns
            </Text>
            <div className='dtl__dtv2-patterns'>
                {(['A', 'B', 'C'] as const).map(pattern => (
                    <button
                        key={pattern}
                        type='button'
                        className={classNames('dtl__barrier-mode-btn', {
                            'dtl__barrier-mode-btn--active': patterns[pattern],
                        })}
                        aria-pressed={patterns[pattern]}
                        onClick={() => onPatternsChange({ ...patterns, [pattern]: !patterns[pattern] })}
                    >
                        Pattern {pattern}
                    </button>
                ))}
            </div>
            <p className='dtl__dta-note'>
                A — top two ranks tie. B — top three tie (strongest). C — ranks 2–3 tie; the breakout must land in the
                captured top three. At least one pattern stays enabled.
            </p>
            <DetectionEditor sideLabel='Over recovery' detection={overDetection} onChange={onOverDetectionChange} />
            <DetectionEditor sideLabel='Under recovery' detection={underDetection} onChange={onUnderDetectionChange} />
            <div className='dtl__dtv2-policy'>
                <DropdownField
                    label='Recovery completion'
                    value={recoveryPolicy}
                    options={DTV2_RECOVERY_POLICY_OPTIONS}
                    onChange={value => onRecoveryPolicyChange(value as Dtv2RecoveryPolicy)}
                />
                {recoveryPolicy === 'manual' && (
                    <div className='dtl__dtv2-policy-attempts'>
                        <NumberField
                            label='Recovery attempts'
                            value={recoveryAttempts}
                            min={1}
                            max={20}
                            step={1}
                            onChange={value =>
                                onRecoveryAttemptsChange(Math.min(20, Math.max(1, Math.round(Number(value)) || 1)))
                            }
                        />
                    </div>
                )}
            </div>
            <div className='dtl__dtv2-config-actions'>
                <button
                    type='button'
                    className='dtl__dta-seq-reset'
                    onClick={onRestoreFactoryRules}
                    title='Restore the factory rules (A/B+C on, Over 2 rule, Under 7 rule, first-win recovery)'
                >
                    Restore factory rules
                </button>
            </div>
        </div>
    </CollapsibleCard>
);

// ───────────── Auto Market Monitor (live rows) ─────────────

export interface Dtv2MonitorCardProps {
    entries: Dtv2MonitorEntry[];
    statusText?: string;
    emptyMessage?: string;
    foldPersistenceKey?: string;
    wrapCard?: (node: React.ReactNode, slot: string) => React.ReactNode;
}

const MONITOR_STATUS_CLASS: Record<string, string> = {
    qualified: 'dtl__ss-badge--active_trading',
    near: 'dtl__ss-badge--active_paused',
    not_qualified: 'dtl__ss-badge--idle',
    insufficient: 'dtl__ss-badge--idle',
    disconnected: 'dtl__ss-badge--error',
};

export const Dtv2MonitorCard: React.FC<Dtv2MonitorCardProps> = ({
    entries,
    statusText,
    emptyMessage,
    foldPersistenceKey,
    wrapCard,
}) => {
    const card = (
        <CollapsibleCard
            title='Auto Market Monitor'
            subtitle='Parallel per-market analysis — qualified markets first, closest-to-qualifying next'
            persistenceKey={foldPersistenceKey}
            defaultOpen={false}
        >
            {statusText && (
                <Text size='xxs' color='less-prominent'>
                    {statusText}
                </Text>
            )}
            <div className='dtl__dtv2-monitor-rows'>
                {entries.map(entry => (
                    <div key={entry.symbol} className='dtl__hy-monitor-row'>
                        <div className='dtl__hy-monitor-head'>
                            <span className='dtl__hy-monitor-name'>
                                {entry.displayName}
                                {!entry.enabled && <em> — disabled</em>}
                            </span>
                            <span className='dtl__hy-monitor-digit'>
                                {entry.lastDigit !== null ? `Last: ${entry.lastDigit}` : '—'}
                            </span>
                            <span
                                className={classNames(
                                    'dtl__ss-badge',
                                    MONITOR_STATUS_CLASS[entry.status] ?? 'dtl__ss-badge--idle'
                                )}
                            >
                                {DTV2_MONITOR_STATUS_LABELS[entry.status]}
                            </span>
                            <span className='dtl__hy-monitor-fresh'>{entry.ready ? 'LIVE' : 'WAIT'}</span>
                        </div>
                        <div className='dtl__hy-monitor-stats'>
                            {entry.topThree.map(stat => (
                                <span key={stat.digit} className='dtl__hy-monitor-stat'>
                                    {stat.digit}: {stat.count} ({stat.percentage.toFixed(1)}%)
                                </span>
                            ))}
                            {entry.leastDigit !== null && (
                                <span className='dtl__hy-monitor-stat dtl__hy-monitor-stat--least'>
                                    Least: {entry.leastDigit} ({entry.leastPercentage.toFixed(1)}%)
                                </span>
                            )}
                        </div>
                        <div className='dtl__hy-monitor-meta'>
                            {entry.overStreak > 0 && (
                                <span className='dtl__hy-monitor-streak'>Over streak {entry.overStreak}</span>
                            )}
                            {entry.underStreak > 0 && (
                                <span className='dtl__hy-monitor-streak'>Under streak {entry.underStreak}</span>
                            )}
                            <span className='dtl__hy-monitor-reason'>{entry.reason}</span>
                        </div>
                    </div>
                ))}
                {!entries.length && (
                    <Text size='xxs' color='less-prominent'>
                        {emptyMessage ?? 'Select a market category to begin monitoring.'}
                    </Text>
                )}
            </div>
            <Text size='xxs' color='less-prominent'>
                The monitor ranks live qualification only — it never purchases. Execution obeys the sequence, the
                rotation rule and the Start/Stop card.
            </Text>
        </CollapsibleCard>
    );
    return wrapCard ? <>{wrapCard(card, 'dtv2_monitor')}</> : card;
};

// ───────────── Bottom question-mark help control (spec §12) ─────────────

export const DTV2_HELP_TEXT =
    'How it works: Select your markets, configure your contracts and trade settings, then press Start. ' +
    'By default, V2 scans selected markets for tied digit frequencies and a breakout from the least frequent digit to enter Differs. ' +
    'After a loss, it looks for a qualifying Over 2 or Under 7 recovery signal. A recovery win returns to Differs. ' +
    'Each next trade must use a different qualified market; if none qualifies, the bot waits. ' +
    'You can customize the sequence, entry rules and money management. Trading involves risk; recovery is not guaranteed. ' +
    'This describes the factory strategy — your edits change it.';

export const Dtv2HelpControl: React.FC = () => {
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        if (!open) return;
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === 'Escape') setOpen(false);
        };
        const onClick = (event: MouseEvent): void => {
            if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener('keydown', onKey);
        document.addEventListener('mousedown', onClick);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.removeEventListener('mousedown', onClick);
        };
    }, [open]);
    return (
        <div className='dtl__dtv2-help' ref={rootRef}>
            {open && (
                <div
                    className='dtl__dtv2-help-popover'
                    role='dialog'
                    aria-label='How Digit Trading Automation V2 works'
                >
                    <div className='dtl__dtv2-help-title'>How it works</div>
                    <p>{DTV2_HELP_TEXT}</p>
                    <button
                        type='button'
                        className='dtl__dtv2-help-close'
                        aria-label='Close help'
                        onClick={() => setOpen(false)}
                    >
                        Close
                    </button>
                </div>
            )}
            <button
                type='button'
                className='dtl__dtv2-help-toggle'
                aria-label='How Digit Trading Automation V2 works'
                aria-expanded={open}
                onClick={() => setOpen(value => !value)}
            >
                ?
            </button>
        </div>
    );
};

export default Dtv2StatusWorkspace;
