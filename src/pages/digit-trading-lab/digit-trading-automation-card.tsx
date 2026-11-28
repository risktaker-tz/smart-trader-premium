// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — DIGIT TRADING AUTOMATION UI CARDS
//
// Two presentation cards for the Digit Trading Automation tool:
//   1. `DigitTradingSequenceCard` ("Digit Trading") — the compact ordered
//      sequence editor for the NORMAL contracts (Matches / Differs /
//      Over / Under). Any practical length (minimum ONE entry — the last
//      remaining row can never be removed), stable per-entry ids so
//      repeated contracts stay independent, per-row barrier validation
//      against the actual Deriv digit-contract ranges, reorder + remove
//      + add controls. Edits apply at safe trade boundaries (the runtime
//      reads the live sequence by stable id).
//   2. `ComebackRecoveryCard` ("Comeback Recovery") — the dedicated
//      recovery engine's controls and live status: Rise/Fall (default)
//      or Even/Odd family, the Analysis toggle (dominance + three-
//      opposite breakout vs an explicit manual side), recovery status,
//      target side, attempt counters, waiting-for-signal indicator and
//      the dominance/breakout information lines.
//
// Pure presentation: execution state lives in the runtime; money
// management stays in the shared Trade Settings card.
// ═══════════════════════════════════════════════════════════════════════

import React from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import CollapsibleCard from './collapsible-card';
import { DropdownField, NumberField } from './form-fields';
import {
    DTA_BARRIER_RANGE,
    DTA_DEFAULT_SEQUENCE,
    DTA_RECOVERY_METHOD_OPTIONS,
    DTA_RECOVERY_SIDE_OPTIONS,
    DTA_SEQUENCE_KIND_OPTIONS,
    clampDtaBarrier,
    createDtaSequenceEntryId,
    type DtaRecoveryMethod,
    type DtaRecoverySide,
    type DtaSequenceEntry,
    type DtaSequenceKind,
} from './digit-trading-automation-engine';
import {
    describeDtaRecoverySide,
    describeDtaSequenceEntry,
    type DtaRuntimeSnapshot,
} from './digit-trading-automation-runtime';

const formatSignedProfit = (profit: number): string => `${profit >= 0 ? '+' : ''}${profit.toFixed(2)}`;

// ───────────── Digit Trading (normal sequence editor) ─────────────

export interface DigitTradingSequenceCardProps {
    sequence: DtaSequenceEntry[];
    onChange: (sequence: DtaSequenceEntry[]) => void;
    /** Current run position highlight (from the runtime snapshot). */
    activeEntryId: string | null;
    running: boolean;
    foldPersistenceKey?: string;
}

const SequenceRow: React.FC<{
    entry: DtaSequenceEntry;
    index: number;
    total: number;
    isActive: boolean;
    disabled: boolean;
    onChange: (next: DtaSequenceEntry) => void;
    onRemove: () => void;
    onMove: (direction: -1 | 1) => void;
}> = ({ entry, index, total, isActive, disabled, onChange, onRemove, onMove }) => {
    const range = DTA_BARRIER_RANGE[entry.kind];
    const canRemove = total > 1 && !disabled;
    return (
        <div className={classNames('dtl__dta-seq-row', { 'dtl__dta-seq-row--active': isActive })}>
            <span className='dtl__step-hedging-seq-index'>{index + 1}</span>
            <div className='dtl__dta-seq-kind'>
                <DropdownField
                    label=''
                    value={entry.kind}
                    options={DTA_SEQUENCE_KIND_OPTIONS}
                    onChange={value => {
                        const kind = value as DtaSequenceKind;
                        // Barrier re-validates against the NEW contract kind.
                        onChange({ ...entry, kind, barrier: clampDtaBarrier(kind, entry.barrier) });
                    }}
                    disabled={disabled}
                    noLabel
                />
            </div>
            <div className='dtl__dta-seq-barrier'>
                <NumberField
                    label=''
                    value={entry.barrier}
                    min={range.min}
                    max={range.max}
                    step={1}
                    disabled={disabled}
                    noLabel
                    onChange={value => onChange({ ...entry, barrier: clampDtaBarrier(entry.kind, value) })}
                />
            </div>
            <div className='dtl__dta-seq-actions'>
                <button
                    type='button'
                    className='dtl__dta-seq-btn'
                    aria-label={`Move ${describeDtaSequenceEntry(entry)} up`}
                    disabled={disabled || index === 0}
                    onClick={() => onMove(-1)}
                >
                    ↑
                </button>
                <button
                    type='button'
                    className='dtl__dta-seq-btn'
                    aria-label={`Move ${describeDtaSequenceEntry(entry)} down`}
                    disabled={disabled || index === total - 1}
                    onClick={() => onMove(1)}
                >
                    ↓
                </button>
                <button
                    type='button'
                    className='dtl__dta-seq-btn dtl__dta-seq-btn--remove'
                    aria-label={`Remove ${describeDtaSequenceEntry(entry)}`}
                    disabled={!canRemove}
                    title={total <= 1 ? 'The sequence must keep at least one contract' : 'Remove this contract'}
                    onClick={onRemove}
                >
                    −
                </button>
            </div>
        </div>
    );
};

