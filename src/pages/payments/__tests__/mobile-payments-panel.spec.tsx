import { MobilePaymentsApiError } from '@/utils/mobile-payments';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MobilePaymentsPanel from '../mobile-payments-panel';

// The transport is the only seam the panel needs mocked: every scenario
// scripts the per-action responses, exactly like the backend proxy would
// answer. Everything else (validation, statuses, labels) is the real module.
const mockDcashRequest = jest.fn();

jest.mock('@/utils/mobile-payments', () => ({
    __esModule: true,
    ...jest.requireActual('@/utils/mobile-payments'),
    mobilePaymentsRequest: (action: string, options?: unknown) => mockDcashRequest(action, options),
}));

jest.mock('@/utils/deriv-oauth', () => ({
    __esModule: true,
    PAYMENT_OAUTH_SCOPES: 'trade payment account_manage',
    generateDerivOAuthUrl: jest.fn(async () => 'https://oauth.deriv.test/authorize'),
    setStoredOauthReturnPath: jest.fn(),
}));

jest.mock('../use-mobile-payments-transaction-monitor', () => ({
    __esModule: true,
    useMobilePaymentsTransactionMonitor: () => ({ transport: null, checkNow: jest.fn() }),
    fetchMobilePaymentsTransactionOnce: jest.fn(),
}));

const account = {
    country: 'ke',
    currency: 'USD',
    isVirtual: false,
    loginid: 'ROT12345',
    token: 'token-1',
};

const KENYA_CORRIDOR = {
    country: 'KE',
    name: 'Kenya',
    currency: 'KES',
    dialingCode: '254',
    nationalNumberLength: 9,
};

const connectedResponses = ({ corridors }: { corridors: () => Promise<unknown> }) =>
    mockDcashRequest.mockImplementation((action: string) => {
        if (action === 'status') {
            return Promise.resolve({ connected: true, configured: true, authorization_status: 'active' });
        }
        if (action === 'corridors') return corridors();
        if (action === 'transactions') return Promise.resolve([]);
        if (action === 'rates') {
            return Promise.resolve({ currency: 'KES', depositRate: 129, minDeposit: 100, maxDeposit: 300000 });
        }
        return Promise.resolve({});
    });

beforeEach(() => {
    mockDcashRequest.mockReset();
    localStorage.clear();
});

describe('<MobilePaymentsPanel /> connected header privacy', () => {
    it('shows only the Connected badge — never the account number', async () => {
        connectedResponses({ corridors: () => Promise.resolve([KENYA_CORRIDOR]) });
        render(<MobilePaymentsPanel account={account} />);

        await waitFor(() => expect(screen.getByText('Connected')).toBeInTheDocument());

        // The badge carries nothing but the word — no login id, no masked hint.
        const chip = screen.getByText('Connected').closest('span');
        expect(chip?.textContent).toBe('Connected');
        expect(screen.getByTestId('mobile-payments-panel').textContent).not.toContain('ROT12345');

        // Everything else around the badge stays intact.
        expect(screen.getByRole('button', { name: /Disconnect/i })).toBeInTheDocument();
        expect(screen.getByRole('combobox', { name: 'Deposit market' })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /Deposit/i })).toBeInTheDocument();
    });
});

