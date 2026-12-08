import { isVerifiedPremiumDerivAccount, premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { lazy, Suspense } from 'react';
import React from 'react';
import { createBrowserRouter, createRoutesFromElements, Route, RouterProvider, Outlet } from 'react-router-dom';
import LocalStorageSyncWrapper from '@/components/localStorage-sync-wrapper';
import RoutePromptDialog from '@/components/route-prompt-dialog';
import { crypto_currencies_display_order, fiat_currencies_display_order } from '@/components/shared';
import { StoreProvider } from '@/hooks/useStore';
import CallbackPage from '@/pages/callback';
import Endpoint from '@/pages/endpoint';
const AdminLayout = lazy(() => import('@/pages/admin_tz/AdminLayout'));
const BotsManagementPage = lazy(() => import('@/pages/admin_tz/pages/BotsManagementPage'));
const StatisticsPage = lazy(() => import('@/pages/admin_tz/pages/StatisticsPage'));
import MarketingLayout from '@/pages/marketing/MarketingLayout';
import MarketingHome from '@/pages/marketing/MarketingHome';
import MarketingServices from '@/pages/marketing/MarketingServices';
import MarketingHowItWorks from '@/pages/marketing/MarketingHowItWorks';
import MarketingContact from '@/pages/marketing/MarketingContact';
import MarketingApply from '@/pages/marketing/MarketingApply';
import MarketingTerms from '@/pages/marketing/MarketingTerms';
import MarketingPrivacy from '@/pages/marketing/MarketingPrivacy';
import { TAuthData } from '@/types/api-types';
import { initializeI18n, TranslationProvider } from '@deriv-com/translations';
import CoreStoreProvider from './CoreStoreProvider';
import MemberHomeLayout from './member-home-layout';
import { applyThemePreset, getActiveAppThemePresetId } from '@/utils/theme-presets';
import './app-root.scss';

const Layout = lazy(() => import('../components/layout'));
const GuidesPage = lazy(() => import('../pages/guides/guides-page'));
const LearningMaterials = lazy(() => import('../components/premium/materials/LearningMaterials'));
const TutorialsPage = lazy(() => import('../pages/tutorials/tutorials-page'));

const { TRANSLATIONS_CDN_URL, R2_PROJECT_NAME, CROWDIN_BRANCH_NAME } = process.env;
const i18nInstance = initializeI18n({
    cdnUrl: `${TRANSLATIONS_CDN_URL || 'https://translations.deriv.com'}/${R2_PROJECT_NAME}/${CROWDIN_BRANCH_NAME}`,
});

const router = createBrowserRouter(
    createRoutesFromElements(
        <Route
            path='/'
            element={
                <Suspense
                    fallback={null}
                >
                    <TranslationProvider defaultLang='EN' i18nInstance={i18nInstance}>
                        <StoreProvider>
                            <LocalStorageSyncWrapper>
                                <RoutePromptDialog />
                                <CoreStoreProvider>
                                    <Outlet />
                                </CoreStoreProvider>
                            </LocalStorageSyncWrapper>
                        </StoreProvider>
                    </TranslationProvider>
                </Suspense>
            }
        >
            {/* Public marketing layer — no authentication required. */}
            <Route element={<MarketingLayout />}>
                <Route index element={<MarketingHome />} />
                <Route path='services' element={<MarketingServices />} />
                <Route path='how-it-works' element={<MarketingHowItWorks />} />
                <Route path='contact' element={<MarketingContact />} />
                <Route path='apply' element={<MarketingApply />} />
                <Route path='terms' element={<MarketingTerms />} />
                <Route path='privacy' element={<MarketingPrivacy />} />
            </Route>
            {/* Member application shell — premium-gated. */}
            <Route element={<Layout />}>
                <Route element={<MemberHomeLayout />}>
                    <Route path='home' element={null} />
                    <Route path='guides' element={<GuidesPage />} />
                    <Route path='materials' element={<LearningMaterials />} />
                </Route>
                <Route path='tutorials' element={<TutorialsPage />} />
                <Route path='endpoint' element={<Endpoint />} />
            </Route>
            <Route path='callback' element={<CallbackPage />} />
            <Route path='admin_tz' element={<AdminLayout />}>
                <Route index element={<BotsManagementPage />} />
                <Route path='bots_management' element={<BotsManagementPage />} />
                <Route path='statics' element={<StatisticsPage />} />
            </Route>
            {/* Owner-approved Premium admin path (dsmarttraders.com/premium/adminTZ).
                Both spellings share the same Control Center component. */}
            <Route path='adminTZ' element={<AdminLayout />}>
                <Route index element={<BotsManagementPage />} />
                <Route path='bots_management' element={<BotsManagementPage />} />
                <Route path='statics' element={<StatisticsPage />} />
            </Route>
            <Route path='admin_tz' element={<AdminLayout />} />
        </Route>
    ),
    {
        basename: process.env.PREMIUM_BASE_PATH || '/premium',
        future: {
            v7_startTransition: true,
        },
    } as unknown as Parameters<typeof createBrowserRouter>[1]
);

function App() {
    // Public and Admin routes do not mount the member app's MainBody.
    React.useLayoutEffect(() => {
        applyThemePreset(getActiveAppThemePresetId());
    }, []);

    React.useEffect(() => {
        // Wrap async logic in an async function
        const handleAccountSwitching = async () => {
            if (!isVerifiedPremiumDerivAccount(
                localStorage.getItem(premiumDerivKey('authToken')),
                localStorage.getItem(premiumDerivKey('active_loginid'))
            )) return;

            // Check if we just completed first account selection in AuthWrapper
            const firstAccountSelected = sessionStorage.getItem(premiumDerivKey('first_account_selected'));
            const firstAccountLoginid = sessionStorage.getItem(premiumDerivKey('first_account_loginid'));
            
            // If first account selection just happened, respect it and don't override
            if (firstAccountSelected === 'true' && firstAccountLoginid) {
                // Clear the flag so future explicit account switches can work
                sessionStorage.removeItem(premiumDerivKey('first_account_selected'));
                return;
            }
            
            // Check if this is an explicit account switch (user navigated with account parameter)
            const isExplicitSwitch = sessionStorage.getItem(premiumDerivKey('explicit_account_switch')) === 'true';
            
            const accounts_list = localStorage.getItem(premiumDerivKey('accountsList'));
            const client_accounts = localStorage.getItem(premiumDerivKey('clientAccounts'));
            const url_params = new URLSearchParams(window.location.search);
            const account_currency = url_params.get('account');
            const validCurrencies = [...fiat_currencies_display_order, ...crypto_currencies_display_order];

            const is_valid_currency = account_currency && validCurrencies.includes(account_currency?.toUpperCase());

            if (!accounts_list || !client_accounts) return;
            
            // Only proceed with URL parameter logic if this is an explicit account switch
            // or if no active account is currently set
            const currentActiveLoginid = localStorage.getItem(premiumDerivKey('active_loginid'));
            if (currentActiveLoginid && !isExplicitSwitch) {
                return;
            }

            if (!account_currency) {
                sessionStorage.removeItem(premiumDerivKey('explicit_account_switch'));
                return;
            }

            try {
                JSON.parse(accounts_list);
                const parsed_client_accounts = JSON.parse(client_accounts) as TAuthData['account_list'];

                const switchToAccount = async (loginid: string, _reason: string) => {
                    // Use ClientStore to switch account (single source of truth)
                    try {
                        const { default: ClientStore } = await import('@/stores/client-store');
                        const clientStore = new ClientStore();
                        await clientStore.switchAccount(loginid);
                    } catch (error) {
                        console.error('Failed to switch account via URL parameter:', error);
                    }
                    
                    // Clear explicit switch flag
                    sessionStorage.removeItem(premiumDerivKey('explicit_account_switch'));
                };

                const isDemoAccount = (loginid: string, account?: any) =>
                    loginid?.startsWith('VR') ||
                    account?.is_virtual === 1 ||
                    account?.is_virtual === true ||
                    `${account?.account_type || account?.type || ''}`.toLowerCase() === 'demo';

                // Handle demo account
                if (account_currency?.toUpperCase() === 'DEMO') {
                    const demo_account = Object.entries(parsed_client_accounts).find(([loginid, account]) =>
                        isDemoAccount(loginid, account)
                    );

                    if (demo_account) {
                        const [loginid] = demo_account;
                        await switchToAccount(loginid, 'URL parameter demo account switch');
                        return;
                    }
                }

                // Handle real account with valid currency
                if (account_currency?.toUpperCase() !== 'DEMO' && is_valid_currency) {
                    const real_account = Object.entries(parsed_client_accounts).find(
                        ([loginid, account]) =>
                            !isDemoAccount(loginid, account) &&
                            account.currency?.toUpperCase() === account_currency?.toUpperCase()
                    );

                    if (real_account) {
                        const [loginid] = real_account;
                        await switchToAccount(loginid, 'URL parameter currency-based account switch');
                        return;
                    }
                }
            } catch (e) {
                console.warn('Error in App.tsx account selection logic:', e); // eslint-disable-line no-console
            }
        };

        // Call the async function
        handleAccountSwitching();
    }, []);

    return <RouterProvider router={router} />;
}

export default App;