export const DigitTradingSequenceCard: React.FC<DigitTradingSequenceCardProps> = ({
    sequence,
    onChange,
    activeEntryId,
    running,
    foldPersistenceKey,
}) => {
    const updateEntry = (index: number, next: DtaSequenceEntry) => {
        const nextSequence = sequence.map((entry, position) => (position === index ? next : entry));
        onChange(nextSequence);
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
        // New entries default to Differs 0 — an immediately valid entry for
        // every digit market; the user can change kind + barrier per row.
        onChange([...sequence, { id: createDtaSequenceEntryId(), kind: 'differs', barrier: 0 }]);
    };
    const addDisabled = sequence.length >= 200;
    return (
        <CollapsibleCard
            title='Digit Trading'
            subtitle='The normal contract sequence — each contract runs once per win, repeating until stopped or a settled loss'
            persistenceKey={foldPersistenceKey}
        >
            <div className='dtl__dta-seq-list'>
                {sequence.map((entry, index) => (
                    <SequenceRow
                        key={entry.id}
                        entry={entry}
                        index={index}
                        total={sequence.length}
                        isActive={running && activeEntryId === entry.id}
                        disabled={false}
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
                    disabled={addDisabled}
                    aria-label='Add contract to the sequence'
                >
                    + Add contract
                </button>
                <button
                    type='button'
                    className='dtl__dta-seq-reset'
                    onClick={() => onChange(DTA_DEFAULT_SEQUENCE.map(entry => ({ ...entry })))}
                    disabled={running}
                    title='Restore the default six-contract sequence'
                >
                    Reset to defaults
                </button>
            </div>
            <p className='dtl__dta-note'>
                {running
                    ? 'Sequence edits apply at the next safe trade boundary. The sequence repeats on every win; a settled loss hands over to Comeback Recovery.'
                    : 'Execution order: top to bottom, repeating. Repeated contracts are independent entries — editing one barrier never affects another.'}
            </p>
        </CollapsibleCard>
    );
};

// ───────────── Comeback Recovery ─────────────

export interface ComebackRecoveryCardProps {
    method: DtaRecoveryMethod;
    analysisOn: boolean;
    manualSide: DtaRecoverySide;
    onMethodChange: (method: DtaRecoveryMethod) => void;
    onAnalysisChange: (analysisOn: boolean) => void;
    onSideChange: (side: DtaRecoverySide) => void;
    snapshot: DtaRuntimeSnapshot;
    currency: string;
    foldPersistenceKey?: string;
}

const STATE_BADGE_CLASS: Record<string, string> = {
    idle: 'dtl__ss-badge--idle',
    normal_ready: 'dtl__ss-badge--queued',
    normal_purchasing: 'dtl__ss-badge--active_trading',
    normal_settling: 'dtl__ss-badge--active_settlement',
    recovery_analyzing: 'dtl__ss-badge--active_paused',
    recovery_ready: 'dtl__ss-badge--active_paused',
    recovery_purchasing: 'dtl__ss-badge--active_trading',
    recovery_settling: 'dtl__ss-badge--active_settlement',
    stopped: 'dtl__ss-badge--idle',
    error: 'dtl__ss-badge--error',
};

export const ComebackRecoveryCard: React.FC<ComebackRecoveryCardProps> = ({
    method,
    analysisOn,
    manualSide,
    onMethodChange,
    onAnalysisChange,
    onSideChange,
    snapshot,
    currency,
    foldPersistenceKey,
}) => {
    const recoveryRunning = snapshot.running && snapshot.recoveryActive;
    const recentRecovery = snapshot.recent.filter(trade => trade.recovery).slice(0, 5);
    return (
        <CollapsibleCard
            title='Comeback Recovery'
            subtitle='After a settled normal loss: repeat the chosen recovery contract until its first win, then resume the sequence'
            persistenceKey={foldPersistenceKey}
        >
            <div className='dtl__dta-recovery-controls'>
                <div className='dtl__dta-recovery-field'>
                    <Text size='xs' color='less-prominent'>
                        Recovery method
                    </Text>
                    <DropdownField
                        label=''
                        value={method}
                        options={DTA_RECOVERY_METHOD_OPTIONS}
                        onChange={value => onMethodChange(value as DtaRecoveryMethod)}
                        noLabel
                    />
                </div>
                <div className='dtl__dta-recovery-field'>
                    <Text size='xs' color='less-prominent'>
                        Analysis
                    </Text>
                    <div className='dtl__barrier-mode-toggle'>
                        <button
                            type='button'
                            className={classNames('dtl__barrier-mode-btn', {
                                'dtl__barrier-mode-btn--active': analysisOn,
                            })}
                            onClick={() => onAnalysisChange(true)}
                            aria-pressed={analysisOn}
                        >
                            On
                        </button>
                        <button
                            type='button'
                            className={classNames('dtl__barrier-mode-btn', {
                                'dtl__barrier-mode-btn--active': !analysisOn,
                            })}
                            onClick={() => onAnalysisChange(false)}
                            aria-pressed={!analysisOn}
                        >
                            Off
                        </button>
                    </div>
                </div>
                {!analysisOn && (
                    <div className='dtl__dta-recovery-field'>
                        <Text size='xs' color='less-prominent'>
                            Recovery side
                        </Text>
                        <DropdownField
                            label=''
                            value={manualSide}
                            options={DTA_RECOVERY_SIDE_OPTIONS[method]}
                            onChange={value => onSideChange(value as DtaRecoverySide)}
                            noLabel
                        />
                    </div>
                )}
            </div>
            <p className='dtl__dta-note'>
                {analysisOn
                    ? 'Analysis ON: the recovery fires only when the major distribution favors the side AND at least three consecutive opposite ticks/digits end with a first breakout in the favored direction.'
                    : 'Analysis OFF: no dominance or breakout requirement — every recovery attempt buys the explicitly selected side.'}
            </p>
            <div className='dtl__dta-recovery-status'>
                <div className='dtl__dta-recovery-status-row'>
                    <span
                        className={classNames(
                            'dtl__ss-badge',
                            recoveryRunning ? 'dtl__ss-badge--active_trading' : STATE_BADGE_CLASS[snapshot.state]
                        )}
                    >
                        {recoveryRunning ? 'RECOVERY ACTIVE' : snapshot.stateLabel.toUpperCase()}
                    </span>
                    {snapshot.recoveryTargetSide && (
                        <span className='dtl__dta-recovery-target'>
                            Target: <strong>{describeDtaRecoverySide(snapshot.recoveryTargetSide)}</strong>
                        </span>
                    )}
                    {recoveryRunning && snapshot.waitingForSignal && (
                        <span className='dtl__dta-recovery-waiting'>Waiting for qualifying signal…</span>
                    )}
                </div>
                {snapshot.dominanceInfo && <div className='dtl__dta-recovery-info'>{snapshot.dominanceInfo}</div>}
                {snapshot.breakoutInfo && <div className='dtl__dta-recovery-info'>{snapshot.breakoutInfo}</div>}
                <div className='dtl__dta-recovery-stats'>
                    <span>
                        Attempts <strong>{snapshot.recoveryAttempts}</strong>
                    </span>
                    <span>
                        Wins <strong>{snapshot.recoveryWins}</strong>
                    </span>
                    <span>
                        Losses <strong>{snapshot.recoveryLosses}</strong>
                    </span>
                    <span>
                        Recovery P/L{' '}
                        <strong
                            className={
                                snapshot.recoveryPnl > 0
                                    ? 'dtl__dta-win'
                                    : snapshot.recoveryPnl < 0
                                      ? 'dtl__dta-loss'
                                      : undefined
                            }
                        >
                            {formatSignedProfit(snapshot.recoveryPnl)} {currency}
                        </strong>
                    </span>
                </div>
                {snapshot.recoveryActive && snapshot.resumeEntryLabel && (
                    <div className='dtl__dta-recovery-info'>
                        After the first recovery win the sequence resumes at{' '}
                        <strong>{snapshot.resumeEntryLabel}</strong> (the contract after the original loss).
                    </div>
                )}
                {recentRecovery.length > 0 && (
                    <div className='dtl__dta-recovery-recent'>
                        {recentRecovery.map(trade => (
                            <div key={trade.contractId} className='dtl__ss-log-row'>
                                <span className='dtl__ss-log-main'>
                                    {trade.label} {trade.barrier !== null ? trade.barrier : ''}
                                </span>
                                <span
                                    className={classNames(
                                        'dtl__ss-log-meta',
                                        trade.isWin ? 'dtl__dta-win' : 'dtl__dta-loss'
                                    )}
                                >
                                    {trade.isWin ? 'WON' : 'LOST'} {formatSignedProfit(trade.profit)} {currency}
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </CollapsibleCard>
    );
};
