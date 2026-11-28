import * as derivOauthModule from '@/utils/deriv-oauth';
import * as paymentAgentsModule from '@/utils/payment-agents';
import { TPaymentPermissionRestoreOutcome } from '@/utils/payment-permission';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Payments from '../payments';

// The admin-controlled master switch is what determines whether the service
// switch exists at all; the flags hook is stubbed so each scenario is explicit.
let mockFeatureFlags = { mobile_services_enabled: true };
let mockFlagsLoaded = true;

jest.mock('@/hooks/usePublicFeatureFlags', () => ({
    __esModule: true,
    default: () => ({ flags: mockFeatureFlags, isLoaded: mockFlagsLoaded }),
}));

jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({
        client: {
            loginid: 'CR123',
            currency: 'USD',
        },
    }),
}));

jest.mock('@/components/bot-notification/bot-notification', () => ({
    botNotification: jest.fn(),
}));

jest.mock('@/utils/deriv-oauth', () => ({
    PAYMENT_OAUTH_SCOPES: 'trade payment account_manage',
    generateDerivOAuthUrl: jest.fn(async () => 'https://auth.deriv.com/oauth2/auth?test=1'),
    getOAuthScopes: () => 'trade payment',
    setStoredOauthReturnPath: jest.fn(),
}));

let mockFetchClientSettings: ((...args: unknown[]) => Promise<unknown>) | null = null;
const mockSnapshotPrimarySession = jest.fn();
const mockRestorePrimarySession = jest.fn((): TPaymentPermissionRestoreOutcome => 'restored');
const mockHasActivePaymentPermission = jest.fn((): boolean => false);

jest.mock('@/utils/payment-permission', () => ({
    __esModule: true,
    snapshotPrimarySessionForPaymentReconnect: () => mockSnapshotPrimarySession(),
    restorePrimarySession: () => mockRestorePrimarySession(),
    hasActivePaymentPermission: () => mockHasActivePaymentPermission(),
}));

jest.mock('@/utils/payment-agents', () => ({
    PaymentAgentApiError: class PaymentAgentApiError extends Error {
        status: number;
        code?: string;
        constructor(message: string, status: number, code?: string) {
            super(message);
            this.name = 'PaymentAgentApiError';
            this.status = status;
            this.code = code;
        }
    },
    createPaymentAgentWithdrawalRequestId: () => 'pa_withdraw_test',
    fetchPaymentAccountNickname: () => Promise.resolve('Test Nickname'),
    fetchPaymentAgentClientSettings: (...args: unknown[]) =>
        mockFetchClientSettings
            ? mockFetchClientSettings(...args)
            : Promise.resolve({ deposit_enabled: true, withdraw_enabled: true }),
    fetchPaymentAgentDetails: () => Promise.resolve(null),
    fetchPaymentAgentStatistics: () => Promise.resolve({}),
    fetchPaymentAgents: () =>
        Promise.resolve([
            {
                id: 7,
                name: 'Test Agent',
                is_listed: true,
                payment_methods: ['M-Pesa'],
            },
        ]),
    fetchWithdrawalStatus: () => Promise.resolve({ status: 'pending' }),
    getActivePaymentAccount: () => ({
        country: 'ke',
        currency: 'USD',
        isVirtual: false,
        loginid: 'CR123',
        token: 'token-1',
    }),
    getAgentAmountBounds: () => ({ max: 500, min: 10 }),
    isPaymentAgentWithdrawalFinal: () => false,
    normalizePaymentAgentWithdrawalStatus: (status?: string) => status?.trim().toLowerCase() || 'pending',
    requestWithdrawalVerificationCode: () => Promise.resolve({}),
    submitPaymentAgentWithdrawal: () => Promise.resolve({ status: 'pending' }),
    validatePaymentAmount: () => '',
}));

