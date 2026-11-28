import { useCallback, useEffect, useState } from 'react';
import classNames from 'classnames';
import Button from '@/components/shared_ui/button';
import Text from '@/components/shared_ui/text';
import {
    type CopyTradingJournalAggregate,
    type CopyTradingJournalEntry,
} from '@/services/copy-trading-service';
import { Localize, localize } from '@deriv-com/translations';

// ───────────── Shared journal helpers (trader + copier views) ─────────────

export const JOURNAL_PAGE_SIZE = 15;

/** Stable short identifier matching the Copy accounts list. */
export const stableAccountTag = (id: string) =>
    `CA-${String(id || '')
        .replace(/-/g, '')
        .slice(0, 6)
        .toUpperCase()}`;

export const formatAmount = (value: number | null | undefined) =>
    Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });

/** Signed, per-currency P/L chips: "+15.50 USD · −2.00 EUR". */
export const formatProfitChips = (profitByCurrency: Record<string, number>) => {
    const currencies = Object.keys(profitByCurrency).filter(
        currency => Math.abs(profitByCurrency[currency]) > 0.0000001
    );
    if (!currencies.length) return '';
    return currencies
        .sort()
        .map(
            currency =>
                `${profitByCurrency[currency] >= 0 ? '+' : '−'}${formatAmount(Math.abs(profitByCurrency[currency]))} ${currency}`
        )
        .join(' · ');
};

export const winRateLabel = (won: number, lost: number) => {
    const settled = won + lost;
    if (!settled) return '—';
    return `${((won / settled) * 100).toFixed(1)}%`;
};

export const entryTimeLabel = (createdAt: string) => {
    const moment = new Date(createdAt);
    if (!Number.isFinite(moment.getTime())) return '';
    return moment.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
};

/** Deriv-style spot tick price — up to 5 decimals, trailing zeros trimmed.
 * Null/undefined stay empty (they must never render as zero). */
export const formatSpot = (value: number | null | undefined) => {
    if (value === null || value === undefined) return '';
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return '';
    return numeric.toLocaleString(undefined, { maximumFractionDigits: 5 });
};

/** The per-trade tick line: "Entry 5.043 → Exit 6.12" (entry only while the
 * trade is still open). Lets any copied trade be compared tick-for-tick
 * against the signal provider's own trade. */
export const spotLine = (entry: CopyTradingJournalEntry) => {
    const entrySpot = formatSpot(entry.entry_spot);
    const exitSpot = formatSpot(entry.exit_spot);
    if (!entrySpot && !exitSpot) return '';
    if (!exitSpot) return `Entry ${entrySpot}`;
    return `Entry ${entrySpot} → Exit ${exitSpot}`;
};

export const outcomeLabel = (entry: CopyTradingJournalEntry) => {
    if (entry.status === 'failed') return localize('Copy failed');
    if (entry.outcome === 'won') return localize('Won');
    if (entry.outcome === 'lost') return localize('Lost');
    return localize('Open');
};

export const outcomeTone = (entry: CopyTradingJournalEntry) => {
    if (entry.status === 'failed') return 'failed';
    if (entry.outcome === 'won') return 'success';
    if (entry.outcome === 'lost') return 'failed';
    return 'neutral';
};

export interface JournalCounters {
    copied: number;
    failed: number;
    won: number;
    lost: number;
    profitByCurrency: Record<string, number>;
}

/** Sum an aggregate list into counters + per-currency P/L. */
export const aggregateStats = (rows: CopyTradingJournalAggregate[]): JournalCounters => {
    const counters: JournalCounters = { copied: 0, failed: 0, won: 0, lost: 0, profitByCurrency: {} };
    (rows || []).forEach(row => {
        counters.copied += Number(row.copied) || 0;
        counters.failed += Number(row.failed) || 0;
        counters.won += Number(row.won) || 0;
        counters.lost += Number(row.lost) || 0;
        const currency = String(row.currency || '').toUpperCase();
        if (currency)
            counters.profitByCurrency[currency] =
                (counters.profitByCurrency[currency] || 0) + (Number(row.profit) || 0);
    });
    return counters;
};

export const mergeCounters = (target: JournalCounters, source: JournalCounters): JournalCounters => {
    target.copied += source.copied;
    target.failed += source.failed;
    target.won += source.won;
    target.lost += source.lost;
    Object.entries(source.profitByCurrency).forEach(([currency, profit]) => {
        target.profitByCurrency[currency] = (target.profitByCurrency[currency] || 0) + profit;
    });
    return target;
};

