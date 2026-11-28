// The shared "Open Trading View" card-header action — offered by every
// Live Chart card (the Trend/Chart card across all eleven contract
// families and the Accumulators Chart card) and opens the lab's ONE
// shared full-view Trading View; the escape route lives in the app
// header while it is open.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { isTradingViewFullViewOpen, setTradingViewFullViewOpen } from '@/components/trading-view-chart/full-view-bus';
import OpenTradingViewAction from '../open-trading-view-action';

describe('Open Trading View card action', () => {
    afterEach(() => {
        setTradingViewFullViewOpen(false);
    });

    it('opens the shared full view on click', () => {
        render(<OpenTradingViewAction />);
        expect(isTradingViewFullViewOpen()).toBe(false);
        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'Open Trading View' }));
        });
        expect(isTradingViewFullViewOpen()).toBe(true);
    });
});