// The Mobile Payments panel is covered by its own specs; here it is stubbed so the
// service switch wiring is what is actually under test.
jest.mock('../mobile-payments-panel', () => ({
    __esModule: true,
    default: () => <div data-testid='mobile-payments-panel'>Mobile Payments</div>,
}));

describe('<Payments /> service switch', () => {
    beforeEach(() => {
        mockFeatureFlags = { mobile_services_enabled: true };
        mockFlagsLoaded = true;
        mockSnapshotPrimarySession.mockClear();
        mockRestorePrimarySession.mockClear().mockReturnValue('restored');
        mockHasActivePaymentPermission.mockClear().mockReturnValue(false);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('offers the Payment Agent and Mobile Services options with Payment Agent as default', async () => {
        render(<Payments />);

        const paymentAgentOption = screen.getByTestId('service-option-payment-agent');
        const mobileServicesOption = screen.getByTestId('service-option-mobile-services');

        expect(paymentAgentOption).toHaveAttribute('aria-checked', 'true');
        expect(mobileServicesOption).toHaveAttribute('aria-checked', 'false');

        // The existing Payment Agent flow renders unchanged by default...
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Payment Agents' })).toBeInTheDocument());
        // ...and the Mobile Payments panel is not mounted.
        expect(screen.queryByTestId('mobile-payments-panel')).not.toBeInTheDocument();
    });

    it('reveals the Mobile Payments flow only while Mobile Services is selected', async () => {
        render(<Payments />);
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Payment Agents' })).toBeInTheDocument());

        await userEvent.click(screen.getByTestId('service-option-mobile-services'));

        expect(screen.getByTestId('mobile-payments-panel')).toBeInTheDocument();
        expect(screen.getByTestId('service-option-mobile-services')).toHaveAttribute('aria-checked', 'true');
        expect(screen.queryByRole('heading', { name: 'Payment Agents' })).not.toBeInTheDocument();

        await userEvent.click(screen.getByTestId('service-option-payment-agent'));

        expect(screen.queryByTestId('mobile-payments-panel')).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Payment Agents' })).toBeInTheDocument();
        expect(screen.getByTestId('service-option-payment-agent')).toHaveAttribute('aria-checked', 'true');
    });

    it('keeps the shared page hero above the service switch', () => {
        render(<Payments />);

        expect(screen.getByText('Deposit and Withdraw')).toBeInTheDocument();
        expect(screen.getByTestId('payments-service-switch')).toBeInTheDocument();
    });

    it('renders the Payment Agent flow only — no Mobile Services trace — when the admin switch is off', async () => {
        mockFeatureFlags = { mobile_services_enabled: false };
        render(<Payments />);

        await waitFor(() => expect(screen.getByRole('heading', { name: 'Payment Agents' })).toBeInTheDocument());

        // The service switch is gone entirely, exactly like the page before
        // Mobile Services existed: only the Payment Agent deposit & withdraw
        // flow remains.
        expect(screen.queryByTestId('payments-service-switch')).not.toBeInTheDocument();
        expect(screen.queryByTestId('service-option-payment-agent')).not.toBeInTheDocument();
        expect(screen.queryByTestId('service-option-mobile-services')).not.toBeInTheDocument();
        expect(screen.queryByTestId('mobile-payments-panel')).not.toBeInTheDocument();
        expect(screen.queryByText('Mobile Services')).not.toBeInTheDocument();

        // The shared hero and the deposit/withdraw tabs remain usable.
        expect(screen.getByText('Deposit and Withdraw')).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Deposit' })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Withdraw' })).toBeInTheDocument();
    });

    it('removes the Mobile Services option mid-session when the admin turns the switch off', async () => {
        const { rerender } = render(<Payments />);
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Payment Agents' })).toBeInTheDocument());

        await userEvent.click(screen.getByTestId('service-option-mobile-services'));
        expect(screen.getByTestId('mobile-payments-panel')).toBeInTheDocument();

        // Admin flips the master switch off for maintenance while the user is
        // on the Mobile Services view: the panel unmounts and the option is
        // gone, returning the page to the Payment Agent flow.
        mockFeatureFlags = { mobile_services_enabled: false };
        rerender(<Payments />);

        expect(screen.queryByTestId('mobile-payments-panel')).not.toBeInTheDocument();
        expect(screen.queryByTestId('payments-service-switch')).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Payment Agents' })).toBeInTheDocument();
    });

    it('never flashes the service switch while the flag is still loading', () => {
        // The hook's default state reports the flag as enabled until the
        // public settings read resolves. A page loaded while the admin switch
        // is OFF must therefore not show the option even for that instant —
        // the switch only renders once the flag has actually loaded.
        mockFlagsLoaded = false;
        const { rerender } = render(<Payments />);

        expect(screen.queryByTestId('payments-service-switch')).not.toBeInTheDocument();
        expect(screen.queryByText('Mobile Services')).not.toBeInTheDocument();

        // The shared hero and the Payment Agent flow are already usable.
        expect(screen.getByText('Deposit and Withdraw')).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Deposit' })).toBeInTheDocument();

        // When the read resolves OFF, the page stays exactly as it was —
        // still no trace of Mobile Services.
        mockFeatureFlags = { mobile_services_enabled: false };
        mockFlagsLoaded = true;
        rerender(<Payments />);

        expect(screen.queryByTestId('payments-service-switch')).not.toBeInTheDocument();
        expect(screen.queryByText('Mobile Services')).not.toBeInTheDocument();
    });
});