describe('<MobilePaymentsPanel /> supported markets resilience', () => {
    it('rides out a transient corridors failure with the automatic retry and opens the workspace', async () => {
        let corridorsCalls = 0;
        connectedResponses({
            corridors: () => {
                corridorsCalls += 1;
                if (corridorsCalls === 1) {
                    return Promise.reject(
                        new MobilePaymentsApiError(
                            'Mobile Services is unreachable right now. Retry the same request.',
                            502,
                            'MPAY_UNREACHABLE'
                        )
                    );
                }
                return Promise.resolve([KENYA_CORRIDOR]);
            },
        });

        render(<MobilePaymentsPanel account={account} />);

        // The retry happens on its own — no user action — and the market the
        // provider serves becomes fully accessible in the dropdown.
        await waitFor(() => expect(screen.getByRole('combobox', { name: 'Deposit market' })).toBeInTheDocument(), {
            timeout: 4000,
        });
        expect(screen.getByRole('option', { name: /Kenya/ })).toBeInTheDocument();
        expect(corridorsCalls).toBeGreaterThanOrEqual(2);
        expect(
            screen.queryByText('The supported markets are temporarily unavailable. Please check again later.')
        ).not.toBeInTheDocument();
    });

    it('keeps the failure honest with a working Retry control when the markets stay unavailable', async () => {
        let corridorsCalls = 0;
        connectedResponses({
            corridors: () => {
                corridorsCalls += 1;
                return Promise.reject(
                    new MobilePaymentsApiError('Mobile Services request failed.', 400, 'MPAY_INVALID')
                );
            },
        });

        render(<MobilePaymentsPanel account={account} />);

        await waitFor(() =>
            expect(
                screen.getByText('The supported markets are temporarily unavailable. Please check again later.')
            ).toBeInTheDocument()
        );
        expect(screen.getByText('Connected')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Disconnect/i })).toBeInTheDocument();

        const callsBeforeRetry = corridorsCalls;
        await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

        await waitFor(() => expect(corridorsCalls).toBeGreaterThan(callsBeforeRetry));
        // Still failing, still honest — and the Retry control remains usable.
        expect(
            screen.getByText('The supported markets are temporarily unavailable. Please check again later.')
        ).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    });

    it('lists every supportable market in the dropdown and shows only the selected market’s details', async () => {
        const TANZANIA_CORRIDOR = {
            country: 'TZ',
            name: 'Tanzania',
            currency: 'TZS',
            dialingCode: '255',
            nationalNumberLength: 9,
        };
        mockDcashRequest.mockImplementation((action: string, options?: { query?: { country?: string } }) => {
            if (action === 'status') {
                return Promise.resolve({ connected: true, configured: true, authorization_status: 'active' });
            }
            if (action === 'corridors') {
                return Promise.resolve([KENYA_CORRIDOR, TANZANIA_CORRIDOR]);
            }
            if (action === 'transactions') return Promise.resolve([]);
            if (action === 'rates') {
                return Promise.resolve(
                    options?.query?.country === 'TZ'
                        ? { currency: 'TZS', depositRate: 260, minDeposit: 500, maxDeposit: 500000 }
                        : { currency: 'KES', depositRate: 129, minDeposit: 100, maxDeposit: 300000 }
                );
            }
            return Promise.resolve({});
        });

        render(<MobilePaymentsPanel account={account} />);

        // Both supportable markets live in the dropdown menu.
        const picker = await screen.findByRole('combobox', { name: 'Deposit market' });
        expect(picker).toHaveValue('KE');
        expect(screen.getByRole('option', { name: /Kenya — KES/ })).toBeInTheDocument();
        expect(screen.getByRole('option', { name: /Tanzania — TZS/ })).toBeInTheDocument();

        // The account's own market is selected and ONLY its details show.
        expect(screen.getByPlaceholderText('Kenya number')).toBeInTheDocument();
        expect(screen.getByText('Kenya (KES)')).toBeInTheDocument();
        expect(await screen.findByText('100 – 300000 KES')).toBeInTheDocument();
        expect(screen.queryByPlaceholderText('Tanzania number')).not.toBeInTheDocument();
        expect(screen.queryByText('Tanzania (TZS)')).not.toBeInTheDocument();
        expect(screen.queryByText('500 – 500000 TZS')).not.toBeInTheDocument();

        // Picking the other market swaps every detail to it — nothing of the
        // previous market lingers anywhere.
        await userEvent.selectOptions(picker, 'TZ');

        expect(picker).toHaveValue('TZ');
        expect(screen.getByPlaceholderText('Tanzania number')).toBeInTheDocument();
        expect(screen.getByText('Tanzania (TZS)')).toBeInTheDocument();
        expect(await screen.findByText('500 – 500000 TZS')).toBeInTheDocument();
        expect(screen.queryByPlaceholderText('Kenya number')).not.toBeInTheDocument();
        expect(screen.queryByText('Kenya (KES)')).not.toBeInTheDocument();
        expect(screen.queryByText('100 – 300000 KES')).not.toBeInTheDocument();
    });
});

