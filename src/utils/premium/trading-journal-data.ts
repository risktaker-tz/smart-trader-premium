export type JournalMode = 'real' | 'demo';
export type JournalTrade = {
    id: string; account: string; mode: JournalMode; contractId: string;
    contractType: string; symbol: string; currency: string;
    purchasedAt: string; settledAt: string | null; session: string | null;
    stake: number | null; profit: number | null; entry: string | null; exit: string | null;
    duration: string | null; recovery: number | null; action: string | null;
    source: 'Server' | 'Browser'; workspace?: string | null;
};

const families: [string, string[]][] = [
    ['Rise / Fall', ['CALL','PUT','CALLE','PUTE','HIGHER','LOWER','RISE_FALL']],
    ['Over / Under', ['DIGITOVER','DIGITUNDER','OVER_UNDER']],
    ['Even / Odd', ['DIGITEVEN','DIGITODD','EVEN_ODD']],
    ['Matches / Differs', ['DIGITMATCH','DIGITDIFF','MATCHES_DIFFERS']],
    ['Touch / No Touch', ['ONETOUCH','NOTOUCH','TOUCH_NO_TOUCH']],
    ['Only Ups / Only Downs', ['RUNHIGH','RUNLOW','ONLY_UP','ONLY_DOWN']],
    ['High / Low Tick', ['TICKHIGH','TICKLOW']],
    ['Accumulators', ['ACCU']],
    ['Multipliers', ['MULTUP','MULTDOWN']],
    ['Vanilla Options', ['VANILLALONGCALL','VANILLALONGPUT','VANILLASHORTCALL','VANILLASHORTPUT']],
    ['Turbo Options', ['TURBOSLONG','TURBOSSHORT']],
    ['Ends Between / Stays Between', ['EXPIRYRANGE','RANGE']],
    ['Ends Out / Goes Out', ['EXPIRYMISS','UPORDOWN']],
    ['Asian Options', ['ASIANU','ASIAND']],
    ['Reset Call / Put', ['RESETCALL','RESETPUT']],
];
const familyMap = new Map(families.flatMap(([name, values]) => values.map(value => [value, name] as const)));
export const contractFamily = (code: string) => familyMap.get(code.toUpperCase()) ?? code.replace(/_/g, ' ');
export type JournalDayDeletion = {
    from: string; until: string; mode: JournalMode; account: string; family: string;
};
export const journalFamily = (t: JournalTrade) =>
    /^(BOOM|CRASH)/i.test(t.symbol) && contractFamily(t.contractType) === 'Rise / Fall' ? 'Rise / Fall Boom & Crash'
        : t.symbol === 'frxXAUUSD' && contractFamily(t.contractType) === 'Rise / Fall' ? 'Rise / Fall Gold' : contractFamily(t.contractType);
export const dayBounds = (day: string) => {
    const [year, month, date] = day.split('-').map(Number);
    return { from: new Date(year, month - 1, date).toISOString(), until: new Date(year, month - 1, date + 1).toISOString() };
};
export function occurrenceVisible(t: JournalTrade, stamp: string, deleted: JournalDayDeletion[]) {
    const at = Date.parse(stamp);
    return !deleted.some(rule => t.mode === rule.mode &&
        (!rule.account || t.account.toUpperCase() === rule.account) &&
        (!rule.family || journalFamily(t) === rule.family) &&
        at >= Date.parse(rule.from) && at < Date.parse(rule.until));
}

export const tradeKey = (t: JournalTrade) => `${t.account}:${t.contractId || t.id}`;
export const finite = (value: unknown) =>
    (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value)) ? Number(value) : null;
export const dateKey = (value: string) => {
    const d = new Date(value);
    if (!Number.isFinite(d.valueOf())) return '';
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};

export function mergeJournalTrades(server: JournalTrade[], browser: JournalTrade[]): JournalTrade[] {
    const records = new Map(browser.map(trade => [tradeKey(trade), trade]));
    for (const t of server) {
        const self = records.get(tradeKey(t));
        if (self?.source === 'Server') continue; // keep the most recent authoritative row
        records.set(tradeKey(t), self?.mode === t.mode ? {
            ...t, entry: t.entry ?? self.entry, exit: t.exit ?? self.exit,
            recovery: t.recovery ?? self.recovery,
        } : t);
    }
    return [...records.values()].sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt) || tradeKey(a).localeCompare(tradeKey(b)));
}

export function daysWithActivity(trades: JournalTrade[], deleted: JournalDayDeletion[] = []) {
    const groups = new Map<string, JournalTrade[]>();
    for (const t of trades) {
        const days = new Set([t.purchasedAt, t.settledAt].flatMap(stamp =>
            stamp && occurrenceVisible(t, stamp, deleted) ? [dateKey(stamp)] : []));
        for (const day of days) {
            if (!day) continue;
            const list = groups.get(day);
            if (list) list.push(t);
            else groups.set(day, [t]);
        }
    }
    return [...groups].sort(([a], [b]) => b.localeCompare(a));
}

export function journalTotals(trades: JournalTrade[], day?: string, deleted: JournalDayDeletion[] = []) {
    const result = { settled: 0, wins: 0, losses: 0, flat: 0, currencies: new Map<string, number>() };
    for (const t of trades) {
        if (!t.settledAt || (day && dateKey(t.settledAt) !== day) || !occurrenceVisible(t, t.settledAt, deleted)) continue;
        result.settled++;
        const profit = finite(t.profit);
        if (profit == null) continue;
        if (profit > 0) result.wins++;
        else if (profit < 0) result.losses++;
        else result.flat++;
        if (t.currency) result.currencies.set(t.currency, (result.currencies.get(t.currency) ?? 0) + profit);
    }
    return result;
}
