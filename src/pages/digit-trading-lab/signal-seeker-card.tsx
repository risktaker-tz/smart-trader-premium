// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — SIGNAL SEEKER WORKSPACE (UI)
//
// Card 4 — "Market and Contract Configuration" (correction spec §2; the
// exact five-card layout places it after the shared Trade Settings and
// Start/Stop Control cards). It shows the LIVE state of the running
// strategy: the rotation's active market, the concise contract currently
// being purchased (`Over 1`, `Under 6` or `Over 2`), the rotation
// position and the execution log with the REAL settled amounts.
//
// Presentation-only by design (correction spec §2.1): the contract type,
// exclusive barrier, API parameters and trade execution are unchanged —
// the underlying strategy and settings remain exact. Ticks to Analyse and
// Settlement Sounds live ONLY in the pinned "Trading Lab" card (never
// duplicated here).
// ═══════════════════════════════════════════════════════════════════════

import React from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import CollapsibleCard from './collapsible-card';
import { HintsBehindQuestion, QuestionHint } from './form-fields';
import type { SignalSeekerControllerSnapshot, SignalSeekerTradeRecord } from './signal-seeker-controller';
import type { SignalSeekerMarketStatus } from './signal-seeker-monitor';

const STATUS_LABELS: Record<SignalSeekerMarketStatus, string> = {
    active_subscribed: 'ACTIVE — SUBSCRIBED',
    active_subscribing: 'SUBSCRIBING',
    active_trading: 'TRADING',
    active_settlement: 'AWAITING SETTLEMENT',
    active_paused: 'PAUSED',
    queued: 'QUEUED',
    unavailable: 'UNAVAILABLE',
    error: 'ERROR',
};

const formatSignedProfit = (profit: number): string => `${profit >= 0 ? '+' : ''}${profit.toFixed(2)}`;

const SignalSeekerStatusBadge = ({ snapshot }: { snapshot: SignalSeekerControllerSnapshot }) => {
    if (!snapshot.running) {
        return <span className='dtl__ss-badge dtl__ss-badge--idle'>IDLE</span>;
    }
    if (snapshot.pausedReason) {
        return <span className='dtl__ss-badge dtl__ss-badge--paused'>PAUSED</span>;
    }
    return (
        <span className={classNames('dtl__ss-badge', `dtl__ss-badge--${snapshot.marketStatus}`)}>
            {STATUS_LABELS[snapshot.marketStatus] ?? snapshot.marketStatus}
        </span>
    );
};

const SignalSeekerTradeRow = ({ record, currency }: { record: SignalSeekerTradeRecord; currency: string }) => (
    <div className='dtl__ss-log-row'>
        <span className='dtl__ss-log-seq'>#{record.seq}</span>
        <span className='dtl__ss-log-main'>
            {record.displayLabel} · {record.displayName}
        </span>
        <span className='dtl__ss-log-meta'>
            {record.stake.toFixed(2)} {currency} · {record.contractType} {record.barrier}
            {record.contractId ? ` · #${record.contractId}` : ''}
        </span>
        <span
            className={classNames('dtl__ss-log-outcome', {
                'dtl__ss-log-outcome--win': record.outcome === 'WIN',
                'dtl__ss-log-outcome--loss': record.outcome === 'LOSS',
            })}
        >
            {record.outcome ? `${record.outcome} ${formatSignedProfit(record.profit ?? 0)} ${currency}` : 'IN FLIGHT'}
        </span>
    </div>
);

export type SignalSeekerWorkspaceProps = {
    snapshot: SignalSeekerControllerSnapshot;
    /** The account's currency — real amounts render with it. */
    currency: string;
    wrapCard?: (node: React.ReactNode, slot: string) => React.ReactNode;
    /** Per-user fold-state persistence (Signal Seeker presentation scoping). */
    foldPersistenceKey?: string;
    /** Read-only legacy fold keys consulted before the default. */
    foldLegacyKeys?: string[];
    /** Initial fold state when nothing is stored (default true). */
    foldDefaultOpen?: boolean;
};

/**
 * Card 4 — Market and Contract Configuration. A pure function of the
 * controller snapshot: no entry-condition controls, no barrier selector,
 * no manual contract override.
 */
