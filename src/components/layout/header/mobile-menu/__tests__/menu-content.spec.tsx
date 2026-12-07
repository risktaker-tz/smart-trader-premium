import { BrowserRouter, MemoryRouter, useLocation } from 'react-router-dom';
import { mockStore, StoreProvider } from '@/hooks/useStore';
import { mock_ws } from '@/utils/mock';
import { useDevice } from '@deriv-com/ui';
import { fireEvent, render, screen } from '@testing-library/react';
import MenuContent from '../menu-content';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import { setTradingViewFullViewOpen } from '@/components/trading-view-chart/full-view-bus';

jest.mock('@/hooks/usePublicFeatureFlags');
jest.mock('@/components/trading-view-chart/full-view-bus', () => ({
    ...jest.requireActual('@/components/trading-view-chart/full-view-bus'),
    setTradingViewFullViewOpen: jest.fn(),
}));

jest.mock('@deriv-com/ui', () => ({
    ...jest.requireActual('@deriv-com/ui'),
    useDevice: jest.fn(() => ({ isDesktop: false })),
}));

describe('MenuContent Component', () => {
    const mock_store = mockStore(mock_ws as any);

    // Show the existing mobile report and logout actions.
    mock_store.client.is_logged_in = true;

    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <BrowserRouter>
            <StoreProvider mockStore={mock_store}>{children}</StoreProvider>
        </BrowserRouter>
    );

    beforeEach(() => {
        jest.clearAllMocks();
        (useDevice as jest.Mock).mockReturnValue({ isDesktop: false });
        (usePublicFeatureFlags as jest.Mock).mockReturnValue({
            flags: { community_modal_enabled: true, theme_selector_enabled: true },
        });
        Object.defineProperty(window, 'matchMedia', {
            value: jest.fn(),
            writable: true,
        });
    });

    it('renders MenuItem components correctly', () => {
        render(<MenuContent />, { wrapper });
        expect(screen.getByText(/Reports/)).toBeInTheDocument();
        // The theme entry was renamed from "Dark theme" to "Color modes & themes"
        // when the theme selector became a user-facing control.
        expect(screen.getByText(/Color modes & themes/)).toBeInTheDocument();
    });


    it('adjusts text size for mobile devices', () => {
        render(<MenuContent />, { wrapper });
        const text = screen.getByText(/Reports/);
        expect(text).toHaveClass('derivs-text__size--md');
    });

    it('adjusts text size for desktop devices', () => {
        (useDevice as jest.Mock).mockReturnValue({ isDesktop: true });
        render(<MenuContent />, { wrapper });
        // Reports is intentionally mobile-only; the desktop menu renders the shared
        // navigation section (Home / Members Area / Tutorials / Color modes & themes) — see
        // use-mobile-menu-config.tsx.
        const text = screen.getByText(/Tutorials/);
        expect(text).toHaveClass('derivs-text__size--sm');
    });
    const LocationProbe = () => {
        const location = useLocation();
        return <output aria-label='Current route'>{location.pathname}{location.hash}</output>;
    };

    it.each([false, true])('keeps Home and Members Area as different routes (desktop: %s)', isDesktop => {
        (useDevice as jest.Mock).mockReturnValue({ isDesktop });
        const closeDrawer = jest.fn();
        const logout = jest.fn();
        render(
            <MemoryRouter basename='/premium' initialEntries={['/premium/guides']}>
                <StoreProvider mockStore={mock_store}>
                    <MenuContent onCloseDrawer={closeDrawer} onLogout={logout} />
                    <LocationProbe />
                </StoreProvider>
            </MemoryRouter>
        );
        const rows = ['Home', 'Members Area', 'Community', 'Tutorials', 'Color modes & themes', 'Bubble Lab'];
        if (!isDesktop) rows.push('Reports', 'Log out');
        const labels = rows.map(label => screen.getByText(label, { exact: true }));
        labels.slice(1).forEach((label, index) => {
            expect(labels[index].compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        });
        fireEvent.click(screen.getByText('Home', { exact: true }));
        expect(screen.getByLabelText('Current route')).toHaveTextContent('/home#home');
        fireEvent.click(screen.getByText('Members Area', { exact: true }));
        expect(screen.getByLabelText('Current route')).toHaveTextContent('/apply');
        expect(closeDrawer).toHaveBeenCalledTimes(2);
        expect(setTradingViewFullViewOpen).toHaveBeenCalledTimes(2);
        expect(setTradingViewFullViewOpen).toHaveBeenLastCalledWith(false);
        if (isDesktop) expect(screen.queryByText('Reports')).not.toBeInTheDocument();
    });

    it('does not expose disabled optional menu entries', () => {
        (usePublicFeatureFlags as jest.Mock).mockReturnValue({
            flags: { community_modal_enabled: false, theme_selector_enabled: false },
        });
        render(<MenuContent />, { wrapper });
        expect(screen.getByText('Members Area')).toBeInTheDocument();
        expect(screen.queryByText('Community')).not.toBeInTheDocument();
        expect(screen.queryByText('Color modes & themes')).not.toBeInTheDocument();
    });

});
