import React, { useEffect, useRef, useState } from 'react';
import {
    CandlestickChart,
    ChevronLeft,
    ChevronRight,
    ClipboardList,
    Download,
    FolderOpen,
    House,
    LayoutDashboard,
    Lightbulb,
    LogOut,
    Menu,
    Palette,
    RadioTower,
    ShieldCheck,
    Users,
    X,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import ThemeSelector, { getActiveThemePresetId } from '@/components/layout/footer/ThemeSelector';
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
import { MemberChangeQueue } from './pages/premium/MemberChangeQueue';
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

const ADMIN_GROUP_IDS = ['overview', 'members', 'trading', 'signals', 'content', 'system'] as const;
type AdminGroupId = (typeof ADMIN_GROUP_IDS)[number];
const getAdminGroup = (hash: string) => ADMIN_GROUP_IDS.find(id => hash === `#category-${id}`);
const getAdminTab = (hash: string) => {
    const index = (ADMIN_TAB_NAMES as readonly string[]).indexOf(hash.slice(1));
    return index >= 0 && index !== ADMIN_TABS.PREMIUM_SIGNALS ? index : null;
};

const AdminLayout: React.FC = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { localize } = useTranslations();
    const adminRoute = getAdminRoute(location.pathname);
    const activeTab = getAdminTab(location.hash);
    const categoryId = getAdminGroup(location.hash);
    const isHome = activeTab === null && !categoryId;
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const [focusRequest, setFocusRequest] = useState(false);
    const menuButtonRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLElement>(null);
    const contentRef = useRef<HTMLElement>(null);
    const themeButtonRef = useRef<HTMLButtonElement>(null);
    const [isThemeSelectorOpen, setIsThemeSelectorOpen] = useState(false);
    const [activePresetId, setActivePresetId] = useState(getActiveThemePresetId);
    const [isLoggedIn, setIsLoggedIn] = useState(hasAdminSession);
    const { setThemePreset } = useThemeSwitcher();

    const onLogout = () => {
        clearAdminSession();
        setIsLoggedIn(false);
        setIsMenuOpen(false);
        navigate(adminRoute, { replace: true });
    };

    const onInstallAdminApp = () => {
        window.open(`${process.env.PREMIUM_BASE_PATH || '/premium'}/adminTZ/install`, '_blank', 'noopener,noreferrer');
    };

    const onSelectThemePreset = (preset_id: string) => {
        setThemePreset(preset_id);
        setActivePresetId(preset_id);
    };

    const openView = (tabIndex: number | null, group?: AdminGroupId) => {
        setIsMenuOpen(false);
        setFocusRequest(true);
        const hash = group ? `#category-${group}` : tabIndex === null ? '' : `#${ADMIN_TAB_NAMES[tabIndex]}`;
        if (location.hash !== hash || location.pathname !== adminRoute) {
            navigate({ pathname: adminRoute, search: location.search, hash });
        }
    };

    const closeMenu = () => {
        setIsMenuOpen(false);
        menuButtonRef.current?.focus();
    };

    useEffect(() => {
        if (isMenuOpen) menuRef.current?.focus();
    }, [isMenuOpen]);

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

    useEffect(() => {
        if (!focusRequest || isMenuOpen) return;
        contentRef.current?.focus();
        setFocusRequest(false);
    }, [focusRequest, isMenuOpen, location.hash]);

    useEffect(() => {
        if (contentRef.current) contentRef.current.scrollTop = 0;
    }, [location.hash]);

    // Keep known legacy panel hashes and category deep links. Unknown routes lead to Home.
    useEffect(() => {
        if (location.hash && isHome) {
            navigate({ pathname: adminRoute, search: location.search }, { replace: true });
        }
    }, [isHome, adminRoute, location.hash, location.search, navigate]);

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
            summary: localize('Monitor Premium operations and statistics'),
            icon: <LayoutDashboard size={22} />,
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
            summary: localize('Manage clients, account requests, payments and codes'),
            icon: <Users size={22} />,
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
                    id: ADMIN_TABS.PREMIUM_MEMBER_REQUESTS,
                    icon: <ClipboardList size={20} />,
                    label: localize('Member Account Requests'),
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
            summary: localize('Manage trading tools and configurations'),
            icon: <CandlestickChart size={22} />,
            items: [
                {
                    id: ADMIN_TABS.PREMIUM_TRADING,
                    icon: <LabelPairedBarsCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />,
                    label: localize('Trading Desk'),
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
            id: 'signals',
            label: localize('Signals'),
            summary: localize('Manage signal tools and publish signals'),
            icon: <RadioTower size={22} />,
            items: [
                {
                    id: ADMIN_TABS.SIGNAL_LAB,
                    icon: <LabelPairedBarsCaptionRegularIcon height='20px' width='20px' fill='var(--text-general)' />,
                    label: localize('Signal Lab'),
                },
            ],
        },
        {
            id: 'content',
            label: localize('Content & Contacts'),
            summary: localize('Manage posts, learning materials and contact channels'),
            icon: <FolderOpen size={22} />,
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
            summary: localize('Find audit information and admin settings'),
            icon: <ShieldCheck size={22} />,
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
    ] as const;

    const activeGroup = menuGroups.find(group => group.items.some(item => item.id === activeTab));
    const category = menuGroups.find(group => group.id === categoryId);
    const groupLinks = (group: (typeof menuGroups)[number]) => (
        <ul>
            {group.items.map(tab => (
                <li key={tab.id}>
                    <button
                        type='button'
                        className={`admin-layout__tab${activeTab === tab.id ? ' admin-layout__tab--active' : ''}`}
                        aria-current={activeTab === tab.id ? 'page' : undefined}
                        onClick={() => openView(tab.id)}
                    >
                        <span className='admin-layout__tab-icon' aria-hidden='true'>
                            {tab.icon}
                        </span>
                        <span>{tab.label}</span>
                    </button>
                </li>
            ))}
        </ul>
    );

    return (
        <div className={`admin admin-layout${isHome && !isMenuOpen ? ' admin-layout--home' : ''}`}>
            <header className='admin-layout__header'>
                <button
                    ref={menuButtonRef}
                    type='button'
                    className='admin-layout__menu-toggle'
                    aria-label={localize('Admin menu')}
                    aria-controls='premium-admin-menu'
                    aria-expanded={isMenuOpen}
                    onClick={() => (isMenuOpen ? closeMenu() : setIsMenuOpen(true))}
                >
                    {isMenuOpen ? <X size={20} aria-hidden='true' /> : <Menu size={20} aria-hidden='true' />}
                </button>
                <div>
                    <p className='admin-layout__eyebrow'>{localize('Smart Traders Premium')}</p>
                    <h1 className='admin__title'>{localize('Admin Dashboard')}</h1>
                </div>
            </header>
            {isThemeSelectorOpen && (
                <ThemeSelector
                    activePresetId={activePresetId}
                    onClose={() => {
                        setIsThemeSelectorOpen(false);
                        themeButtonRef.current?.focus();
                    }}
                    onSelect={onSelectThemePreset}
                />
            )}

            <div className='admin-layout__body'>
                <nav
                    id='premium-admin-menu'
                    ref={menuRef}
                    className='admin-layout__navigation'
                    aria-label={localize('Admin sections')}
                    hidden={!isMenuOpen}
                    tabIndex={-1}
                >
                    <div className='admin-layout__navigation-inner'>
                        <div className='admin-layout__navigation-heading'>
                            <h2>{localize('Admin menu')}</h2>
                            <button
                                type='button'
                                className='admin-layout__menu-home'
                                aria-current={isHome ? 'page' : undefined}
                                onClick={() => openView(null)}
                            >
                                <House size={18} aria-hidden='true' /> {localize('Home')}
                            </button>
                        </div>
                        <div className='admin-layout__menu-grid'>
                            {menuGroups.map(group => (
                                <section
                                    className='admin-layout__menu-group'
                                    key={group.id}
                                    aria-labelledby={`admin-menu-${group.id}`}
                                >
                                    <h3 id={`admin-menu-${group.id}`}>
                                        <button
                                            type='button'
                                            className='admin-layout__menu-category'
                                            aria-current={categoryId === group.id ? 'page' : undefined}
                                            onClick={() => openView(null, group.id)}
                                        >
                                            {group.label}
                                        </button>
                                    </h3>
                                    {groupLinks(group)}
                                </section>
                            ))}
                            <section className='admin-layout__menu-group' aria-labelledby='admin-menu-utilities'>
                                <h3 id='admin-menu-utilities'>{localize('Utilities')}</h3>
                                <ul>
                                    <li>
                                        <button className='admin-layout__tab' type='button' onClick={onInstallAdminApp}>
                                            <Download className='admin-layout__tab-icon' size={20} aria-hidden='true' />
                                            <span>{localize('Install Admin App')}</span>
                                        </button>
                                    </li>
                                    <li>
                                        <button
                                            className='admin-layout__tab'
                                            type='button'
                                            ref={themeButtonRef}
                                            onClick={() => setIsThemeSelectorOpen(true)}
                                        >
                                            <Palette className='admin-layout__tab-icon' size={20} aria-hidden='true' />
                                            <span>{localize('Color & Themes')}</span>
                                        </button>
                                    </li>
                                    <li>
                                        <button className='admin-layout__tab' type='button' onClick={onLogout}>
                                            <LogOut className='admin-layout__tab-icon' size={20} aria-hidden='true' />
                                            <span>{localize('Log out')}</span>
                                        </button>
                                    </li>
                                </ul>
                            </section>
                        </div>
                    </div>
                </nav>

                <div className='admin-layout__workspace' hidden={isMenuOpen}>
                    {isHome && (
                        <nav className='admin-layout__shortcut-nav' aria-label={localize('Admin shortcuts')}>
                            <button type='button' aria-current='page' onClick={() => openView(null)}>
                                <House size={17} aria-hidden='true' /> {localize('Home')}
                            </button>
                            {menuGroups.map(group => (
                                <button type='button' key={group.id} onClick={() => openView(null, group.id)}>
                                    {group.label}
                                </button>
                            ))}
                        </nav>
                    )}
                    <main ref={contentRef} className='admin-layout__content' tabIndex={-1}>
                        {(category || activeGroup) && (
                            <nav
                                className='admin-layout__shortcut-nav admin-layout__return-nav'
                                aria-label={localize('Admin return navigation')}
                            >
                                <button type='button' onClick={() => openView(null, activeGroup?.id)}>
                                    <ChevronLeft size={17} aria-hidden='true' />
                                    {localize('Back to')} {activeGroup?.label ?? localize('Admin Home')}
                                </button>
                            </nav>
                        )}
                        {isHome && (
                            <section className='admin-layout__home' aria-labelledby='admin-home-heading'>
                                <div className='admin-layout__home-intro'>
                                    <p className='admin-layout__eyebrow'>{localize('Premium administration')}</p>
                                    <h2 id='admin-home-heading'>{localize('Admin Home')}</h2>
                                    <p>{localize('Choose a section to manage Smart Traders Premium.')}</p>
                                </div>
                                <div className='admin-layout__home-grid'>
                                    {menuGroups.map(group => (
                                        <section
                                            className='admin-layout__shortcut-card'
                                            key={group.id}
                                            aria-labelledby={`admin-shortcut-${group.id}`}
                                        >
                                            <h3>
                                                <button
                                                    type='button'
                                                    id={`admin-shortcut-${group.id}`}
                                                    onClick={() => openView(null, group.id)}
                                                >
                                                    <span className='admin-layout__shortcut-icon' aria-hidden='true'>
                                                        {group.icon}
                                                    </span>
                                                    <span className='admin-layout__shortcut-title'>{group.label}</span>
                                                    <ChevronRight size={17} aria-hidden='true' />
                                                </button>
                                            </h3>
                                            <p>{group.summary}</p>
                                        </section>
                                    ))}
                                </div>
                            </section>
                        )}
                        {category && (
                            <section className='admin-layout__home-intro' aria-labelledby='admin-category-heading'>
                                <div className='admin-layout__category-heading'>
                                    <span className='admin-layout__shortcut-icon' aria-hidden='true'>
                                        {category.icon}
                                    </span>
                                    <div>
                                        <h2 id='admin-category-heading'>{category.label}</h2>
                                        <p>{category.summary}</p>
                                    </div>
                                </div>
                                <div className='admin-layout__shortcut-list'>{groupLinks(category)}</div>
                            </section>
                        )}
                        {activeTab === ADMIN_TABS.PREMIUM_OVERVIEW && <PremiumOverviewPage />}
                        {activeTab === ADMIN_TABS.PREMIUM_CLIENTS && <PremiumClientsPage />}
                        {activeTab === ADMIN_TABS.PREMIUM_MEMBER_REQUESTS && <MemberChangeQueue />}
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
        </div>
    );
};

export default AdminLayout;
