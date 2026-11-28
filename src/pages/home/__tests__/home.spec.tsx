import { MemoryRouter } from 'react-router-dom';
import { DBOT_TABS } from '@/constants/bot-contents';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Home from '../home';

jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({
        client: {
            balance: 10000,
            getCurrency: () => 'USD',
            loginid: 'VRTC1',
        },
    }),
}));

jest.mock('@/hooks/usePublicFeatureFlags', () => () => ({
    flags: { payment_agents_enabled: false },
    isLoaded: true,
}));

jest.mock('@/utils/supabase/adminGuides', () => ({
    fetchAdminGuides: () => Promise.resolve([]),
    getActiveNotifications: () => [],
}));

jest.mock('@/utils/supabase/competitions', () => ({
    fetchPublicCompetitionSummary: () => Promise.resolve(null),
}));

describe('<Home /> shortcuts', () => {
    it('shows the approved shortcut cards and omits excluded modules', async () => {
        const handleMoreTabClick = jest.fn();

        // Home uses useNavigate/usePremiumAccess, so it must render inside a Router.
        render(
            <MemoryRouter>
                <Home handleTabChange={jest.fn()} handleMoreTabClick={handleMoreTabClick} />
            </MemoryRouter>
        );

        const cards = screen.getAllByRole('button').filter(button => button.closest('.smart-home__cards'));
        const cardLabels = cards.map(button => button.querySelector('strong')?.textContent);

        // Auto Pattern Detector was removed by the approved exclusions pass.
        expect(cardLabels).not.toContain('Auto Pattern Detector');
        // The approved order: Trading Lab → Trading Journal → Active Trades.
        expect(cardLabels.indexOf('Trading Journal')).toBe(cardLabels.indexOf('Trading Lab') + 1);
        expect(cardLabels.indexOf('Active Trades')).toBe(cardLabels.indexOf('Trading Journal') + 1);

        await userEvent.click(screen.getByRole('button', { name: /Trading Journal/i }));
        expect(handleMoreTabClick).toHaveBeenCalledWith(DBOT_TABS.TRADING_JOURNAL);
    });
});
