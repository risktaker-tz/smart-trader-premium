import { act, fireEvent, render, screen } from '@testing-library/react';
import { setTradingViewFullViewOpen } from '@/components/trading-view-chart/full-view-bus';
import TradingViewFullView from '../trading-view-full-view';

jest.mock('@deriv-com/translations', () => ({ localize: (text: string) => text }), { virtual: true });
jest.mock('@/components/trading-view-chart/trading-view', () => ({ __esModule: true, default: () => <div>Chart fixture</div> }));
jest.mock('../trading-view-full-view.scss', () => ({}));

afterEach(() => { act(() => setTradingViewFullViewOpen(false)); });

test('keeps the app header outside the chart and places Back in its own toolbar', () => {
    const { getByRole } = render(
        <>
            <header className='app-header'><button>Switch account</button><button>Open menu</button></header>
            <TradingViewFullView />
        </>
    );
    const header = getByRole('banner');
    jest.spyOn(header, 'getBoundingClientRect').mockReturnValue({ bottom: 54 } as DOMRect);
    act(() => setTradingViewFullViewOpen(true));
    const chart = screen.getByRole('region', { name: 'Trading View' });
    const back = screen.getByRole('button', { name: 'Back to Trading Lab' });
    expect(chart.contains(back)).toBe(true);
    expect(header.contains(back)).toBe(false);
    expect(chart.contains(screen.getByRole('button', { name: 'Open menu' }))).toBe(false);
    expect(chart.getAttribute('aria-modal')).toBeNull();
    expect(chart.style.getPropertyValue('--dtl-tv-top')).toBe('54px');
    fireEvent.click(back);
    expect(screen.queryByRole('region', { name: 'Trading View' })).toBeNull();
    expect(document.body.classList.contains('dtl-tv-view-open')).toBe(false);
});

test('updates the reserved chart space on resize and closes on Escape', () => {
    render(<><header className='app-header' /><TradingViewFullView /></>);
    const rect = jest.spyOn(screen.getByRole('banner'), 'getBoundingClientRect')
        .mockReturnValue({ bottom: 40 } as DOMRect);
    act(() => setTradingViewFullViewOpen(true));
    const chart = screen.getByRole('region', { name: 'Trading View' });
    expect(chart.style.getPropertyValue('--dtl-tv-top')).toBe('40px');
    rect.mockReturnValue({ bottom: 61 } as DOMRect);
    fireEvent(window, new Event('resize'));
    expect(chart.style.getPropertyValue('--dtl-tv-top')).toBe('61px');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Trading View' })).toBeNull();
});
