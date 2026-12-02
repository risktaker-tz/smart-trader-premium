import React, { useEffect, useMemo, useState } from 'react';
import RectangleSkeleton from '@/components/loader/rectangle-skeleton';
import Autocomplete from '@/components/shared_ui/autocomplete';
import Button from '@/components/shared_ui/button';
import { TItem } from '@/components/shared_ui/dropdown-list';
import Text from '@/components/shared_ui/text';
import analysis_api from '@/external/bot-skeleton/services/api/analysis-api';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { V2GetActiveClientId, V2GetActiveToken } from '@/external/bot-skeleton/services/api/appId';
import { useApiBase } from '@/hooks/useApiBase';
import { parseMarkupStatisticsForApp, TMarkupStatistics } from '@/utils/deriv-markup-statistics';
import { generateDerivStatisticsOAuthUrl, setStoredStatisticsOauthReturnPath } from '@/utils/deriv-oauth';
import { DEFAULT_APP_SETTINGS, getAllAppSettings } from '@/utils/supabase/appSettings';
import { Localize } from '@deriv-com/translations';

// Autocomplete forwards extra input attributes (e.g. inputMode) to its inner Input via rest props.
const MonthSelectorAutocomplete = Autocomplete as unknown as React.ComponentType<
    React.ComponentProps<typeof Autocomplete> & { inputMode?: string }
>;

// Resolves the browser's active Deriv session for the statistics page.
// A developer account that is already signed into the browser must never be
// asked to reconnect: besides the active-account token map (active_loginid +
// accountsList) and any live authorized WS session, every login path also
// writes the same active token to authToken / session_token / callback_token.
// As long as ANY of these shapes holds the session, the statistics load
// directly; only when none of them do is the session treated as absent.
export const getActiveDerivStatisticsSession = () => {
    const storedToken = V2GetActiveToken();
    const storedLoginId = V2GetActiveClientId();
    if (storedToken && storedLoginId) return { loginId: storedLoginId, token: storedToken };

    const readStoredSessionToken = (key: string) => (window.localStorage.getItem(key) || '').trim();
    const singleSessionToken =
        readStoredSessionToken('authToken') ||
        readStoredSessionToken('session_token') ||
        readStoredSessionToken('callback_token');
    if (singleSessionToken) {
        const loginId = readStoredSessionToken('active_loginid') || 'deriv-active-session';
        return { loginId, token: singleSessionToken };
    }

    const liveToken = api_base.token;
    const liveLoginId = api_base.account_id;
    return liveToken && liveLoginId ? { loginId: liveLoginId, token: liveToken } : null;
};

// A developer account may be signed into the browser through deriv.com itself,
// never through this site's login button. This origin cannot read deriv.com's
// cookies, but the OAuth authorize round-trip reuses that session silently —
// no login form, no consent, no prompt — and returns with a token from which
// the statistics load on their own. The bridge runs only when no session is
// resolvable in this origin's storage and the once-per-browser-session guard
// is unset; it is kept as a pure decision so tests can pin it.
export const shouldAutoConnectDerivStatisticsSession = (
    session: ReturnType<typeof getActiveDerivStatisticsSession>,
    autoconnectAlreadyAttempted: boolean
) => !session && !autoconnectAlreadyAttempted;

// The statistics pages must always report THIS app's numbers. Both apps share
// the origin, and the main site writes its own OAuth client id to
// localStorage['config.app_id'] on every boot, while the bot-skeleton
// getAppId() falls back to that same main site id — so that key must never
// leak into the premium statistics chain. Resolution is therefore: the
// premium DB value (admin configured), else the premium default (the APP_ID
// build setting). Kept pure so tests can pin it.
export const resolveStatisticsAppId = (dbAppId: string | null | undefined, defaultAppId: string) =>
    (dbAppId || '').trim() || defaultAppId;

// One row of Deriv's `app_list` response ("List all of the account's OAuth
// applications"). The numeric app_id is what the markup statistics breakdown
// is grouped by.
export type TDerivAppListRow = {
    app_id?: number | string;
    name?: string;
    redirect_uri?: string;
    app_markup_percentage?: number | string;
    active?: number | string;
};

