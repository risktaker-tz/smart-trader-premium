import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import {
    createPaymentAgentWithdrawalRequestId,
    fetchPaymentAccountNickname,
    fetchPaymentAgentDetails,
    fetchPaymentAgents,
    fetchWithdrawalStatus,
    formatWithdrawalAmount,
    getActivePaymentAccount,
    isPaymentAgentWithdrawalFinal,
    isUnknownWithdrawalRequest,
    normalizePaymentAgentWithdrawalStatus,
    PaymentAgentApiError,
    paymentAgentRequest,
    requestWithdrawalVerificationCode,
    submitPaymentAgentWithdrawal,
    validatePaymentAmount,
} from '../payment-agents';

const account = {
    country: 'tz',
    currency: 'USD',
    isVirtual: false,
    loginid: 'CR12345',
    token: 'payment-token',
};

const jsonResponse = (data: unknown, ok = true, status = 200) =>
    Promise.resolve({
        json: async () => data,
        ok,
        status,
    } as Response);

describe('payment agent integration', () => {
    const originalFetch = global.fetch;

    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        global.fetch = jest.fn();
    });

    afterAll(() => {
        global.fetch = originalFetch;
    });

    it('uses the active account token, currency, and country', () => {
        localStorage.setItem(premiumDerivKey('active_loginid'), 'CR12345');
        localStorage.setItem(premiumDerivKey('accountsList'), JSON.stringify({ CR12345: 'account-token' }));
        localStorage.setItem(
            premiumDerivKey('client.accounts'),
            JSON.stringify([{ loginid: 'CR12345', currency: 'usd', country: 'TZ', is_virtual: 0 }])
        );

        expect(getActivePaymentAccount()).toEqual({
            country: 'tz',
            currency: 'USD',
            isVirtual: false,
            loginid: 'CR12345',
            token: 'account-token',
        });
    });

    it('always queries the account country without relying on aggregate statistics', async () => {
        (global.fetch as jest.Mock).mockReturnValue(
            jsonResponse({
                data: [
                    {
                        id: 7,
                        is_listed: true,
                        name: 'Tanzania Agent',
                        countries: ['tz'],
                        information: 'Mobile money',
                        withdrawal_minimum: '10.00',
                        withdrawal_maximum: '2000.00',
                    },
                ],
            })
        );

        const agents = await fetchPaymentAgents(account);

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect((global.fetch as jest.Mock).mock.calls[0][0]).toContain(
            '/payment-agents/v1/agents?currency=USD&country=tz&page=1&per_page=100'
        );
        expect(agents[0]).toMatchObject({
            id: 7,
            information: 'Mobile money',
            withdrawal_maximum: '2000.00',
            withdrawal_minimum: '10.00',
        });
    });

    it('loads the complete currency directory when newer sessions do not expose account country', async () => {
        (global.fetch as jest.Mock).mockReturnValue(jsonResponse({ data: [] }));

        await fetchPaymentAgents({ ...account, country: '' });

        expect((global.fetch as jest.Mock).mock.calls[0][0]).toContain(
            '/payment-agents/v1/agents?currency=USD&page=1&per_page=100'
        );
        expect((global.fetch as jest.Mock).mock.calls[0][0]).not.toContain('country=');
    });

    it('loads every agent page and removes duplicate agent records', async () => {
        const firstPage = Array.from({ length: 100 }, (_, index) => ({
            id: index + 1,
            name: `Agent ${index + 1}`,
        }));
        (global.fetch as jest.Mock).mockReturnValueOnce(jsonResponse({ data: firstPage })).mockReturnValueOnce(
            jsonResponse({
                data: [
                    { id: 100, name: 'Agent 100 updated' },
                    { id: 101, name: 'Agent 101' },
                ],
            })
        );

        const agents = await fetchPaymentAgents({ ...account, country: '' });

        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect((global.fetch as jest.Mock).mock.calls[1][0]).toContain('page=2');
        expect(agents).toHaveLength(101);
        expect(agents.find(agent => agent.id === 100)?.name).toBe('Agent 100 updated');
    });

    it('normalizes currency-specific details from the official response shape', async () => {
        (global.fetch as jest.Mock).mockReturnValue(
            jsonResponse({
                data: {
                    id: 42,
                    information: 'Local transfers',
                    urls: [],
                    currencies: [
                        {
                            currency: 'USD',
                            deposit_commission: 1,
                            withdrawal_commission: 2,
                            withdrawal_minimum: '5.00',
                            withdrawal_maximum: '500.00',
                        },
                    ],
                },
            })
        );

        await expect(fetchPaymentAgentDetails(42, account.token, account.currency)).resolves.toMatchObject({
            deposit_commission: 1,
            withdrawal_commission: 2,
            withdrawal_maximum: '500.00',
            withdrawal_minimum: '5.00',
        });
    });

    it('loads the authenticated nickname used for payment-agent deposits', async () => {
        (global.fetch as jest.Mock).mockReturnValue(
            jsonResponse({ data: { external_reference_id: 'identity-id', nickname: 'client_nickname' } })
        );

        await expect(fetchPaymentAccountNickname(account.token)).resolves.toBe('client_nickname');
        expect((global.fetch as jest.Mock).mock.calls[0][0]).toContain('/account/v1/nickname');
    });

    it('shows the official nested API error message', async () => {
        (global.fetch as jest.Mock).mockReturnValue(
            jsonResponse(
                {
                    errors: [{ code: 'ClientCountryUnsupported', detail: { message: 'Country is unsupported' } }],
                },
                false,
                400
            )
        );

        await expect(paymentAgentRequest('/payment-agents/v1/agents')).rejects.toEqual(
            expect.objectContaining<Partial<PaymentAgentApiError>>({
                code: 'ClientCountryUnsupported',
                message: 'Country is unsupported',
                status: 400,
            })
        );
    });

    it('validates official withdrawal bounds and sends the verified withdrawal only', async () => {
        const agent = { id: 7, withdrawal_minimum: '10.00', withdrawal_maximum: '2000.00' };
        expect(validatePaymentAmount('9.99', agent)).toBe('Minimum amount for this agent is 10.');
        expect(validatePaymentAmount('2000.01', agent)).toBe('Maximum amount for this agent is 2000.');
        expect(validatePaymentAmount('50', agent)).toBe('');

        (global.fetch as jest.Mock).mockReturnValue(
            jsonResponse({ data: { status: 'pending', transaction_id: null } })
        );
        const result = await submitPaymentAgentWithdrawal(account, 7, '50.00', '123456', 'Payment agent withdrawal');
        const request = (global.fetch as jest.Mock).mock.calls[0];
        const body = JSON.parse(request[1].body);

        expect(request[0]).toContain('/payment-agents/v1/withdraw');
        expect(body.data).toMatchObject({
            agent_id: 7,
            amount: '50',
            currency: 'USD',
            verification_code: '123456',
        });
        expect(result.request_id).toMatch(/^pa_withdraw_CR12345_/);
    });

    it('formats every reasonable human amount into the official decimal-string pattern', () => {
        expect(formatWithdrawalAmount(' 25 ')).toBe('25');
        expect(formatWithdrawalAmount('1,000')).toBe('1000');
        expect(formatWithdrawalAmount('.5')).toBe('0.5');
        expect(formatWithdrawalAmount('25.')).toBe('25');
        expect(formatWithdrawalAmount('50.00')).toBe('50');
        expect(formatWithdrawalAmount('0')).toBe('0');
        expect(formatWithdrawalAmount('abc')).toBe('');
        expect(formatWithdrawalAmount('-5')).toBe('');
        expect(formatWithdrawalAmount('')).toBe('');
    });

    it('binds the verification code request to the canonical amount string', async () => {
        (global.fetch as jest.Mock).mockReturnValue(
            jsonResponse({ data: { message: 'Check your email.', next_request_at: 1, expires_at: 2 } })
        );

        await requestWithdrawalVerificationCode(account, 7, ' 1,250.50 ');
        const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);

        expect(body.data).toMatchObject({ agent_id: 7, amount: '1250.5', currency: 'USD' });
    });

    it('refuses to send a withdrawal whose amount cannot be expressed in the official pattern', async () => {
        (global.fetch as jest.Mock).mockReturnValue(jsonResponse({ data: { status: 'pending' } }));

        await expect(submitPaymentAgentWithdrawal(account, 7, 'not-a-number', '123456', 'notes')).rejects.toEqual(
            expect.objectContaining<Partial<PaymentAgentApiError>>({
                code: 'InvalidAmount',
                status: 400,
            })
        );
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('marks an unknown request id as definitive so a lost response can release the form', async () => {
        (global.fetch as jest.Mock).mockReturnValue(
            jsonResponse(
                { errors: [{ code: 'RequestIDNotFound', detail: { message: 'No such withdrawal' } }] },
                false,
                404
            )
        );

        const error = await fetchWithdrawalStatus(account, 'pa_withdraw_CR12345_missing').catch(caught => caught);

        expect(error).toBeInstanceOf(PaymentAgentApiError);
        expect(isUnknownWithdrawalRequest(error)).toBe(true);
        expect(isUnknownWithdrawalRequest(new PaymentAgentApiError('Invalid amount', 400, 'InvalidAmount'))).toBe(
            false
        );
        expect(isUnknownWithdrawalRequest(new Error('network drop'))).toBe(false);
    });

    it('reuses one request ID so a withdrawal attempt cannot be duplicated by a retry', async () => {
        (global.fetch as jest.Mock).mockReturnValue(
            jsonResponse({ data: { status: 'PENDING', transaction_id: null } })
        );
        const requestId = createPaymentAgentWithdrawalRequestId(account);

        const result = await submitPaymentAgentWithdrawal(
            account,
            7,
            '50.00',
            '123456',
            'Payment agent withdrawal',
            requestId
        );
        const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);

        expect(body.data.request_id).toBe(requestId);
        expect(result.request_id).toBe(requestId);
        expect(result.status).toBe('pending');
    });

    it('normalizes withdrawal states without treating pending as proof of completion', () => {
        expect(normalizePaymentAgentWithdrawalStatus(' COMPLETE ')).toBe('complete');
        expect(normalizePaymentAgentWithdrawalStatus()).toBe('pending');
        expect(isPaymentAgentWithdrawalFinal('pending')).toBe(false);
        expect(isPaymentAgentWithdrawalFinal('complete')).toBe(true);
        expect(isPaymentAgentWithdrawalFinal('rejected')).toBe(true);
        expect(isPaymentAgentWithdrawalFinal('failed')).toBe(true);
    });

    it('retains the official verification-code expiry metadata', async () => {
        (global.fetch as jest.Mock).mockReturnValue(
            jsonResponse({
                data: {
                    message: 'Check your registered email.',
                    next_request_at: 1_788_000_000,
                    expires_at: 1_788_000_300,
                },
            })
        );

        await expect(requestWithdrawalVerificationCode(account, 7, '50.00')).resolves.toEqual({
            message: 'Check your registered email.',
            next_request_at: 1_788_000_000,
            expires_at: 1_788_000_300,
        });
    });

    it('queries withdrawal progress with the same client request ID', async () => {
        (global.fetch as jest.Mock).mockReturnValue(
            jsonResponse({ data: { status: 'complete', transaction_id: 987654 } })
        );

        await expect(fetchWithdrawalStatus(account, 'pa_withdraw_CR12345_reference')).resolves.toEqual({
            status: 'complete',
            transaction_id: 987654,
        });
        expect((global.fetch as jest.Mock).mock.calls[0][0]).toContain(
            '/payment-agents/v1/withdraw/pa_withdraw_CR12345_reference'
        );
        expect((global.fetch as jest.Mock).mock.calls[0][1].method).toBe('GET');
    });
});
