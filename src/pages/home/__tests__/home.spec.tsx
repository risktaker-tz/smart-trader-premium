import { MemoryRouter, useLocation } from 'react-router-dom';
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

jest.mock('@/components/premium/premium-context', () => ({
    usePremiumAccess: () => ({ me: null }),
}));

jest.mock('@/utils/premium/api', () => ({
    fetchPublishedStrategies: () => Promise.resolve([]),
}));

jest.mock('@/utils/premium/posts', () => ({
    fetchPremiumPosts: () => Promise.resolve({ ok: true, data: { posts: [], has_more: false } }),
}));

const Path = () => <output>{useLocation().pathname}</output>;

describe('<Home /> shortcuts', () => {
    it('shows the approved shortcut cards and omits excluded modules', async () => {
        const handleMoreTabClick = jest.fn();

        // Home uses useNavigate/usePremiumAccess, so it must render inside a Router.
        render(
            <MemoryRouter>
                <Home handleTabChange={jest.fn()} handleMoreTabClick={handleMoreTabClick} />
                <Path />
            </MemoryRouter>
        );

        const cards = screen.getAllByRole('button').filter(button => button.closest('.smart-home__cards'));
        const cardLabels = cards.map(button => button.querySelector('strong')?.textContent);

        // Auto Pattern Detector was removed by the approved exclusions pass.
        expect(cardLabels).not.toContain('Auto Pattern Detector');
        expect(cardLabels.indexOf('Live Signals')).toBe(cardLabels.indexOf('Active Trades') - 1);
        expect(cardLabels.indexOf('Trading Journal')).toBeGreaterThan(cardLabels.indexOf('Trading Lab'));
        expect(cardLabels.indexOf('Live Signals')).toBe(cardLabels.indexOf('Trading Journal') + 1);

        await userEvent.click(screen.getByRole('button', { name: /Live Signals/i }));
        expect(handleMoreTabClick).toHaveBeenCalledWith(DBOT_TABS.LIVE_SIGNALS);

        await userEvent.click(screen.getByRole('button', { name: /Trading Journal/i }));
        expect(handleMoreTabClick).toHaveBeenCalledWith(DBOT_TABS.TRADING_JOURNAL);

        await userEvent.click(screen.getByRole('button', { name: /Guides/i }));
        expect(screen.getByText('/guides')).toBeInTheDocument();
    });
});
