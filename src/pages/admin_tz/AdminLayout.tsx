import React, { useEffect, useRef, useState } from 'react';
import { Lightbulb, ShieldCheck } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import ThemeSelector, { getActiveThemePresetId } from '@/components/layout/footer/ThemeSelector';
import Button from '@/components/shared_ui/button';
import { ADMIN_TAB_NAMES, ADMIN_TABS } from '@/constants/admin-contents';
import useThemeSwitcher from '@/hooks/useThemeSwitcher';
import AdminLogin from '@/pages/admin/components/admin-login';
import { clearAdminSession, hasAdminSession, validateAdminSession } from '@/utils/supabase/adminSession';
import {
    LabelPairedBarsCaptionRegularIcon,
    LabelPairedBriefcaseCaptionRegularIcon,
    LabelPairedChartMixedCaptionRegularIcon,
    LabelPairedCircleUserCaptionRegularIcon,
    LabelPairedGearCaptionRegularIcon,
} from '@deriv/quill-icons';
import { useTranslations } from '@deriv-com/translations';
import BotsManagementPage from './pages/BotsManagementPage';
import PremiumAuditPage from './pages/premium/PremiumAuditPage';
import PremiumBillingPage from './pages/premium/PremiumBillingPage';
import AdminContactsPage from './pages/premium/AdminContactsPage';
import AdminPostsPage from './pages/premium/AdminPostsPage';
import AdminLearningMaterials from '@/components/premium/materials/AdminLearningMaterials';
import AdminSignalLabPage from './pages/premium/AdminSignalLabPage';
import PremiumClientsPage from './pages/premium/PremiumClientsPage';
import PremiumOverviewPage from './pages/premium/PremiumOverviewPage';
import PremiumSettingsPage from './pages/premium/PremiumSettingsPage';
import PremiumStrategiesPage from './pages/premium/PremiumStrategiesPage';
import PremiumTradingDeskPage from './pages/premium/PremiumTradingDeskPage';
import SettingsPage from './pages/SettingsPage';
import StatisticsPage from './pages/StatisticsPage';
import TradingLabConfigPage from './pages/TradingLabConfigPage';
import '../admin/admin.scss';
import './admin-layout.scss';

// Accepts /admin_tz, /adminTZ and their base-path variants (/premium/adminTZ).
const getAdminRoute = (pathname: string) => {
    const segments = pathname.split('/').filter(Boolean);
    const adminIndex = segments.findIndex(segment => segment.toLowerCase() === 'admintz' || segment.toLowerCase() === 'admin_tz');
    return adminIndex >= 0 ? `/${segments.slice(0, adminIndex + 1).join('/')}` : '/admin_tz';
};

