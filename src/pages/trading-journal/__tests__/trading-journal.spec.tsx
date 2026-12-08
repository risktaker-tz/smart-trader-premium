import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { premiumRequest } from '@/utils/premium/api';
import { daysWithActivity, journalTotals, mergeJournalTrades, type JournalTrade } from '@/utils/premium/trading-journal-data';
import TradingJournal from '..';

jest.mock('@/hooks/useStore', () => ({ useStore: () => ({ client: {}, transactions: {} }) }));
jest.mock('@/components/premium/premium-context', () => ({
    usePremiumAccess: () => ({ state: 'approved', me: { profile: { id: 'test-member' } } }),
}));
jest.mock('@/utils/premium/api', () => ({ premiumRequest: jest.fn() }));
jest.mock('@/utils/premium/trading-journal-browser', () => ({
    readJournalArchive: () => [], scheduleJournalSync: jest.fn(), JOURNAL_ARCHIVE_CHANGED: 'test-journal',
}));

const request = premiumRequest as jest.Mock;
const trades: JournalTrade[] = [
    {
        id: 'A', account: 'CR12345', mode: 'real', contractId: '100', contractType: 'CALL',
        symbol: 'R_50', currency: 'USD', purchasedAt: new Date(2026, 11, 7, 20).toISOString(),
        settledAt: new Date(2026, 11, 9, 8).toISOString(), stake: 4, profit: -4, entry: '12.30',
        exit: '12.25', action: 'Stop-loss reached', session: 'run-one', duration: '15m', recovery: 1, source: 'Server',
    },
    {
        id: 'B', account: 'VRTC12345', mode: 'demo', contractId: '101', contractType: 'DIGITOVER',
        symbol: 'R_25', currency: 'USD', purchasedAt: new Date(2026, 11, 9, 10).toISOString(),
        settledAt: new Date(2026, 11, 9, 10, 1).toISOString(), stake: 2, profit: 1, entry: null,
        exit: null, action: null, session: null, duration: '1m', recovery: null, source: 'Browser',
    },
];