describe('<MobilePaymentsPanel /> market memory', () => {
    const TANZANIA_CORRIDOR = {
        country: 'TZ',
        name: 'Tanzania',
        currency: 'TZS',
        dialingCode: '255',
        nationalNumberLength: 9,
    };

    const UGANDA_CORRIDOR_MEMORY = '{"deposit":"UG"}';

    const marketResponses = () =>
        mockDcashRequest.mockImplementation((action: string) => {
            if (action === 'status') {
                return Promise.resolve({ connected: true, configured: true, authorization_status: 'active' });
            }
            if (action === 'corridors') return Promise.resolve([KENYA_CORRIDOR, TANZANIA_CORRIDOR]);
            if (action === 'transactions') return Promise.resolve([]);
            if (action === 'rates') {
                return Promise.resolve({ currency: 'KES', depositRate: 129, minDeposit: 100, maxDeposit: 300000 });
            }
            return Promise.resolve({});
        });

    it('remembers the market the user picked and reopens on it instead of the account country', async () => {
        marketResponses();
        const view = render(<MobilePaymentsPanel account={account} />);

        // The account country (KE) opens the first visit; the user deliberately
        // picks Tanzania.
        const picker = await screen.findByRole('combobox', { name: 'Deposit market' });
        expect(picker).toHaveValue('KE');
        await userEvent.selectOptions(picker, 'TZ');
        expect(picker).toHaveValue('TZ');

        // The pick is stored under the account's own key...
        expect(localStorage.getItem('mobile_payments_selected_market:ROT12345')).toBe('{"deposit":"TZ"}');

        // ...and the NEXT VISIT — a fresh mount of the same component — opens
        // on Tanzania, not on the account country fallback.
        view.unmount();
        marketResponses();
        render(<MobilePaymentsPanel account={account} />);

        const reopened = await screen.findByRole('combobox', { name: 'Deposit market' });
        await waitFor(() => expect(reopened).toHaveValue('TZ'));
        expect(screen.getByPlaceholderText('Tanzania number')).toBeInTheDocument();
        expect(screen.queryByPlaceholderText('Kenya number')).not.toBeInTheDocument();
    });

    it('keeps the payout market remembered separately from the deposit market', async () => {
        marketResponses();
        const view = render(<MobilePaymentsPanel account={account} />);

        const picker = await screen.findByRole('combobox', { name: 'Deposit market' });
        await userEvent.selectOptions(picker, 'TZ');

        await userEvent.click(screen.getByRole('tab', { name: /Withdraw/i }));
        const payoutPicker = await screen.findByRole('combobox', { name: 'Payout market' });
        await userEvent.selectOptions(payoutPicker, 'KE');

        expect(localStorage.getItem('mobile_payments_selected_market:ROT12345')).toBe(
            '{"deposit":"TZ","withdraw":"KE"}'
        );

        view.unmount();
        marketResponses();
        render(<MobilePaymentsPanel account={account} />);

        const reopenedDeposit = await screen.findByRole('combobox', { name: 'Deposit market' });
        await waitFor(() => expect(reopenedDeposit).toHaveValue('TZ'));

        await userEvent.click(screen.getByRole('tab', { name: /Withdraw/i }));
        const reopenedPayout = await screen.findByRole('combobox', { name: 'Payout market' });
        expect(reopenedPayout).toHaveValue('KE');
    });

    it('lets the payout side inherit the remembered deposit market when it has no pick of its own', async () => {
        marketResponses();
        localStorage.setItem('mobile_payments_selected_market:ROT12345', '{"deposit":"TZ"}');
        render(<MobilePaymentsPanel account={account} />);

        const reopenedDeposit = await screen.findByRole('combobox', { name: 'Deposit market' });
        await waitFor(() => expect(reopenedDeposit).toHaveValue('TZ'));

        await userEvent.click(screen.getByRole('tab', { name: /Withdraw/i }));
        const payoutPicker = await screen.findByRole('combobox', { name: 'Payout market' });
        expect(payoutPicker).toHaveValue('TZ');
    });

    it('falls back gracefully when the remembered market is no longer served', async () => {
        marketResponses();
        localStorage.setItem('mobile_payments_selected_market:ROT12345', UGANDA_CORRIDOR_MEMORY);
        render(<MobilePaymentsPanel account={account} />);

        // Uganda is not in the served corridors: the workspace opens on the
        // account country instead of stranding the form on a retired market.
        const picker = await screen.findByRole('combobox', { name: 'Deposit market' });
        await waitFor(() => expect(picker).toHaveValue('KE'));
        expect(screen.getByPlaceholderText('Kenya number')).toBeInTheDocument();
    });
});
