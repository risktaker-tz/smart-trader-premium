import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockGetSummary = jest.fn();
const mockListEntries = jest.fn();
const mockExportJournal = jest.fn();
const mockDeleteJournal = jest.fn();
const mockDeleteRecords = jest.fn();

jest.mock('@/services/copy-trading-service', () => ({
    getCopyTradingJournalSummary: (...args: unknown[]) => mockGetSummary(...args),
    listCopyTradingJournalEntries: (...args: unknown[]) => mockListEntries(...args),
    exportCopyTradingJournal: (...args: unknown[]) => mockExportJournal(...args),
    deleteCopyTradingJournal: (...args: unknown[]) => mockDeleteJournal(...args),
    deleteCopyTradingJournalRecords: (...args: unknown[]) => mockDeleteRecords(...args),
}));

jest.mock('@/components/shared_ui/button', () => ({
    __esModule: true,
    default: ({ text, onClick, is_disabled }: { text: string; onClick?: () => void; is_disabled?: boolean }) => (
        <button type='button' onClick={onClick} disabled={is_disabled}>
            {text}
        </button>
    ),
}));

jest.mock('@/components/shared_ui/text', () => ({
    __esModule: true,
    default: ({ children, className }: { children?: React.ReactNode; className?: string }) => (
        <span className={className}>{children}</span>
    ),
}));

import type { CopyTradingCopierCredential, CopyTradingJournalEntry } from '@/services/copy-trading-service';
import CopyTradingJournal from '../copy-trading-journal';

const summary = {
    overall: [
        { currency: 'USD', account_type: 'real', copied: 8, failed: 1, won: 6, lost: 2, profit: 12.5 },
        { currency: 'USD', account_type: 'demo', copied: 3, failed: 0, won: 3, lost: 0, profit: 10 },
    ],
    by_account: [
        {
            copier_loginid: 'CRFOLLOW1',
            account_type: 'real',
            currency: 'USD',
            copied: 8,
            failed: 1,
            won: 6,
            lost: 2,
            profit: 12.5,
        },
        {
            copier_loginid: 'CRDEMO01',
            account_type: 'demo',
            currency: 'USD',
            copied: 3,
            failed: 0,
            won: 3,
            lost: 0,
            profit: 10,
        },
    ],
    by_contract_type: [
        {
            copier_loginid: 'CRFOLLOW1',
            contract_type: 'CALL',
            currency: 'USD',
            account_type: 'real',
            copied: 5,
            failed: 1,
            won: 4,
            lost: 1,
            profit: 8,
        },
        {
            copier_loginid: 'CRFOLLOW1',
            contract_type: 'MULTUP',
            currency: 'USD',
            account_type: 'real',
            copied: 3,
            failed: 0,
            won: 2,
            lost: 1,
            profit: 4.5,
        },
    ],
};

const credentials: CopyTradingCopierCredential[] = [
    {
        id: 'credential-1',
        copier_loginid: 'CRFOLLOW1',
        copier_account_type: 'real',
        copier_currency: 'USD',
        is_enabled: true,
        last_validated_at: '',
        updated_at: '',
    },
    {
        id: 'credential-2',
        copier_loginid: 'CRDEMO01',
        copier_account_type: 'demo',
        copier_currency: 'USD',
        is_enabled: true,
        last_validated_at: '',
        updated_at: '',
    },
];

const entries: CopyTradingJournalEntry[] = [
    {
        id: 'journal-1',
        copier_loginid: 'CRFOLLOW1',
        copier_account_type: 'real',
        copier_currency: 'USD',
        source_transaction_id: 'tx-1',
        contract_type: 'CALL',
        symbol: 'R_100',
        stake: 1,
        buy_price: 1,
        currency: 'USD',
        status: 'copied',
        outcome: 'won',
        profit: 1.85,
        payout: 1.85,
        entry_spot: 1050.123,
        exit_spot: 1051.24,
        contract_id: '123',
        transaction_id: '777',
        error_code: '',
        error_message: '',
        settled_at: '2026-01-01T10:00:00.000Z',
        created_at: '2026-01-01T10:00:00.000Z',
    },
    {
        id: 'journal-2',
        copier_loginid: 'CRDEMO01',
        copier_account_type: 'demo',
        copier_currency: 'USD',
        source_transaction_id: 'tx-2',
        contract_type: 'MULTUP',
        symbol: 'R_100',
        stake: 5,
        buy_price: 5,
        currency: 'USD',
        status: 'copied',
        outcome: 'open',
        profit: null,
        payout: null,
        entry_spot: 100.5,
        exit_spot: null,
        contract_id: '456',
        transaction_id: '888',
        error_code: '',
        error_message: '',
        settled_at: null,
        created_at: '2026-01-01T11:00:00.000Z',
    },
];

