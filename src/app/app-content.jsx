import React, { useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import { ToastContainer } from 'react-toastify';
import AuthLoadingWrapper from '@/components/auth-loading-wrapper';
import { getUrlBase } from '@/components/shared';
import TransactionDetailsModal from '@/components/transaction-details';
import { useInitialization } from '@/contexts/initialization-context';
import { api_base, ApiHelpers, ServerTime } from '@/external/bot-skeleton';
import { V2GetActiveToken } from '@/external/bot-skeleton/services/api/appId';
import {
    CONNECTION_STATUS,
    connectionStatus$,
    isAuthorized$,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import useDevMode from '@/hooks/useDevMode';
import useIntercom from '@/hooks/useIntercom';
import { useStore } from '@/hooks/useStore';
import useThemeSwitcher from '@/hooks/useThemeSwitcher';
import useTrackjs from '@/hooks/useTrackjs';
import { setSmartChartsPublicPath } from '@deriv-com/derivatives-charts';
import { ThemeProvider } from '@deriv-com/quill-ui';
import { localize } from '@deriv-com/translations';
import Audio from '../components/audio';
import BlocklyLoading from '../components/blockly-loading';
import BotStopped from '../components/bot-stopped';
import BotBuilder from '../pages/bot-builder';
import Main from '../pages/main';
import { usePremiumAccess } from '../components/premium/premium-context';
import './app.scss';
import 'react-toastify/dist/ReactToastify.css';
import '../components/bot-notification/bot-notification.scss';

// The Bot Builder workspace is premium-gated: it renders only for members with
// approved access (the gate mirrors the server-side entitlement check).
const PremiumBotBuilderMount = () => {
    const { state } = usePremiumAccess();
    if (state !== 'approved') return null;
    return <BotBuilder />;
};

const snapshotWorkspace = (client, symbols) => ({
    loginid: client.loginid,
    api: api_base.api,
    connection: api_base.api?.connection,
    symbols,
});

const canReuseWorkspace = (snapshot, client) =>
    Boolean(
        snapshot?.loginid &&
        client.is_logged_in &&
        client.loginid === snapshot.loginid &&
        isAuthorized$.getValue() &&
        connectionStatus$.getValue() === CONNECTION_STATUS.OPENED &&
        snapshot.api &&
        api_base.api === snapshot.api &&
        api_base.api?.connection === snapshot.connection &&
        ApiHelpers.instance?.active_symbols === snapshot.symbols &&
        snapshot.symbols?.is_initialised &&
        snapshot.symbols.active_symbols?.length
    );

/**
 * @param {{ workspaceReadiness: import('react').MutableRefObject<import('./workspace-readiness').WorkspaceReadiness | null> }} props
 */
function AppContent({ workspaceReadiness }) {
    const store = useStore();
    const { app, transactions, common, client } = store;
    const [is_api_initialized, setIsApiInitialized] = React.useState(false);
    const [is_loading, setIsLoading] = React.useState(() => !canReuseWorkspace(workspaceReadiness?.current, client));
    const { is_dark_mode_on } = useThemeSwitcher();
    const { setAppContentReady, setLoadingMessage } = useInitialization();

    const { recovered_transactions, recoverPendingContracts } = transactions;
    const is_subscribed_to_msg_listener = React.useRef(false);
    const msg_listener = React.useRef(null);
    const { connectionStatus } = useApiBase();
    const { initTrackJS } = useTrackjs();

    // Initialize dev mode keyboard shortcuts
    useDevMode();

    React.useEffect(() => {
        initTrackJS(client.loginid);
    }, [client.loginid, initTrackJS]);

    const token = V2GetActiveToken() ?? null;
    useIntercom(token);

    useEffect(() => {
        const markApiReady = () => {
            setIsApiInitialized(true);
            common.setSocketOpened(true);
        };

        if (connectionStatus === CONNECTION_STATUS.OPENED) {
            markApiReady();
        } else if (api_base?.api?.connection?.readyState === WebSocket.OPEN) {
            markApiReady();
        } else if (connectionStatus !== CONNECTION_STATUS.OPENED) {
            common.setSocketOpened(false);
        }

        const fallbackTimer = setTimeout(() => {
            markApiReady();
        }, 5000);

        return () => clearTimeout(fallbackTimer);
    }, [common, connectionStatus]);

    const { current_language } = common;
    const html = document.documentElement;
    React.useEffect(() => {
        html?.setAttribute('lang', current_language.toLowerCase());
        html?.setAttribute('dir', current_language.toLowerCase() === 'ar' ? 'rtl' : 'ltr');
    }, [current_language, html]);

    const handleMessage = React.useCallback(
        ({ data }) => {
            if (data?.msg_type === 'proposal_open_contract' && !data?.error) {
                const { proposal_open_contract } = data;
                if (
                    proposal_open_contract?.status !== 'open' &&
                    !recovered_transactions?.includes(proposal_open_contract?.contract_id)
                ) {
                    recoverPendingContracts(proposal_open_contract);
                }
            }
        },
        [recovered_transactions, recoverPendingContracts]
    );

    React.useEffect(() => {
        setSmartChartsPublicPath(getUrlBase('/js/smartcharts/'));
    }, []);

    React.useEffect(() => {
        // Check if api is initialized and then subscribe to the api messages
        // Also we should only subscribe to the messages once user is logged in
        // And is not already subscribed to the messages
        if (!is_subscribed_to_msg_listener.current && client.is_logged_in && is_api_initialized && api_base?.api) {
            is_subscribed_to_msg_listener.current = true;
            msg_listener.current = api_base.api.onMessage()?.subscribe(handleMessage);
        }
        return () => {
            if (is_subscribed_to_msg_listener.current && msg_listener.current) {
                is_subscribed_to_msg_listener.current = false;
                msg_listener.current.unsubscribe?.();
            }
        };
    }, [is_api_initialized, client.is_logged_in, client.loginid, handleMessage, connectionStatus]);

    const init = () => {
        ServerTime.init(common);
        app.setDBotEngineStores();
        ApiHelpers.setInstance(app.api_helpers_store);
    };

    React.useEffect(() => {
        if (!is_api_initialized) return undefined;
        init();

        // Only a successfully loaded snapshot for this exact authorized
        // account, API connection and symbol cache can skip the cold wait.
        if (canReuseWorkspace(workspaceReadiness?.current, client)) {
            setIsLoading(false);
            setAppContentReady(true);
            setLoadingMessage(null);
            return undefined;
        }

        if (workspaceReadiness) workspaceReadiness.current = null;
        setIsLoading(true);
        setLoadingMessage(localize('Initializing Deriv Bot account...'));
        let cancelled = false;
        let intervalId;
        let timeoutId;
        const complete = () => {
            if (cancelled) return;
            setIsLoading(false);
            setAppContentReady(true);
            setLoadingMessage(null);
        };

        const retrieveActiveSymbols = () => {
            const symbols = ApiHelpers.instance.active_symbols;
            const candidate = snapshotWorkspace(client, symbols);
            Promise.race([
                symbols.retrieveActiveSymbols(true),
                new Promise(resolve => { timeoutId = setTimeout(resolve, 8000); }),
            ]).then(result => {
                if (!cancelled && Array.isArray(result) && result.length &&
                    canReuseWorkspace(candidate, client) && workspaceReadiness) {
                    workspaceReadiness.current = candidate;
                }
            }).catch(() => {
                // A failed or timed-out load still releases the visible loader
                // as before, but must never be recorded as warm.
            }).finally(() => {
                clearTimeout(timeoutId);
                complete();
            });
        };

        if (ApiHelpers.instance?.active_symbols) {
            retrieveActiveSymbols();
        } else {
            let attempts = 0;
            intervalId = setInterval(() => {
                attempts++;
                if (ApiHelpers.instance?.active_symbols) {
                    clearInterval(intervalId);
                    retrieveActiveSymbols();
                } else if (attempts >= 10) {
                    clearInterval(intervalId);
                    complete();
                }
            }, 1000);
        }

        return () => {
            cancelled = true;
            clearInterval(intervalId);
            clearTimeout(timeoutId);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [is_api_initialized, client.loginid, client.is_logged_in]);

    if (common?.error) return null;

    // Don't render until loading is complete (persistent splash screen handles display)
    if (is_loading) {
        return null;
    }

    return (
        <AuthLoadingWrapper>
            <ThemeProvider theme={is_dark_mode_on ? 'dark' : 'light'}>
                <BlocklyLoading />
                <div className='bot-dashboard bot' data-testid='dt_bot_dashboard'>
                    <Audio />
                    <Main />
                    <PremiumBotBuilderMount />
                    <BotStopped />
                    <TransactionDetailsModal />
                    <ToastContainer limit={3} draggable={false} />
                </div>
            </ThemeProvider>
        </AuthLoadingWrapper>
    );
}

export default observer(AppContent);
