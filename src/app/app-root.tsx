import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import ErrorBoundary from '@/components/error-component/error-boundary';
import ErrorComponent from '@/components/error-component/error-component';
import RiskDisclaimerDialog from '@/components/risk-disclaimer-dialog';
import { api_base } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import { useApiBase } from '@/hooks/useApiBase';
import { useInitialization } from '@/contexts/initialization-context';
import { upsertUserActivity } from '@/utils/supabase/userActivity';
import type { WorkspaceReadiness } from './workspace-readiness';
import './app-root.scss';

const AppContent = lazy(() => import('./app-content'));
const ACTIVITY_HEARTBEAT_INTERVAL_MS = 10 * 60 * 1000;

const ErrorComponentWrapper = observer(() => {
    const { common } = useStore();

    if (!common.error) return null;

    return (
        <ErrorComponent
            header={common.error?.header}
            message={common.error?.message}
            redirect_label={common.error?.redirect_label}
            redirectOnClick={common.error?.redirectOnClick}
            should_clear_error_on_click={common.error?.should_clear_error_on_click}
            setError={common.setError}
            redirect_to={common.error?.redirect_to}
            should_redirect={common.error?.should_redirect}
        />
    );
});

const AppRoot = ({ active = true }: { active?: boolean }) => {
    const api_base_initialized = useRef(false);
    const workspaceReadiness = useRef<WorkspaceReadiness | null>(null);
    const [is_api_initialized, setIsApiInitialized] = useState(false);
    const { isAuthorized } = useApiBase();
    const { setApiInitialized, setStoreReady } = useInitialization();
    const store = useStore();

    // Initialize API
    useEffect(() => {
        const timeoutId = setTimeout(() => {
            if (!is_api_initialized) {
                setIsApiInitialized(true);
                setApiInitialized(true);
            }
        }, 5000);

        const initializeApi = async () => {
            if (!api_base_initialized.current) {
                try {
                    await api_base.init();
                    api_base_initialized.current = true;
                } catch (error) {
                    console.error('API initialization failed:', error);
                    api_base_initialized.current = false;
                } finally {
                    setIsApiInitialized(true);
                    setApiInitialized(true);
                    clearTimeout(timeoutId); // Clear timeout if API init completes
                }
            }
        };

        initializeApi();
        return () => clearTimeout(timeoutId);
    }, [setApiInitialized]);

    // Update store ready state in context
    useEffect(() => {
        if (store) {
            setStoreReady(true);
        }
    }, [store, setStoreReady]);

    // Keep authenticated sessions current for the admin's 30-minute activity window.
    useEffect(() => {
        if (!active || !is_api_initialized || !isAuthorized) return;

        const reportActivity = () => {
            void upsertUserActivity(true);
        };

        reportActivity();
        const heartbeatId = window.setInterval(reportActivity, ACTIVITY_HEARTBEAT_INTERVAL_MS);
        const handleVisibilityChange = () => {
            if (!document.hidden) reportActivity();
        };

        window.addEventListener('focus', reportActivity);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            window.clearInterval(heartbeatId);
            window.removeEventListener('focus', reportActivity);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [active, is_api_initialized, isAuthorized]);

    // Keep the initialized shell warm across Guides and Materials only.
    // Let the entire interactive workspace unmount so background polling,
    // trade widgets, subscriptions and body portals keep their old lifecycle.
    if (!active || !store || !is_api_initialized) {
        return null;
    }

    return (
        <Suspense fallback={null}>
            <ErrorBoundary root_store={store}>
                <ErrorComponentWrapper />
                <RiskDisclaimerDialog />
                <AppContent workspaceReadiness={workspaceReadiness} />
            </ErrorBoundary>
        </Suspense>
    );
};

export default AppRoot;
