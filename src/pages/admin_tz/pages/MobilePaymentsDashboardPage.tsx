import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { getAdminSessionToken } from '@/utils/supabase/adminSession';
import { useTranslations } from '@deriv-com/translations';
import './mobile-payments-dashboard-page.scss';

// Mobile Services — partner performance dashboard.
//
// Data source: the Deripay partner statistics API (GET /api/deriv/statistics),
// reached ONLY through the same-origin /api/deripay proxy with the admin
// session token. The proxy attaches the server-side Deripay API key; the
// browser never sees it. The report is read-only and contains no
// connection_id. Currency-separated volumes, customer activity, period
// comparisons and the estimated partner earnings (48% share) come straight
// from the report engine — nothing here is derived or invented client-side.

type TMobilePaymentsVolume = {
    currency?: string;
    successful?: string;
    pending?: string;
    failed?: string;
};

type TMobilePaymentsEarnings = {
    currency?: string;
    basis?: string;
    gross_earnings?: string;
    partner_earnings?: string;
    deripay_earnings?: string;
    partner_share_bps?: number;
    deripay_share_bps?: number;
    included_transactions?: number;
    excluded_transactions?: number;
};

type TMobilePaymentsSummary = {
    total?: number;
    successful?: number;
    pending?: number;
    failed?: number;
    deposits?: number;
    withdrawals?: number;
    success_rate?: number;
    settled_success_rate?: number;
    action_required?: number;
    reconciliation_required?: number;
    pending_over_24h?: number;
    average_completion_seconds?: number;
    volumes?: TMobilePaymentsVolume[];
    deposit_usd_volume?: TMobilePaymentsVolume;
    withdrawal_usd_volume?: TMobilePaymentsVolume;
    deriv_usd_volume?: TMobilePaymentsVolume;
    active_users?: number;
    new_users?: number;
    registered_users?: number;
    retained_users?: number;
    retention_rate?: number;
    unidentified_transactions?: number;
};

type TMobilePaymentsBucket = TMobilePaymentsSummary & {
    date?: string;
    from?: string;
    to?: string;
    earnings?: TMobilePaymentsEarnings;
};

type TMobilePaymentsBreakdownRow = { key?: string } & TMobilePaymentsSummary;

type TMobilePaymentsRecent = {
    id?: string;
    reference?: string;
    type?: string;
    status?: string;
    normalized_status?: string;
    currency?: string;
    local_amount?: string;
    usd_amount?: string;
    created_at?: string;
    completed_at?: string;
    customer_reference?: string;
    phone?: string;
    failure_message?: string;
};

type TMobilePaymentsStatistics = {
    as_of?: string;
    from?: string;
    to?: string;
    timezone?: string;
    granularity?: string;
    partial_period?: boolean;
    total?: number;
    successful?: number;
    pending?: number;
    failed?: number;
    deposits?: number;
    withdrawals?: number;
    volumes?: TMobilePaymentsVolume[];
    summary?: TMobilePaymentsSummary;
    buckets?: TMobilePaymentsBucket[];
    recent?: TMobilePaymentsRecent[];
    comparison?: {
        from?: string;
        to?: string;
        summary?: TMobilePaymentsSummary;
        earnings?: TMobilePaymentsEarnings;
        changes?: { metric?: string; current?: number; previous?: number; difference?: number; percentage?: number }[];
    };
    breakdowns?: {
        types?: TMobilePaymentsBreakdownRow[];
        currencies?: TMobilePaymentsBreakdownRow[];
        payment_methods?: TMobilePaymentsBreakdownRow[];
    };
};

type TMobilePaymentsReportError = Error & { code?: string; status?: number };

const NAIROBI_TZ = 'Africa/Nairobi';
const PERIOD_OPTIONS = [
    { label: 'Last 7 days', days: 7 },
    { label: 'Last 30 days', days: 30 },
    { label: 'Last 90 days', days: 90 },
];

