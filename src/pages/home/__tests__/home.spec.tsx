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
    it('places Auto Pattern Detector after Trading Lab and opens the APD workspace', async () => {
        const handleMoreTabClick = jest.fn();

        render(<Home handleTabChange={jest.fn()} handleMoreTabClick={handleMoreTabClick} />);

        const cards = screen.getAllByRole('button').filter(button => button.closest('.smart-home__cards'));
        const cardLabels = cards.map(button => button.querySelector('strong')?.textContent);

        expect(cardLabels.indexOf('Auto Pattern Detector')).toBe(cardLabels.indexOf('Trading Lab') + 1);

        await userEvent.click(screen.getByRole('button', { name: /Auto Pattern Detector/i }));

        expect(handleMoreTabClick).toHaveBeenCalledWith(DBOT_TABS.AUTO_PATTERN_DETECTOR);
    });
});
