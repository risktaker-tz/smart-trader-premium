import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import AdminLayout from '../AdminLayout';

// Settings and Premium Settings are adjacent, and the navigation order is pinned below.
// Excluded modules (Competitions, Mobile Services) are gone from Premium.
// The Trading Lab histogram defaults live in their OWN dedicated panel.

jest.mock('@/pages/admin/components/admin-login', () => ({
    __esModule: true,
    default: () => <div>admin-login-stub</div>,
}));

jest.mock('@/pages/admin_tz/pages/BotsManagementPage', () => ({
    __esModule: true,
    default: () => <div>bots-management-stub</div>,
}));

jest.mock('@/pages/admin_tz/pages/StatisticsPage', () => ({
    __esModule: true,
    default: () => <div>statistics-stub</div>,
}));

jest.mock('@/pages/admin/components/competition-management', () => ({
    __esModule: true,
    default: () => <div>competitions-stub</div>,
}));

jest.mock('@/pages/admin_tz/pages/premium/PremiumStrategiesPage', () => ({
    __esModule: true,
    default: () => <div>strategies-stub</div>,
}));

// Authenticated admin session — the layout's login gate passes without
// any network round-trip.
jest.mock('@/utils/supabase/adminSession', () => ({
    __esModule: true,
    clearAdminSession: jest.fn(),
    hasAdminSession: () => true,
    validateAdminSession: () => Promise.resolve(true),
}));

jest.mock('@/components/layout/footer/ThemeSelector', () => ({
    __esModule: true,
    default: () => <div>theme-selector-stub</div>,
    getActiveThemePresetId: () => 'default',
}));

jest.mock('@/hooks/useThemeSwitcher', () => ({
    __esModule: true,
    default: () => ({ setThemePreset: jest.fn() }),
}));

// app_settings — resolved synchronously with the four confidential
// histogram rows so the REAL Trading Lab config page and the REAL Settings
// page both render their complete field sets.
jest.mock('@/utils/supabase/appSettings', () => ({
    __esModule: true,
    APP_SETTINGS_CHANGED_EVENT: 'smartTradersAppSettingsChanged',
    clearAppSettingsCache: jest.fn(),
    DEFAULT_APP_SETTINGS: {},
    getAllAppSettings: () =>
        Promise.resolve([
            { key: 'trading_lab_histogram_ou_major_default_ticks', value: '30' },
            { key: 'trading_lab_histogram_ou_minor_default_ticks', value: '30' },
            { key: 'trading_lab_histogram_even_odd_confirmation_default_ticks', value: '30' },
            { key: 'trading_lab_histogram_rise_fall_confirmation_default_ticks', value: '30' },
        ]),
    upsertAppSetting: () => Promise.resolve(true),
}));

jest.mock('@/utils/supabase/communityLinks', () => ({
    __esModule: true,
    addCommunityLink: jest.fn(),
    AVAILABLE_LINK_TYPES: [],
    AVAILABLE_PLATFORMS: [],
    deleteCommunityLink: jest.fn(),
    getAllCommunityLinks: () => Promise.resolve([]),
    getDefaultCommunityLinkType: () => 'telegram',
    LINK_TYPE_CONFIG: {},
    PLATFORM_CONFIG: {},
    updateCommunityLink: jest.fn(),
}));

jest.mock('@/utils/supabase/adminSettings', () => ({
    __esModule: true,
    getCurrentAdminUsername: () => '',
    updateAdminPassword: jest.fn(),
    updateAdminUsername: jest.fn(),
}));

jest.mock('@/components/premium/materials/AdminLearningMaterials', () => ({
    __esModule: true,
    default: () => <div>learning-materials-stub</div>,
}));

const EXPECTED_TAB_ORDER = [
    'Command Center',
    'Clients',
    'Payments & Codes',
    'Trading Desk',
    'Audit & Security',
    'Contact Channels',
    'Premium Posts',
    'Learning Materials',
    'Signal Lab',
    'Statistics',
    'Bots Management',
    'Trading Lab Histogram Configuration',
    'Settings',
    'Premium Settings',
    'Strategies',
];

const renderLayout = (initialEntry = '/admin_tz') =>
    render(
        <MemoryRouter initialEntries={[initialEntry]}>
            <AdminLayout />
        </MemoryRouter>
    );

// jsdom has no layout engine, so scrollIntoView (the tab-strip reveal
// behaviour) does not exist there — stub it before the layout mounts.
Element.prototype.scrollIntoView = jest.fn();

const getTabLabels = () =>
    Array.from(document.querySelectorAll('.admin-layout__tab > span')).map(span => span.textContent);

const getActiveTabLabel = () => document.querySelector('.admin-layout__tab--active > span')?.textContent ?? null;

