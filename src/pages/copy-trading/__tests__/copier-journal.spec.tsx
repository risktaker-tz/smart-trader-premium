import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockGetCopierSummary = jest.fn();
const mockListCopierEntries = jest.fn();
const mockExportCopierJournal = jest.fn();

jest.mock('@/services/copy-trading-service', () => ({
    getCopierJournalSummary: (...args: unknown[]) => mockGetCopierSummary(...args),
    listCopierJournalEntries: (...args: unknown[]) => mockListCopierEntries(...args),
    exportCopierJournal: (...args: unknown[]) => mockExportCopierJournal(...args),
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

import type { CopyTradingSubscription } from '@/services/copy-trading-service';
import CopierJournal from '../copier-journal';

const summary = {
    overall: [{ currency: 'USD', copied: 6, failed: 0, won: 4, lost: 2, profit: 5.4 }],
    by_contract_type: [
        { contract_type: 'DIGITOVER', currency: 'USD', copied: 4, failed: 0, won: 3, lost: 1, profit: 4.2 },
        { contract_type: 'DIGITUNDER', currency: 'USD', copied: 2, failed: 0, won: 1, lost: 1, profit: 1.2 },
    ],
    by_trader: [
        { trader_profile_id: 'profile-1', currency: 'USD', copied: 6, failed: 0, won: 4, lost: 2, profit: 5.4 },
    ],
};

const copying: CopyTradingSubscription[] = [
    {
        id: 'sub-1',
        trader_profile_id: 'profile-1',
        trader_name: 'Zacharia FX',
        trader_code: 'ABCD1234',
        trader_sharing_enabled: true,
        copier_loginid: 'CRCOPIER1',
        copier_account_type: 'real',
        copier_currency: 'USD',
        status: 'approved',
        is_enabled: true,
        updated_at: '',
    },
];

const copierEntries = [
    {
        id: 'entry-1',
        copier_loginid: 'CRCOPIER1',
        copier_account_type: 'real',
        copier_currency: 'USD',
        source_transaction_id: 'tx-1',
        contract_type: 'DIGITOVER',
        symbol: '1HZ10V',
        stake: 1,
        buy_price: 1,
        currency: 'USD',
        status: 'copied',
        outcome: 'won',
        profit: 1.85,
        payout: 1.85,
        contract_id: '321',
        transaction_id: '999',
        error_code: '',
        error_message: '',
        settled_at: null,
        created_at: '2026-01-01T10:00:00.000Z',
    },
];

beforeEach(() => {
    jest.clearAllMocks();
    try {
        window.localStorage.clear();
    } catch {
        /* ignore */
    }
    mockGetCopierSummary.mockResolvedValue({
        summary,
        days: 90,
        aggregate_rows: 6,
        aggregate_complete: true,
    });
    mockListCopierEntries.mockImplementation(async () => ({ entries: copierEntries }));
    mockExportCopierJournal.mockResolvedValue({
        entries: copierEntries,
        exported_at: '2026-01-01T12:00:00.000Z',
        days: 90,
    });
});

const unfold = (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: `Expand ${name}` }));
};

describe('Copier activity journal (card layout)', () => {
    it('starts folded and never fetches records while folded', async () => {
        render(<CopierJournal copying={copying} />);

        await waitFor(() => expect(mockGetCopierSummary).toHaveBeenCalledTimes(1));
        expect(mockListCopierEntries).not.toHaveBeenCalled();
        expect(screen.queryByText('DIGITOVER')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Expand Copier journal overview' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Expand Copier journal records' })).toBeInTheDocument();
    });

    it('unfolds the overview card with the copier totals', async () => {
        render(<CopierJournal copying={copying} />);
        await waitFor(() => expect(mockGetCopierSummary).toHaveBeenCalledTimes(1));

        unfold('Copier journal overview');
        expect(screen.getByText('Copied')).toBeInTheDocument();
        expect(screen.getByText('6')).toBeInTheDocument();
        expect(screen.getByText('4')).toBeInTheDocument();
        expect(screen.getByText('2')).toBeInTheDocument();
        expect(screen.getByText('66.7%')).toBeInTheDocument();
        // Header chip, strip body, and the per-trader card chip all show it.
        expect(screen.getAllByText('+5.4 USD').length).toBe(3);
    });

    it('unfolds a per-trader card and loads records scoped to that trader', async () => {
        render(<CopierJournal copying={copying} />);
        await waitFor(() => expect(mockGetCopierSummary).toHaveBeenCalledTimes(1));

        unfold('Journal for trades from Zacharia FX');

        // Wait for the RENDERED records (not just the request): under heavy
        // parallel test load the mocked fetch resolution and the resulting
        // re-render can land after the request-call assertion.
        await waitFor(() => expect(screen.getByText('DIGITOVER · 1HZ10V')).toBeInTheDocument());
        await waitFor(() =>
            expect(mockListCopierEntries).toHaveBeenLastCalledWith(15, 0, { traderProfileId: 'profile-1' })
        );
        expect(screen.getByText('Won')).toBeInTheDocument();
        expect(screen.getByText('+1.85 USD')).toBeInTheDocument();
    });

    it('unfolds performance by contract type from the pre-computed aggregate', async () => {
        render(<CopierJournal copying={copying} />);
        await waitFor(() => expect(mockGetCopierSummary).toHaveBeenCalledTimes(1));

        unfold('Performance by contract type');
        expect(screen.getByText('DIGITOVER')).toBeInTheDocument();
        expect(screen.getByText('DIGITUNDER')).toBeInTheDocument();
        // Aggregate data only — no additional entry request.
        expect(mockListCopierEntries).not.toHaveBeenCalled();
    });

    it('downloads the copier journal CSV from the download card', async () => {
        const createObjectURL = jest.fn(() => 'blob:copier-journal');
        URL.createObjectURL = createObjectURL;
        const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

        render(<CopierJournal copying={copying} />);
        await waitFor(() => expect(mockGetCopierSummary).toHaveBeenCalledTimes(1));

        unfold('Download copier journal CSV');
        fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

        await waitFor(() => expect(mockExportCopierJournal).toHaveBeenCalledTimes(1));
        expect(createObjectURL).toHaveBeenCalledTimes(1);
        clickSpy.mockRestore();
    });

    it('shows an empty state before any copied trades exist', async () => {
        mockGetCopierSummary.mockResolvedValue({
            summary: { overall: [], by_contract_type: [], by_trader: [] },
            days: 90,
            aggregate_rows: 0,
            aggregate_complete: true,
        });

        render(<CopierJournal copying={copying} />);

        await waitFor(() =>
            expect(screen.getByText(/No copied trades recorded yet/)).toBeInTheDocument()
        );
    });

    it('shows the schema-pending notice while migration 027 is not applied', async () => {
        mockGetCopierSummary.mockResolvedValue({
            summary: { overall: [], by_contract_type: [], by_trader: [] },
            days: 90,
            unavailable: true,
        });

        render(<CopierJournal copying={copying} />);

        await waitFor(() =>
            expect(screen.getByText(/waiting for its database update/)).toBeInTheDocument()
        );
    });
});