// Deriv scopes every statistics call to the developer account, never to a
// single application: `app_markup_statistics` returns rows for ALL of the
// account's applications and takes no app_id parameter, and the OAuth token's
// own client determines which application `app_get` describes. This console
// rides the main site's OAuth client for its grant (see reconnectForStatistics),
// so the application to report must be picked explicitly. The Premium
// application is self-identified from the account's application list by its
// registered redirect — exact match on the configured redirect, else the
// redirect containing /premium. Kept pure so tests can pin it.
const normalizeRedirectUri = (value: unknown) =>
    String(value || '')
        .trim()
        .replace(/\/+$/, '');

export const selectOwnApplicationRow = (rows: unknown, configuredRedirectUri: string): TDerivAppListRow | null => {
    const list = Array.isArray(rows) ? (rows as TDerivAppListRow[]) : [];
    const target = normalizeRedirectUri(configuredRedirectUri);
    return (
        list.find(row => target && normalizeRedirectUri(row.redirect_uri) === target) ||
        list.find(row => normalizeRedirectUri(row.redirect_uri).includes('/premium')) ||
        null
    );
};

const STATISTICS_OAUTH_ATTEMPT_KEY = 'admin_statistics_oauth_attempted';
export const STATISTICS_AUTOCONNECT_ATTEMPT_KEY = 'admin_statistics_autoconnect_attempted';
const STATISTICS_RETURN_PATH = '/admin_tz#statics';

// App Details Component
const AppDetailsCard: React.FC<{ title: string; value: string | number; loading?: boolean }> = ({
    title,
    value,
    loading = false,
}) => (
    <div
        style={{
            border: '1px solid var(--border-normal)',
            borderRadius: '8px',
            padding: '1.2rem 1.6rem',
            background: 'var(--general-main-1)',
            minWidth: '20rem',
            flex: '1',
            maxWidth: '300px',
        }}
    >
        <Text
            as='div'
            size='xs'
            style={{
                marginBottom: '0.8rem',
                color: 'var(--text-less-prominent)',
            }}
        >
            {title}
        </Text>
        <Text
            as='div'
            size='s'
            weight='bold'
            style={{
                wordBreak: 'break-word',
                overflowWrap: 'break-word',
                lineHeight: '1.4',
                color: 'var(--text-prominent)',
            }}
        >
            {loading ? 'Loading...' : value || 'N/A'}
        </Text>
    </div>
);

// Markup Statistics Component
const MarkupStatsCard: React.FC<{
    title: string;
    amount?: number;
    currency?: string;
    transactions?: number;
    loading?: boolean;
}> = ({ title, amount, currency = 'USD', transactions, loading = false }) => (
    <div
        style={{
            border: '1px solid var(--border-normal)',
            borderRadius: '12px',
            padding: '2rem 2.4rem',
            background: 'var(--general-main-1)',
            minWidth: '28rem',
            textAlign: 'center',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
            position: 'relative',
        }}
    >
        {loading ? (
            <>
                <Text
                    as='div'
                    size='s'
                    style={{
                        marginBottom: '1.2rem',
                        color: 'var(--text-less-prominent)',
                    }}
                >
                    {title}
                </Text>
                <div style={{ marginBottom: '0.8rem', display: 'flex', justifyContent: 'center' }}>
                    <RectangleSkeleton width='120px' height='32px' />
                </div>
                <Text
                    as='div'
                    size='xs'
                    style={{
                        marginBottom: '0.4rem',
                        color: 'var(--text-less-prominent)',
                    }}
                >
                    {currency}
                </Text>
                {transactions !== undefined && (
                    <div style={{ marginTop: '0.8rem', display: 'flex', justifyContent: 'center' }}>
                        <RectangleSkeleton width='150px' height='16px' />
                    </div>
                )}
            </>
        ) : (
            <>
                <Text
                    as='div'
                    size='s'
                    style={{
                        marginBottom: '1.2rem',
                        color: 'var(--text-less-prominent)',
                    }}
                >
                    {title}
                </Text>
                <Text
                    as='div'
                    size='xxl'
                    weight='bold'
                    style={{
                        marginBottom: '0.8rem',
                        fontSize: '2.4rem',
                        color: 'var(--status-success)',
                    }}
                >
                    {amount === undefined ? 'Unavailable' : `$${amount.toFixed(2)}`}
                </Text>
                <Text
                    as='div'
                    size='xs'
                    style={{
                        marginBottom: '0.4rem',
                        color: 'var(--text-less-prominent)',
                    }}
                >
                    {currency}
                </Text>
                {amount !== undefined && transactions !== undefined && (
                    <Text
                        as='div'
                        size='s'
                        style={{
                            marginTop: '0.8rem',
                            color: 'var(--text-general)',
                        }}
                    >
                        {transactions.toLocaleString()} transactions
                    </Text>
                )}
            </>
        )}
    </div>
);

