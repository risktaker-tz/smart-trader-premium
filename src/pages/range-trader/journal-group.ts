/**
 * §6 — readable Journal: collapse consecutive identical notices (same kind,
 * market and reason) into one grouped row with a count and time range. The
 * complete diagnostic stream stays intact — grouping is display-only and
 * never merges different reasons, markets or settlement outcomes.
 */
export interface JournalEntryLike {
    id: string;
    kind: string;
    at_utc: string;
    symbol: string | null;
    profit: number | null;
    detail: Record<string, unknown> | null;
}

export interface GroupedJournalEntry {
    kind: string;
    symbol: string | null;
    reason: string | null;
    count: number;
    first_at_utc: string;
    last_at_utc: string;
    entries: JournalEntryLike[];
}

const entryReason = (entry: JournalEntryLike): string =>
    typeof entry.detail?.reason === 'string' ? entry.detail.reason
        : typeof entry.detail?.error === 'string' ? entry.detail.error
        : '';

export const groupJournalEntries = (entries: JournalEntryLike[]): GroupedJournalEntry[] => {
    const groups: GroupedJournalEntry[] = [];
    for (const entry of entries) {
        const reason = entryReason(entry);
        const last = groups[groups.length - 1];
        if (last && last.kind === entry.kind && last.symbol === entry.symbol && last.reason === reason) {
            last.count += 1;
            last.first_at_utc = entry.at_utc; // entries arrive newest-first
            last.entries.push(entry);
        } else {
            groups.push({
                kind: entry.kind,
                symbol: entry.symbol,
                reason: reason || null,
                count: 1,
                first_at_utc: entry.at_utc,
                last_at_utc: entry.at_utc,
                entries: [entry],
            });
        }
    }
    return groups;
};
