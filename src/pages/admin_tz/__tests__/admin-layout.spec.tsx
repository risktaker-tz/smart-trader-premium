import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { clearAdminSession } from '@/utils/supabase/adminSession';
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

jest.mock('@/pages/admin_tz/pages/premium/PremiumOverviewPage', () => ({
    __esModule: true,
    default: () => <div data-testid='command-center-panel'>Command Center</div>,
}));

jest.mock('@/pages/admin_tz/pages/StatisticsPage', () => ({
    __esModule: true,
    default: () => (
        <div>
            statistics-stub <input aria-label='Statistics filter' />
        </div>
    ),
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
let mockLoggedIn = true;
jest.mock('@/utils/supabase/adminSession', () => ({
    __esModule: true,
    clearAdminSession: jest.fn(),
    hasAdminSession: () => mockLoggedIn,
    validateAdminSession: () => Promise.resolve(mockLoggedIn),
}));

jest.mock('@/components/layout/footer/ThemeSelector', () => ({
    __esModule: true,
    default: ({ onClose }: { onClose(): void }) => <button onClick={onClose}>Close theme selector</button>,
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

jest.mock('@/pages/admin_tz/pages/premium/MemberChangeQueue', () => ({
    MemberChangeQueue: () => <h2>Member Account Requests panel</h2>,
}));

const SHORTCUTS = [
    {
        group: 'Overview',
        tabs: [
            ['Command Center', 'premium_overview'],
            ['Statistics', 'statics'],
        ],
    },
    {
        group: 'Members & Payments',
        tabs: [
            ['Clients', 'premium_clients'],
            ['Member Account Requests', 'premium_member_requests'],
            ['Payments & Codes', 'premium_billing'],
        ],
    },
    {
        group: 'Trading Tools',
        tabs: [
            ['Trading Desk', 'premium_trading'],
            ['Bots Management', 'bots_management'],
            ['Trading Lab Histogram Configuration', 'trading_lab'],
            ['Strategies', 'strategies'],
        ],
    },
    {
        group: 'Signals',
        tabs: [['Signal Lab', 'signal_lab']],
    },
    {
        group: 'Content & Contacts',
        tabs: [
            ['Premium Posts', 'premium_posts'],
            ['Learning Materials', 'premium_learning_materials'],
            ['Contact Channels', 'premium_contacts'],
        ],
    },
    {
        group: 'System & Security',
        tabs: [
            ['Audit & Security', 'premium_audit'],
            ['Settings', 'settings'],
            ['Premium Settings', 'premium_settings'],
        ],
    },
] as const;

function CurrentLocation() {
    const location = useLocation();
    const navigate = useNavigate();
    return (
        <div>
            <div data-testid='admin-location'>{location.pathname + location.search + location.hash}</div>
            <button type='button' onClick={() => navigate(-1)}>
                Test browser back
            </button>
            <button type='button' onClick={() => navigate(1)}>
                Test browser forward
            </button>
        </div>
    );
}

const renderLayout = (initialEntry = '/admin_tz', basename?: string) =>
    render(
        <MemoryRouter initialEntries={[initialEntry]} basename={basename}>
            <AdminLayout />
            <CurrentLocation />
        </MemoryRouter>
    );

const getShortcuts = () => screen.getByRole('navigation', { name: 'Admin shortcuts' });
const getMenu = () => screen.getByRole('navigation', { name: 'Admin sections' });
const getToggle = () => screen.getByRole('button', { name: 'Admin menu' });
const getContent = () => screen.getByRole('main');
const getHome = () => within(getContent()).getByRole('region', { name: 'Admin Home' });
const getCard = (group: string) => within(getHome()).getByRole('region', { name: group });
function chooseGroup(group: string) {
    const card = getCard(group);
    fireEvent.click(within(card).getByRole('button', { name: group }));
    return within(getContent()).getByRole('region', { name: group });
}

beforeEach(() => {
    mockLoggedIn = true;
});

describe('Admin Home and grouped menu', () => {
    it.each(['/admin_tz', '/adminTZ', '/premium/admin_tz', '/premium/adminTZ'])(
        'starts at Admin Home without mounting the Command Center at %s',
        path => {
            renderLayout(path);
            expect(getHome()).toBeInTheDocument();
            expect(getHome().closest('.admin-layout')).toHaveClass('admin-layout--home');
            expect(screen.getByRole('heading', { level: 1, name: 'Admin Dashboard' })).toBeInTheDocument();
            expect(screen.queryByTestId('command-center-panel')).not.toBeInTheDocument();
            expect(screen.queryByRole('navigation', { name: 'Admin sections' })).not.toBeInTheDocument();
            expect(within(getShortcuts()).getByRole('button', { name: 'Home' })).toHaveAttribute(
                'aria-current',
                'page'
            );
            expect(screen.getByTestId('admin-location')).toHaveTextContent(path);
            expect(screen.queryByRole('button', { name: 'Command Center' })).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'Install Admin App' })).not.toBeInTheDocument();
        }
    );

    it('shows only the selected category and returns to all six cards from Home', () => {
        renderLayout();
        for (const { group, tabs } of SHORTCUTS) {
            const category = chooseGroup(group);
            expect(category.closest('.admin-layout')).not.toHaveClass('admin-layout--home');
            expect(
                within(category)
                    .getAllByRole('button')
                    .map(button => button.textContent)
            ).toEqual(tabs.map(([title]) => title));
            expect(within(getContent()).queryByRole('region', { name: 'Admin Home' })).not.toBeInTheDocument();
            expect(screen.queryByRole('navigation', { name: 'Admin shortcuts' })).not.toBeInTheDocument();
            fireEvent.click(within(getContent()).getByRole('button', { name: 'Back to Admin Home' }));
            expect(getHome()).toBeVisible();
            expect(within(getHome()).getAllByRole('button')).toHaveLength(SHORTCUTS.length);
        }
    });

    it.each(SHORTCUTS.flatMap(({ group, tabs }) => tabs.map(([label, hash]) => ({ group, label, hash }))))(
        '$group → $label uses the existing #$hash route',
        ({ group, label, hash }) => {
            renderLayout('/premium/adminTZ?source=fixture');
            fireEvent.click(within(chooseGroup(group)).getByRole('button', { name: label }));
            expect(screen.getByTestId('admin-location')).toHaveTextContent(`/premium/adminTZ?source=fixture#${hash}`);
            expect(screen.queryByRole('region', { name: 'Admin Home' })).not.toBeInTheDocument();
            if (label === 'Command Center') expect(screen.getByTestId('command-center-panel')).toBeInTheDocument();
            expect(getContent()).toHaveFocus();
            fireEvent.click(within(getContent()).getByRole('button', { name: `Back to ${group}` }));
            expect(within(getContent()).getByRole('region', { name: group })).toBeVisible();
            expect(within(getContent()).getByRole('button', { name: label })).toBeVisible();
        }
    );

    it('puts Signals fourth and Signal Lab first in the category', () => {
        renderLayout('/premium/adminTZ', '/premium');
        expect(within(getHome()).getAllByRole('button').map(button => button.textContent)).toEqual([
            'Overview',
            'Members & Payments',
            'Trading Tools',
            'Signals',
            'Content & Contacts',
            'System & Security',
        ]);
        const category = chooseGroup('Signals');
        expect(screen.getByTestId('admin-location')).toHaveTextContent(/^\/adminTZ#category-signals$/);
        const links = within(category).getAllByRole('button');
        expect(links[0]).toHaveTextContent('Signal Lab');
        fireEvent.click(links[0]);
        expect(screen.getByTestId('admin-location')).toHaveTextContent(/^\/adminTZ#signal_lab$/);
        expect(within(getContent()).getByRole('heading', { name: 'Signal Lab' })).toBeVisible();
        expect(within(getContent()).getByText(/Prepare, preview and publish individual signals/)).toBeVisible();
        expect(getContent()).toHaveFocus();
    });

    it('keeps the Premium router basename and returns from a panel to Home without reloading', () => {
        renderLayout('/premium/adminTZ#statics', '/premium');
        expect(screen.getByText('statistics-stub')).toBeInTheDocument();
        expect(screen.getByTestId('admin-location')).toHaveTextContent(/^\/adminTZ#statics$/);
        fireEvent.click(within(getContent()).getByRole('button', { name: 'Back to Overview' }));
        fireEvent.click(within(getContent()).getByRole('button', { name: 'Back to Admin Home' }));
        expect(getHome()).toBeInTheDocument();
        expect(screen.getByTestId('admin-location')).toHaveTextContent(/^\/adminTZ$/);
    });

    it('opens a dedicated category from the horizontal strip and moves focus to the workspace', () => {
        renderLayout('/premium/adminTZ');
        fireEvent.click(within(getShortcuts()).getByRole('button', { name: 'Trading Tools' }));
        const category = within(getContent()).getByRole('region', { name: 'Trading Tools' });
        expect(getContent()).toHaveFocus();
        expect(within(category).getByRole('button', { name: 'Trading Desk' })).toBeVisible();
        expect(within(category).queryByRole('button', { name: 'Signal Lab' })).not.toBeInTheDocument();
        expect(screen.getByTestId('admin-location')).toHaveTextContent(/^\/premium\/adminTZ#category-trading$/);
    });

    it.each(SHORTCUTS)('opens $group directly from the unchanged grouped menu', ({ group, tabs }) => {
        renderLayout('/admin_tz#statics');
        fireEvent.click(getToggle());
        const menuGroup = within(getMenu()).getByRole('region', { name: group });
        fireEvent.click(within(menuGroup).getByRole('button', { name: group }));
        expect(screen.queryByRole('navigation', { name: 'Admin sections' })).not.toBeInTheDocument();
        const category = within(getContent()).getByRole('region', { name: group });
        expect(
            within(category)
                .getAllByRole('button')
                .map(button => button.textContent)
        ).toEqual(tabs.map(([label]) => label));
    });

    it('supports category deep links, browser back/forward, and choosing a sibling in Overview', () => {
        renderLayout('/premium/adminTZ?origin=test#category-overview', '/premium');
        const category = () => within(getContent()).getByRole('region', { name: 'Overview' });
        expect(category()).toBeVisible();
        fireEvent.click(within(category()).getByRole('button', { name: 'Command Center' }));
        expect(screen.getByTestId('command-center-panel')).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Test browser back' }));
        expect(category()).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Test browser forward' }));
        expect(screen.getByTestId('command-center-panel')).toBeVisible();
        fireEvent.click(within(getContent()).getByRole('button', { name: 'Back to Overview' }));
        fireEvent.click(within(category()).getByRole('button', { name: 'Statistics' }));
        expect(screen.getByText('statistics-stub')).toBeVisible();
        expect(screen.getByTestId('admin-location')).toHaveTextContent('/adminTZ?origin=test#statics');
    });

    it('replaces the active panel with a full grouped menu and preserves the panel on Escape', () => {
        renderLayout('/admin_tz#statics');
        const panel = getContent();
        const filter = screen.getByRole('textbox', { name: 'Statistics filter' });
        fireEvent.change(filter, { target: { value: 'preserved draft' } });
        const toggle = getToggle();
        expect(toggle).toHaveAttribute('aria-expanded', 'false');

        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(getMenu()).toHaveFocus();
        expect(screen.queryByRole('main')).not.toBeInTheDocument();
        expect(panel).toBeInTheDocument();
        expect(panel).not.toBeVisible();
        expect(screen.queryByRole('navigation', { name: 'Admin shortcuts' })).not.toBeInTheDocument();
        for (const { group, tabs } of SHORTCUTS) {
            const menuGroup = within(getMenu()).getByRole('region', { name: group });
            expect(
                within(menuGroup)
                    .getAllByRole('button')
                    .map(button => button.textContent)
            ).toEqual([group, ...tabs.map(([label]) => label)]);
        }
        expect(within(getMenu()).getByRole('button', { name: 'Statistics' })).toHaveAttribute('aria-current', 'page');
        expect(within(getMenu()).queryByText('Competitions')).not.toBeInTheDocument();
        expect(within(getMenu()).queryByText('Mobile Services')).not.toBeInTheDocument();

        fireEvent.keyDown(window, { key: 'Escape' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(toggle).toHaveFocus();
        expect(getContent()).toBe(panel);
        expect(filter).toBeVisible();
        expect(filter).toHaveValue('preserved draft');
    });

    it('returns Home and closes the menu from a legacy panel link', () => {
        renderLayout('/admin_tz#premium_learning_materials');
        expect(screen.getByText('learning-materials-stub')).toBeInTheDocument();
        fireEvent.click(getToggle());
        fireEvent.click(within(getMenu()).getByRole('button', { name: 'Home' }));
        expect(getToggle()).toHaveAttribute('aria-expanded', 'false');
        expect(getHome()).toBeVisible();
        expect(screen.getByTestId('admin-location')).toHaveTextContent(/^\/admin_tz$/);
    });

    it('keeps utility actions in their menu section and preserves their handlers', () => {
        const install = jest.spyOn(window, 'open').mockImplementation(() => null);
        try {
            renderLayout();
            for (const label of ['Install Admin App', 'Color & Themes', 'Log out']) {
                expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
            }
            fireEvent.click(getToggle());
            const utils = within(getMenu()).getByRole('region', { name: 'Utilities' });
            fireEvent.click(within(utils).getByRole('button', { name: 'Install Admin App' }));
            expect(install).toHaveBeenCalledWith('/premium/adminTZ/install', '_blank', 'noopener,noreferrer');

            const themes = within(utils).getByRole('button', { name: 'Color & Themes' });
            fireEvent.click(themes);
            fireEvent.click(screen.getByRole('button', { name: 'Close theme selector' }));
            expect(themes).toHaveFocus();
            fireEvent.click(within(utils).getByRole('button', { name: 'Log out' }));
            expect(clearAdminSession).toHaveBeenCalled();
            expect(screen.getByText('admin-login-stub')).toBeInTheDocument();
        } finally {
            install.mockRestore();
        }
    });

    it.each(['#premium_signals', '#competitions', '#mobile-payments', '#category-unknown', '#unknown'])(
        'fails closed on excluded and unknown deep links (%s)',
        hash => {
            renderLayout(`/admin_tz${hash}`);
            expect(getHome()).toBeInTheDocument();
            expect(screen.getByTestId('admin-location')).toHaveTextContent(/^\/admin_tz$/);
        }
    );

    it('keeps Home and its menu behind the existing admin login', () => {
        mockLoggedIn = false;
        renderLayout('/premium/adminTZ#statics');
        expect(screen.getByText('admin-login-stub')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Admin Home' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Admin menu' })).not.toBeInTheDocument();
    });

    it('preserves the dedicated histogram configuration panel and deep link', async () => {
        renderLayout('/admin_tz#trading_lab');
        expect(await screen.findByLabelText('Over/Under — Major Histogram Default')).toBeInTheDocument();
        expect(screen.getByLabelText('Over/Under — Minor (Mirror) Histogram Default')).toBeInTheDocument();
        expect(screen.getByLabelText('Even/Odd — Confirmation Histogram Default')).toBeInTheDocument();
        expect(screen.getByLabelText('Rise/Fall — Confirmation Histogram Default')).toBeInTheDocument();
        expect(screen.queryByText('bots-management-stub')).not.toBeInTheDocument();
    });

    it('keeps existing Settings free of Trading Lab histogram configuration', async () => {
        renderLayout();
        fireEvent.click(within(chooseGroup('System & Security')).getByRole('button', { name: 'Settings' }));
        expect(await screen.findByText('Manage application configuration and admin credentials.')).toBeInTheDocument();
        expect(within(getContent()).queryByText(/Trading Lab/)).not.toBeInTheDocument();
    });
});

test('member requests have their own protected deep link immediately after Clients', () => {
    renderLayout('/premium/adminTZ#premium_member_requests', '/premium');
    expect(within(getContent()).getByRole('heading', { name: 'Member Account Requests panel' })).toBeTruthy();
    fireEvent.click(within(getContent()).getByRole('button', { name: 'Back to Members & Payments' }));
    const links = within(getContent()).getAllByRole('button').map(button => button.textContent?.trim());
    const clients = links.indexOf('Clients');
    expect(clients).toBeGreaterThanOrEqual(0);
    expect(links.slice(clients, clients + 3)).toEqual(['Clients', 'Member Account Requests', 'Payments & Codes']);
});
