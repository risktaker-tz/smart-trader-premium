import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { premiumRequest } from '@/utils/premium/api';
import { daysWithActivity, journalTotals, mergeJournalTrades, type JournalTrade } from '@/utils/premium/trading-journal-data';
import TradingJournal from '..';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { observer } from '@/external/bot-skeleton/utils/observer';
import { resolveLiveJournalSettlement } from '@/utils/premium/trading-journal-browser';

const mockClient: { loginid?: string; is_virtual?: boolean } = {};
jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({
    api_base: { api: { send: jest.fn() }, account_id: 'CR12345', is_authorized: true },
}));
jest.mock('@/utils/premium/deriv-session-storage', () => ({
    isVerifiedPremiumDerivAccount: () => true, premiumDerivKey: (key: string) => key,
}));
jest.mock('@/utils/supabase/client', () => ({ supabase: {} }));

jest.mock('@/hooks/useStore', () => ({ useStore: () => ({ client: mockClient, transactions: {} }) }));
jest.mock('@/components/premium/premium-context', () => ({
    usePremiumAccess: () => ({ state: 'approved', me: { profile: { id: 'test-member' } } }),
}));
jest.mock('@/utils/premium/api', () => ({ premiumRequest: jest.fn() }));
jest.mock('@/utils/premium/trading-journal-browser', () => ({
    ...jest.requireActual('@/utils/premium/trading-journal-browser'),
    readJournalArchive: () => [], scheduleJournalSync: jest.fn(), writeJournalArchive: jest.fn(),
    JOURNAL_ARCHIVE_CHANGED: 'test-journal',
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


test('shows two confirmed real-account wins in an open date card without reloading or polling the app server', async () => {
    mockClient.loginid = 'CR12345';
    const purchasedAt = new Date(2026, 11, 7, 12).toISOString();
    const settledAt = new Date(2026, 11, 7, 12, 1).toISOString();
    const pending = { ...trades[0], purchasedAt, settledAt: null, profit: null };
    const second = { ...pending, id: 'A2', contractId: '102' };
    request.mockResolvedValue({ ok: true, data: { trades: [pending, second, trades[1]], next: null } });
    try {
        render(<TradingJournal activeMode='real' />);
        const general = await screen.findByRole('button', { name: /general journal/i });
        fireEvent.click(general);
        fireEvent.click(within(screen.getByRole('region', { name: 'Days with activity' }))
            .getByRole('button', { name: /2 contracts/i }));
        const report = await screen.findByRole('region', { name: /daily report/i });
        expect(within(report).getByText('0 W / 0 L')).toBeVisible();
        const callsBefore = request.mock.calls.length;
        const event = (id: string, fields: Record<string, unknown>, account = 'CR12345') =>
            observer.emit('premium.journal.broker-result', { account, api: api_base.api,
                contract: { contract_id: id, ...fields } });
        act(() => {
            event('100', { status: 'open', is_expired: 1, profit: 2 });
            event('102', { status: 'won', profit: 1, sell_time: settledAt }, 'VRTC12345');
        });
        expect(within(report).getByText('0 W / 0 L')).toBeVisible();
        act(() => {
            event('100', { status: 'won', profit: '2', sell_time: settledAt });
            event('102', { status: 'won', profit: '1', sell_time: '', exit_tick_time: settledAt });
            event('102', { status: 'won', profit: '1', exit_tick_time: settledAt });
        });
        expect(within(report).getByText('2 W / 0 L')).toBeVisible();
        expect(within(report).getAllByText('Win')).toHaveLength(2);
        expect(request.mock.calls).toHaveLength(callsBefore);
    } finally { delete mockClient.loginid; }
});

test('only a matching, dated terminal broker snapshot provides realized P/L', () => {
    const known = { ...trades[0], settledAt: null, profit: null };
    const broker = { contract_id: known.contractId, status: 'lost', profit: '-4', sell_time: known.purchasedAt };
    expect(resolveLiveJournalSettlement(broker, known)).toMatchObject({ profit: -4 });
    expect(resolveLiveJournalSettlement({ ...broker, status: 'sold', profit: '0' }, known)).toMatchObject({ profit: 0 });
    expect(resolveLiveJournalSettlement({ ...broker, loginid: 'CR54321' }, known)).toBeNull();
    expect(resolveLiveJournalSettlement({ ...broker, sell_time: null }, known)).toBeNull();
    expect(resolveLiveJournalSettlement({ ...broker, status: 'open', is_expired: 1 }, known)).toBeNull();
});


test('a broker sell notification makes one read for a matching journal contract and no trading request', async () => {
    mockClient.loginid = 'CR12345';
    const purchasedAt = new Date(2026, 11, 7, 12).toISOString();
    const sell_time = new Date(2026, 11, 7, 12, 1).toISOString();
    const pending = { ...trades[0], purchasedAt, settledAt: null, profit: null };
    request.mockResolvedValue({ ok: true, data: { trades: [pending], next: null } });
    const send = api_base.api!.send as jest.Mock;
    send.mockClear().mockResolvedValue({ proposal_open_contract: { contract_id: '100', status: 'lost', profit: -4, sell_time } });
    try {
        render(<TradingJournal activeMode='real' />);
        fireEvent.click(await screen.findByRole('button', { name: /general journal/i }));
        fireEvent.click(within(screen.getByRole('region', { name: 'Days with activity' }))
            .getByRole('button', { name: /1 contract/i }));
        await screen.findByRole('region', { name: /daily report/i });
        act(() => {
            observer.emit('balance.refresh', { source: 'purchase', contract_id: 100 });
            observer.emit('balance.refresh', { source: 'transaction', contract_id: 999 });
            observer.emit('balance.refresh', { source: 'transaction', contract_id: 100 });
            observer.emit('balance.refresh', { source: 'transaction', contract_id: 100 });
        });
        expect(await screen.findByText('0 W / 1 L')).toBeVisible();
        expect(send.mock.calls).toEqual([[{ proposal_open_contract: 1, contract_id: 100 }]]);
    } finally { delete mockClient.loginid; }
});

test('contract-day deletion updates both views and survives a slower pre-deletion history response', async () => {
    const applyDay = (day: number) => new Date(2026, 11, day, 10).toISOString();
    const win = { ...trades[0], purchasedAt: applyDay(9), settledAt: applyDay(9), profit: 3, action: null };
    const loss = { ...win, id: 'older-loss', contractId: '103', purchasedAt: applyDay(8), settledAt: applyDay(8), profit: -2 };
    const other = { ...win, id: 'other-type', contractId: '222', contractType: 'DIGITOVER', profit: 1 };
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    let staleRefresh: ((res: unknown) => void) | undefined;
    let rootReads = 0;
    request.mockImplementation(async (_path, options) => {
        if (options?.method === 'POST') return { ok: true, data: { deletedDay: options.body.rule } };
        const snapshot = { ok: true, data: { trades: [win, loss, other], next: null, deletedDays: [] } };
        if (!options?.query && rootReads++ > 0) return new Promise(resolve => { staleRefresh = resolve; });
        return snapshot;
    });
    try {
        render(<TradingJournal />);
        fireEvent.click(await screen.findByRole('button', { name: /rise \/ fall.*2 trades.*1 wins.*1 losses/i }));
        const days = screen.getByRole('region', { name: 'Days with activity' });
        fireEvent.click(within(days).getAllByRole('button', { name: /2026/ })[0]);
        fireEvent.click(screen.getByRole('button', { name: 'Refresh journal' }));
        fireEvent.click(screen.getByRole('button', { name: 'Delete day' }));
        await waitFor(() => expect(within(days).getAllByRole('button', { name: /2026/ })).toHaveLength(1));
        await act(async () => { staleRefresh?.({ ok: true, data: { trades: [win, loss, other], next: null, deletedDays: [] } }); });
        expect(within(days).getAllByRole('button', { name: /2026/ })).toHaveLength(1);

        fireEvent.click(screen.getByRole('button', { name: 'Trading Journal' }));
        expect(screen.getByRole('button', { name: /rise \/ fall.*1 trades.*0 wins.*1 losses/i })).toBeVisible();
        expect(screen.getByRole('button', { name: /over \/ under.*1 trades.*1 wins.*0 losses/i })).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: /general journal/i }));
        const survivingDay = within(screen.getByRole('region', { name: 'Days with activity' })).getAllByRole('button', { name: /2026/ })[0];
        fireEvent.click(survivingDay);
        const daily = await screen.findByRole('region', { name: /daily report/i });
        expect(within(daily).getByText('1 W / 0 L')).toBeVisible();
        expect(within(daily).queryByText(/Rise \/ Fall/)).not.toBeInTheDocument();
    } finally { confirm.mockRestore(); }
});

