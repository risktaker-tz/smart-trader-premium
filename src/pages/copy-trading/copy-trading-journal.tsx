import { useCallback, useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import Button from '@/components/shared_ui/button';
import Text from '@/components/shared_ui/text';
import {
    type CopyTradingCopierCredential,
    type CopyTradingJournalScope,
    type CopyTradingJournalSummary,
    type CopyTradingJournalSummaryResponse,
    deleteCopyTradingJournal,
    deleteCopyTradingJournalRecords,
    exportCopyTradingJournal,
    getCopyTradingJournalSummary,
    listCopyTradingJournalEntries,
} from '@/services/copy-trading-service';
import { Localize, localize } from '@deriv-com/translations';
import CopyTradingCollapsibleCard from './copy-trading-collapsible-card';
import {
    aggregateStats,
    downloadJournalCsv,
    entryTimeLabel,
    formatProfitChips,
    JournalEntriesList,
    journalFileName,
    mergeCounters,
    stableAccountTag,
    winRateLabel,
} from './journal-shared';

type JournalFilter = 'all' | 'demo' | 'real';

const JOURNAL_RESYNC_DELAY_MS = 8000;

interface CopyTradingJournalProps {
    credentials: CopyTradingCopierCredential[];
}

const toScopeArgs = (accountType: 'demo' | 'real' | undefined, loginid?: string): CopyTradingJournalScope => ({
    ...(accountType ? { account_type: accountType } : {}),
    ...(loginid ? { copier_loginid: loginid } : {}),
});

const isViewVisible = () => {
    try {
        return document.visibilityState !== 'hidden';
    } catch {
        return true;
    }
};

/** One copy account's independent journal — its per-contract-type rows plus
 * its own paginated records, download, and clear. Rendered only while its
 * card is unfolded, so a folded account costs nothing. */
const AccountJournalBody = ({
    credential,
    typeRows,
    accountType,
    onDownload,
    onClear,
    onDeleteRecord,
    reloadSignal,
    isBusy,
}: {
    credential: CopyTradingCopierCredential;
    typeRows: Array<[string, { copied: number; failed: number; won: number; lost: number; profitByCurrency: Record<string, number> }]>;
    accountType: 'demo' | 'real' | undefined;
    onDownload: (scope: CopyTradingJournalScope, prefix: string) => void;
    onClear: (scope: CopyTradingJournalScope) => void;
    onDeleteRecord: (id: string) => Promise<void>;
    reloadSignal: number;
    isBusy: boolean;
}) => {
    const scope = toScopeArgs(accountType, credential.copier_loginid);
    const fetchPage = useCallback(
        (limit: number, offset: number) =>
            listCopyTradingJournalEntries(scope, limit, offset).then(response => response.entries || []),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [credential.copier_loginid, accountType]
    );
    return (
        <div className='copy-trading__account-journal'>
            {typeRows.length > 0 && (
                <div className='copy-trading__journal-types'>
                    <Text as='p' size='xs' className='copy-trading__muted'>
                        <Localize i18n_default_text='Performance by contract type' />
                    </Text>
                    <div className='copy-trading__relationship-list'>
                        {typeRows.map(([contractType, stats]) => {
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
                </div>
            )}
            <JournalEntriesList
                fetchPage={fetchPage}
                onDeleteRecord={entry => onDeleteRecord(entry.id)}
                reloadSignal={reloadSignal}
            />
            <div className='copy-trading__account-journal-actions'>
                <Button
                    text={localize('Download CSV')}
                    onClick={() => onDownload(scope, `copy-trading-journal-${credential.copier_loginid}`)}
                    is_disabled={isBusy}
                    secondary
                />
                <Button
                    text={localize('Clear this account journal')}
                    onClick={() => onClear(scope)}
                    is_disabled={isBusy}
                    secondary
                />
            </div>
        </div>
    );
};

/**
 * Signal-provider activity journal — one independent card per activity
 * control, every card FOLDED by default and unfoldable/foldable by the user
 * (the Trading Lab pattern). Cards never fetch while folded, entries are
 * paginated, the aggregate comes pre-computed from the database, and the
 * CSV download is a hard-capped, rate-limited server read — safe at any
 * platform scale. Deletion touches historical journal rows only.
 */
const CopyTradingJournal = ({ credentials }: CopyTradingJournalProps) => {
    const [filter, setFilter] = useState<JournalFilter>('all');
    const [summary, setSummary] = useState<CopyTradingJournalSummary | null>(null);
    const [syncedAt, setSyncedAt] = useState<string | null>(null);
    const [pending, setPending] = useState(0);
    const [reloadSignal, setReloadSignal] = useState(0);
    const [isLoading, setIsLoading] = useState(true);
    const [isBusy, setIsBusy] = useState(false);
    const [error, setError] = useState('');
    const [schemaPending, setSchemaPending] = useState(false);

    const accountType = filter === 'all' ? undefined : filter;

    const loadSummary = useCallback(async (): Promise<CopyTradingJournalSummaryResponse | null> => {
        try {
            const response = await getCopyTradingJournalSummary(toScopeArgs(accountType));
            setSummary(response.summary);
            setSyncedAt(response.synced_at);
            setPending(Number(response.pending) || 0);
            setSchemaPending(response.unavailable === true);
            // Newly settled outcomes push every rendered record list to
            // re-read its first page in place: Won/Lost replaces Open in
            // seconds, without folding and re-unfolding cards.
            if ((Number(response.settled) || 0) > 0) setReloadSignal(signal => signal + 1);
            return response;
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The activity journal could not be loaded.'));
            return null;
        }
    }, [accountType]);

    useEffect(() => {
        setError('');
        setSchemaPending(false);
        setIsLoading(true);
        void (async () => {
            await loadSummary();
            setIsLoading(false);
        })();
    }, [loadSummary]);

    // Live settlement follow-up: while any copied trade is still open, the
    // summary re-syncs on a fixed cadence (visible view only). The server
    // cooldown-gates every pass, so this stays lightweight, and the loop
    // stops the moment nothing is pending.
    useEffect(() => {
        if (schemaPending || pending <= 0) return undefined;
        const timer = setInterval(() => {
            if (!isViewVisible()) return;
            void loadSummary();
        }, JOURNAL_RESYNC_DELAY_MS);
        return () => clearInterval(timer);
    }, [loadSummary, pending, schemaPending]);

    const overallRows = useMemo(
        () => (summary?.overall || []).filter(row => !accountType || row.account_type === accountType),
        [summary, accountType]
    );
    const overallStats = useMemo(() => aggregateStats(overallRows), [overallRows]);
    const overallProfitLabel = formatProfitChips(overallStats.profitByCurrency);
    const overallProfitTotal = Object.values(overallStats.profitByCurrency).reduce((sum, value) => sum + value, 0);

    const accountStatsById = useMemo(() => {
        const map = new Map<string, { copied: number; failed: number; won: number; lost: number; profitByCurrency: Record<string, number> }>();
        (summary?.by_account || []).forEach(row => {
            if (!row.copier_loginid) return;
            const existing =
                map.get(row.copier_loginid) ||
                { copied: 0, failed: 0, won: 0, lost: 0, profitByCurrency: {} as Record<string, number> };
            mergeCounters(existing, aggregateStats([row]));
            map.set(row.copier_loginid, existing);
        });
        return map;
    }, [summary]);

    const contractTypeRows = useMemo(() => {
        const rows = (summary?.by_contract_type || []).filter(
            row => !accountType || row.account_type === accountType
        );
        const typesByContract = new Map<
            string,
            { copied: number; failed: number; won: number; lost: number; profitByCurrency: Record<string, number> }
        >();
        rows.forEach(row => {
            const key = String(row.contract_type || '—');
            const existing =
                typesByContract.get(key) ||
                { copied: 0, failed: 0, won: 0, lost: 0, profitByCurrency: {} as Record<string, number> };
            mergeCounters(existing, aggregateStats([row]));
            typesByContract.set(key, existing);
        });
        return [...typesByContract.entries()].sort((a, b) => b[1].copied - a[1].copied);
    }, [summary, accountType]);

    const accountTypeRows = useCallback(
        (loginid: string) => {
            const rows = (summary?.by_contract_type || []).filter(
                row => row.copier_loginid === loginid && (!accountType || row.account_type === accountType)
            );
            const typesByContract = new Map<
                string,
                { copied: number; failed: number; won: number; lost: number; profitByCurrency: Record<string, number> }
            >();
            rows.forEach(row => {
                const key = String(row.contract_type || '—');
                const existing =
                    typesByContract.get(key) ||
                    { copied: 0, failed: 0, won: 0, lost: 0, profitByCurrency: {} as Record<string, number> };
                mergeCounters(existing, aggregateStats([row]));
                typesByContract.set(key, existing);
            });
            return [...typesByContract.entries()].sort((a, b) => b[1].copied - a[1].copied);
        },
        [summary, accountType]
    );

    const hasAnyData =
        overallStats.copied > 0 || overallStats.failed > 0 || (summary?.by_account || []).length > 0;

    const handleDownload = async (scope: CopyTradingJournalScope, prefix: string) => {
        setIsBusy(true);
        setError('');
        try {
            await downloadJournalCsv(
                () => exportCopyTradingJournal(scope).then(response => response.entries || []),
                journalFileName(prefix)
            );
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The journal could not be exported.'));
        } finally {
            setIsBusy(false);
        }
    };

    const handleClear = async (scope: CopyTradingJournalScope) => {
        const confirmMessage = scope.copier_loginid
            ? localize(
                  'Remove every journal record for copy account {{account}}? Only historical activity is deleted — the copy connection, its authorization, and credentials are not touched.',
                  { account: scope.copier_loginid }
              )
            : localize(
                  'Remove every journal record? Only historical activity is deleted — copy connections, authorization, credentials, and trading settings are not touched.'
              );
        if (!window.confirm(confirmMessage)) return;
        setIsBusy(true);
        setError('');
        try {
            await deleteCopyTradingJournal(scope);
            await loadSummary();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The journal records could not be deleted.'));
        } finally {
            setIsBusy(false);
        }
    };

    const handleDeleteRecord = async (id: string) => {
        // Per-record deletion: history only, one record, zero side effects on
        // connections, credentials, or trading configuration.
        await deleteCopyTradingJournalRecords([id]);
        await loadSummary();
    };

    const scope = toScopeArgs(accountType);
    const recordsFetchPage = useCallback(
        (limit: number, offset: number) =>
            listCopyTradingJournalEntries(scope, limit, offset).then(response => response.entries || []),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [filter]
    );

    return (
        <section className='copy-trading__section'>
            <div className='copy-trading__journal-head'>
                <Text as='h3' size='m' weight='bold' className='copy-trading__section-title'>
                    <Localize i18n_default_text='Activity journal' />
                </Text>
                <div className='copy-trading__journal-filters'>
                    {(['all', 'demo', 'real'] as JournalFilter[]).map(option => (
                        <button
                            key={option}
                            className={classNames('copy-trading__journal-filter', {
                                'copy-trading__journal-filter--active': filter === option,
                            })}
                            onClick={() => setFilter(option)}
                            disabled={isBusy}
                        >
                            {option === 'all' ? localize('All') : localize(option.toUpperCase())}
                        </button>
                    ))}
                </div>
            </div>

            <Text as='p' size='xs' className='copy-trading__muted'>
                <Localize i18n_default_text='Every activity has its own card — unfold a card to work with it. Replicated trades, wins, losses, and P/L per copy account and per contract type; demo and real activity tracked separately.' />
            </Text>

            {schemaPending && !error && (
                <Text as='p' size='xs' className='copy-trading__muted'>
                    <Localize i18n_default_text='The activity journal is waiting for its database update (migration 027). Replication itself keeps running — run the migration in the Supabase SQL editor to enable this journal.' />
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
                        <Localize i18n_default_text='No journal records yet. Every copied trade appears here with its outcome per copy account.' />
                    </Text>
                </div>
            ) : (
                <>
                    <CopyTradingCollapsibleCard
                        title={<Localize i18n_default_text='Overview' />}
                        ariaLabel='Journal overview'
                        persistenceKey='copy-trading-journal:overview'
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
                            {syncedAt && (
                                <span className='copy-trading__journal-synced'>
                                    <Text as='span' size='xs' className='copy-trading__muted'>
                                        <Localize
                                            i18n_default_text='Updated {{time}}'
                                            values={{ time: entryTimeLabel(syncedAt) }}
                                        />
                                    </Text>
                                </span>
                            )}
                        </div>
                    </CopyTradingCollapsibleCard>

                    {credentials.map((credential, index) => {
                        const stats = accountStatsById.get(credential.copier_loginid);
                        const profitChips = stats ? formatProfitChips(stats.profitByCurrency) : '';
                        const profitTotal = stats
                            ? Object.values(stats.profitByCurrency).reduce((sum, value) => sum + value, 0)
                            : 0;
                        return (
                            <CopyTradingCollapsibleCard
                                key={credential.id}
                                title={
                                    <Localize
                                        i18n_default_text='Copy account #{{number}} — {{account}}'
                                        values={{ number: index + 1, account: credential.copier_loginid }}
                                    />
                                }
                                ariaLabel={`Copy account ${credential.copier_loginid} journal`}
                                persistenceKey={`copy-trading-journal:account:${credential.copier_loginid}`}
                                headerSummary={
                                    <>
                                        <span className='copy-trading__account-tag' title={credential.id}>
                                            {stableAccountTag(credential.id)}
                                        </span>
                                        <span className='copy-trading__fold-chip'>
                                            {`${credential.copier_account_type.toUpperCase()} · ${credential.copier_currency}`}
                                        </span>
                                        {stats ? (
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
                                        ) : (
                                            <span className='copy-trading__fold-chip'>
                                                <Localize i18n_default_text='No copied trades yet' />
                                            </span>
                                        )}
                                    </>
                                }
                            >
                                <AccountJournalBody
                                    credential={credential}
                                    typeRows={accountTypeRows(credential.copier_loginid)}
                                    accountType={accountType}
                                    onDownload={handleDownload}
                                    onClear={handleClear}
                                    onDeleteRecord={handleDeleteRecord}
                                    reloadSignal={reloadSignal}
                                    isBusy={isBusy}
                                />
                            </CopyTradingCollapsibleCard>
                        );
                    })}

                    {contractTypeRows.length > 0 && (
                        <CopyTradingCollapsibleCard
                            title={<Localize i18n_default_text='Performance by contract type' />}
                            ariaLabel='Performance by contract type'
                            persistenceKey='copy-trading-journal:contract-types'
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
                        ariaLabel='Journal records'
                        persistenceKey='copy-trading-journal:records'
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
                        title={<Localize i18n_default_text='Download CSV' />}
                        ariaLabel='Download journal CSV'
                        persistenceKey='copy-trading-journal:download'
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
                                onClick={() => void handleDownload(scope, 'copy-trading-journal')}
                                is_loading={isBusy}
                                is_disabled={isBusy}
                                secondary
                            />
                        </div>
                    </CopyTradingCollapsibleCard>

                    <CopyTradingCollapsibleCard
                        title={<Localize i18n_default_text='Clear journal' />}
                        ariaLabel='Clear journal'
                        persistenceKey='copy-trading-journal:clear'
                        headerSummary={
                            <span className='copy-trading__fold-chip'>
                                <Localize i18n_default_text='history only' />
                            </span>
                        }
                    >
                        <Text as='p' size='xs' className='copy-trading__muted'>
                            <Localize i18n_default_text='Only historical journal activity is deleted — copy connections, authorization, credentials, and trading settings are never touched. Use each copy account card to clear a single account instead.' />
                        </Text>
                        <div className='copy-trading__account-journal-actions'>
                            <Button
                                text={localize('Clear journal')}
                                onClick={() => void handleClear(scope)}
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

export default CopyTradingJournal;
