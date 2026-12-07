import React, { useEffect, useRef, useState } from 'react';
import { Lightbulb, Menu, ShieldCheck, X } from 'lucide-react';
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
    const adminIndex = segments.findIndex(
        segment => segment.toLowerCase() === 'admintz' || segment.toLowerCase() === 'admin_tz'
    );
    return adminIndex >= 0 ? `/${segments.slice(0, adminIndex + 1).join('/')}` : '/admin_tz';
};

const AdminLayout: React.FC = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { localize } = useTranslations();
    const adminRoute = getAdminRoute(location.pathname);
    const [activeTab, setActiveTab] = useState(ADMIN_TABS.PREMIUM_OVERVIEW);
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const menuButtonRef = useRef<HTMLButtonElement>(null);
    const contentRef = useRef<HTMLElement>(null);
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

    const handleTabChange = (tabIndex: number) => {
        setActiveTab(tabIndex);
        setIsMenuOpen(false);
        navigate(`${adminRoute}#${ADMIN_TAB_NAMES[tabIndex]}`, { replace: true });
        contentRef.current?.focus();
    };

    useEffect(() => {
        if (!isMenuOpen) return;
        const closeOnEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || isThemeSelectorOpen) return;
            setIsMenuOpen(false);
            menuButtonRef.current?.focus();
        };
        window.addEventListener('keydown', closeOnEscape);
        return () => window.removeEventListener('keydown', closeOnEscape);
    }, [isMenuOpen, isThemeSelectorOpen]);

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

    if (!isLoggedIn) {
        return <AdminLogin onLoginSuccess={() => setIsLoggedIn(true)} />;
    }

    const menuGroups = [
        {
            id: 'overview',
            label: localize('Overview'),
            items: [
                {
                    id: ADMIN_TABS.PREMIUM_OVERVIEW,
                    icon: (
                        <LabelPairedChartMixedCaptionRegularIcon
                            height='20px'
                            width='20px'
                            fill='var(--text-general)'
                        />
                    ),
                    label: localize('Command Center'),
                },
                {
                    id: ADMIN_TABS.STATICS,
                    icon: (
                        <LabelPairedChartMixedCaptionRegularIcon
                            height='20px'
                            width='20px'
                            fill='var(--text-general)'
                        />
                    ),
                    label: localize('Statistics'),
                },
            ],
        },
        {
            id: 'members',
            label: localize('Members & Payments'),
            items: [
                {
                    id: ADMIN_TABS.PREMIUM_CLIENTS,
                    icon: (
                        <LabelPairedCircleUserCaptionRegularIcon
                            height='20px'
                            width='20px'
                            fill='var(--text-general)'
                        />
                    ),
                    label: localize('Clients'),
                },
                {
                    id: ADMIN_TABS.PREMIUM_BILLING,
                    icon: (
                        <LabelPairedBriefcaseCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />
                    ),
                    label: localize('Payments & Codes'),
                },
            ],
        },
        {
            id: 'trading',
            label: localize('Trading Tools'),
            items: [
                {
                    id: ADMIN_TABS.PREMIUM_TRADING,
                    icon: <LabelPairedBarsCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />,
                    label: localize('Trading Desk'),
                },
                {
                    id: ADMIN_TABS.SIGNAL_LAB,
                    icon: <LabelPairedBarsCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />,
                    label: localize('Signal Lab'),
                },
                {
                    id: ADMIN_TABS.BOTS_MANAGEMENT,
                    icon: (
                        <LabelPairedBriefcaseCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />
                    ),
                    label: localize('Bots Management'),
                },
                {
                    id: ADMIN_TABS.TRADING_LAB,
                    icon: <LabelPairedBarsCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />,
                    label: localize('Trading Lab Histogram Configuration'),
                },
                {
                    id: ADMIN_TABS.STRATEGIES,
                    icon: <Lightbulb size={20} color='var(--text-general)' />,
                    label: localize('Strategies'),
                },
            ],
        },
        {
            id: 'content',
            label: localize('Content & Contact'),
            items: [
                {
                    id: ADMIN_TABS.PREMIUM_POSTS,
                    icon: <LabelPairedGearCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />,
                    label: localize('Premium Posts'),
                },
                {
                    id: ADMIN_TABS.PREMIUM_LEARNING_MATERIALS,
                    icon: <Lightbulb size={20} />,
                    label: localize('Learning Materials'),
                },
                {
                    id: ADMIN_TABS.PREMIUM_CONTACTS,
                    icon: <LabelPairedGearCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />,
                    label: localize('Contact Channels'),
                },
            ],
        },
        {
            id: 'system',
            label: localize('System & Security'),
            items: [
                {
                    id: ADMIN_TABS.PREMIUM_AUDIT,
                    icon: <ShieldCheck size={20} color='var(--text-general)' aria-hidden='true' />,
                    label: localize('Audit & Security'),
                },
                {
                    id: ADMIN_TABS.SETTINGS,
                    icon: <LabelPairedGearCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />,
                    label: localize('Settings'),
                },
                {
                    id: ADMIN_TABS.PREMIUM_SETTINGS,
                    icon: <LabelPairedGearCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />,
                    label: localize('Premium Settings'),
                },
            ],
        },
    ];

    return (
        <div className='admin admin-layout'>
            <header className='admin-layout__header'>
                <div className='admin-layout__header-left'>
                    <button
                        ref={menuButtonRef}
                        type='button'
                        className='admin-layout__menu-toggle'
                        aria-label={localize('Admin menu')}
                        aria-controls='premium-admin-menu'
                        aria-expanded={isMenuOpen}
                        onClick={() => setIsMenuOpen(value => !value)}
                    >
                        {isMenuOpen ? <X size={20} aria-hidden='true' /> : <Menu size={20} aria-hidden='true' />}
                    </button>
                    <div>
                        <p className='admin-layout__eyebrow'>{localize('Smart Traders Premium')}</p>
                        <h1 className='admin__title'>{localize('Admin Control Center')}</h1>
                    </div>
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
            </header>
            {isThemeSelectorOpen && (
                <ThemeSelector
                    activePresetId={activePresetId}
                    onClose={() => setIsThemeSelectorOpen(false)}
                    onSelect={onSelectThemePreset}
                />
            )}

            <div className='admin-layout__body'>
                <nav
                    id='premium-admin-menu'
                    className={`admin-layout__navigation${isMenuOpen ? ' admin-layout__navigation--open' : ''}`}
                    aria-label={localize('Admin sections')}
                >
                    {menuGroups.map(group => (
                        <section
                            className='admin-layout__menu-group'
                            key={group.id}
                            aria-labelledby={`admin-menu-${group.id}`}
                        >
                            <h2 id={`admin-menu-${group.id}`}>{group.label}</h2>
                            <ul>
                                {group.items.map(tab => (
                                    <li key={tab.id}>
                                        <button
                                            type='button'
                                            className={`admin-layout__tab${activeTab === tab.id ? ' admin-layout__tab--active' : ''}`}
                                            aria-current={activeTab === tab.id ? 'page' : undefined}
                                            onClick={() => handleTabChange(tab.id)}
                                        >
                                            <span className='admin-layout__tab-icon' aria-hidden='true'>
                                                {tab.icon}
                                            </span>
                                            {tab.label}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                </nav>
                <main ref={contentRef} className='admin-layout__content' tabIndex={-1}>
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
                </main>
            </div>
        </div>
    );
};

export default AdminLayout;