test('isolates Real and Demo and only lists types the member traded', async () => {
    request.mockResolvedValue({ ok: true, data: { trades, next: null } });
    render(<TradingJournal />);
    await screen.findByRole('button', { name: /rise \/ fall/i });
    expect(screen.queryByRole('button', { name: /over \/ under/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /open journal|general journal/i }));
    const days = screen.getByRole('region', { name: 'Days with activity' });
    const rows = within(days).getAllByRole('button', { name: /2026/ });
    expect(screen.queryByRole('region', { name: /Daily report/ })).toBeNull();
    fireEvent.click(rows[0]);
    const day = await screen.findByRole('region', { name: /Daily report/ });
    expect(within(rows[0].closest('article')!).getByRole('region', { name: /Daily report/ })).toBe(day);
    expect(within(day).getByText('Stop-loss reached', { exact: false })).toBeVisible();
    expect(within(day).getByText('Entry price: 12.30')).toBeVisible();
    expect(within(day).getByText('Recovery #1')).toBeVisible();
    fireEvent.click(rows[1]);
    expect(rows[0]).toHaveAttribute('aria-expanded', 'false');
    expect(rows[1]).toHaveAttribute('aria-expanded', 'true');
    expect(within(rows[1].closest('article')!).getByRole('region', { name: /Daily report/ })).toBeVisible();
    expect(screen.getAllByRole('region', { name: /Daily report/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Demo journal' }));
    expect(screen.getByRole('button', { name: /over \/ under/i })).toBeVisible();
    expect(screen.queryByRole('button', { name: /rise \/ fall/i })).not.toBeInTheDocument();
});

test('follows account type changes while allowing independent journal browsing', async () => {
    request.mockResolvedValue({ ok: true, data: { trades, next: null } });
    const { rerender } = render(<TradingJournal activeMode='demo' />);
    const button = (mode: 'Real' | 'Demo') => screen.getByRole('button', { name: mode + ' journal' });

    await screen.findByRole('button', { name: /over \/ under/i });
    expect(button('Demo')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Real'));
    rerender(<TradingJournal activeMode='demo' />);
    expect(button('Real')).toHaveAttribute('aria-pressed', 'true');
    rerender(<TradingJournal />);
    rerender(<TradingJournal activeMode='demo' />);
    expect(button('Real')).toHaveAttribute('aria-pressed', 'true');

    rerender(<TradingJournal activeMode='real' />);
    rerender(<TradingJournal activeMode='demo' />);
    expect(button('Demo')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /rise \/ fall/i })).not.toBeInTheDocument();

    rerender(<TradingJournal activeMode='real' />);
    expect(button('Real')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /over \/ under/i })).not.toBeInTheDocument();
    expect(request.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
});

test('counts cross-day contracts once at settlement, preserves currency separation and deduplicates broker records', () => {
    const browser = { ...trades[0], source: 'Browser' as const, profit: 400 };
    const eur = { ...trades[0], account: 'CR34567', currency: 'EUR', contractId: '102', profit: 2 };
    const merged = mergeJournalTrades([trades[0], eur], [browser]);
    expect(merged).toHaveLength(2);
    expect(daysWithActivity(merged).map(([day]) => day)).toEqual(['2026-12-09', '2026-12-07']);
    expect(journalTotals(merged, '2026-12-07').settled).toBe(0);
    expect(journalTotals(merged, '2026-12-09').currencies).toEqual(new Map([['USD', -4], ['EUR', 2]]));
});

test('can hide and restore a single or a selected journal record without touching the broker', async () => {
    request.mockImplementation(async (_path, options) => options?.method === 'POST'
        ? { ok: true, data: { accepted: options.body.trades.map((t: { account: string; contractId: string }) => t.account + ':' + t.contractId) } }
        : { ok: true, data: { trades, next: null, hidden: [] } });
    render(<TradingJournal />);
    await screen.findByRole('button', { name: /rise \/ fall/i });
    fireEvent.click(screen.getByRole('button', { name: 'Manage records' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select all (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide selected (1)' }));
    await screen.findByText('1 record hidden.');
    fireEvent.click(screen.getByRole('button', { name: 'Show hidden records' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await screen.findByText('1 record restored.');
    expect(request.mock.calls.filter(([, options]) => options?.method === 'POST').map(([p, options]) => [p, options.body.action]))
        .toEqual([['/trading-journal', 'hide'], ['/trading-journal', 'restore']]);
});

test('requires confirmation before removing one date; other dates and account modes remain', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    request.mockImplementation(async (_path, options) => options?.method === 'POST'
        ? { ok: true, data: { deletedDay: options.body.rule } }
        : { ok: true, data: { trades, next: null, hidden: [], deletedDays: [] } });
    try {
        render(<TradingJournal />);
        await screen.findByRole('button', { name: /rise \/ fall/i });
        fireEvent.click(screen.getByRole('button', { name: /general journal/i }));
        const days = screen.getByRole('region', { name: 'Days with activity' });
        const first = within(days).getAllByRole('button', { name: /2026/ })[0];
        fireEvent.click(first);
        fireEvent.click(screen.getByRole('button', { name: 'Delete day' }));
        expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
        fireEvent.click(screen.getByRole('button', { name: 'Delete day' }));
        await waitFor(() => expect(within(days).getAllByRole('button', { name: /2026/ })).toHaveLength(1));
        expect(first).not.toBeInTheDocument();
        expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')[0][1].body)
            .toMatchObject({ action: 'delete_day', rule: { mode: 'real', account: '', family: '' } });
        fireEvent.click(screen.getByRole('button', { name: 'Demo journal' }));
        expect(screen.getByRole('button', { name: /over \/ under/i })).toBeVisible();
    } finally { confirm.mockRestore(); }
});

test('keeps loading older dates as the scrolling sentinel comes into view', async () => {
    const earlier = { ...trades[0], id: 'older', contractId: '999',
        purchasedAt: new Date(2026, 10, 17, 9).toISOString(), settledAt: new Date(2026, 10, 17, 10).toISOString() };
    const observers: IntersectionObserverCallback[] = [];
    const original = window.IntersectionObserver;
    window.IntersectionObserver = jest.fn(function (callback) {
        observers.push(callback);
        return { observe: jest.fn(), disconnect: jest.fn() };
    }) as unknown as typeof IntersectionObserver;
    try {
        request.mockImplementation(async (_path, options) => options?.query?.before_id
            ? { ok: true, data: { trades: [earlier], next: null } }
            : { ok: true, data: { trades, next: { at: '2026-12-09T08:00:00Z', id: 'previous-page' }, hidden: [], deletedDays: [] } });
        render(<TradingJournal />);
        await screen.findByRole('button', { name: /rise \/ fall/i });
        fireEvent.click(screen.getByRole('button', { name: /general journal/i }));
        await waitFor(() => expect(observers.length).toBeGreaterThan(0));
        const before = within(screen.getByRole('region', { name: 'Days with activity' })).getAllByRole('button').length;
        act(() => { observers.at(-1)!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver); });
        await waitFor(() => expect(within(screen.getByRole('region', { name: 'Days with activity' })).getAllByRole('button')).toHaveLength(before + 1));
        expect(request).toHaveBeenCalledWith('/trading-journal', { query: { before: '2026-12-09T08:00:00Z', before_id: 'previous-page' } });
    } finally { window.IntersectionObserver = original; }
});