interface AppDetails {
    app_id: string | number;
    app_markup_percentage: number | string;
    name: string;
    redirect_uri: string;
    source?: 'configured' | 'deriv';
}

const AppStatistics: React.FC = () => {
    const { activeLoginid, isAuthorized } = useApiBase();
    const [configuredDetails, setConfiguredDetails] = useState<AppDetails>({
        app_id: DEFAULT_APP_SETTINGS.app_id,
        app_markup_percentage: DEFAULT_APP_SETTINGS.app_markup_percentage,
        name: DEFAULT_APP_SETTINGS.app_name,
        redirect_uri: DEFAULT_APP_SETTINGS.redirect_url,
        source: 'configured',
    });
    const [appDetails, setAppDetails] = useState<AppDetails | null>(null);
    // Numeric id of THIS application as registered with Deriv, self-identified
    // from the account's application list; the markup statistics breakdown is
    // filtered to rows carrying this id, never summed account-wide.
    const [premiumAppId, setPremiumAppId] = useState<number | null>(null);
    const [markupStats, setMarkupStats] = useState<TMarkupStatistics | null>(null);
    const [appDetailsLoading, setAppDetailsLoading] = useState(false);
    const [markupStatsLoading, setMarkupStatsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [needsStatisticsAccess, setNeedsStatisticsAccess] = useState(false);

    // Get current month index (0-11) for initial state
    const currentMonthIndex = useMemo(() => new Date().getMonth(), []);
    const [selectedMonth, setSelectedMonth] = useState<number>(currentMonthIndex);

    // Generate month options dynamically
    const monthOptions = useMemo(() => {
        const now = new Date();
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth();
        const months: Exclude<TItem, string>[] = [];

        for (let i = 0; i <= currentMonth; i++) {
            const date = new Date(currentYear, i, 1);
            const monthName = i === currentMonth ? 'This month' : date.toLocaleString('default', { month: 'long' });
            months.push({
                text: monthName,
                value: String(i),
            });
        }

        return months;
    }, []);

    // Get selected month display text
    const selectedMonthText = useMemo(() => {
        const option = monthOptions.find(opt => opt.value === String(selectedMonth));
        return option?.text || 'This month';
    }, [selectedMonth, monthOptions]);

    // Calculate date range based on selected month
    const getDateRange = (monthIndex: number) => {
        const now = new Date();
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth();

        // Start of selected month
        const fromDate = new Date(currentYear, monthIndex, 1);

        // End of selected month (or current date if "This month")
        let toDate: Date;
        if (monthIndex === currentMonth) {
            // For current month, use today's date
            toDate = now;
        } else {
            // For past months, use last day of that month
            toDate = new Date(currentYear, monthIndex + 1, 0); // Last day of the month
        }

        // Format dates as required by API (YYYY-MM-DD HH:MM:SS)
        const formatDate = (date: Date, isEndOfDay: boolean = false) => {
            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, '0');
            const day = String(date.getDate()).padStart(2, '0');
            const time = isEndOfDay ? '23:59:59' : '00:00:00';
            return `${year}-${month}-${day} ${time}`;
        };

        return {
            date_from: formatDate(fromDate),
            // Always use end of day for toDate to include full day's data
            date_to: formatDate(toDate, true),
            // Also return formatted dates for display (DD/MM/YYYY)
            display_from: formatDateForDisplay(fromDate),
            display_to: formatDateForDisplay(toDate),
        };
    };

    const loadConfiguredDetails = async () => {
        const storedSettings = await getAllAppSettings();
        const storedByKey = new Map(storedSettings.map(setting => [setting.key, setting.value]));
        const dbAppId = storedByKey.get('app_id');
        const dbAppName = storedByKey.get('app_name');
        const dbMarkupPercentage = storedByKey.get('app_markup_percentage');
        const dbRedirectUrl = storedByKey.get('redirect_url');

        const nextDetails: AppDetails = {
            app_id: resolveStatisticsAppId(dbAppId, DEFAULT_APP_SETTINGS.app_id),
            name: dbAppName || DEFAULT_APP_SETTINGS.app_name,
            app_markup_percentage: dbMarkupPercentage || DEFAULT_APP_SETTINGS.app_markup_percentage,
            redirect_uri: dbRedirectUrl || DEFAULT_APP_SETTINGS.redirect_url,
            source: 'configured',
        };

        setConfiguredDetails(nextDetails);
        return nextDetails;
    };

    const getDisplayDetails = () => ({
        app_id: appDetails?.app_id || configuredDetails.app_id,
        name: appDetails?.name || configuredDetails.name,
        app_markup_percentage:
            appDetails?.app_markup_percentage ??
            configuredDetails.app_markup_percentage ??
            DEFAULT_APP_SETTINGS.app_markup_percentage,
        redirect_uri: appDetails?.redirect_uri || configuredDetails.redirect_uri,
        source: appDetails?.source || configuredDetails.source,
    });

    // Format date for display (DD/MM/YYYY)
    const formatDateForDisplay = (date: Date): string => {
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const year = date.getFullYear();
        return `${day}/${month}/${year}`;
    };

    const fetchAppDetails = async (): Promise<number | null> => {
        setAppDetailsLoading(true);
        try {
            await analysis_api.init();
            if (!analysis_api.api) {
                throw new Error('Failed to initialize API connection');
            }

            const configured = await loadConfiguredDetails();

            // Check if user is logged in with Deriv
            const session = getActiveDerivStatisticsSession();

            if (!session) {
                setAppDetails(configured);
                throw new Error(
                    'Live Deriv developer details require a Deriv login. Configured app details are shown below.'
                );
            }

            // Authorize the API connection
            const authResult = await analysis_api.api.authorize(session.token);
            if (authResult?.error) {
                throw new Error(`Authentication failed: ${authResult.error.message || 'Please log in to Deriv'}`);
            }

            // The token's own application is whichever OAuth client issued the
            // grant, so app_get would describe that client's app — not
            // necessarily this one. app_list returns every application the
            // account owns, each with its numeric app_id and registered
            // redirect; THIS application is picked by its redirect.
            const listResponse = await analysis_api.api.send({ app_list: 1 });

            if (listResponse?.error) {
                throw new Error(listResponse.error.message || 'Failed to list Deriv applications');
            }

            const ownRow = selectOwnApplicationRow(
                listResponse?.app_list,
                configured.redirect_uri || DEFAULT_APP_SETTINGS.redirect_url
            );

            if (!ownRow || !Number.isFinite(Number(ownRow.app_id))) {
                throw new Error(
                    'This Deriv account has no application registered for the Premium redirect (…/premium/callback). Log in with the account that owns it.'
                );
            }

            const numericAppId = Number(ownRow.app_id);
            setPremiumAppId(numericAppId);
            setAppDetails({
                app_id: ownRow.app_id ?? configured.app_id,
                app_markup_percentage: ownRow.app_markup_percentage ?? configured.app_markup_percentage,
                name: ownRow.name || configured.name,
                redirect_uri: ownRow.redirect_uri || configured.redirect_uri,
                source: 'deriv',
            });
            return numericAppId;
        } catch (err) {
            console.error('Error fetching app details:', err);
            throw err;
        } finally {
            setAppDetailsLoading(false);
        }
    };

    const fetchMarkupStats = async (monthIndex: number, appIdOverride?: number | null) => {
        setMarkupStatsLoading(true);
        setError(null);
        try {
            const session = getActiveDerivStatisticsSession();

            if (!session) {
                throw new Error('Please log in to your Deriv account first to view markup statistics');
            }

            const numericAppId = appIdOverride ?? premiumAppId;
            if (!Number.isFinite(numericAppId)) {
                throw new Error(
                    'The Premium application could not be identified in this Deriv account, so the markup cannot be scoped to it.'
                );
            }

            const { date_from, date_to } = getDateRange(monthIndex);

            await analysis_api.init();
            if (!analysis_api.api) {
                throw new Error('Failed to initialize API connection');
            }

            const authResult = await analysis_api.api.authorize(session.token);
            if (authResult?.error) {
                throw new Error(`Authentication failed: ${authResult.error.message || 'Please log in to Deriv'}`);
            }

            // Deriv's app_markup_statistics reports per-application rows for
            // the whole developer account; the row of THIS application is
            // selected by its numeric app_id (see parseMarkupStatisticsForApp).
            const response = await analysis_api.api.send({
                app_markup_statistics: 1,
                date_from,
                date_to,
            });

            if (response?.error) {
                const message = String(response.error.message || 'Failed to fetch markup statistics.');
                if (/authoriz|permission|scope/i.test(message) || Number(response.error.code) === 401) {
                    setNeedsStatisticsAccess(true);
                }
                throw new Error(message);
            }

            setNeedsStatisticsAccess(false);
            window.sessionStorage.removeItem(STATISTICS_OAUTH_ATTEMPT_KEY);
            window.sessionStorage.removeItem(STATISTICS_AUTOCONNECT_ATTEMPT_KEY);
            setMarkupStats(parseMarkupStatisticsForApp(response, numericAppId));
        } catch (err) {
            console.error('Error fetching markup stats:', err);
            setError(err instanceof Error ? err.message : 'Failed to fetch markup statistics');
        } finally {
            setMarkupStatsLoading(false);
        }
    };

    const loadData = async () => {
        setError(null);
        let configured: AppDetails;
        try {
            configured = await loadConfiguredDetails();
        } catch (err) {
            setAppDetails(null);
            setMarkupStats(null);
            setError(
                `Protected app settings could not be loaded: ${err instanceof Error ? err.message : 'Please retry.'}`
            );
            return;
        }

        // Check if user is logged in before making API calls
        const session = getActiveDerivStatisticsSession();

        if (!session) {
            setAppDetails(configured);
            setMarkupStats(null);
            setError(
                'Configured details are shown. Log in to the Deriv developer account that owns the App ID to load live markup earnings.'
            );
            return;
        }

        let liveAppId: number | null = null;
        if (!appDetails) {
            try {
                liveAppId = await fetchAppDetails();
            } catch (err) {
                console.warn('Live app details are unavailable; continuing with configured details.', err);
                setAppDetails(configured);
            }
        }

        try {
            await fetchMarkupStats(selectedMonth, liveAppId ?? premiumAppId);
        } catch (err) {
            setMarkupStats(null);
            setError(
                `Configured details are shown. Live Deriv statistics unavailable: ${err instanceof Error ? err.message : 'Failed to load app statistics'}`
            );
        }
    };

    const reconnectForStatistics = async () => {
        try {
            // The statistics grant rides the main site's OAuth client (see
            // deriv-oauth.ts): Deriv's OAuth server rejects this app's own
            // client for the `payment` scope, while the main site admin's
            // client is allowed `trade payment application_read`. Same
            // origin, so the main /callback page exchanges the code exactly
            // as it does on dsmarttraders.com/admin_tz and lands back here.
            // Because that token therefore belongs to the main site's client,
            // this page identifies THIS application through app_list
            // (selectOwnApplicationRow) and scopes every statistic to it.
            setStoredStatisticsOauthReturnPath(STATISTICS_RETURN_PATH);
            window.sessionStorage.setItem(STATISTICS_OAUTH_ATTEMPT_KEY, 'true');
            window.location.assign(await generateDerivStatisticsOAuthUrl('trade payment application_read'));
        } catch (err) {
            window.sessionStorage.removeItem(STATISTICS_OAUTH_ATTEMPT_KEY);
            setError(err instanceof Error ? err.message : 'Could not start the Deriv statistics authorization.');
        }
    };

    // A valid admin session may automatically request the one additional read-only scope once.
    // The guard prevents redirect loops when permission is denied or the connected account is not the app owner.
    useEffect(() => {
        if (!needsStatisticsAccess || window.sessionStorage.getItem(STATISTICS_OAUTH_ATTEMPT_KEY) === 'true') return;
        void reconnectForStatistics();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [needsStatisticsAccess]);

    // Developer account already signed into deriv.com in this browser: bridge that
    // session in silently instead of demanding a manual reconnect. When no Deriv
    // session exists at all, the same redirect simply lands on Deriv's login page —
    // the destination the manual "Connect statistics access" button already leads
    // to — and the guard keeps this page loop-free for the rest of the session.
    useEffect(() => {
        if (
            !shouldAutoConnectDerivStatisticsSession(
                getActiveDerivStatisticsSession(),
                window.sessionStorage.getItem(STATISTICS_AUTOCONNECT_ATTEMPT_KEY) === 'true'
            )
        ) {
            return;
        }
        window.sessionStorage.setItem(STATISTICS_AUTOCONNECT_ATTEMPT_KEY, 'true');
        void reconnectForStatistics();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Handle month selection change
    const handleMonthChange = (item: TItem) => {
        if (!item || typeof item === 'string') return;
        const monthValue = item.value;
        if (monthValue !== undefined) {
            const monthIndex = parseInt(String(monthValue), 10);
            if (!isNaN(monthIndex) && monthIndex >= 0 && monthIndex <= 11) {
                setSelectedMonth(monthIndex);
            }
        }
    };

    // Load once on mount and again only when the active Deriv session changes.
    useEffect(() => {
        void loadData();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeLoginid, isAuthorized]);

    // A Deriv login or logout in another browser tab reflects here immediately:
    // the moment a developer account session lands in the browser's storage,
    // the statistics load on their own — no manual reload, no reconnect prompt.
    useEffect(() => {
        const sessionStorageKeys = ['accountsList', 'active_loginid', 'authToken', 'session_token', 'callback_token'];
        const handleSessionStorageChange = (event: StorageEvent) => {
            if (event.storageArea !== window.localStorage) return;
            if (event.key === null || sessionStorageKeys.includes(event.key)) void loadData();
        };
        window.addEventListener('storage', handleSessionStorageChange);
        return () => window.removeEventListener('storage', handleSessionStorageChange);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // When month changes, fetch new markup stats (but not app details)
    useEffect(() => {
        const session = getActiveDerivStatisticsSession();

        if (session && appDetails) {
            // Only fetch markup stats, app details are already loaded
            fetchMarkupStats(selectedMonth);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedMonth]);

    const isDerivLoggedIn = Boolean(getActiveDerivStatisticsSession());
    const isLoading = appDetailsLoading || markupStatsLoading;
    const displayDetails = getDisplayDetails();

    return (
        <div style={{ padding: '0' }}>
            {/* Header */}
            <div
                style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: '2.4rem',
                }}
            >
                <Text
                    as='h3'
                    size='l'
                    weight='bold'
                    style={{
                        color: 'var(--text-prominent)',
                    }}
                >
                    <Localize i18n_default_text='App Statistics' />
                </Text>
                <Button
                    onClick={loadData}
                    text='Refresh'
                    secondary
                    small
                    has_effect
                    disabled={isLoading || !isDerivLoggedIn}
                    style={{ marginTop: '2px' }}
                />
            </div>

            {/* Authentication Warning */}
            {!isDerivLoggedIn && (
                <div
                    style={{
                        padding: '1.6rem',
                        marginBottom: '2rem',
                        background: 'var(--general-main-2)',
                        borderRadius: '8px',
                        border: '1px solid var(--border-normal)',
                    }}
                >
                    <Text
                        size='s'
                        weight='bold'
                        style={{
                            marginBottom: '0.8rem',
                            color: 'var(--text-prominent)',
                        }}
                    >
                        <Localize i18n_default_text='Deriv Account Required' />
                    </Text>
                    <Text
                        size='xs'
                        style={{
                            color: 'var(--text-less-prominent)',
                        }}
                    >
                        <Localize i18n_default_text='To view app statistics and markup earnings, please log in to your Deriv account first. These statistics require access to your developer account data.' />
                    </Text>
                    <Button
                        onClick={reconnectForStatistics}
                        text='Connect statistics access'
                        secondary
                        small
                        style={{ marginTop: '1.2rem' }}
                    />
                </div>
            )}

            {error && (
                <div
                    style={{
                        padding: '1.2rem',
                        marginBottom: '2rem',
                        background: 'var(--general-main-2)',
                        borderRadius: '8px',
                        border: '1px solid var(--status-danger)',
                    }}
                >
                    <Text
                        size='s'
                        style={{
                            color: 'var(--status-danger)',
                        }}
                    >
                        {error}
                    </Text>
                    {needsStatisticsAccess && (
                        <Button
                            onClick={reconnectForStatistics}
                            text='Connect statistics access'
                            secondary
                            small
                            style={{ marginTop: '1.2rem' }}
                        />
                    )}
                </div>
            )}

            {/* App Details Section */}
            <div style={{ marginBottom: '3.2rem' }}>
                <Text
                    as='h4'
                    size='m'
                    weight='bold'
                    style={{
                        marginBottom: '1.6rem',
                        color: 'var(--text-prominent)',
                    }}
                >
                    <Localize i18n_default_text='Application Details' />
                </Text>
                <div style={{ display: 'flex', gap: '1.6rem', flexWrap: 'wrap' }}>
                    <AppDetailsCard
                        title='OAuth App ID'
                        value={displayDetails.app_id || DEFAULT_APP_SETTINGS.app_id}
                        loading={appDetailsLoading}
                    />
                    <AppDetailsCard
                        title='App Name'
                        value={displayDetails.name || DEFAULT_APP_SETTINGS.app_name}
                        loading={appDetailsLoading}
                    />
                    <AppDetailsCard
                        title='Markup Percentage'
                        value={`${displayDetails.app_markup_percentage ?? DEFAULT_APP_SETTINGS.app_markup_percentage}%`}
                        loading={appDetailsLoading}
                    />
                    <AppDetailsCard
                        title='OAuth Callback URL'
                        value={displayDetails.redirect_uri || DEFAULT_APP_SETTINGS.redirect_url}
                        loading={appDetailsLoading}
                    />
                    <AppDetailsCard
                        title='Details Source'
                        value={displayDetails.source === 'deriv' ? 'Deriv live API' : 'Configured admin settings'}
                        loading={appDetailsLoading}
                    />
                </div>
                <Text as='p' size='xs' style={{ marginTop: '1rem', color: 'var(--text-less-prominent)' }}>
                    Users authenticate through the configured OAuth App ID and callback URL.
                </Text>
            </div>

            {/* Markup Statistics Section */}
            <div>
                <div style={{ marginBottom: '2rem' }}>
                    <Text
                        as='h4'
                        size='m'
                        weight='bold'
                        style={{
                            marginBottom: '1rem',
                            color: 'var(--text-prominent)',
                        }}
                    >
                        <Localize i18n_default_text='Markup Earnings' />
                    </Text>

                    {/* Month Selector Dropdown */}
                    <div style={{ marginBottom: '1rem', maxWidth: '24rem' }}>
                        <Text
                            as='div'
                            size='xxs'
                            weight='bold'
                            style={{
                                marginBottom: '0.4rem',
                                color: 'var(--text-less-prominent)',
                                textTransform: 'uppercase',
                                letterSpacing: '0.08rem',
                            }}
                        >
                            <Localize i18n_default_text='Select Month' />
                        </Text>
                        <div style={{ width: '100%' }}>
                            <MonthSelectorAutocomplete
                                autoComplete='off'
                                className='app-statistics__month-selector'
                                inputMode='none'
                                readOnly
                                value={selectedMonthText}
                                list_items={monthOptions}
                                onItemSelection={handleMonthChange}
                                data_testid='dt_app_statistics_month_selector'
                                historyValue=''
                                input_id='month-selector-input'
                                dropdown_offset='0px'
                                list_height='200px'
                                list_portal_id=''
                                not_found_text='No months available'
                                onHideDropdownList={() => {}}
                                should_filter_by_char={false}
                                is_alignment_top={false}
                            />
                            <style>{`
                                .app-statistics__month-selector {
                                    width: 100%;
                                }
                                .app-statistics__month-selector .dc-autocomplete__input-field {
                                    width: 100%;
                                }
                            `}</style>
                        </div>
                    </div>

                    {/* Period Display */}
                    {(() => {
                        const dateRange = getDateRange(selectedMonth);
                        return (
                            <Text
                                size='s'
                                style={{
                                    color: 'var(--text-general)',
                                    display: 'block',
                                    marginBottom: '0.4rem',
                                }}
                            >
                                Period: {dateRange.display_from} - {dateRange.display_to}
                            </Text>
                        );
                    })()}
                    <Text
                        size='xs'
                        style={{
                            color: 'var(--text-less-prominent)',
                            display: 'block',
                        }}
                    >
                        <Localize i18n_default_text='Note: Deriv pays markup commissions around the 15th of each month' />
                    </Text>
                </div>

                <div style={{ display: 'flex', gap: '2rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                    <MarkupStatsCard
                        title='Total Markup Earnings'
                        amount={markupStats?.total_app_markup_usd}
                        transactions={markupStats?.total_transactions_count}
                        loading={markupStatsLoading}
                    />
                </div>
            </div>
        </div>
    );
};

export default AppStatistics;
