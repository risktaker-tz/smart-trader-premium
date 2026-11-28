import { useCallback, useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import Button from '@/components/shared_ui/button';
import Text from '@/components/shared_ui/text';
import {
    type CopierJournalSummaryResponse,
    type CopyTradingJournalAggregate,
    type CopyTradingSubscription,
    deleteCopierJournal,
    deleteCopierJournalRecords,
    exportCopierJournal,
    getCopierJournalSummary,
    listCopierJournalEntries,
} from '@/services/copy-trading-service';
import { Localize, localize } from '@deriv-com/translations';
import CopyTradingCollapsibleCard from './copy-trading-collapsible-card';
import {
    aggregateStats,
    downloadJournalCsv,
    formatProfitChips,
    JournalEntriesList,
    journalFileName,
    mergeCounters,
    winRateLabel,
} from './journal-shared';

const JOURNAL_RESYNC_DELAY_MS = 8000;

interface CopierJournalProps {
    /** The traders this account copies — used only to map profile ids to
     * the copier's own editable labels. */
    copying: CopyTradingSubscription[];
}

interface TraderStats {
    copied: number;
    failed: number;
    won: number;
    lost: number;
    profitByCurrency: Record<string, number>;
}

const isViewVisible = () => {
    try {
        return document.visibilityState !== 'hidden';
    } catch {
        return true;
    }
};

/** One copied trader's card — its own paginated records with per-record
 * deletion, download, and clear, all loaded lazily while unfolded. */
const TraderJournalCard = ({
    traderProfileId,
    name,
    stats,
    onDeleteRecord,
    onClear,
    onDownload,
    reloadSignal,
    isBusy,
}: {
    traderProfileId: string;
    name: string;
    stats: TraderStats;
    onDeleteRecord: (id: string) => Promise<void>;
    onClear: (traderProfileId: string) => void;
    onDownload: (traderProfileId: string) => void;
    reloadSignal: number;
    isBusy: boolean;
}) => {
    const profitChips = formatProfitChips(stats.profitByCurrency);
    const profitTotal = Object.values(stats.profitByCurrency).reduce((sum, value) => sum + value, 0);
    const fetchPage = useCallback(
        (limit: number, offset: number) =>
            listCopierJournalEntries(limit, offset, { traderProfileId }).then(
                pageResponse => pageResponse.entries || []
            ),
        [traderProfileId]
    );
    const handleDelete = useCallback(
        (entry: { id: string }) => onDeleteRecord(entry.id),
        [onDeleteRecord]
    );
    return (
        <CopyTradingCollapsibleCard
            title={<Localize i18n_default_text='Trades from {{name}}' values={{ name }} />}
            ariaLabel={`Journal for trades from ${name}`}
            persistenceKey={`copier-journal:trader:${traderProfileId}`}
            headerSummary={
                <>
                    <span className='copy-trading__fold-chip'>
                        <Localize
                            i18n_default_text='{{copied}} copied · {{won}}W · {{lost}}L · {{rate}}'
                            values={{
                                copied: stats.copied,
                                won: stats.won,
                                lost: stats.lost,
                                rate: winRateLabel(stats.won, stats.lost),
                            }}
                        />
                    </span>
                    {profitChips && (
                        <span
                            className={classNames('copy-trading__fold-chip', {
                                'copy-trading__fold-chip--positive': profitTotal >= 0,
                                'copy-trading__fold-chip--negative': profitTotal < 0,
                            })}
                        >
                            {profitChips}
                        </span>
                    )}
                </>
            }
        >
            <JournalEntriesList
                fetchPage={fetchPage}
                onDeleteRecord={handleDelete}
                reloadSignal={reloadSignal}
            />
            <div className='copy-trading__account-journal-actions'>
                <Button
                    text={localize('Download CSV')}
                    onClick={() => onDownload(traderProfileId)}
                    is_disabled={isBusy}
                    secondary
                />
                <Button
                    text={localize("Clear this trader's records")}
                    onClick={() => onClear(traderProfileId)}
                    is_disabled={isBusy}
                    secondary
                />
            </div>
        </CopyTradingCollapsibleCard>
    );
};

/**
 * The COPIER's own activity journal — what actually happened on this
 * account for every trade copied from every trader, one card per activity
 * control, all cards folded by default. Fully manageable end to end: the
 * copier can delete individual records, clear one copied trader's records,
 * or clear everything collected on this account (history only — never
 * connections, tokens, or authorization). Identity comes from their
 * signed-in token, so no other copier's rows are ever reachable.
 */
const CopierJournal = ({ copying }: CopierJournalProps) => {
    const [response, setResponse] = useState<CopierJournalSummaryResponse | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [isBusy, setIsBusy] = useState(false);
    const [error, setError] = useState('');
    const [schemaPending, setSchemaPending] = useState(false);
    const [reloadSignal, setReloadSignal] = useState(0);

    const traderNameById = useMemo(() => {
        const map = new Map<string, string>();
        (copying || []).forEach(subscription => {
            if (subscription.trader_profile_id)
                map.set(subscription.trader_profile_id, subscription.trader_name || subscription.trader_code || '');
        });
        return map;
    }, [copying]);

    const loadSummary = useCallback(async (): Promise<CopierJournalSummaryResponse | null> => {
        try {
            const summaryResponse = await getCopierJournalSummary();
            setResponse(summaryResponse);
            setSchemaPending(summaryResponse.unavailable === true);
            if ((Number(summaryResponse.settled) || 0) > 0) setReloadSignal(signal => signal + 1);
            return summaryResponse;
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The activity journal could not be loaded.'));
            return null;
        }
    }, []);

    useEffect(() => {
        setError('');
        setSchemaPending(false);
        setIsLoading(true);
        void (async () => {
            await loadSummary();
            setIsLoading(false);
        })();
    }, [loadSummary]);

    // Live settlement follow-up: while any copied trade is still open on
    // this account, the summary re-syncs on a fixed cadence (visible view
    // only; the server cooldown-gates every pass). Stops when nothing is
    // pending.
    const pending = Number(response?.pending) || 0;
    useEffect(() => {
        if (schemaPending || pending <= 0) return undefined;
        const timer = setInterval(() => {
            if (!isViewVisible()) return;
            void loadSummary();
        }, JOURNAL_RESYNC_DELAY_MS);
        return () => clearInterval(timer);
    }, [loadSummary, pending, schemaPending]);

    const summary = response?.summary;
    const overallStats = useMemo(() => aggregateStats(summary?.overall || []), [summary]);
    const overallProfitLabel = formatProfitChips(overallStats.profitByCurrency);
    const overallProfitTotal = Object.values(overallStats.profitByCurrency).reduce((sum, value) => sum + value, 0);

    const traderRows = useMemo(() => {
        const map = new Map<
            string,
            { copied: number; failed: number; won: number; lost: number; profitByCurrency: Record<string, number> }
        >();
        (summary?.by_trader || []).forEach(row => {
            const key = String(row.trader_profile_id || '—');
            const existing =
                map.get(key) ||
                { copied: 0, failed: 0, won: 0, lost: 0, profitByCurrency: {} as Record<string, number> };
            mergeCounters(existing, aggregateStats([row as CopyTradingJournalAggregate]));
            map.set(key, existing);
        });
        return [...map.entries()];
    }, [summary]);

    const contractTypeRows = useMemo(() => {
        const map = new Map<
            string,
            { copied: number; failed: number; won: number; lost: number; profitByCurrency: Record<string, number> }
        >();
        (summary?.by_contract_type || []).forEach(row => {
            const key = String(row.contract_type || '—');
            const existing =
                map.get(key) ||
                { copied: 0, failed: 0, won: 0, lost: 0, profitByCurrency: {} as Record<string, number> };
            mergeCounters(existing, aggregateStats([row as CopyTradingJournalAggregate]));
            map.set(key, existing);
        });
        return [...map.entries()].sort((a, b) => b[1].copied - a[1].copied);
    }, [summary]);

    const hasAnyData = overallStats.copied > 0 || overallStats.failed > 0 || traderRows.length > 0;

    const handleDownload = async (traderProfileId?: string) => {
        setIsBusy(true);
        setError('');
        try {
            await downloadJournalCsv(
                () =>
                    exportCopierJournal(90, {
                        ...(traderProfileId ? { traderProfileId } : {}),
                    }).then(exportResponse => exportResponse.entries || []),
                journalFileName(
                    traderProfileId ? `copy-trading-copier-journal-${traderProfileId.slice(0, 8)}` : 'copy-trading-copier-journal'
                )
            );
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The journal could not be exported.'));
        } finally {
            setIsBusy(false);
        }
    };

    const handleDeleteRecord = async (id: string) => {
        // Per-record deletion on the copier's OWN collected activity — the
        // record disappears from this view only; nothing else is touched.
        await deleteCopierJournalRecords([id]);
        await loadSummary();
    };

    const handleClearTrader = async (traderProfileId: string) => {
        if (!window.confirm(localize("Remove every journal record copied from this trader? Only this activity history is deleted — the copy connection and its authorization are not touched.")))
            return;
        setIsBusy(true);
        setError('');
        try {
            await deleteCopierJournal({ traderProfileId });
            await loadSummary();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The journal records could not be deleted.'));
        } finally {
            setIsBusy(false);
        }
    };

    const handleClearAll = async () => {
        if (!window.confirm(localize('Remove every journal record collected on this account? Only activity history is deleted — copy connections, tokens, and authorization are not touched.')))
            return;
        setIsBusy(true);
        setError('');
        try {
            await deleteCopierJournal();
            await loadSummary();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The journal records could not be deleted.'));
        } finally {
            setIsBusy(false);
        }
    };

    const recordsFetchPage = useCallback(
        (limit: number, offset: number) => listCopierJournalEntries(limit, offset).then(r => r.entries || []),
        []
    );

    return (
        <section className='copy-trading__section'>
            <Text as='h3' size='m' weight='bold' className='copy-trading__section-title'>
                <Localize i18n_default_text='Activity journal' />
            </Text>

            <Text as='p' size='xs' className='copy-trading__muted'>
                <Localize i18n_default_text="What actually happened on this account for every copied trade — one card per activity, folded until you open it. Traders you copy record this journal for their own copy accounts; your token never appears in it." />
            </Text>

            {schemaPending && !error && (
                <Text as='p' size='xs' className='copy-trading__muted'>
                    <Localize i18n_default_text='The activity journal is waiting for its database update (migration 027).' />
                </Text>
            )}

            {error && (
                <Text as='p' size='xs' className='copy-trading__error'>
                    {error}
                </Text>
            )}

            {isLoading ? (
                <div className='copy-trading__empty'>
                    <Text as='p' size='xs' className='copy-trading__empty-text'>
                        <Localize i18n_default_text='Loading the activity journal…' />
                    </Text>
                </div>
            ) : !hasAnyData ? (
                <div className='copy-trading__empty'>
                    <Text as='p' size='xs' className='copy-trading__empty-text'>
                        <Localize i18n_default_text='No copied trades recorded yet. Every trade copied to this account appears here with its outcome.' />
                    </Text>
                </div>
            ) : (
                <>
                    <CopyTradingCollapsibleCard
                        title={<Localize i18n_default_text='Overview' />}
                        ariaLabel='Copier journal overview'
                        persistenceKey='copier-journal:overview'
                        headerSummary={
                            <>
                                <span className='copy-trading__fold-chip'>
                                    {overallStats.copied} <Localize i18n_default_text='copied' />
                                </span>
                                <span className='copy-trading__fold-chip'>
                                    {overallStats.won}W · {overallStats.lost}L
                                </span>
                                <span
                                    className={classNames('copy-trading__fold-chip', {
                                        'copy-trading__fold-chip--positive': overallProfitTotal >= 0,
                                        'copy-trading__fold-chip--negative': overallProfitTotal < 0,
                                    })}
                                >
                                    {overallProfitLabel || '—'}
                                </span>
                            </>
                        }
                    >
                        <div className='copy-trading__journal-strip'>
                            <span className='copy-trading__journal-stat'>
                                <Text as='span' size='xs' className='copy-trading__muted'>
                                    <Localize i18n_default_text='Copied' />
                                </Text>
                                <Text as='strong' size='xs'>
                                    {overallStats.copied}
                                </Text>
                            </span>
                            <span className='copy-trading__journal-stat'>
                                <Text as='span' size='xs' className='copy-trading__muted'>
                                    <Localize i18n_default_text='Failed' />
                                </Text>
                                <Text as='strong' size='xs'>
                                    {overallStats.failed}
                                </Text>
                            </span>
                            <span className='copy-trading__journal-stat'>
                                <Text as='span' size='xs' className='copy-trading__muted'>
                                    <Localize i18n_default_text='Won' />
                                </Text>
                                <Text as='strong' size='xs'>
                                    {overallStats.won}
                                </Text>
                            </span>
                            <span className='copy-trading__journal-stat'>
                                <Text as='span' size='xs' className='copy-trading__muted'>
                                    <Localize i18n_default_text='Lost' />
                                </Text>
                                <Text as='strong' size='xs'>
                                    {overallStats.lost}
                                </Text>
                            </span>
                            <span className='copy-trading__journal-stat'>
                                <Text as='span' size='xs' className='copy-trading__muted'>
                                    <Localize i18n_default_text='Win rate' />
                                </Text>
                                <Text as='strong' size='xs'>
                                    {winRateLabel(overallStats.won, overallStats.lost)}
                                </Text>
                            </span>
                            <span className='copy-trading__journal-stat'>
                                <Text as='span' size='xs' className='copy-trading__muted'>
                                    <Localize i18n_default_text='Total P/L' />
                                </Text>
                                <Text
                                    as='strong'
                                    size='xs'
                                    className={
                                        overallProfitTotal >= 0
                                            ? 'copy-trading__journal-profit--positive'
                                            : 'copy-trading__journal-profit--negative'
                                    }
                                >
                                    {overallProfitLabel || '—'}
                                </Text>
                            </span>
                        </div>
                    </CopyTradingCollapsibleCard>

                    {traderRows.map(([traderProfileId, stats]) => (
                        <TraderJournalCard
                            key={traderProfileId}
                            traderProfileId={traderProfileId}
                            name={traderNameById.get(traderProfileId) || localize('Trader')}
                            stats={stats}
                            onDeleteRecord={handleDeleteRecord}
                            onClear={id => void handleClearTrader(id)}
                            onDownload={id => void handleDownload(id)}
                            reloadSignal={reloadSignal}
                            isBusy={isBusy}
                        />
                    ))}

                    {contractTypeRows.length > 0 && (
                        <CopyTradingCollapsibleCard
                            title={<Localize i18n_default_text='Performance by contract type' />}
                            ariaLabel='Performance by contract type'
                            persistenceKey='copier-journal:contract-types'
                            headerSummary={
                                <span className='copy-trading__fold-chip'>
                                    {contractTypeRows.length} <Localize i18n_default_text='contract types' />
                                </span>
                            }
                        >
                            <div className='copy-trading__relationship-list'>
                                {contractTypeRows.map(([contractType, stats]) => {
                                    const profitChips = formatProfitChips(stats.profitByCurrency);
                                    return (
                                        <div className='copy-trading__relationship' key={contractType}>
                                            <div>
                                                <Text as='strong' size='xs'>
                                                    {contractType}
                                                </Text>
                                                <Text as='p' size='xs' className='copy-trading__muted'>
                                                    <Localize
                                                        i18n_default_text='{{copied}} copied · {{failed}} failed'
                                                        values={{ copied: stats.copied, failed: stats.failed }}
                                                    />
                                                </Text>
                                            </div>
                                            <div className='copy-trading__relationship-actions'>
                                                <Text as='span' size='xs'>
                                                    <Localize
                                                        i18n_default_text='{{won}}W · {{lost}}L · {{rate}}'
                                                        values={{
                                                            won: stats.won,
                                                            lost: stats.lost,
                                                            rate: winRateLabel(stats.won, stats.lost),
                                                        }}
                                                    />
                                                </Text>
                                                {profitChips && <Text as='span' size='xs'>{profitChips}</Text>}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </CopyTradingCollapsibleCard>
                    )}

                    <CopyTradingCollapsibleCard
                        title={<Localize i18n_default_text='Journal records' />}
                        ariaLabel='Copier journal records'
                        persistenceKey='copier-journal:records'
                        headerSummary={
                            <span className='copy-trading__fold-chip'>
                                <Localize i18n_default_text='paginated · most recent first' />
                            </span>
                        }
                    >
                        <JournalEntriesList
                            fetchPage={recordsFetchPage}
                            onDeleteRecord={entry => handleDeleteRecord(entry.id)}
                            reloadSignal={reloadSignal}
                        />
                    </CopyTradingCollapsibleCard>

                    <CopyTradingCollapsibleCard
                        title={<Localize i18n_default_text='Clear journal' />}
                        ariaLabel='Clear copier journal'
                        persistenceKey='copier-journal:clear'
                        headerSummary={
                            <span className='copy-trading__fold-chip'>
                                <Localize i18n_default_text='history only' />
                            </span>
                        }
                    >
                        <Text as='p' size='xs' className='copy-trading__muted'>
                            <Localize i18n_default_text='Only activity history collected on this account is deleted — copy connections, tokens, authorization, and the traders you copy are never touched. Use each trader card above to clear a single trader instead.' />
                        </Text>
                        <div className='copy-trading__account-journal-actions'>
                            <Button
                                text={localize('Clear journal')}
                                onClick={() => void handleClearAll()}
                                is_loading={isBusy}
                                is_disabled={isBusy}
                                secondary
                            />
                        </div>
                    </CopyTradingCollapsibleCard>

                    <CopyTradingCollapsibleCard
                        title={<Localize i18n_default_text='Download CSV' />}
                        ariaLabel='Download copier journal CSV'
                        persistenceKey='copier-journal:download'
                        headerSummary={
                            <span className='copy-trading__fold-chip'>
                                <Localize i18n_default_text='bounded download · rate limited' />
                            </span>
                        }
                    >
                        <Text as='p' size='xs' className='copy-trading__muted'>
                            <Localize i18n_default_text='Downloads are capped at the most recent 2,000 records within the selected window and rate-limited server-side, so they stay harmless at any platform scale. Nothing is stored on the server.' />
                        </Text>
                        <div className='copy-trading__account-journal-actions'>
                            <Button
                                text={localize('Download CSV')}
                                onClick={() => void handleDownload()}
                                is_loading={isBusy}
                                is_disabled={isBusy}
                                secondary
                            />
                        </div>
                    </CopyTradingCollapsibleCard>
                </>
            )}
        </section>
    );
};

export default CopierJournal;