const nairobiLocalDate = (input: Date) =>
    new Intl.DateTimeFormat('en-CA', {
        timeZone: NAIROBI_TZ,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(input);

const numberOf = (value: unknown): number => {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
};

const formatMoney = (value: unknown, currency?: string) => {
    const amount = numberOf(value);
    try {
        return new Intl.NumberFormat('en', { style: 'currency', currency: currency || 'USD' }).format(amount);
    } catch {
        return `${currency || ''} ${amount.toLocaleString('en')}`.trim();
    }
};

const formatCount = (value: unknown) => numberOf(value).toLocaleString('en');

const formatSeconds = (value: unknown) => {
    const seconds = numberOf(value);
    if (!seconds) return '—';
    if (seconds < 60) return `${Math.round(seconds)}s`;
    return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
};

const formatDateLabel = (value?: string) => {
    if (!value) return '—';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return parsed.toLocaleDateString('en', { day: '2-digit', month: 'short' });
};

const formatDateTimeLabel = (value?: string) => {
    if (!value) return '—';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return parsed.toLocaleString('en', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    });
};

const volumeToUsd = (volume?: TMobilePaymentsVolume) => numberOf(volume?.successful) + numberOf(volume?.pending);

const MobilePaymentsDashboardPage: React.FC = () => {
    const { localize } = useTranslations();
    const [periodDays, setPeriodDays] = useState(30);
    const [granularity, setGranularity] = useState<'day' | 'week' | 'month'>('day');
    const [report, setReport] = useState<TMobilePaymentsStatistics | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<TMobilePaymentsReportError | null>(null);
    const [isExporting, setIsExporting] = useState(false);

    const query = useMemo(() => {
        const today = nairobiLocalDate(new Date());
        const from = nairobiLocalDate(new Date(Date.now() - (periodDays - 1) * 24 * 60 * 60 * 1000));
        const params = new URLSearchParams({
            from,
            to: today,
            timezone: NAIROBI_TZ,
            granularity,
        });
        return params;
    }, [periodDays, granularity]);

    const loadReport = useCallback(async () => {
        const token = getAdminSessionToken();
        if (!token) {
            const missing = new Error('Admin session is missing. Log in again.') as TMobilePaymentsReportError;
            missing.status = 401;
            setError(missing);
            setIsLoading(false);
            return;
        }
        setIsLoading(true);
        setError(null);
        try {
            const response = await fetch(`/api/deripay?action=statistics&${query.toString()}`, {
                headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
                cache: 'no-store',
            });
            const payload = (await response.json().catch(() => null)) as {
                success?: boolean;
                data?: TMobilePaymentsStatistics;
                error?: { code?: string; message?: string };
            } | null;
            if (!response.ok || payload?.success === false) {
                const apiError = payload?.error || {};
                const wrapped = new Error(
                    apiError.message || 'The Mobile Services report is unavailable.'
                ) as TMobilePaymentsReportError;
                wrapped.code = apiError.code;
                wrapped.status = response.status;
                throw wrapped;
            }
            setReport(payload?.data || null);
        } catch (caught) {
            setError(caught as TMobilePaymentsReportError);
            setReport(null);
        } finally {
            setIsLoading(false);
        }
    }, [query]);

    useEffect(() => {
        loadReport();
    }, [loadReport]);

    const downloadCsv = async () => {
        const token = getAdminSessionToken();
        if (!token) return;
        setIsExporting(true);
        try {
            const response = await fetch(`/api/deripay?action=statistics-export&${query.toString()}`, {
                headers: { Accept: 'text/csv', Authorization: `Bearer ${token}` },
                cache: 'no-store',
            });
            if (!response.ok) return;
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = `deripay-performance-${query.get('from')}_${query.get('to')}.csv`;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            URL.revokeObjectURL(url);
        } finally {
            setIsExporting(false);
        }
    };

    const confidentialUnavailable = localize('Mobile Services is temporarily unavailable. Please check back later.');
    const banner = (() => {
        if (!error) return null;
        if (error.status === 401) return localize('Admin session expired. Log in again to view this dashboard.');
        if (error.status === 503 || error.code === 'MPAY_NOT_CONFIGURED') return confidentialUnavailable;
        return error.message || confidentialUnavailable;
    })();

    const summary = report?.summary || {};
    const earnings = report?.comparison?.earnings || null;
    const buckets = (report?.buckets || []).slice();
    const maxBucketSuccess = Math.max(1, ...buckets.map(bucket => numberOf(bucket.successful)));
    const currencyBreakdown = report?.breakdowns?.currencies || [];
    const typeBreakdown = report?.breakdowns?.types || [];
    const changes = report?.comparison?.changes || [];
    const recent = (report?.recent || []).slice(0, 8);
    const volumes = report?.volumes || summary?.volumes || [];

    const kpis = [
        { label: localize('Total transactions'), value: formatCount(summary.total ?? report?.total) },
        { label: localize('Successful'), value: formatCount(summary.successful ?? report?.successful) },
        { label: localize('Pending'), value: formatCount(summary.pending ?? report?.pending) },
        { label: localize('Failed'), value: formatCount(summary.failed ?? report?.failed) },
        { label: localize('Deposits'), value: formatCount(summary.deposits ?? report?.deposits) },
        { label: localize('Withdrawals'), value: formatCount(summary.withdrawals ?? report?.withdrawals) },
        { label: localize('Active customers'), value: formatCount(summary.active_users) },
        { label: localize('Success rate'), value: `${numberOf(summary.success_rate).toFixed(1)}%` },
        { label: localize('Avg completion'), value: formatSeconds(summary.average_completion_seconds) },
        { label: localize('Pending over 24h'), value: formatCount(summary.pending_over_24h) },
    ];

    return (
        <div className='admin mobile-payments-dashboard'>
            <div className='mobile-payments-dashboard__header'>
                <div>
                    <h2 className='mobile-payments-dashboard__title'>
                        {localize('Mobile Services — Partner Dashboard')}
                    </h2>
                    <p className='mobile-payments-dashboard__subtitle'>
                        {localize(
                            'Mobile Payments transaction volumes, customer activity and estimated partner earnings, straight from the Deripay partner report engine.'
                        )}
                    </p>
                </div>
                <div className='mobile-payments-dashboard__controls'>
                    <select
                        className='mobile-payments-dashboard__select'
                        value={periodDays}
                        onChange={event => setPeriodDays(Number(event.target.value))}
                        aria-label={localize('Period')}
                    >
                        {PERIOD_OPTIONS.map(option => (
                            <option key={option.days} value={option.days}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                    <select
                        className='mobile-payments-dashboard__select'
                        value={granularity}
                        onChange={event => setGranularity(event.target.value as 'day' | 'week' | 'month')}
                        aria-label={localize('Granularity')}
                    >
                        <option value='day'>{localize('Daily')}</option>
                        <option value='week'>{localize('Weekly')}</option>
                        <option value='month'>{localize('Monthly')}</option>
                    </select>
                    <button
                        type='button'
                        className='mobile-payments-dashboard__button'
                        onClick={loadReport}
                        disabled={isLoading}
                    >
                        <RefreshCw size={14} className={isLoading ? 'mobile-payments-dashboard__spin' : undefined} />
                        {localize('Refresh')}
                    </button>
                    <button
                        type='button'
                        className='mobile-payments-dashboard__button'
                        onClick={downloadCsv}
                        disabled={isExporting || !!error}
                    >
                        <Download size={14} />
                        {localize('CSV')}
                    </button>
                </div>
            </div>

            {banner && <div className='mobile-payments-dashboard__banner'>{banner}</div>}

            {!error && report && (
                <>
                    {earnings && (
                        <div className='mobile-payments-dashboard__earnings'>
                            <div className='mobile-payments-dashboard__earning mobile-payments-dashboard__earning--partner'>
                                <span className='mobile-payments-dashboard__earning-label'>
                                    {localize('Estimated partner earnings')}
                                </span>
                                <span className='mobile-payments-dashboard__earning-value'>
                                    {formatMoney(earnings.partner_earnings, earnings.currency)}
                                </span>
                                <span className='mobile-payments-dashboard__earning-note'>
                                    {localize('{{share}}% partner share · {{basis}}', {
                                        share: (numberOf(earnings.partner_share_bps) / 100).toFixed(0),
                                        basis: earnings.basis || '—',
                                    })}
                                </span>
                            </div>
                            <div className='mobile-payments-dashboard__earning'>
                                <span className='mobile-payments-dashboard__earning-label'>
                                    {localize('Gross earnings')}
                                </span>
                                <span className='mobile-payments-dashboard__earning-value'>
                                    {formatMoney(earnings.gross_earnings, earnings.currency)}
                                </span>
                                <span className='mobile-payments-dashboard__earning-note'>
                                    {localize('{{count}} qualifying transactions', {
                                        count: formatCount(earnings.included_transactions),
                                    })}
                                </span>
                            </div>
                            <div className='mobile-payments-dashboard__earning'>
                                <span className='mobile-payments-dashboard__earning-label'>
                                    {localize('DeriPay share')}
                                </span>
                                <span className='mobile-payments-dashboard__earning-value'>
                                    {formatMoney(earnings.deripay_earnings, earnings.currency)}
                                </span>
                                <span className='mobile-payments-dashboard__earning-note'>
                                    {localize('{{share}}% platform share', {
                                        share: (numberOf(earnings.deripay_share_bps) / 100).toFixed(0),
                                    })}
                                </span>
                            </div>
                        </div>
                    )}

                    <div className='mobile-payments-dashboard__kpis'>
                        {kpis.map(kpi => (
                            <div key={kpi.label} className='mobile-payments-dashboard__kpi'>
                                <span className='mobile-payments-dashboard__kpi-value'>{kpi.value}</span>
                                <span className='mobile-payments-dashboard__kpi-label'>{kpi.label}</span>
                            </div>
                        ))}
                    </div>

                    {volumes.length > 0 && (
                        <div className='mobile-payments-dashboard__section'>
                            <h3 className='mobile-payments-dashboard__section-title'>
                                {localize('Volumes by currency')}
                            </h3>
                            <div className='mobile-payments-dashboard__volume-row mobile-payments-dashboard__volume-row--head'>
                                <span>{localize('Currency')}</span>
                                <span>{localize('Successful')}</span>
                                <span>{localize('Pending')}</span>
                                <span>{localize('Failed')}</span>
                            </div>
                            {volumes.map(volume => (
                                <div key={volume.currency} className='mobile-payments-dashboard__volume-row'>
                                    <span>{volume.currency}</span>
                                    <span>{numberOf(volume.successful).toLocaleString('en')}</span>
                                    <span>{numberOf(volume.pending).toLocaleString('en')}</span>
                                    <span>{numberOf(volume.failed).toLocaleString('en')}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {buckets.length > 0 && (
                        <div className='mobile-payments-dashboard__section'>
                            <h3 className='mobile-payments-dashboard__section-title'>{localize('Trend')}</h3>
                            <div className='mobile-payments-dashboard__trend'>
                                {buckets.map(bucket => {
                                    const successful = numberOf(bucket.successful);
                                    const width = `${Math.max(2, Math.round((successful / maxBucketSuccess) * 100))}%`;
                                    const usd = volumeToUsd(bucket.deriv_usd_volume);
                                    return (
                                        <div
                                            key={bucket.date || bucket.from}
                                            className='mobile-payments-dashboard__trend-row'
                                        >
                                            <span className='mobile-payments-dashboard__trend-date'>
                                                {formatDateLabel(bucket.date || bucket.from)}
                                            </span>
                                            <span className='mobile-payments-dashboard__trend-bar-track'>
                                                <span
                                                    className='mobile-payments-dashboard__trend-bar'
                                                    style={{ width }}
                                                />
                                            </span>
                                            <span className='mobile-payments-dashboard__trend-total'>
                                                {formatCount(successful)}
                                            </span>
                                            {usd > 0 && (
                                                <span className='mobile-payments-dashboard__trend-usd'>
                                                    {formatMoney(usd, 'USD')}
                                                </span>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {(currencyBreakdown.length > 0 || typeBreakdown.length > 0) && (
                        <div className='mobile-payments-dashboard__section mobile-payments-dashboard__section--split'>
                            {currencyBreakdown.length > 0 && (
                                <div className='mobile-payments-dashboard__table-wrap'>
                                    <h3 className='mobile-payments-dashboard__section-title'>
                                        {localize('By currency')}
                                    </h3>
                                    <table className='mobile-payments-dashboard__table'>
                                        <thead>
                                            <tr>
                                                <th>{localize('Key')}</th>
                                                <th>{localize('Total')}</th>
                                                <th>{localize('Successful')}</th>
                                                <th>{localize('Rate')}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {currencyBreakdown.map(row => (
                                                <tr key={row.key}>
                                                    <td>{row.key}</td>
                                                    <td>{formatCount(row.total)}</td>
                                                    <td>{formatCount(row.successful)}</td>
                                                    <td>{numberOf(row.success_rate).toFixed(1)}%</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                            {typeBreakdown.length > 0 && (
                                <div className='mobile-payments-dashboard__table-wrap'>
                                    <h3 className='mobile-payments-dashboard__section-title'>{localize('By type')}</h3>
                                    <table className='mobile-payments-dashboard__table'>
                                        <thead>
                                            <tr>
                                                <th>{localize('Key')}</th>
                                                <th>{localize('Total')}</th>
                                                <th>{localize('Successful')}</th>
                                                <th>{localize('Rate')}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {typeBreakdown.map(row => (
                                                <tr key={row.key}>
                                                    <td>{row.key}</td>
                                                    <td>{formatCount(row.total)}</td>
                                                    <td>{formatCount(row.successful)}</td>
                                                    <td>{numberOf(row.success_rate).toFixed(1)}%</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}

                    {changes.length > 0 && (
                        <div className='mobile-payments-dashboard__section'>
                            <h3 className='mobile-payments-dashboard__section-title'>
                                {localize('Compared with the previous period')}
                            </h3>
                            <div className='mobile-payments-dashboard__changes'>
                                {changes.map(change => (
                                    <div key={change.metric} className='mobile-payments-dashboard__change'>
                                        <span className='mobile-payments-dashboard__change-metric'>
                                            {change.metric}
                                        </span>
                                        <span className='mobile-payments-dashboard__change-values'>
                                            {formatCount(change.current)} ← {formatCount(change.previous)}
                                        </span>
                                        <span
                                            className={`mobile-payments-dashboard__change-delta ${
                                                numberOf(change.difference) >= 0 ? 'is-up' : 'is-down'
                                            }`}
                                        >
                                            {numberOf(change.difference) >= 0 ? '+' : ''}
                                            {numberOf(change.percentage).toFixed(1)}%
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {recent.length > 0 && (
                        <div className='mobile-payments-dashboard__section'>
                            <h3 className='mobile-payments-dashboard__section-title'>
                                {localize('Recent transactions')}
                            </h3>
                            <div className='mobile-payments-dashboard__table-wrap'>
                                <table className='mobile-payments-dashboard__table'>
                                    <thead>
                                        <tr>
                                            <th>{localize('Type')}</th>
                                            <th>{localize('Status')}</th>
                                            <th>{localize('Local')}</th>
                                            <th>{localize('USD')}</th>
                                            <th>{localize('Created')}</th>
                                            <th>{localize('Customer')}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {recent.map((transaction, index) => (
                                            <tr key={transaction.id || index}>
                                                <td>{transaction.type}</td>
                                                <td>
                                                    <span
                                                        className={`mobile-payments-dashboard__status mobile-payments-dashboard__status--${transaction.normalized_status || transaction.status}`}
                                                    >
                                                        {transaction.normalized_status || transaction.status}
                                                    </span>
                                                </td>
                                                <td>
                                                    {numberOf(transaction.local_amount).toLocaleString('en')}{' '}
                                                    {transaction.currency}
                                                </td>
                                                <td>{formatMoney(transaction.usd_amount, 'USD')}</td>
                                                <td>{formatDateTimeLabel(transaction.created_at)}</td>
                                                <td>{transaction.customer_reference || transaction.phone || '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    );
};

export default MobilePaymentsDashboardPage;
