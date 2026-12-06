import { BrowserRouter } from 'react-router-dom';
import { mockStore, StoreProvider } from '@/hooks/useStore';
import { mock_ws } from '@/utils/mock';
import { useDevice } from '@deriv-com/ui';
import { render, screen } from '@testing-library/react';
import MenuContent from '../menu-content';
import { usePremiumAccess } from '@/components/premium/premium-context';

jest.mock('@/components/premium/premium-context', () => ({ usePremiumAccess: jest.fn(() => ({ state: 'signed_out' })) }));

jest.mock('@deriv-com/ui', () => ({
    ...jest.requireActual('@deriv-com/ui'),
    useDevice: jest.fn(() => ({ isDesktop: false })),
}));

describe('MenuContent Component', () => {
    const mock_store = mockStore(mock_ws as any);

    // Mock client as logged in to show Hub link
    mock_store.client.is_logged_in = true;

    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <BrowserRouter>
            <StoreProvider mockStore={mock_store}>{children}</StoreProvider>
        </BrowserRouter>
    );

    beforeEach(() => {
        (usePremiumAccess as jest.Mock).mockReturnValue({ state: 'signed_out' });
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

    it('offers Install App only in the signed-in Premium member menu', () => {
        (usePremiumAccess as jest.Mock).mockReturnValue({ state: 'approved' });
        const { unmount } = render(<MenuContent />, { wrapper });
        expect(screen.getByRole('button', { name: 'Install App' })).toBeInTheDocument();
        unmount();
        (usePremiumAccess as jest.Mock).mockReturnValue({ state: 'signed_out' });
        render(<MenuContent />, { wrapper });
        expect(screen.queryByRole('button', { name: 'Install App' })).not.toBeInTheDocument();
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
        // navigation section (Home / Tutorials / Color modes & themes) — see
        // use-mobile-menu-config.tsx.
        const text = screen.getByText(/Tutorials/);
        expect(text).toHaveClass('derivs-text__size--sm');
    });
});
