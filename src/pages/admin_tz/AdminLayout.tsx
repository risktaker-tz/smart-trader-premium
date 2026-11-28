import React, { useEffect, useState } from 'react';
import { Lightbulb, Trophy, Wallet } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import ThemeSelector, { getActiveThemePresetId } from '@/components/layout/footer/ThemeSelector';
import Button from '@/components/shared_ui/button';
import { ADMIN_TAB_NAMES, ADMIN_TABS } from '@/constants/admin-contents';
import useThemeSwitcher from '@/hooks/useThemeSwitcher';
import AdminLogin from '@/pages/admin/components/admin-login';
import CompetitionManagement from '@/pages/admin/components/competition-management';
import RecommendedStrategiesManagement from '@/pages/admin/components/recommended-strategies-management';
import { clearAdminSession, hasAdminSession, validateAdminSession } from '@/utils/supabase/adminSession';
import {
    LabelPairedBarsCaptionRegularIcon,
    LabelPairedBriefcaseCaptionRegularIcon,
    LabelPairedChartMixedCaptionRegularIcon,
    LabelPairedGearCaptionRegularIcon,
} from '@deriv/quill-icons';
import { useTranslations } from '@deriv-com/translations';
import BotsManagementPage from './pages/BotsManagementPage';
import MobilePaymentsDashboardPage from './pages/MobilePaymentsDashboardPage';
import SettingsPage from './pages/SettingsPage';
import StatisticsPage from './pages/StatisticsPage';
import TradingLabConfigPage from './pages/TradingLabConfigPage';
import '../admin/admin.scss';
import './admin-layout.scss';

const ADMIN_ROUTE = '/admin_tz';

const AdminLayout: React.FC = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { localize } = useTranslations();
    const [activeTab, setActiveTab] = useState(0);
    const [isThemeSelectorOpen, setIsThemeSelectorOpen] = useState(false);
    const [activePresetId, setActivePresetId] = useState(getActiveThemePresetId);
    const [isLoggedIn, setIsLoggedIn] = useState(hasAdminSession);
    const { setThemePreset } = useThemeSwitcher();

    const onLogout = () => {
        clearAdminSession();
        setIsLoggedIn(false);
        navigate(ADMIN_ROUTE);
        navigate(`${ADMIN_ROUTE}#bots_management`);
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
        navigate(`${ADMIN_ROUTE}#${tab_name}`, { replace: true });
    };

    // Update active tab based on current hash
    useEffect(() => {
        const current_hash = location.hash.replace('#', '');
        if (current_hash === 'bots_management') {
            setActiveTab(ADMIN_TABS.BOTS_MANAGEMENT);
        } else if (current_hash === 'trading_lab') {
            setActiveTab(ADMIN_TABS.TRADING_LAB);
        } else if (current_hash === 'statics') {
            setActiveTab(ADMIN_TABS.STATICS);
        } else if (current_hash === 'settings') {
            setActiveTab(ADMIN_TABS.SETTINGS);
        } else if (current_hash === 'competitions') {
            setActiveTab(ADMIN_TABS.COMPETITIONS);
        } else if (current_hash === 'strategies') {
            setActiveTab(ADMIN_TABS.STRATEGIES);
        } else if (current_hash === 'mobile-payments') {
            setActiveTab(ADMIN_TABS.MOBILE_PAYMENTS);
        } else {
            // Default to bots management if no hash
            setActiveTab(ADMIN_TABS.BOTS_MANAGEMENT);
            navigate(`${ADMIN_ROUTE}#bots_management`, { replace: true });
        }
    }, [location.hash, navigate]);

    useEffect(() => {
        validateAdminSession().then(setIsLoggedIn);
    }, []);

    if (!isLoggedIn) {
        return <AdminLogin onLoginSuccess={() => setIsLoggedIn(true)} />;
    }

    return (
        <div className='admin admin-layout'>
            {/* Fixed Header */}
            <div className='admin-layout__header'>
                <div className='admin-layout__header-left'>
                    <h1 className='admin__title'>{localize('Admin Panel')}</h1>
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
                    <div
                        className={`admin-layout__tab ${activeTab === ADMIN_TABS.BOTS_MANAGEMENT ? 'admin-layout__tab--active' : ''}`}
                        onClick={() => handleTabChange(ADMIN_TABS.BOTS_MANAGEMENT)}
                    >
                        <LabelPairedBriefcaseCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />
                        <span>{localize('Bots Management')}</span>
                    </div>
                    <div
                        className={`admin-layout__tab ${activeTab === ADMIN_TABS.TRADING_LAB ? 'admin-layout__tab--active' : ''}`}
                        onClick={() => handleTabChange(ADMIN_TABS.TRADING_LAB)}
                    >
                        <LabelPairedBarsCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />
                        <span>{localize('Trading Lab Histogram Configuration')}</span>
                    </div>
                    <div
                        className={`admin-layout__tab ${activeTab === ADMIN_TABS.STATICS ? 'admin-layout__tab--active' : ''}`}
                        onClick={() => handleTabChange(ADMIN_TABS.STATICS)}
                    >
                        <LabelPairedChartMixedCaptionRegularIcon
                            height='20px'
                            width='20px'
                            fill='var(--text-general)'
                        />
                        <span>{localize('Statistics')}</span>
                    </div>
                    <div
                        className={`admin-layout__tab ${activeTab === ADMIN_TABS.SETTINGS ? 'admin-layout__tab--active' : ''}`}
                        onClick={() => handleTabChange(ADMIN_TABS.SETTINGS)}
                    >
                        <LabelPairedGearCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />
                        <span>{localize('Settings')}</span>
                    </div>
                    <div
                        className={`admin-layout__tab ${activeTab === ADMIN_TABS.COMPETITIONS ? 'admin-layout__tab--active' : ''}`}
                        onClick={() => handleTabChange(ADMIN_TABS.COMPETITIONS)}
                    >
                        <Trophy size={20} color='var(--text-general)' />
                        <span>{localize('Competitions')}</span>
                    </div>
                    <div
                        className={`admin-layout__tab ${activeTab === ADMIN_TABS.STRATEGIES ? 'admin-layout__tab--active' : ''}`}
                        onClick={() => handleTabChange(ADMIN_TABS.STRATEGIES)}
                    >
                        <Lightbulb size={20} color='var(--text-general)' />
                        <span>{localize('Strategies')}</span>
                    </div>
                    <div
                        className={`admin-layout__tab ${activeTab === ADMIN_TABS.MOBILE_PAYMENTS ? 'admin-layout__tab--active' : ''}`}
                        onClick={() => handleTabChange(ADMIN_TABS.MOBILE_PAYMENTS)}
                    >
                        <Wallet size={20} color='var(--text-general)' />
                        <span>{localize('Mobile Services')}</span>
                    </div>
                </div>
            </div>
            <div className='admin-layout__content'>
                {activeTab === ADMIN_TABS.BOTS_MANAGEMENT && <BotsManagementPage />}
                {activeTab === ADMIN_TABS.TRADING_LAB && <TradingLabConfigPage />}
                {activeTab === ADMIN_TABS.STATICS && <StatisticsPage />}
                {activeTab === ADMIN_TABS.SETTINGS && <SettingsPage />}
                {activeTab === ADMIN_TABS.COMPETITIONS && <CompetitionManagement />}
                {activeTab === ADMIN_TABS.STRATEGIES && <RecommendedStrategiesManagement />}
                {activeTab === ADMIN_TABS.MOBILE_PAYMENTS && <MobilePaymentsDashboardPage />}
            </div>
        </div>
    );
};

export default AdminLayout;
