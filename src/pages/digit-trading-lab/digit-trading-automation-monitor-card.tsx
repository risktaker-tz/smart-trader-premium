// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — DIGIT TRADING AUTOMATION · AUTO MARKET MONITOR CARD
//
// The deliberately simple final card of Digit Trading Automation. Two main
// sections ONLY (spec §13):
//   1. Market Categories — the four standard groups (Continuous Indices,
//      1-Second Indices, Daily Reset Indices, Jump Indices) with
//      select/deselect, Select All/Clear and per-market toggles. Reuses the
//      shared group classification (getOverUnderMarketGroup) and the exact
//      interaction + classes of the existing Over/Under monitor.
//   2. Live Market Ranking — every enabled market ranked live: a market
//      QUALIFIES only when none of the digits 0, 1, 8, 9 sits among its
//      top-three most frequent digits (see
//      digit-trading-automation-monitor-engine.ts for the deterministic +
//      conservative boundary policy). Qualified markets rank above
//      non-qualifying ones; nearer-to-the-top-three key digits rank lower.
//
// Clicking an enabled market row selects it as the active trading market —
// selection NEVER purchases; the Start/Stop card stays authoritative. While
// a run is active the lab applies the switch at a safe trade boundary.
//
// Streaming reuses the Over/Under monitor's WS discipline: ONE shared
// onMessage listener, per-market `ticks_history` seed + `ticks subscribe:1`
// on the shared socket, batched seeds, throttled publishes, a slow retry
// ONLY for failed subscriptions and a full `forget` cleanup.
// ═══════════════════════════════════════════════════════════════════════

import React, { useEffect, useMemo, useRef, useState } from 'react';
import classNames from 'classnames';
import Icon from '@/components/shared_ui/icon/icon';
import Text from '@/components/shared_ui/text';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import CollapsibleCard from './collapsible-card';
import { HintsBehindQuestion } from './form-fields';
import { AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS, getOverUnderMarketGroup } from './auto-market-monitor-engine';
import {
    evaluateDtaMonitorMarket,
    rankDtaMonitorMarkets,
    type DtaMonitorRow,
} from './digit-trading-automation-monitor-engine';

export interface DtaMonitorSettings {
    /** Category → enabled (absent = enabled). */
    marketGroups: Record<string, boolean>;
    /** Symbol → enabled (absent = enabled). */
    markets: Record<string, boolean>;
}

export interface DigitTradingAutomationMonitorCardProps {
    settings: DtaMonitorSettings;
    onSettingsChange: (patch: Partial<DtaMonitorSettings>) => void;
    markets: { symbol: string; display_name: string }[];
    /** Sample window — the lab's "Ticks to Analyse" value. */
    tickCount: number;
    selectedMarketSymbol: string;
    /** A market switch queued while a run is active (applied at boundary). */
    pendingSymbol?: string | null;
    onSelectMarket: (symbol: string) => void;
    foldPersistenceKey?: string;
}

interface TMonitorMarketState {
    symbol: string;
    displayName: string;
    digits: number[];
    counts: number[];
    decimalPlaces: number;
    revision: number;
    hasFreshLiveTick: boolean;
    lastTickEpoch: number | null;
    subscriptionId: string | null;
    subscribed: boolean;
    lastAttemptAtEpochMs: number;
}

const SAMPLE_BATCH_CONCURRENCY = 4;
const PUBLISH_THROTTLE_MS = 250;
const SUBSCRIBE_RETRY_MS = 60000;

// Extract last decimal digit from a raw price — identical logic to the
// existing monitor card (kept local to avoid an import cycle).
const extractRowDigit = (quote: number | string, dp: number): number | null => {
    const num = Number(quote);
    if (!Number.isFinite(num)) return null;
    const formatted = num.toFixed(Math.max(0, dp));
    for (let index = formatted.length - 1; index >= 0; index -= 1) {
        const charCode = formatted.charCodeAt(index);
        if (charCode >= 48 && charCode <= 57) return charCode - 48; // '0'-'9'
    }
    return null;
};