const getContent = () => document.querySelector('.admin-layout__content') as HTMLElement;

describe('AdminLayout — dedicated Trading Lab Histogram Configuration panel', () => {
    it('places the Trading Lab Histogram Configuration tab directly after Bots Management', () => {
        renderLayout();

        expect(getTabLabels()).toEqual(EXPECTED_TAB_ORDER);
        // No hash → defaults to the Premium Command Center.
        expect(getActiveTabLabel()).toBe('Command Center');
        // Excluded modules are gone entirely.
        expect(screen.queryByText('Competitions')).not.toBeInTheDocument();
        expect(screen.queryByText('Mobile Services')).not.toBeInTheDocument();
    });

    it('places Premium Settings after Settings and keeps Statistics beside Bots Management', () => {
        renderLayout();

        const labels = getTabLabels();
        const settingsIndex = labels.indexOf('Settings');
        const premiumSettingsIndex = labels.indexOf('Premium Settings');
        const statisticsIndex = labels.indexOf('Statistics');
        const botsIndex = labels.indexOf('Bots Management');

        expect(premiumSettingsIndex).toBe(settingsIndex + 1);
        expect(botsIndex).toBe(statisticsIndex + 1);

        // The tab mounts the Statistics panel with its User/App sub-tabs.
        fireEvent.click(screen.getByText('Statistics'));
        expect(getActiveTabLabel()).toBe('Statistics');
        expect(screen.getByText('statistics-stub')).toBeInTheDocument();
        // The tab order is unchanged by the interaction.
        expect(getTabLabels()).toEqual(EXPECTED_TAB_ORDER);
    });

    it('opens the secure Learning Materials admin panel from its own tab', () => {
        renderLayout('/admin_tz#premium_learning_materials');
        expect(getActiveTabLabel()).toBe('Learning Materials');
        expect(screen.getByText('learning-materials-stub')).toBeInTheDocument();
    });

    it('reveals the active tab: every activation scrolls it into view', () => {
        renderLayout();

        const scrollMock = Element.prototype.scrollIntoView as jest.Mock;
        scrollMock.mockClear();

        // Clicking further right in the strip reveals it — the newly active
        // tab is scrolled into view (main site admin behaviour).
        fireEvent.click(screen.getByText('Statistics'));
        expect(scrollMock).toHaveBeenCalledWith({ behavior: 'smooth', block: 'nearest', inline: 'center' });

        scrollMock.mockClear();
        fireEvent.click(screen.getByText('Strategies'));
        expect(scrollMock).toHaveBeenCalledTimes(1);
    });

    it('renders the dedicated Trading Lab panel with all four confidential defaults from its tab', async () => {
        renderLayout();

        fireEvent.click(screen.getByText('Trading Lab Histogram Configuration'));

        // The dedicated panel becomes active and renders its four fields.
        expect(getActiveTabLabel()).toBe('Trading Lab Histogram Configuration');
        expect(await screen.findByLabelText('Over/Under — Major Histogram Default')).toBeInTheDocument();
        expect(screen.getByLabelText('Over/Under — Minor (Mirror) Histogram Default')).toBeInTheDocument();
        expect(screen.getByLabelText('Even/Odd — Confirmation Histogram Default')).toBeInTheDocument();
        expect(screen.getByLabelText('Rise/Fall — Confirmation Histogram Default')).toBeInTheDocument();

        // Only the dedicated panel is mounted.
        expect(screen.queryByText('bots-management-stub')).toBeNull();
        // The tab order is unchanged by the interaction.
        expect(getTabLabels()).toEqual(EXPECTED_TAB_ORDER);
    });

    it('deep-links to the dedicated panel through the #trading_lab hash', async () => {
        renderLayout('/admin_tz#trading_lab');

        expect(getActiveTabLabel()).toBe('Trading Lab Histogram Configuration');
        expect(await screen.findByLabelText('Over/Under — Major Histogram Default')).toBeInTheDocument();
        expect(screen.queryByText('bots-management-stub')).toBeNull();
    });

    it('keeps the Settings page clean of the Trading Lab histogram configuration', async () => {
        renderLayout();

        fireEvent.click(screen.getByText('Settings'));

        // The real Settings page mounts (its own subtitle proves it)…
        expect(await screen.findByText('Manage application configuration and admin credentials.')).toBeInTheDocument();
        expect(getActiveTabLabel()).toBe('Settings');

        // …and contains no Trading Lab configuration content anywhere.
        const content = getContent();
        expect(within(content).queryByText(/Trading Lab/)).toBeNull();
        expect(within(content).queryByText('Histogram Configuration')).toBeNull();
    });
});

