import { useEffect, useState } from 'react';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { premiumRequest } from '@/utils/premium/api';
import {
    GOLD_MIN_SECONDS, GOLD_SYMBOL, GOLD_UNITS, goldCatalog, goldDirection,
    goldDurationSupported, goldMarketIsOpen, goldMinimum, goldTradingHours,
} from '../../lib/range-trader/gold-rise-fall.js';
import type { ContractTypeConfig, DurationUnit } from './digit-trading-engine';
import type { BoomCrashUnitRanges } from './rise-fall-boom-crash-engine';

export const RISE_FALL_GOLD = 'rise_fall_gold' as const;
export const RISE_FALL_GOLD_LABEL = 'Rise/Fall Gold';
export { GOLD_SYMBOL };
const REFRESH_MS = 60_000;
const FRESH_MS = 2 * REFRESH_MS + 5_000;
const DEFAULT: GoldDiscovery = { status: 'loading', account: '', catalog: [], min: GOLD_MIN_SECONDS, hours: '', at: 0 };

type GoldConfig = Pick<ContractTypeConfig, 'prediction' | 'purchaseDuration' | 'durationUnit' | 'riseFallHedging'>;
type GoldRegime = { contractType: 'CALL' | 'PUT'; min: number; max: number; regime: 'intraday' | 'daily' };
export type GoldDiscovery = {
    status: 'loading' | 'open' | 'closed' | 'error';
    account: string;
    catalog: GoldRegime[];
    min: number;
    hours: string;
    at: number;
};
const directionList = (config: Pick<GoldConfig, 'riseFallHedging' | 'prediction'>): Array<'CALL' | 'PUT'> => {
    const direction = goldDirection(config.prediction) as 'CALL' | 'PUT' | null;
    return config.riseFallHedging || !direction ? ['CALL', 'PUT'] : [direction];
};
const formatHours = (result: ReturnType<typeof goldTradingHours>) => {
    if (!Array.isArray(result?.times?.open) || !Array.isArray(result?.times?.close) ||
        result.times.open.length !== result.times.close.length) return '';
    const clock = /^\d{2}:\d{2}(?::\d{2})?$/;
    const times = result.times.open.flatMap((start: string, index: number) => {
        const end = result.times.close[index];
        return clock.test(start) && clock.test(end) ? [start.slice(0, 5) + '–' + end.slice(0, 5)] : [];
    });
    const days = Array.isArray(result.trading_days)
        ? result.trading_days.filter((day: unknown) => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/.test(String(day))).join(', ') : '';
    return times.length ? [days, times.join(', ') + ' UTC'].filter(Boolean).join(' · ') : '';
};

// Only the selected Gold tool (or one of its active browser runs) refreshes.
// Public market data, catalog and schedule are read on the existing socket;
// no extra socket, symbol subscriptions, purchase, or recurring hidden work.
export function useGoldDiscovery(active: boolean, account: string): GoldDiscovery {
    const [snapshot, setSnapshot] = useState(DEFAULT);
    useEffect(() => {
        if (!active || !account) return undefined;
        let live = true;
        let busy = false;
        const refresh = async () => {
            if (!live || busy || document.visibilityState === 'hidden') return;
            busy = true;
            try {
                const socket = api_base.api;
                if (!socket) throw new Error('Deriv connection unavailable');
                const [symbols, contracts, hours, configuration] = await Promise.all([
                    socket.send({ active_symbols: 'brief' }),
                    socket.send({ contracts_for: GOLD_SYMBOL }),
                    socket.send({ trading_times: 'today' }).catch(() => null),
                    premiumRequest<{ gold_min_autonomous_seconds: number }>('/config'),
                ]);
                const catalog = goldCatalog(contracts) as GoldRegime[];
                if (!Array.isArray(symbols?.active_symbols) || !catalog.length) throw new Error('Gold metadata unavailable');
                const min = goldMinimum(configuration.ok ? configuration.data?.gold_min_autonomous_seconds : undefined);
                if (live) setSnapshot({ status: goldMarketIsOpen(symbols) ? 'open' : 'closed', account, catalog, min,
                    hours: formatHours(goldTradingHours(hours)), at: Date.now() });
            } catch {
                if (live) setSnapshot({ ...DEFAULT, status: 'error', account });
            } finally {
                busy = false;
            }
        };
        void refresh();
        const timer = window.setInterval(refresh, REFRESH_MS);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            live = false;
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [active, account]);
    return snapshot.account === account ? snapshot : DEFAULT;
}

export function goldTradeProblem(snapshot: GoldDiscovery, config: GoldConfig, minimum = GOLD_MIN_SECONDS, now = Date.now()): string {
    if (snapshot.status === 'closed') return 'The Gold market is closed or suspended at Deriv.';
    if (snapshot.status !== 'open' || now - snapshot.at > FRESH_MS) return 'Waiting for fresh Gold trading availability from Deriv.';
    const directions = directionList(config);
    if (!directions.every(type => goldDurationSupported(snapshot.catalog, type, config.purchaseDuration, config.durationUnit, minimum))) {
        return minimum > GOLD_MIN_SECONDS
            ? `Choose a Deriv-supported Gold duration of at least ${minimum} seconds for server trading.`
            : 'Choose a duration Deriv offers for these Gold directions, at least 5 minutes.';
    }
    return '';
}

export function goldDurationRanges(snapshot: GoldDiscovery, config: GoldConfig): BoomCrashUnitRanges {
    const result: BoomCrashUnitRanges = {};
    for (const unit of Object.keys(GOLD_UNITS) as Exclude<DurationUnit, 't'>[]) {
        const divisor = GOLD_UNITS[unit];
        const directions = directionList(config);
        const perDirection = directions.map(type => snapshot.catalog
            .filter(row => row.contractType === type && (unit === 'd') === (row.regime === 'daily'))
            .map(row => ({ min: Math.ceil(Math.max(GOLD_MIN_SECONDS, row.min) / divisor), max: Math.floor(row.max / divisor) }))
            .filter(range => range.min <= range.max));
        const all = perDirection.reduce((left, right) => left.flatMap(a => right
            .map(b => ({ min: Math.max(a.min, b.min), max: Math.min(a.max, b.max) }))
            .filter(range => range.min <= range.max)));
        if (all.length) result[unit] = all;
    }
    return result;
}

export function GoldMarketStatus({ snapshot }: { snapshot: GoldDiscovery }) {
    const message = snapshot.status === 'open' ? 'Open at Deriv' : snapshot.status === 'closed'
        ? 'Closed or suspended at Deriv' : snapshot.status === 'error' ? 'Deriv has not confirmed availability' : 'Checking Deriv availability';
    return (
        <div className='dtl__config-field' aria-label='Gold market' data-gold-symbol={GOLD_SYMBOL}>
            <strong>Gold/USD ({GOLD_SYMBOL})</strong>
            <span role='status'>{message}</span>
            {snapshot.hours && <small>Typical broker hours: {snapshot.hours}. Holidays and early closes can differ.</small>}
        </div>
    );
}
