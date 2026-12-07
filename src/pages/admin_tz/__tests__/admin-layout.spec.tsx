import { MemoryRouter, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import AdminLayout from '../AdminLayout';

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
    'Statistics',
    'Clients',
    'Payments & Codes',
    'Trading Desk',
    'Signal Lab',
    'Bots Management',
    'Trading Lab Histogram Configuration',
    'Strategies',
    'Premium Posts',
    'Learning Materials',
    'Contact Channels',
    'Audit & Security',
    'Settings',
    'Premium Settings',
];

function CurrentLocation() {
    const location = useLocation();
    return <div data-testid='admin-location'>{location.pathname + location.hash}</div>;
}

const renderLayout = (initialEntry = '/admin_tz') =>
    render(
        <MemoryRouter initialEntries={[initialEntry]}>
            <AdminLayout />
            <CurrentLocation />
        </MemoryRouter>
    );

const getMenu = () => screen.getByRole('navigation', { name: 'Admin sections' });
const getTabLabels = () =>
    within(getMenu())
        .getAllByRole('button')
        .map(button => button.textContent);
const getActiveTabLabel = () => getMenu().querySelector('[aria-current="page"]')?.textContent ?? null;
const getContent = () => screen.getByRole('main');

describe('AdminLayout — grouped, accessible navigation', () => {
    it('keeps every allowed panel reachable in its appropriate group', () => {
        renderLayout();

        expect(getTabLabels()).toEqual(EXPECTED_TAB_ORDER);
        expect(getActiveTabLabel()).toBe('Command Center');
        const trading = within(getMenu()).getByRole('region', { name: 'Trading Tools' });
        const system = within(getMenu()).getByRole('region', { name: 'System & Security' });
        expect(
            within(trading).getByRole('button', { name: 'Trading Lab Histogram Configuration' })
        ).toBeInTheDocument();
        expect(within(system).getByRole('button', { name: 'Premium Settings' })).toBeInTheDocument();
        expect(within(getMenu()).queryByText('Competitions')).not.toBeInTheDocument();
        expect(within(getMenu()).queryByText('Mobile Services')).not.toBeInTheDocument();
    });

    it('navigates via the existing hash, retaining the Premium admin path and active item', () => {
        renderLayout('/premium/adminTZ#premium_overview');

        fireEvent.click(within(getMenu()).getByRole('button', { name: 'Statistics' }));
        expect(getActiveTabLabel()).toBe('Statistics');
        expect(screen.getByText('statistics-stub')).toBeInTheDocument();
        expect(screen.getByTestId('admin-location')).toHaveTextContent('/premium/adminTZ#statics');
        expect(getContent()).toHaveFocus();
        expect(getTabLabels()).toEqual(EXPECTED_TAB_ORDER);
    });

    it('opens the secure Learning Materials admin panel from its existing hash', () => {
        renderLayout('/admin_tz#premium_learning_materials');
        expect(getActiveTabLabel()).toBe('Learning Materials');
        expect(screen.getByText('learning-materials-stub')).toBeInTheDocument();
    });

    it('supports opening the mobile menu, escaping it, and closing it on selection', () => {
        renderLayout();
        const toggle = screen.getByRole('button', { name: 'Admin menu' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(getMenu()).toHaveClass('admin-layout__navigation--open');
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(toggle).toHaveFocus();
        fireEvent.click(toggle);
        fireEvent.click(within(getMenu()).getByRole('button', { name: 'Strategies' }));
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(screen.getByText('strategies-stub')).toBeInTheDocument();
    });

    it('renders the dedicated Trading Lab panel with all four confidential defaults from its tab', async () => {
        renderLayout();

        fireEvent.click(within(getMenu()).getByRole('button', { name: 'Trading Lab Histogram Configuration' }));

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

        fireEvent.click(within(getMenu()).getByRole('button', { name: 'Settings' }));

        // The real Settings page mounts (its own subtitle proves it)…
        expect(await screen.findByText('Manage application configuration and admin credentials.')).toBeInTheDocument();
        expect(getActiveTabLabel()).toBe('Settings');

        // …and contains no Trading Lab configuration content anywhere.
        const content = getContent();
        expect(within(content).queryByText(/Trading Lab/)).toBeNull();
        expect(within(content).queryByText('Histogram Configuration')).toBeNull();
    });
});