// ───────────── CSV export (client-built from a bounded server read) ─────────────

const CSV_COLUMNS: Array<{ header: string; value: (entry: CopyTradingJournalEntry) => string | number }> = [
    { header: 'copied_at', value: entry => entry.created_at },
    { header: 'copy_account', value: entry => entry.copier_loginid },
    { header: 'account_type', value: entry => entry.copier_account_type },
    { header: 'account_currency', value: entry => entry.copier_currency },
    { header: 'contract_type', value: entry => entry.contract_type },
    { header: 'symbol', value: entry => entry.symbol },
    { header: 'status', value: entry => entry.status },
    { header: 'outcome', value: entry => entry.outcome },
    { header: 'stake', value: entry => entry.stake ?? '' },
    { header: 'buy_price', value: entry => entry.buy_price ?? '' },
    { header: 'profit', value: entry => entry.profit ?? '' },
    { header: 'payout', value: entry => entry.payout ?? '' },
    { header: 'entry_spot', value: entry => entry.entry_spot ?? '' },
    { header: 'exit_spot', value: entry => entry.exit_spot ?? '' },
    { header: 'settled_at', value: entry => entry.settled_at ?? '' },
    { header: 'contract_id', value: entry => entry.contract_id },
    { header: 'transaction_id', value: entry => entry.transaction_id },
    { header: 'source_transaction_id', value: entry => entry.source_transaction_id },
    { header: 'error_code', value: entry => entry.error_code },
    { header: 'error_message', value: entry => entry.error_message },
];