const readFreshLiveTick = (
    symbol: string,
    lastTickEpoch: number | null,
    payload: any
): { quote: string | number; epoch: number; subscriptionId: string | null } | null => {
    const tick = payload?.tick;
    if (!tick || !tick.quote) return null;
    if (tick.symbol && tick.symbol !== symbol) return null;
    const epoch = Number(tick.epoch);
    if (!Number.isFinite(epoch)) return null;
    if (lastTickEpoch !== null && epoch <= lastTickEpoch) return null;
    const subscriptionId = payload?.subscription?.id ?? tick?.subscription?.id ?? null;
    return { quote: tick.quote, epoch, subscriptionId };
};

const statusLabelFor = (row: DtaMonitorRow): string => {
    if (!row.ready) return 'SAMPLING';
    return row.qualifies ? 'QUALIFIED' : 'NOT QUALIFIED';
};

// ─── Market category group — same disclosure structure and classes as the
// existing Over/Under monitor's group selector, scoped to this card. ───
const MonitorMarketGroup: React.FC<{
    label: string;
    enabled: boolean;
    markets: { symbol: string; display_name: string }[];
    marketSelections: Record<string, boolean>;
    onEnabledChange: (enabled: boolean) => void;
    onMarketChange: (symbol: string, enabled: boolean) => void;
}> = ({ label, enabled, markets, marketSelections, onEnabledChange, onMarketChange }) => {
    const [open, setOpen] = useState(false);
    const selectedCount = markets.filter(market => marketSelections[market.symbol] !== false).length;
    const disclosureId = `dta-monitor-markets-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    return (
        <section
            className={classNames('dtl__matches-market-group', {
                'dtl__matches-market-group--checked': enabled,
            })}
        >
            <div className='dtl__matches-market-group-header'>
                <label className='dtl__matches-category'>
                    <input
                        type='checkbox'
                        checked={enabled}
                        onChange={event => onEnabledChange(event.target.checked)}
                    />
                    <span>
                        <span className='dtl__matches-market-group-label'>{label}</span>
                        <span className='dtl__matches-market-group-count'>
                            {markets.length
                                ? `${selectedCount} of ${markets.length} markets selected`
                                : 'No supported markets available'}
                        </span>
                    </span>
                </label>
                <button
                    type='button'
                    className='dtl__matches-market-group-toggle'
                    aria-label={`${open ? 'Collapse' : 'Expand'} ${label}`}
                    aria-expanded={open}
                    aria-controls={disclosureId}
                    onClick={() => setOpen(value => !value)}
                >
                    <Icon
                        icon='IcChevronDown'
                        className={classNames('dtl__matches-fold-chevron', {
                            'dtl__matches-fold-chevron--open': open,
                        })}
                    />
                </button>
            </div>
            {open && (
                <div
                    id={disclosureId}
                    className='dtl__matches-market-list'
                    role='group'
                    aria-label={`${label} markets`}
                >
                    {markets.map(market => {
                        const selected = marketSelections[market.symbol] !== false;
                        return (
                            <label key={market.symbol} className='dtl__matches-market-option'>
                                <input
                                    type='checkbox'
                                    checked={selected}
                                    disabled={!enabled}
                                    onChange={event => onMarketChange(market.symbol, event.target.checked)}
                                />
                                <span>{market.display_name}</span>
                            </label>
                        );
                    })}
                </div>
            )}
        </section>
    );
};

export const DigitTradingAutomationMonitorCard: React.FC<DigitTradingAutomationMonitorCardProps> = ({
    settings,
    onSettingsChange,
    markets,
    tickCount,
    selectedMarketSymbol,
    pendingSymbol,
    onSelectMarket,
    foldPersistenceKey,
}) => {
    const requiredSampleSize = Math.min(20000, Math.max(1, Math.round(tickCount) || 1000));

    // Category classification from the provider's active-symbol metadata —
    // the same shared classifier the existing monitor uses. No fabricated
    // symbols: only markets from the passed-in registry appear.
    // Symbol → group lookup, built once per catalog change.
    const groupBySymbol = useMemo(() => {
        const map = new Map<string, string>();
        const metadata = (api_base?.active_symbols ?? []) as Array<Record<string, unknown>>;
        const metaBySymbol = new Map(metadata.map(entry => [String(entry.symbol), entry]));
        markets.forEach(market => {
            map.set(
                market.symbol,
                getOverUnderMarketGroup(metaBySymbol.get(market.symbol) ?? { symbol: market.symbol })
            );
        });
        return map;
    }, [markets]);

    const marketsByGroup = useMemo(() => {
        const groups: Record<string, { symbol: string; display_name: string }[]> = {};
        markets.forEach(market => {
            const group = groupBySymbol.get(market.symbol) ?? '';
            if (!groups[group]) groups[group] = [];
            groups[group].push(market);
        });
        Object.values(groups).forEach(list =>
            list.sort((left, right) => left.display_name.localeCompare(right.display_name))
        );
        return groups;
    }, [markets, groupBySymbol]);

    const monitoredSymbols = useMemo(
        () =>
            markets
                .filter(market => {
                    const group = groupBySymbol.get(market.symbol) ?? '';
                    return (
                        (group === '' || settings.marketGroups[group] !== false) &&
                        settings.markets[market.symbol] !== false
                    );
                })
                .map(market => market.symbol)
                .sort(),
        [markets, groupBySymbol, settings.marketGroups, settings.markets]
    );

    const selectedSymbolsKey = monitoredSymbols.join('|');
    const marketsKey = markets.map(market => market.symbol).join('|');

    const patchMarketGroup = (group: string, enabled: boolean) => {
        onSettingsChange({ marketGroups: { ...settings.marketGroups, [group]: enabled } });
    };
    const patchMarket = (symbol: string, enabled: boolean) => {
        onSettingsChange({ markets: { ...settings.markets, [symbol]: enabled } });
    };
    const selectAllMarkets = (enabled: boolean) => {
        if (enabled) {
            onSettingsChange({ marketGroups: {}, markets: {} });
        } else {
            const nextMarkets: Record<string, boolean> = {};
            markets.forEach(market => {
                nextMarkets[market.symbol] = false;
            });
            const nextGroups: Record<string, boolean> = {};
            AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS.forEach(option => {
                nextGroups[option.value] = false;
            });
            onSettingsChange({ marketGroups: nextGroups, markets: nextMarkets });
        }
    };

    // ── Live scanner ──
    const [internalRows, setInternalRows] = useState<DtaMonitorRow[]>([]);
    const settingsRef = useRef(settings);
    settingsRef.current = settings;
    const windowRef = useRef(requiredSampleSize);
    windowRef.current = requiredSampleSize;

    const groupNameFor = (group: string): string =>
        AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS.find(option => option.value === group)?.label ?? group;

    useEffect(() => {
        if (!selectedSymbolsKey) {
            setInternalRows([]);
            return;
        }
        let active = true;
        const states = new Map<string, TMonitorMarketState>();
        let publishTimer: ReturnType<typeof setTimeout> | null = null;
        let messageSubscription: { unsubscribe?: () => void } | null = null;
        const symbols = selectedSymbolsKey.split('|');

        const buildRow = (state: TMonitorMarketState): DtaMonitorRow => {
            const group = groupNameRef.current(state.symbol);
            const evaluation = evaluateDtaMonitorMarket(
                state.counts,
                state.digits.length,
                windowRef.current,
                state.subscribed && state.hasFreshLiveTick
            );
            return {
                symbol: state.symbol,
                displayName: state.displayName,
                group,
                groupName: groupNameFor(group),
                qualifies: evaluation.qualifies,
                ready: evaluation.ready,
                rank: 0,
                nearestRank: evaluation.nearestRank,
                averageRank: evaluation.averageRank,
                keyStats: evaluation.keyStats,
                sampleSize: evaluation.sampleSize,
                requiredSampleSize: windowRef.current,
                revision: state.revision,
            };
        };

        const publish = () => {
            if (!active || publishTimer) return;
            publishTimer = setTimeout(() => {
                publishTimer = null;
                if (!active) return;
                setInternalRows(rankDtaMonitorMarkets(Array.from(states.values()).map(buildRow)));
            }, PUBLISH_THROTTLE_MS);
        };

        const subscribeMarket = async (symbol: string, displayName: string) => {
            if (!active || !api_base?.api) return;
            const existing = states.get(symbol);
            if (existing?.subscribed) return;
            const state: TMonitorMarketState =
                existing ??
                ({
                    symbol,
                    displayName,
                    digits: [],
                    counts: new Array(10).fill(0) as number[],
                    decimalPlaces: 2,
                    revision: 0,
                    hasFreshLiveTick: false,
                    lastTickEpoch: null,
                    subscriptionId: null,
                    subscribed: false,
                    lastAttemptAtEpochMs: 0,
                } as TMonitorMarketState);
            states.set(symbol, state);
            state.displayName = displayName;
            state.lastAttemptAtEpochMs = Date.now();
            try {
                // Step 1 — digit history seed (the shared scanner shape).
                const history: any = await api_base.api.send({
                    ticks_history: symbol,
                    end: 'latest',
                    style: 'ticks',
                    count: windowRef.current,
                    adjust_start_time: 1,
                });
                if (!active || history?.error) return;
                const rawPrecision =
                    history?.pip_size ??
                    history?.history?.pip_size ??
                    (api_base?.pip_sizes as Record<string, number>)?.[symbol];
                const parsedPrecision = Number(rawPrecision);
                if (!Number.isInteger(parsedPrecision) || parsedPrecision < 0) return;
                state.decimalPlaces = parsedPrecision;
                const prices: Array<number | string> = (history?.history?.prices || []).slice(-windowRef.current);
                prices.forEach(quote => {
                    const digit = extractRowDigit(quote, state.decimalPlaces);
                    if (digit !== null) {
                        state.digits.push(digit);
                        state.counts[digit] += 1;
                    }
                });
                const times: number[] = (history?.history?.times || []).map((epoch: unknown) => Number(epoch));
                const latestEpoch = times[times.length - 1];
                state.lastTickEpoch = Number.isFinite(latestEpoch) ? latestEpoch : null;
                state.revision += 1;

                // Step 2 — live tick subscription on the shared WebSocket.
                const subscription: any = await api_base.api.send({ ticks: symbol, subscribe: 1 });
                const subscriptionId: string | null = subscription?.subscription?.id || null;
                if (!active || subscription?.error) {
                    if (subscriptionId) {
                        void Promise.resolve(api_base.api.send({ forget: subscriptionId })).catch(() => undefined);
                    }
                    return;
                }
                state.subscriptionId = subscriptionId;
                state.subscribed = true;
                const initialTick = readFreshLiveTick(state.symbol, state.lastTickEpoch, subscription);
                if (initialTick) {
                    if (initialTick.subscriptionId) state.subscriptionId = initialTick.subscriptionId;
                    const digit = extractRowDigit(initialTick.quote, state.decimalPlaces);
                    if (digit !== null) {
                        state.lastTickEpoch = initialTick.epoch;
                        state.digits.push(digit);
                        state.counts[digit] += 1;
                        while (state.digits.length > windowRef.current) {
                            const removed = state.digits.shift();
                            if (removed !== undefined) state.counts[removed] = Math.max(0, state.counts[removed] - 1);
                        }
                        state.hasFreshLiveTick = true;
                        state.revision += 1;
                    }
                }
                publish();
            } catch {
                // One unavailable market must never interrupt the others.
                // Failed subscriptions retry on the slow cadence below.
            }
        };

        const start = async () => {
            // ONE shared onMessage listener for every monitored market —
            // the existing monitor's convention.
            messageSubscription =
                api_base.api.onMessage?.()?.subscribe(({ data }: { data: any }) => {
                    if (!active || data?.msg_type !== 'tick') return;
                    const symbol = data?.tick?.symbol || data?.echo_req?.ticks;
                    if (typeof symbol !== 'string') return;
                    const state = states.get(symbol);
                    if (!state || !state.subscribed) return;
                    const liveTick = readFreshLiveTick(state.symbol, state.lastTickEpoch, data);
                    if (!liveTick) return;
                    if (liveTick.subscriptionId) state.subscriptionId = liveTick.subscriptionId;
                    const digit = extractRowDigit(liveTick.quote, state.decimalPlaces);
                    if (digit === null) return;
                    state.lastTickEpoch = liveTick.epoch;
                    state.digits.push(digit);
                    state.counts[digit] += 1;
                    while (state.digits.length > windowRef.current) {
                        const removed = state.digits.shift();
                        if (removed !== undefined) state.counts[removed] = Math.max(0, state.counts[removed] - 1);
                    }
                    state.hasFreshLiveTick = true;
                    state.revision += 1;
                    // Publish on every fresh tick (throttled) — the ranking
                    // follows the live stream continuously.
                    publish();
                }) || null;

            for (let index = 0; index < symbols.length && active; index += SAMPLE_BATCH_CONCURRENCY) {
                const batch = symbols.slice(index, index + SAMPLE_BATCH_CONCURRENCY);
                await Promise.all(
                    batch.map(symbol => {
                        const market = marketsRef.current.find(entry => entry.symbol === symbol);
                        return subscribeMarket(symbol, market?.display_name || symbol);
                    })
                );
            }
            publish();
        };

        // Slow safety net: ONLY failed/lost subscriptions retry here —
        // no rescan cycles.
        const retryInterval = setInterval(() => {
            if (!active) return;
            const now = Date.now();
            states.forEach(state => {
                if (state.subscribed) return;
                if (now - state.lastAttemptAtEpochMs < SUBSCRIBE_RETRY_MS) return;
                void subscribeMarket(state.symbol, state.displayName);
            });
        }, SUBSCRIBE_RETRY_MS);

        void start();

        return () => {
            active = false;
            if (publishTimer) {
                clearTimeout(publishTimer);
                publishTimer = null;
            }
            clearInterval(retryInterval);
            messageSubscription?.unsubscribe?.();
            messageSubscription = null;
            states.forEach(state => {
                if (state.subscriptionId && api_base?.api) {
                    try {
                        void Promise.resolve(api_base.api.send({ forget: state.subscriptionId })).catch(
                            () => undefined
                        );
                    } catch {
                        /* best effort */
                    }
                }
                state.subscriptionId = null;
                state.subscribed = false;
                state.digits.length = 0;
            });
            states.clear();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedSymbolsKey, marketsKey, requiredSampleSize]);

    const marketsRef = useRef(markets);
    marketsRef.current = markets;
    const groupNameRef = useRef((symbol: string) => {
        const group = Object.keys(marketsByGroup).find(key =>
            (marketsByGroup[key] ?? []).some(entry => entry.symbol === symbol)
        );
        return group ?? '';
    });
    groupNameRef.current = (symbol: string) => {
        const group = Object.keys(marketsByGroup).find(key =>
            (marketsByGroup[key] ?? []).some(entry => entry.symbol === symbol)
        );
        return group ?? '';
    };

    const handleRowClick = (row: DtaMonitorRow) => {
        onSelectMarket(row.symbol);
    };

    const statusText = !selectedSymbolsKey
        ? marketsKey
            ? 'Select at least one market category or market.'
            : 'Waiting for the market list…'
        : internalRows.length
          ? ''
          : 'Waiting for live data…';

    return (
        <CollapsibleCard
            title='Auto Market Monitor'
            subtitle='Live digit ranking across the four index categories — qualifying markets keep 0, 1, 8 and 9 out of their top three digits'
            persistenceKey={foldPersistenceKey}
        >
            <HintsBehindQuestion>
                <div className='dtl__monitor-market-groups'>
                    <div className='dtl__dta-monitor-header'>
                        <Text size='xs' color='prominent'>
                            Market Categories
                        </Text>
                        <div className='dtl__dta-monitor-header-actions'>
                            <button
                                type='button'
                                className='dtl__dta-monitor-pill'
                                onClick={() => selectAllMarkets(true)}
                            >
                                Select all
                            </button>
                            <button
                                type='button'
                                className='dtl__dta-monitor-pill'
                                onClick={() => selectAllMarkets(false)}
                            >
                                Clear
                            </button>
                        </div>
                    </div>
                    {AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS.map(option => (
                        <MonitorMarketGroup
                            key={option.value}
                            label={option.label}
                            enabled={settings.marketGroups[option.value] !== false}
                            markets={marketsByGroup[option.value] ?? []}
                            marketSelections={settings.markets}
                            onEnabledChange={enabled => patchMarketGroup(option.value, enabled)}
                            onMarketChange={patchMarket}
                        />
                    ))}
                </div>
                <div className='dtl__dta-monitor-header'>
                    <Text size='xs' color='prominent'>
                        Live Market Ranking
                    </Text>
                </div>
                <div className='dtl__step-hedging-rows dtl__dta-monitor-rows'>
                    {statusText ? (
                        <Text size='xxs' color='less-prominent'>
                            {statusText}
                        </Text>
                    ) : (
                        internalRows.map(row => (
                            <button
                                type='button'
                                key={row.symbol}
                                className={classNames('dtl__step-hedging-row', 'dtl__monitor-row', {
                                    'dtl__step-hedging-row--top': row.qualifies && row.rank === 1,
                                    'dtl__step-hedging-row--ready': row.qualifies,
                                    'dtl__monitor-row--selected': selectedMarketSymbol === row.symbol,
                                    'dtl__monitor-row--pending': pendingSymbol === row.symbol,
                                })}
                                aria-label={`Select ${row.displayName} as the active market`}
                                onClick={() => handleRowClick(row)}
                            >
                                <span className='dtl__step-hedging-row-rank'>#{row.rank}</span>
                                <span className='dtl__monitor-row-market'>
                                    <span className='dtl__step-hedging-row-name'>{row.displayName}</span>
                                    <small className='dtl__monitor-row-group'>{row.groupName}</small>
                                </span>
                                <span
                                    className='dtl__monitor-row-digits'
                                    title='Digits 0, 1, 8, 9 — percentage (frequency rank)'
                                >
                                    {row.keyStats.map(stat => (
                                        <span key={stat.digit} className='dtl__dta-monitor-keydigit'>
                                            <small>{stat.digit}</small>
                                            {stat.percentage.toFixed(1)}%<em>({stat.rank})</em>
                                        </span>
                                    ))}
                                </span>
                                <span
                                    className={classNames('dtl__step-hedging-row-status', {
                                        'dtl__step-hedging-row-status--ready': row.qualifies,
                                    })}
                                >
                                    {statusLabelFor(row)}
                                </span>
                                <span className='dtl__step-hedging-row-live'>{row.ready ? 'LIVE' : 'WAIT'}</span>
                            </button>
                        ))
                    )}
                </div>
                <Text size='xxs' color='less-prominent'>
                    Click a market to select it for Digit Trading Automation — the monitor never executes or purchases.
                    While a run is active the switch applies at the next safe trade boundary.
                </Text>
            </HintsBehindQuestion>
        </CollapsibleCard>
    );
};

export default DigitTradingAutomationMonitorCard;