const AdminLayout: React.FC = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { localize } = useTranslations();
    const adminRoute = getAdminRoute(location.pathname);
    const [activeTab, setActiveTab] = useState(0);
    const [isThemeSelectorOpen, setIsThemeSelectorOpen] = useState(false);
    const [activePresetId, setActivePresetId] = useState(getActiveThemePresetId);
    const [isLoggedIn, setIsLoggedIn] = useState(hasAdminSession);
    const { setThemePreset } = useThemeSwitcher();

    const onLogout = () => {
        clearAdminSession();
        setIsLoggedIn(false);
        navigate(adminRoute);
        navigate(`${adminRoute}#premium_overview`);
    };

    const onInstallAdminApp = () => {
        window.open('/admin-install.html', '_blank', 'noopener,noreferrer');
    };

    const onSelectThemePreset = (preset_id: string) => {
        setThemePreset(preset_id);
        setActivePresetId(preset_id);
    };

    // Handle tab changes with hash-based navigation
    const handleTabChange = (tab_index: number) => {
        setActiveTab(tab_index);
        const tab_name = ADMIN_TAB_NAMES[tab_index];
        navigateToTab(tab_name, tab_index);
    };

    // Navigate to specific admin tab with hash-based routing
    const navigateToTab = (tab_name: string, _tab_index: number) => {
        navigate(`${adminRoute}#${tab_name}`, { replace: true });
    };

    // Update active tab based on current hash (legacy hashes fail closed)
    useEffect(() => {
        const current_hash = location.hash.replace('#', '') as string;
        const name_index = (ADMIN_TAB_NAMES as readonly string[]).indexOf(current_hash);
        if (name_index >= 0 && name_index !== ADMIN_TABS.PREMIUM_SIGNALS) {
            setActiveTab(name_index);
        } else {
            // Excluded (competitions / mobile-payments) or unknown hash → overview
            setActiveTab(ADMIN_TABS.PREMIUM_OVERVIEW);
            navigate(`${adminRoute}#premium_overview`, { replace: true });
        }
    }, [location.hash, navigate, adminRoute]);

    useEffect(() => {
        validateAdminSession().then(setIsLoggedIn);
    }, []);

    // Navigation reveal (owner requirement: "as long as I keep clicking from
    // left to right the navigation should keep revealing what's on the right
    // side"). The main site admin's tab strip holds only seven tabs, so they
    // all fit and every tab stays reachable. This console has thirteen tabs
    // with the same strip styles, so the strip overflows — every activation
    // therefore scrolls the active tab into view, reproducing the main site's
    // observable behaviour: clicking through the strip keeps revealing what
    // sits to its right and nothing becomes unreachable.
    const activeTabRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        activeTabRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }, [activeTab]);

    if (!isLoggedIn) {
        return <AdminLogin onLoginSuccess={() => setIsLoggedIn(true)} />;
    }

    const tabs = [
        { id: ADMIN_TABS.PREMIUM_OVERVIEW, icon: <LabelPairedChartMixedCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Command Center') },
        { id: ADMIN_TABS.PREMIUM_CLIENTS, icon: <LabelPairedCircleUserCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Clients') },
        { id: ADMIN_TABS.PREMIUM_BILLING, icon: <LabelPairedBriefcaseCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Payments & Codes') },
        { id: ADMIN_TABS.PREMIUM_TRADING, icon: <LabelPairedBarsCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Trading Desk') },
        { id: ADMIN_TABS.PREMIUM_AUDIT, icon: <ShieldCheck size={20} color='var(--text-general)' aria-hidden='true' />, label: localize('Audit & Security') },
        { id: ADMIN_TABS.PREMIUM_CONTACTS, icon: <LabelPairedGearCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Contact Channels') },
        { id: ADMIN_TABS.PREMIUM_POSTS, icon: <LabelPairedGearCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Premium Posts') },
        { id: ADMIN_TABS.PREMIUM_LEARNING_MATERIALS, icon: <Lightbulb size={20} />, label: localize('Learning Materials') },
        { id: ADMIN_TABS.SIGNAL_LAB, icon: <LabelPairedBarsCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Signal Lab') },
        { id: ADMIN_TABS.STATICS, icon: <LabelPairedChartMixedCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Statistics') },
        { id: ADMIN_TABS.BOTS_MANAGEMENT, icon: <LabelPairedBriefcaseCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Bots Management') },
        { id: ADMIN_TABS.TRADING_LAB, icon: <LabelPairedBarsCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Trading Lab Histogram Configuration') },
        { id: ADMIN_TABS.SETTINGS, icon: <LabelPairedGearCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Settings') },
        { id: ADMIN_TABS.PREMIUM_SETTINGS, icon: <LabelPairedGearCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />, label: localize('Premium Settings') },
        { id: ADMIN_TABS.STRATEGIES, icon: <Lightbulb size={20} color='var(--text-general)' />, label: localize('Strategies') },
    ];

    return (
        <div className='admin admin-layout'>
            {/* Fixed Header */}
            <div className='admin-layout__header'>
                <div className='admin-layout__header-left'>
                    <h1 className='admin__title'>{localize('Smart Traders Premium — Admin Control Center')}</h1>
                </div>
                <div className='admin-layout__header-right'>
                    <Button
                        onClick={() => setIsThemeSelectorOpen(true)}
                        text={localize('Color Themes')}
                        secondary
                        small
                    />
                    <Button onClick={onInstallAdminApp} text={localize('Install Admin App')} secondary small />
                    <Button onClick={onLogout} text={localize('Logout')} secondary small />
                </div>
            </div>
            {isThemeSelectorOpen && (
                <ThemeSelector
                    activePresetId={activePresetId}
                    onClose={() => setIsThemeSelectorOpen(false)}
                    onSelect={onSelectThemePreset}
                />
            )}

            {/* Fixed Navigation Tabs */}
            <div className='admin-layout__navigation'>
                <div className='admin-layout__tabs'>
                    {tabs.map(tab => (
                        <div
                            key={tab.id}
                            ref={activeTab === tab.id ? activeTabRef : undefined}
                            className={`admin-layout__tab ${activeTab === tab.id ? 'admin-layout__tab--active' : ''}`}
                            onClick={() => handleTabChange(tab.id)}
                        >
                            {tab.icon}
                            <span>{tab.label}</span>
                        </div>
                    ))}
                </div>
            </div>
            <div className='admin-layout__content'>
                {activeTab === ADMIN_TABS.PREMIUM_OVERVIEW && <PremiumOverviewPage />}
                {activeTab === ADMIN_TABS.PREMIUM_CLIENTS && <PremiumClientsPage />}
                {activeTab === ADMIN_TABS.PREMIUM_BILLING && <PremiumBillingPage />}
                {activeTab === ADMIN_TABS.PREMIUM_TRADING && <PremiumTradingDeskPage />}
                {activeTab === ADMIN_TABS.PREMIUM_AUDIT && <PremiumAuditPage />}
                {activeTab === ADMIN_TABS.PREMIUM_CONTACTS && <AdminContactsPage />}
                {activeTab === ADMIN_TABS.PREMIUM_POSTS && <AdminPostsPage />}
                {activeTab === ADMIN_TABS.PREMIUM_LEARNING_MATERIALS && <AdminLearningMaterials />}
                {activeTab === ADMIN_TABS.SIGNAL_LAB && <AdminSignalLabPage />}
                {activeTab === ADMIN_TABS.PREMIUM_SETTINGS && <PremiumSettingsPage />}
                {activeTab === ADMIN_TABS.STATICS && <StatisticsPage />}
                {activeTab === ADMIN_TABS.BOTS_MANAGEMENT && <BotsManagementPage />}
                {activeTab === ADMIN_TABS.TRADING_LAB && <TradingLabConfigPage />}
                {activeTab === ADMIN_TABS.SETTINGS && <SettingsPage />}
                {activeTab === ADMIN_TABS.STRATEGIES && <PremiumStrategiesPage />}
            </div>
        </div>
    );
};

export default AdminLayout;
