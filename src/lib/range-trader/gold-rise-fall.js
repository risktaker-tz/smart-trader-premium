// Isolated policy for Deriv's strict Gold/USD Rise/Fall options.
const GOLD_RISE_FALL = 'rise_fall_gold';
const GOLD_SYMBOL = 'frxXAUUSD';
const GOLD_MIN_SECONDS = 300;
const GOLD_MAX_SECONDS = 31_536_000;
const GOLD_MIN_SETTING = 'premium_gold_min_autonomous_seconds';
const GOLD_UNITS = Object.freeze({ s: 1, m: 60, h: 3600, d: 86400 });
const GOLD_TYPES = ['CALL', 'PUT'];
const GOLD_PUBLIC_SOCKET = 'wss://api.derivws.com/trading/v1/options/ws/public';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const goldSeconds = (value, unit) => {
    if (!Object.prototype.hasOwnProperty.call(GOLD_UNITS, unit) || !Number.isSafeInteger(value) || value <= 0) return null;
    const seconds = value * GOLD_UNITS[unit];
    return Number.isSafeInteger(seconds) && seconds <= GOLD_MAX_SECONDS ? seconds : null;
};

const parseGoldMinimum = value => {
    const raw = String(value ?? '').trim();
    if (!/^\d{1,8}$/.test(raw)) return null;
    const parsed = Number(raw);
    return parsed >= GOLD_MIN_SECONDS && parsed <= GOLD_MAX_SECONDS ? parsed : null;
};

const goldMinimum = value => parseGoldMinimum(value) ?? GOLD_MIN_SECONDS;
const goldDirection = prediction => prediction === 'rise' ? 'CALL' : prediction === 'fall' ? 'PUT' : null;

const goldMarket = response => {
    if (!Array.isArray(response?.active_symbols)) return null;
    const reports = response.active_symbols.filter(row => row?.underlying_symbol === GOLD_SYMBOL || row?.symbol === GOLD_SYMBOL);
    if (reports.length !== 1) return null;
    return reports[0];
};

const goldMarketIsOpen = response => {
    const market = goldMarket(response);
    return Boolean(market && [1, true].includes(market.exchange_is_open) &&
        [0, false].includes(market.is_trading_suspended));
};

const catalogSeconds = duration => {
    const match = /^(\d+)([smhd])$/.exec(String(duration ?? ''));
    return match ? goldSeconds(Number(match[1]), match[2]) : null;
};

const goldCatalog = response => {
    const available = response?.contracts_for?.available;
    if (!Array.isArray(available)) return [];
    return available.flatMap(row => {
        if (!GOLD_TYPES.includes(row?.contract_type) || row.contract_category !== 'callput' ||
            (row.underlying_symbol ?? row.symbol) !== GOLD_SYMBOL) return [];
        const min = catalogSeconds(row.min_contract_duration);
        const max = catalogSeconds(row.max_contract_duration);
        if (!min || !max || max < min || max < GOLD_MIN_SECONDS) return [];
        // One-day boundary quotes belong to the broker's advertised regime;
        // never infer a daily option merely from an intraday maximum.
        const regime = row.expiry_type === 'daily' || (row.expiry_type == null && /d$/.test(row.min_contract_duration))
            ? 'daily' : row.expiry_type == null || row.expiry_type === 'intraday' ? 'intraday' : null;
        return regime ? [{ contractType: row.contract_type, min: Math.max(min, GOLD_MIN_SECONDS), max, regime }] : [];
    });
};

const goldDurationSupported = (catalog, contractType, value, unit, minimum = GOLD_MIN_SECONDS) => {
    const seconds = goldSeconds(value, unit);
    return seconds !== null && seconds >= minimum && catalog.some(row => row.contractType === contractType &&
        (unit === 'd') === (row.regime === 'daily') && seconds >= row.min && seconds <= row.max);
};

const goldTradingHours = response => response?.trading_times?.markets
    ?.flatMap(market => market?.submarkets ?? [])
    .flatMap(sub => sub?.symbols ?? [])
    .find(s => s?.underlying_symbol === GOLD_SYMBOL || s?.symbol === GOLD_SYMBOL) ?? null;

const timeOfDay = str => {
    const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(str ?? ''));
    if (!m || +m[1] > 23 || +m[2] > 59 || +(m[3] ?? 0) > 59) return null;
    return ((+m[1] * 60 + +m[2]) * 60 + +(m[3] ?? 0)) * 1000;
};

// Schedule is only a hint to space rechecks efficiently. Every entry still
// needs a fresh open confirmation and a fresh exact contract proposal.
const nextGoldRecheck = (hours, now = Date.now()) => {
    const fallback = now + 15 * 60_000;
    const opens = hours?.times?.open;
    const closes = hours?.times?.close;
    if (!Array.isArray(opens) || !Array.isArray(closes) || !Array.isArray(hours?.trading_days) ||
        opens.length !== closes.length || !opens.length) return fallback;
    const today = new Date(now);
    const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    for (let step = 0; step < 8; step++) {
        const base = midnight + step * 86_400_000;
        const date = new Date(base);
        const day = DAYS[date.getUTCDay()];
        if (!hours.trading_days.some(value => String(value).startsWith(day))) continue;
        const dateLabel = date.toISOString().slice(0, 10);
        const events = (Array.isArray(hours.events) ? hours.events : []).filter(event => String(event.dates ?? '')
            .split(',').map(value => value.trim()).some(value => value === dateLabel || value.startsWith(day)));
        const earlyCloses = events.map(event => /closes early \(at (\d{2}:\d{2}(?::\d{2})?)\)/i.exec(event.descrip ?? ''));
        if (earlyCloses.some(e => e === null)) continue; // holiday/unknown interruption, never assume open
        const earlyLimit = Math.min(...earlyCloses.map(e => timeOfDay(e[1]) ?? Infinity), Infinity);
        for (let index = 0; index < opens.length; index++) {
            const open = timeOfDay(opens[index]);
            const close = timeOfDay(closes[index]);
            if (open === null || close === null || close < open || earlyLimit <= open) continue;
            const from = base + open;
            const until = base + Math.min(close, earlyLimit);
            if (from <= now && now < until) return fallback;
            if (from > now) return Math.max(now + 30_000, from + 5_000);
        }
    }
    return fallback;
};

module.exports = {
    GOLD_RISE_FALL, GOLD_SYMBOL, GOLD_MIN_SECONDS, GOLD_MAX_SECONDS, GOLD_MIN_SETTING, GOLD_UNITS, GOLD_PUBLIC_SOCKET,
    goldSeconds, parseGoldMinimum, goldMinimum, goldDirection, goldMarket, goldMarketIsOpen, goldCatalog,
    goldDurationSupported, goldTradingHours, nextGoldRecheck,
};