const SignalSeekerWorkspace = ({
    snapshot,
    currency,
    foldPersistenceKey,
    foldLegacyKeys,
    foldDefaultOpen,
    wrapCard,
}: SignalSeekerWorkspaceProps) => {
    const contract = snapshot.contract;
    const marketLine = snapshot.marketSymbol
        ? `${snapshot.marketName ?? snapshot.marketSymbol} (${snapshot.marketSymbol})`
        : '—';
    const rotationLine = snapshot.eligibleCount > 0 ? `${snapshot.position} of ${snapshot.eligibleCount}` : '—';
    const nextMarketLine = snapshot.nextMarket
        ? `${snapshot.nextMarket.displayName} (${snapshot.nextMarket.symbol})`
        : snapshot.eligibleCount > 1
          ? 'resolving…'
          : '—';

    const card = (
        <CollapsibleCard
            title='Market and Contract Configuration'
            subtitle='Signal Seeker Auto — the rotation and the strategy phases own both selections'
            defaultOpen={foldDefaultOpen ?? true}
            persistenceKey={foldPersistenceKey}
            legacyKeys={foldLegacyKeys}
        >
            <div className='dtl__mm-body'>
                <HintsBehindQuestion>
                    {/* Live status — changes on REAL subscription, purchase
                        and settlement events only. */}
                    <div className='dtl__ss-status-row'>
                        <SignalSeekerStatusBadge snapshot={snapshot} />
                        {snapshot.lastDigit !== null && (
                            <span className='dtl__ss-last-digit'>
                                Last digit: <strong>{snapshot.lastDigit}</strong>
                            </span>
                        )}
                        {snapshot.qualification && snapshot.qualification.state !== 'ready' && (
                            <span className='dtl__ss-last-digit'>{snapshot.qualification.reason}</span>
                        )}
                    </div>
                    {snapshot.pausedReason && (
                        <Text size='xxs' color='less-prominent' className='dtl__ss-paused-note'>
                            Paused: {snapshot.pausedReason}. The session keeps running and retries with a bounded
                            backoff — it never trades while paused.
                        </Text>
                    )}

                    {/* Market — chosen by the automated rotation (read-only,
                        synchronized with the Market Category card). */}
                    <div className='dtl__ss-field'>
                        <span className='dtl__mm-labelrow'>
                            <Text size='xs' color='less-prominent'>
                                Market
                            </Text>
                            <QuestionHint
                                label='Market'
                                text='Owned by the automated rotation. It starts on the first eligible selected market and advances one eligible market whenever the strategy requires it.'
                            />
                        </span>
                        <Text size='s' color='prominent' className='dtl__ss-field-value'>
                            {marketLine}
                        </Text>
                    </div>

                    {/* Contract — the contract CURRENTLY being purchased,
                        identified concisely (correction spec §2): Over 1,
                        Under 6 or Over 2. No barrier or winning-digit
                        explanation — the strategy is fixed. */}
                    <div className='dtl__ss-field'>
                        <span className='dtl__mm-labelrow'>
                            <Text size='xs' color='less-prominent'>
                                Contract
                            </Text>
                            <QuestionHint
                                label='Contract'
                                text='Set per stage in Prediction Barrier Settings (Over/Under + digit). The stage sequence is fixed by the strategy phases; the settled result reported by the provider decides the win or loss.'
                            />
                        </span>
                        <Text size='s' color='prominent' className='dtl__ss-field-value'>
                            {contract
                                ? `${snapshot.series ? `Series ${snapshot.series} · ` : ''}${contract.displayLabel}`
                                : '—'}
                        </Text>
                    </div>

                    {/* Rotation position + next-market cue. */}
                    <div className='dtl__ss-field'>
                        <span className='dtl__mm-labelrow'>
                            <Text size='xs' color='less-prominent'>
                                Rotation
                            </Text>
                            <QuestionHint
                                label='Rotation'
                                text='Deterministic cyclic order of your eligible selected markets. The position shows where the active market sits in that cycle; the next market is where the rotation advances when the strategy requires it.'
                            />
                        </span>
                        <Text size='s' color='prominent' className='dtl__ss-field-value'>
                            {rotationLine}
                            {snapshot.nextMarket ? ` — next: ${nextMarketLine}` : ''}
                        </Text>
                    </div>

                    {/* Execution — ACTUAL purchased trades only, with the
                        REAL settled amounts from the provider (never a
                        placeholder 0.00). */}
                    <div className='dtl__ss-log'>
                        <div className='dtl__mm-labelrow'>
                            <Text size='xs' color='prominent'>
                                Execution
                            </Text>
                            <QuestionHint
                                label='Execution'
                                text='Every purchased contract of this run with its market, contract, stake and the settled result reported by the provider — pending trades show no final amount until the provider confirms settlement.'
                            />
                        </div>
                        {snapshot.recent.length === 0 ? (
                            <Text size='xxs' color='less-prominent'>
                                No purchases yet in this run
                                {snapshot.lastResult
                                    ? ` — last settled: ${snapshot.lastResult.displayLabel} on ${snapshot.lastResult.symbol}: ${snapshot.lastResult.outcome} ${formatSignedProfit(snapshot.lastResult.profit)} ${currency}`
                                    : '.'}
                            </Text>
                        ) : (
                            <div className='dtl__ss-log-list'>
                                {snapshot.recent.map(record => (
                                    <SignalSeekerTradeRow
                                        key={`${record.seq}-${record.contractId || 'pending'}`}
                                        record={record}
                                        currency={currency}
                                    />
                                ))}
                            </div>
                        )}
                    </div>
                </HintsBehindQuestion>
            </div>
        </CollapsibleCard>
    );

    return wrapCard ? wrapCard(card, 'signal_config') : card;
};

export default SignalSeekerWorkspace;
