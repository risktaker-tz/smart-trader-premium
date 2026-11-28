// The Trading Lab's full-view Trading View: the app's own chart component
// (byte-identical to the app's Trading View tab), the escape route that
// lives in the app header right after the live tick price, the shared bus
// both sides talk through, and the header-reachability guarantee — while
// the layer is open it toggles `dtl-tv-view-open` on <body> (the stylesheet
// raises the app header above the layer so the header's dropdowns — the
// account switcher above all — float over the chart instead of being buried
// behind it), and closing removes the class with zero residue.
import TradingViewEscapeRoute from '@/components/layout/header/trading-view-escape-route';
import {
    isTradingViewFullViewOpen,
    setTradingViewFullViewOpen,
    subscribeTradingViewFullViewOpen,
} from '@/components/trading-view-chart/full-view-bus';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import TradingViewFullView from '../trading-view-full-view';

const bodyHasClass = () => document.body.classList.contains('dtl-tv-view-open');

describe('Trading View full view bus', () => {
    it('opens, notifies subscribers and closes', () => {
        const seen: boolean[] = [];
        const unsubscribe = subscribeTradingViewFullViewOpen(open => seen.push(open));
        setTradingViewFullViewOpen(true);
        expect(isTradingViewFullViewOpen()).toBe(true);
        setTradingViewFullViewOpen(true); // same state — no duplicate notification
        setTradingViewFullViewOpen(false);
        expect(isTradingViewFullViewOpen()).toBe(false);
        unsubscribe();
        expect(seen).toEqual([true, false]);
    });
});

describe('Trading View full view overlay', () => {
    afterEach(() => {
        setTradingViewFullViewOpen(false);
        document.body.className = '';
    });

    it('renders nothing while closed', () => {
        render(<TradingViewFullView />);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(bodyHasClass()).toBe(false);
    });

    it('opens the app Trading View below the header and closes on Escape', () => {
        render(<TradingViewFullView />);
        act(() => setTradingViewFullViewOpen(true));
        const dialog = screen.getByRole('dialog', { name: 'Trading View' });
        // Byte-identical to the app's Trading View tab: the same component,
        // the same charts.deriv.com URL — nothing added, nothing removed.
        const frame = within(dialog).getByTitle('Deriv TradingView');
        expect(frame).toHaveAttribute('src', 'https://charts.deriv.com/deriv?hide-signup=true');
        // THE HEADER STAYS REACHABLE: the open layer toggles the body class
        // the stylesheet raises the app header with.
        expect(bodyHasClass()).toBe(true);
        // Body-level portal (immune to any stacking context inside the lab).
        expect(document.querySelector('body > div.dtl__tv-view')).not.toBeNull();
        // Escape closes; the lab underneath was never unmounted.
        fireEvent.keyDown(window, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(isTradingViewFullViewOpen()).toBe(false);
        // Closing removes the class — the app's own stacking is restored.
        expect(bodyHasClass()).toBe(false);
        expect(document.body.className).toBe('');
    });

    it('repeated open/close cycles never leave the body class behind', () => {
        render(<TradingViewFullView />);
        for (let cycle = 0; cycle < 3; cycle++) {
            act(() => setTradingViewFullViewOpen(true));
            expect(bodyHasClass()).toBe(true);
            act(() => setTradingViewFullViewOpen(false));
            expect(bodyHasClass()).toBe(false);
        }
        expect(document.body.className).toBe('');
    });

    it('unmounting while open still removes the body class (cleanup owns the toggle)', () => {
        const { unmount } = render(<TradingViewFullView />);
        act(() => setTradingViewFullViewOpen(true));
        expect(bodyHasClass()).toBe(true);
        unmount();
        expect(bodyHasClass()).toBe(false);
    });
});

describe('Trading View escape route in the app header', () => {
    afterEach(() => {
        setTradingViewFullViewOpen(false);
        document.body.className = '';
    });

    it('shows only while the full view is open and closes it on click', () => {
        render(<TradingViewEscapeRoute />);
        expect(screen.queryByRole('button', { name: /Back to Trading Lab/ })).not.toBeInTheDocument();
        act(() => setTradingViewFullViewOpen(true));
        fireEvent.click(screen.getByRole('button', { name: /Back to Trading Lab/ }));
        expect(isTradingViewFullViewOpen()).toBe(false);
        expect(screen.queryByRole('button', { name: /Back to Trading Lab/ })).not.toBeInTheDocument();
    });
});