const csvEscape = (value: string | number) => {
    const text = String(value ?? '');
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const buildJournalCsv = (entries: CopyTradingJournalEntry[]) => {
    const header = CSV_COLUMNS.map(column => column.header).join(',');
    const rows = entries.map(entry => CSV_COLUMNS.map(column => csvEscape(column.value(entry))).join(','));
    return [`\uFEFF${header}`, ...rows].join('\r\n');
};

const downloadTimestamp = () => new Date().toISOString().slice(0, 10);

/** Run one bounded server read and turn it into a local CSV download. The
 * server hard-caps the row count and rate-limits downloads; nothing is
 * stored or streamed server-side. */
export const downloadJournalCsv = async (
    fetchEntries: () => Promise<CopyTradingJournalEntry[]>,
    fileName: string
): Promise<boolean> => {
    const exportEntries = await fetchEntries();
    if (!exportEntries.length) {
        throw new Error(localize('There are no journal records to download for this view yet.'));
    }
    const blob = new Blob([buildJournalCsv(exportEntries)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return true;
};

export const journalFileName = (prefix: string) => `${prefix}-${downloadTimestamp()}.csv`;

// ───────────── Paginated journal records list ─────────────

type JournalEntriesListProps = {
    /** One page fetcher: (limit, offset) => entries. Called lazily on mount
     * and again only on explicit "Load more" — never polled. */
    fetchPage: (limit: number, offset: number) => Promise<CopyTradingJournalEntry[]>;
    /** Per-record deletion. When provided, every record row carries a
     * delete control (confirm-gated, history only, one record at a time). */
    onDeleteRecord?: (entry: CopyTradingJournalEntry) => Promise<void>;
    /** Bump to re-fetch the first page in place (settlement refreshes). */
    reloadSignal?: number;
    emptyMessage?: React.ReactNode;
};

/** Self-contained paginated record list — mounts fetch its first page only
 * when actually rendered (i.e. when their card is unfolded). */
export const JournalEntriesList = ({
    fetchPage,
    onDeleteRecord,
    reloadSignal,
    emptyMessage,
}: JournalEntriesListProps) => {
    const [entries, setEntries] = useState<CopyTradingJournalEntry[]>([]);
    const [offset, setOffset] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [isLoadingMore, setIsLoadingMore] = useState(false);
    const [isDeletingId, setIsDeletingId] = useState('');
    const [error, setError] = useState('');

    const load = useCallback(
        async (nextOffset: number, append: boolean) => {
            if (append) setIsLoadingMore(true);
            try {
                const nextEntries = await fetchPage(JOURNAL_PAGE_SIZE, nextOffset);
                setEntries(previous => (append ? [...previous, ...nextEntries] : nextEntries));
                setOffset(nextOffset + nextEntries.length);
                setHasMore(nextEntries.length === JOURNAL_PAGE_SIZE);
            } catch (reason) {
                setError(reason instanceof Error ? reason.message : localize('The activity journal could not be loaded.'));
            } finally {
                setIsLoading(false);
                setIsLoadingMore(false);
            }
        },
        [fetchPage]
    );

    // First page — once per mount and whenever the page fetcher changes
    // (a scope change produces a new fetcher). Folded cards never mount
    // their body, so a folded card issues zero requests.
    useEffect(() => {
        void load(0, false);
    }, [load]);

    // Settlement refresh: when the parent reports newly settled outcomes the
    // records on this page re-read in place, so Won/Lost replaces Open
    // within seconds instead of on the next card fold/unfold.
    useEffect(() => {
        if (reloadSignal === undefined || reloadSignal === 0) return;
        void load(0, false);
    }, [reloadSignal]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleDeleteRecord = async (entry: CopyTradingJournalEntry) => {
        if (!onDeleteRecord || isDeletingId) return;
        if (
            !window.confirm(
                localize(
                    'Delete this journal record permanently? Only this activity record is removed — nothing else changes.'
                )
            )
        )
            return;
        setIsDeletingId(entry.id);
        setError('');
        try {
            await onDeleteRecord(entry);
            // Re-read the first page in place; the deleted row simply
            // disappears without unmounting the list.
            await load(0, false);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The journal record could not be deleted.'));
        } finally {
            setIsDeletingId('');
        }
    };

    if (error) {
        return (
            <Text as='p' size='xs' className='copy-trading__error'>
                {error}
            </Text>
        );
    }
    if (isLoading) {
        return (
            <Text as='p' size='xs' className='copy-trading__muted'>
                <Localize i18n_default_text='Loading journal records…' />
            </Text>
        );
    }
    if (!entries.length) {
        return (
            <Text as='p' size='xs' className='copy-trading__muted'>
                {emptyMessage || <Localize i18n_default_text='No journal records for this view yet.' />}
            </Text>
        );
    }
    return (
        <div className='copy-trading__journal-records'>
            {entries.map(entry => {
                const profit =
                    entry.status === 'copied' && entry.profit !== null
                        ? `${Number(entry.profit) >= 0 ? '+' : '−'}${formatAmount(Math.abs(Number(entry.profit)))} ${entry.copier_currency}`
                        : '';
                const spots = spotLine(entry);
                return (
                    <div className='copy-trading__relationship' key={entry.id}>
                        <div>
                            <Text as='strong' size='xs'>
                                {`${entry.contract_type} · ${entry.symbol}`.replace(/^(\s*·\s*)+/, '')}
                            </Text>
                            <Text as='p' size='xs' className='copy-trading__muted'>
                                {entryTimeLabel(entry.created_at)}
                                {` · ${entry.copier_account_type.toUpperCase()} · ${entry.copier_loginid}`}
                                {entry.stake ? ` · ${formatAmount(entry.stake)} ${entry.copier_currency}` : ''}
                                {entry.contract_id ? ` · #${entry.contract_id}` : ''}
                                {spots ? ` · ${spots}` : ''}
                                {entry.status === 'failed' && entry.error_code ? ` · ${entry.error_code}` : ''}
                            </Text>
                        </div>
                        <div className='copy-trading__relationship-actions'>
                            {profit && <Text as='span' size='xs'>{profit}</Text>}
                            <span
                                className={classNames('copy-trading__status-badge', {
                                    'copy-trading__status-badge--active': outcomeTone(entry) === 'success',
                                    'copy-trading__status-badge--failed': outcomeTone(entry) === 'failed',
                                    'copy-trading__status-badge--neutral': outcomeTone(entry) === 'neutral',
                                })}
                            >
                                {outcomeLabel(entry)}
                            </span>
                            {onDeleteRecord && (
                                <button
                                    className='copy-trading__record-delete'
                                    onClick={() => void handleDeleteRecord(entry)}
                                    disabled={isDeletingId === entry.id}
                                    aria-label={localize('Delete this journal record')}
                                    title={localize('Delete this journal record')}
                                >
                                    {isDeletingId === entry.id ? '…' : '✕'}
                                </button>
                            )}
                        </div>
                    </div>
                );
            })}
            {hasMore && (
                <div className='copy-trading__journal-more'>
                    <Button
                        text={localize('Load more')}
                        onClick={() => void load(offset, true)}
                        is_loading={isLoadingMore}
                        is_disabled={isLoadingMore}
                        secondary
                    />
                </div>
            )}
        </div>
    );
};