beforeEach(() => {
    jest.clearAllMocks();
    try {
        window.localStorage.clear();
    } catch {
        /* ignore */
    }
    mockGetSummary.mockResolvedValue({ summary, synced_at: '2026-01-01T12:00:00.000Z', settled: 0, pending: 0 });
    mockListEntries.mockImplementation(async (scope: Record<string, string> = {}) => ({
        entries: entries.filter(
            entry =>
                (!scope.copier_loginid || entry.copier_loginid === scope.copier_loginid) &&
                (!scope.account_type || entry.copier_account_type === scope.account_type)
        ),
    }));
    mockExportJournal.mockResolvedValue({ entries, exported_at: '2026-01-01T12:00:00.000Z', days: 90 });
    mockDeleteJournal.mockResolvedValue({ deleted: true });
    mockDeleteRecords.mockResolvedValue({ deleted: true, count: 1 });
});

const unfold = (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: `Expand ${name}` }));
};

describe('Copy Trading activity journal (card layout)', () => {
    it('starts with every activity card FOLDED and no record requests', async () => {
        render(<CopyTradingJournal credentials={credentials} />);

        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));
        // Folded: card bodies (strip, records) are not rendered…
        expect(screen.queryByText('Copied')).not.toBeInTheDocument();
        expect(screen.queryByText('+1.85 USD')).not.toBeInTheDocument();
        // …and a folded journal issues ZERO entry requests.
        expect(mockListEntries).not.toHaveBeenCalled();
        // Headers still identify every activity card.
        expect(screen.getByRole('button', { name: 'Expand Journal overview' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Expand Journal records' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Expand Download journal CSV' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Expand Clear journal' })).toBeInTheDocument();
    });

    it('unfolds the overview card and shows the aggregate strip; folds back cleanly', async () => {
        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

        unfold('Journal overview');
        expect(screen.getByText('Copied')).toBeInTheDocument();
        expect(screen.getByText('11')).toBeInTheDocument(); // 8 real + 3 demo copied
        expect(screen.getByText('9')).toBeInTheDocument(); // won
        expect(screen.getByText('2')).toBeInTheDocument(); // lost
        expect(screen.getByText('81.8%')).toBeInTheDocument();
        // The P/L chips appear in the header summary AND the strip body.
        expect(screen.getAllByText('+22.5 USD').length).toBe(2);

        // Fold back — the body unmounts again.
        fireEvent.click(screen.getByRole('button', { name: 'Collapse Journal overview' }));
        expect(screen.queryByText('Copied')).not.toBeInTheDocument();
    });

    it('unfolds an individual copy account card and loads that account journal only', async () => {
        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

        unfold('Copy account CRFOLLOW1 journal');

        await waitFor(() =>
            expect(mockListEntries).toHaveBeenLastCalledWith({ copier_loginid: 'CRFOLLOW1' }, 15, 0)
        );
        // No extra aggregate request is made for the account card.
        expect(mockGetSummary).toHaveBeenCalledTimes(1);
        // The account's per-contract-type rows and its own records appear.
        expect(screen.getByText('CALL')).toBeInTheDocument();
        expect(screen.getByText('CALL · R_100')).toBeInTheDocument();
        expect(mockListEntries).toHaveBeenCalledTimes(1);
        // The other account's records stay untouched.
        expect(screen.queryByText('MULTUP · R_100')).not.toBeInTheDocument();
    });

    it('unfolds the journal records card with the filter scope', async () => {
        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

        unfold('Journal records');
        await waitFor(() => expect(mockListEntries).toHaveBeenLastCalledWith({}, 15, 0));
        // The request-call assertion alone does not guarantee the async state
        // update has rendered the rows yet — wait for the rendered records.
        await waitFor(() => expect(screen.getByText('CALL · R_100')).toBeInTheDocument());
        expect(screen.getByText('MULTUP · R_100')).toBeInTheDocument();
        expect(screen.getAllByText('Won').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText('Open')).toBeInTheDocument();
        expect(screen.getByText('+1.85 USD')).toBeInTheDocument();
    });

    it('shows the entry/exit spot tick prices in the settled record line', async () => {
        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

        unfold('Journal records');
        await waitFor(() => expect(screen.getByText('CALL · R_100')).toBeInTheDocument());
        // The settled row carries both spots in the SAME line, right after
        // the contract id: "Entry 1,050.123 → Exit 1,051.24".
        expect(screen.getByText(/#123 · Entry 1,050\.123 → Exit 1,051\.24/)).toBeInTheDocument();
        // The still-open row shows its entry spot only.
        expect(screen.getByText(/#456 · Entry 100\.5/)).toBeInTheDocument();
        expect(screen.queryByText(/#456.*Exit/)).not.toBeInTheDocument();
    });

    it('deletes a single journal record after confirmation and reloads the list', async () => {
        const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

        unfold('Journal records');
        await waitFor(() => expect(screen.getByText('CALL · R_100')).toBeInTheDocument());
        const callsBefore = mockListEntries.mock.calls.length;

        fireEvent.click(screen.getAllByRole('button', { name: 'Delete this journal record' })[0]);

        await waitFor(() => expect(mockDeleteRecords).toHaveBeenCalledWith([entries[0].id]));
        // The list re-reads its first page in place after the deletion.
        await waitFor(() => expect(mockListEntries.mock.calls.length).toBeGreaterThan(callsBefore));
        expect(mockGetSummary).toHaveBeenCalledTimes(2); // summary refreshed too
        confirmSpy.mockRestore();
    });

    it('keeps a journal record when the per-record confirmation is dismissed', async () => {
        const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);
        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

        unfold('Journal records');
        await waitFor(() => expect(screen.getByText('CALL · R_100')).toBeInTheDocument());

        fireEvent.click(screen.getAllByRole('button', { name: 'Delete this journal record' })[0]);

        expect(mockDeleteRecords).not.toHaveBeenCalled();
        confirmSpy.mockRestore();
    });

    it('re-scopes the aggregates when the demo filter is active', async () => {
        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(screen.getByRole('button', { name: 'DEMO' })).toBeInTheDocument());

        fireEvent.click(screen.getByRole('button', { name: 'DEMO' }));
        await waitFor(() => expect(mockGetSummary).toHaveBeenLastCalledWith({ account_type: 'demo' }));

        unfold('Journal records');
        await waitFor(() =>
            expect(mockListEntries).toHaveBeenLastCalledWith({ account_type: 'demo' }, 15, 0)
        );
    });

    it('downloads the journal CSV for the current scope from the download card', async () => {
        const createObjectURL = jest.fn(() => 'blob:journal');
        const revokeObjectURL = jest.fn();
        URL.createObjectURL = createObjectURL;
        URL.revokeObjectURL = revokeObjectURL;
        const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

        unfold('Download journal CSV');
        fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

        await waitFor(() => expect(mockExportJournal).toHaveBeenCalledWith({}));
        expect(createObjectURL).toHaveBeenCalledTimes(1);
        expect(clickSpy).toHaveBeenCalledTimes(1);
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:journal');
        clickSpy.mockRestore();
    });

    it('downloads a single account journal from its own card', async () => {
        const createObjectURL = jest.fn(() => 'blob:journal');
        URL.createObjectURL = createObjectURL;
        const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

        unfold('Copy account CRFOLLOW1 journal');
        fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

        await waitFor(() =>
            expect(mockExportJournal).toHaveBeenCalledWith({ copier_loginid: 'CRFOLLOW1' })
        );
        clickSpy.mockRestore();
    });

    it('deletes only historical records after explicit confirmation from the clear card', async () => {
        const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);

        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

        unfold('Clear journal');
        fireEvent.click(screen.getByRole('button', { name: 'Clear journal' }));

        await waitFor(() => expect(mockDeleteJournal).toHaveBeenCalledWith({}));
        expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('Only historical activity is deleted'));
        confirmSpy.mockRestore();
    });

    it('keeps journal records when the trader dismisses the deletion confirmation', async () => {
        const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);

        render(<CopyTradingJournal credentials={credentials} />);
        await waitFor(() => expect(mockGetSummary).toHaveBeenCalledTimes(1));

        unfold('Clear journal');
        fireEvent.click(screen.getByRole('button', { name: 'Clear journal' }));

        expect(mockDeleteJournal).not.toHaveBeenCalled();
        confirmSpy.mockRestore();
    });

    it('shows an empty state before any replication happened', async () => {
        mockGetSummary.mockResolvedValue({
            summary: { overall: [], by_account: [], by_contract_type: [] },
            synced_at: null,
            settled: 0,
            pending: 0,
        });

        render(<CopyTradingJournal credentials={[]} />);

        await waitFor(() => expect(screen.getByText(/No journal records yet/)).toBeInTheDocument());
    });
});
