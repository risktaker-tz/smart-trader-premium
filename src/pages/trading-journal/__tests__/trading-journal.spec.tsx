import { fireEvent, render, screen, within } from '@testing-library/react';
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
    const day = await screen.findByRole('region', { name: /Daily report/ });
    expect(within(day).getByText('Stop-loss reached', { exact: false })).toBeVisible();
    expect(within(day).getByText('Entry price: 12.30')).toBeVisible();
    expect(within(day).getByText('Recovery #1')).toBeVisible();
    expect(screen.getByRole('region', { name: 'Days with activity' }).querySelectorAll('button')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Demo journal' }));
    expect(screen.getByRole('button', { name: /over \/ under/i })).toBeVisible();
    expect(screen.queryByRole('button', { name: /rise \/ fall/i })).not.toBeInTheDocument();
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