test('date details enrich both views once and reopening a recently read day does not fetch it again', async () => {
    const at = new Date(2026, 11, 9, 10).toISOString();
    const known = { ...trades[0], purchasedAt: at, settledAt: at };
    const extra = { ...known, id: 'expanded-only', contractId: '345', profit: 7 };
    request.mockImplementation(async (_path, options) => ({
        ok: true, data: { trades: options?.query?.from ? [known, extra] : [known], next: null },
    }));
    render(<TradingJournal />);
    fireEvent.click(await screen.findByRole('button', { name: /rise \/ fall/i }));
    const days = screen.getByRole('region', { name: 'Days with activity' });
    fireEvent.click(within(days).getByRole('button', { name: /1 contract/ }));
    await screen.findByText('1 W / 1 L');
    const reads = () => request.mock.calls.filter(([, options]) => options?.query?.from).length;
    const first = reads();
    fireEvent.click(within(days).getByRole('button', { name: /2 contracts/ }));
    fireEvent.click(within(days).getByRole('button', { name: /2 contracts/ }));
    expect(screen.getByText('1 W / 1 L')).toBeVisible();
    expect(reads()).toBe(first);
    fireEvent.click(screen.getByRole('button', { name: 'Trading Journal' }));
    expect(screen.getByRole('button', { name: /rise \/ fall.*2 trades.*1 wins.*1 losses/i })).toBeVisible();
});

test('opening another date aborts the previous day read', async () => {
    let signal: AbortSignal | undefined;
    request.mockImplementation(async (_path, options) => {
        if (!options?.query?.from) return { ok: true, data: { trades, next: null } };
        if (!signal) {
            signal = options.signal;
            return new Promise(() => {});
        }
        return { ok: true, data: { trades, next: null } };
    });
    render(<TradingJournal />);
    fireEvent.click(await screen.findByRole('button', { name: /general journal/i }));
    const [first, second] = within(screen.getByRole('region', { name: 'Days with activity' }))
        .getAllByRole('button', { name: /2026/ });
    fireEvent.click(first);
    await waitFor(() => expect(signal).toBeDefined());
    fireEvent.click(second);
    expect(signal?.aborted).toBe(true);
});
