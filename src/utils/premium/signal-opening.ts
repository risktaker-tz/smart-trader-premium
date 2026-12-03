import { boundaryAfterMs } from '@/lib/range-trader/clock';
import { readPublicSignalData } from './signal-catalog';

type TradingSymbol = {
    symbol?: string;
    underlying_symbol?: string;
    trading_days?: string[];
    times?: { open?: string[]; close?: string[] };
};
type Submarket = { symbols?: TradingSymbol[] };
type Market = { submarkets?: Submarket[] };
const DAY = 86_400_000;
const cache = new Map<string, { expires: number; result: Promise<TradingSymbol[]> }>();

const hoursForDay = (date: string) => {
    const hit = cache.get(date);
    if (hit && hit.expires > Date.now()) return hit.result;
    if (cache.size >= 32) cache.delete(cache.keys().next().value!);
    const result = readPublicSignalData({ trading_times: date }, response => {
        if (!Array.isArray(response.trading_times?.markets)) throw new Error('Deriv trading hours are unavailable.');
        return (response.trading_times.markets as Market[]).flatMap(market =>
            (market.submarkets ?? []).flatMap(submarket => submarket.symbols ?? []));
    }).catch(error => { cache.delete(date); throw error; });
    cache.set(date, { expires: Date.now() + 300_000, result });
    return result;
};

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const milliseconds = (time: string) => {
    const parts = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time);
    return parts ? (+parts[1] * 3600 + +parts[2] * 60 + +(parts[3] ?? 0)) * 1000 : NaN;
};

export const nextOpenSignalBoundary = async (symbol: string, seconds: number, now: number) => {
    let next = boundaryAfterMs(now, seconds);
    for (let dayCount = 0; dayCount < 8; dayCount++) {
        const day = Math.floor(next / DAY) * DAY;
        const market = (await hoursForDay(new Date(day).toISOString().slice(0, 10)))
            .find(row => (row.underlying_symbol || row.symbol) === symbol);
        if (market && (!market.trading_days?.length ||
            market.trading_days.some(name => name.slice(0, 3).toLowerCase() === DAY_NAMES[new Date(day).getUTCDay()].toLowerCase()))) {
            for (const [i, time] of (market.times?.open ?? []).entries()) {
                const from = milliseconds(time);
                const to = milliseconds(market.times?.close?.[i] ?? '');
                if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
                const candidate = Math.max(next, boundaryAfterMs(day + from - 1, seconds));
                const end = day + to + (to <= from ? DAY : to === DAY - 1000 ? 1000 : 0);
                if (candidate < end && candidate < day + DAY) return candidate;
            }
        }
        next = boundaryAfterMs(day + DAY - 1, seconds);
    }
    throw new Error('No upcoming candle opening could be verified for this market.');
};