describe('<Payments /> layered payment permission', () => {
    beforeEach(() => {
        mockFeatureFlags = { mobile_services_enabled: true };
        mockFlagsLoaded = true;
        mockFetchClientSettings = null;
        mockSnapshotPrimarySession.mockClear();
        mockRestorePrimarySession.mockClear().mockReturnValue('restored');
        mockHasActivePaymentPermission.mockClear().mockReturnValue(false);
        localStorage.clear();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('elevates only on request: the reconnect grants the full payment scope set and preserves the primary session', async () => {
        // A trade-only token cannot answer the payment-agent endpoints: the
        // 403 is what surfaces the reconnect action.
        mockFetchClientSettings = () =>
            Promise.reject(
                new paymentAgentsModule.PaymentAgentApiError('missing payment scope', 403, 'PermissionDenied')
            );

        render(<Payments />);

        const reconnect = await screen.findByRole('button', { name: 'Reconnect with payment permission' });
        expect(screen.queryByTestId('payments-permission-row')).not.toBeInTheDocument();

        await userEvent.click(reconnect);

        expect(mockSnapshotPrimarySession).toHaveBeenCalledTimes(1);
        expect(derivOauthModule.setStoredOauthReturnPath).toHaveBeenCalledWith('/home#payments');
        expect(derivOauthModule.generateDerivOAuthUrl).toHaveBeenCalledWith('trade payment account_manage');
    });

    it('lets the user disconnect the payment permission once it is active', async () => {
        mockHasActivePaymentPermission.mockReturnValue(true);
        mockRestorePrimarySession.mockReturnValue('restored');

        render(<Payments />);

        const row = await screen.findByTestId('payments-permission-row');
        expect(row.textContent).toContain('Payment permission is active for this session.');

        await userEvent.click(screen.getByTestId('payments-permission-disconnect'));

        expect(mockRestorePrimarySession).toHaveBeenCalledTimes(1);
    });

    it('offers no disconnect while the session is trade-only', async () => {
        mockHasActivePaymentPermission.mockReturnValue(false);

        render(<Payments />);

        await waitFor(() => expect(screen.getByRole('heading', { name: 'Payment Agents' })).toBeInTheDocument());
        expect(screen.queryByTestId('payments-permission-row')).not.toBeInTheDocument();
        expect(screen.queryByTestId('payments-permission-disconnect')).not.toBeInTheDocument();
    });
});
