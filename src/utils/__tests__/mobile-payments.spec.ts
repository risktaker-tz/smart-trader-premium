import {
    createMobilePaymentsIdempotencyKey,
    getMobilePaymentsEstimatedLocal,
    getMobilePaymentsEstimatedUsd,
    getMobilePaymentsTransactionAmountLabel,
    getMobilePaymentsTransactionType,
    isMobilePaymentsDepositUnavailable,
    isMobilePaymentsReconnectCode,
    isMobilePaymentsTransactionTerminal,
    isUsdAmount,
    isWholeAmount,
    loadMobilePaymentsMarketMemory,
    loadMobilePaymentsPendingTransactions,
    MobilePaymentsApiError,
    mobilePaymentsRequest,
    normalizeMobilePaymentsPhoneNumber,
    parseMobilePaymentsSseBuffer,
    rememberMobilePaymentsMarket,
    resolveMobilePaymentsRememberedMarket,
    saveMobilePaymentsPendingTransactions,
    TMobilePaymentsCorridor,
    TMobilePaymentsTransaction,
    upsertMobilePaymentsPendingTransaction,
    validateMobilePaymentsDepositAmount,
    validateMobilePaymentsOtp,
    validateMobilePaymentsPhoneNumber,
    validateMobilePaymentsWithdrawAmount,
    validateMobilePaymentsWithdrawCode,
} from '../mobile-payments';

const keCorridor: TMobilePaymentsCorridor = {
    country: 'KE',
    name: 'Kenya',
    currency: 'KES',
    dialingCode: '254',
    nationalNumberLength: 9,
    requiresOperator: false,
};

const ugCorridor: TMobilePaymentsCorridor = {
    country: 'UG',
    name: 'Uganda',
    currency: 'UGX',
    dialingCode: '256',
    nationalNumberLength: 9,
    requiresOperator: true,
    operators: [{ code: 'mtn', name: 'MTN' }],
};

describe('whole-unit and USD amount validation', () => {
    it('rejects decimals, zero and junk for local rails', () => {
        expect(isWholeAmount('1000')).toBe(true);
        expect(isWholeAmount('1000.5')).toBe(false);
        expect(isWholeAmount('0')).toBe(false);
        expect(isWholeAmount('1e3')).toBe(false);
        expect(isWholeAmount('abc')).toBe(false);
    });

    it('enforces the corridor deposit limits without inventing any', () => {
        const rates = { currency: 'KES', minDeposit: 100, maxDeposit: 150000 };
        expect(validateMobilePaymentsDepositAmount('99', rates)).toContain('minimum');
        expect(validateMobilePaymentsDepositAmount('150001', rates)).toContain('maximum');
        expect(validateMobilePaymentsDepositAmount('1000', rates)).toBe('');
        expect(validateMobilePaymentsDepositAmount('1000.5', rates)).toContain('whole');
    });

    it('accepts two-decimal USD and rejects more', () => {
        expect(isUsdAmount('10')).toBe(true);
        expect(isUsdAmount('10.5')).toBe(true);
        expect(isUsdAmount('10.50')).toBe(true);
        expect(isUsdAmount('10.505')).toBe(false);
    });

    it('validates withdrawals against limits and the main wallet balance', () => {
        const rates = { currency: 'KES', minWithdrawUsd: 5, maxWithdrawUsd: 500 };
        expect(validateMobilePaymentsWithdrawAmount('4', rates, 100)).toContain('minimum');
        expect(validateMobilePaymentsWithdrawAmount('501', rates, 1000)).toContain('maximum');
        expect(validateMobilePaymentsWithdrawAmount('100', rates, 50)).toContain('main wallet balance');
        expect(validateMobilePaymentsWithdrawAmount('10.25', rates, 50)).toBe('');
        expect(validateMobilePaymentsWithdrawAmount('abc', rates, 50)).toContain('USD amount');
    });

    it('marks deposits unavailable when the corridor ceiling closes', () => {
        expect(isMobilePaymentsDepositUnavailable({ currency: 'KES', minDeposit: 100, maxDeposit: 0 })).toBe(true);
        expect(isMobilePaymentsDepositUnavailable({ currency: 'KES', minDeposit: 500, maxDeposit: 100 })).toBe(true);
        expect(isMobilePaymentsDepositUnavailable({ currency: 'KES', minDeposit: 100, maxDeposit: 150000 })).toBe(
            false
        );
    });
});

describe('phone handling', () => {
    it('normalizes Kenyan local, national and country-code forms', () => {
        expect(normalizeMobilePaymentsPhoneNumber('0712345678', keCorridor)).toEqual({
            dialingCode: '254',
            national: '712345678',
        });
        expect(normalizeMobilePaymentsPhoneNumber('254712345678', keCorridor)).toEqual({
            dialingCode: '254',
            national: '712345678',
        });
        expect(normalizeMobilePaymentsPhoneNumber('+254 712 345 678', keCorridor)).toEqual({
            dialingCode: '254',
            national: '712345678',
        });
    });

    it('keeps non-Kenyan national digits after their dialing code', () => {
        expect(normalizeMobilePaymentsPhoneNumber('256772123456', ugCorridor)).toEqual({
            dialingCode: '256',
            national: '772123456',
        });
    });

    it('strips the local trunk 0 for every market, not only Kenya', () => {
        const tzCorridor: TMobilePaymentsCorridor = {
            country: 'TZ',
            name: 'Tanzania',
            currency: 'TZS',
            dialingCode: '255',
            nationalNumberLength: 9,
        };
        expect(normalizeMobilePaymentsPhoneNumber('0712345678', tzCorridor)).toEqual({
            dialingCode: '255',
            national: '712345678',
        });
        expect(normalizeMobilePaymentsPhoneNumber('0772123456', ugCorridor)).toEqual({
            dialingCode: '256',
            national: '772123456',
        });
        // International form still wins over the trunk-0 branch.
        expect(normalizeMobilePaymentsPhoneNumber('255712345678', tzCorridor)).toEqual({
            dialingCode: '255',
            national: '712345678',
        });
        expect(validateMobilePaymentsPhoneNumber('0712345678', tzCorridor)).toBe('');
    });

    it('rejects numbers that do not match the corridor length', () => {
        expect(validateMobilePaymentsPhoneNumber('07123456', keCorridor)).toContain('9-digit');
        expect(validateMobilePaymentsPhoneNumber('0712345678', keCorridor)).toBe('');
        expect(validateMobilePaymentsPhoneNumber('0712345678', null)).toBeTruthy();
    });
});

describe('verification code validation', () => {
    it('accepts the Deriv 6-digit withdrawal code only', () => {
        expect(validateMobilePaymentsWithdrawCode('012345')).toBe('');
        expect(validateMobilePaymentsWithdrawCode('01234')).toBeTruthy();
        expect(validateMobilePaymentsWithdrawCode('01234a')).toBeTruthy();
    });

    it('accepts HoneyCoin OTP codes of 3-12 letters or digits', () => {
        expect(validateMobilePaymentsOtp('a1b2')).toBe('');
        expect(validateMobilePaymentsOtp('12')).toBeTruthy();
        expect(validateMobilePaymentsOtp('1234567890123')).toBeTruthy();
    });
});

describe('transaction state classification', () => {
    const transaction = (status: string, type = 'DEPOSIT'): TMobilePaymentsTransaction => ({
        id: 'a'.repeat(24),
        type,
        status,
    });

    it('treats only the documented statuses as terminal', () => {
        expect(isMobilePaymentsTransactionTerminal(transaction('DEPOSIT_COMPLETED'))).toBe(true);
        expect(isMobilePaymentsTransactionTerminal(transaction('DEPOSIT_FAILED'))).toBe(true);
        expect(isMobilePaymentsTransactionTerminal(transaction('DEPOSIT_DERIV_PENDING'))).toBe(false);
        expect(isMobilePaymentsTransactionTerminal(transaction('WITHDRAWAL_COMPLETED', 'WITHDRAWAL'))).toBe(true);
        expect(isMobilePaymentsTransactionTerminal(transaction('WITHDRAWAL_FAILED', 'WITHDRAWAL'))).toBe(true);
        // WITHDRAWAL_B2C_FAILED is NOT terminal — Deripay retries the payout.
        expect(isMobilePaymentsTransactionTerminal(transaction('WITHDRAWAL_B2C_FAILED', 'WITHDRAWAL'))).toBe(false);
    });

    it('classifies the transaction type from the record', () => {
        expect(getMobilePaymentsTransactionType(transaction('DEPOSIT_INITIATED'))).toBe('DEPOSIT');
        expect(getMobilePaymentsTransactionType(transaction('WITHDRAWAL_EMAIL_SENT', 'WITHDRAWAL'))).toBe('WITHDRAWAL');
    });
});

describe('reconnect code classification', () => {
    it('matches unscoped, scoped and legacy forms but not refresh unavailability', () => {
        expect(isMobilePaymentsReconnectCode('DERIV_RECONNECT_REQUIRED')).toBe(true);
        expect(isMobilePaymentsReconnectCode('DEPOSIT_DERIV_RECONNECT_REQUIRED')).toBe(true);
        expect(isMobilePaymentsReconnectCode('WITHDRAWAL_SESSION_APP_MISMATCH')).toBe(true);
        expect(isMobilePaymentsReconnectCode('DERIV_AUTH_FAILED')).toBe(true);
        expect(isMobilePaymentsReconnectCode('DERIV_SESSION_EXPIRED')).toBe(true);
        expect(isMobilePaymentsReconnectCode('DERIV_REFRESH_UNAVAILABLE')).toBe(false);
        expect(isMobilePaymentsReconnectCode(undefined)).toBe(false);
    });
});

describe('idempotency keys', () => {
    it('creates unique keys within the accepted charset', () => {
        const first = createMobilePaymentsIdempotencyKey('dep', 'CR123');
        const second = createMobilePaymentsIdempotencyKey('dep', 'CR123');
        expect(first).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
        expect(first).toContain('dep_CR123');
        expect(first).not.toEqual(second);
    });
});

describe('pending transaction store', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('round-trips entries and prunes to empty storage', () => {
        saveMobilePaymentsPendingTransactions('CR123', []);
        expect(loadMobilePaymentsPendingTransactions('CR123')).toEqual([]);

        const entry = {
            createdAt: 1,
            idempotencyKey: 'dep_CR123_x',
            status: 'DEPOSIT_STK_PENDING',
            transactionId: 'a'.repeat(24),
            type: 'DEPOSIT' as const,
            updatedAt: 2,
        };
        saveMobilePaymentsPendingTransactions('CR123', [entry]);
        expect(loadMobilePaymentsPendingTransactions('CR123')).toEqual([entry]);
        expect(localStorage.getItem('mobile_payments_pending_transactions:CR123')).not.toContain('derc_');

        saveMobilePaymentsPendingTransactions('CR123', []);
        expect(loadMobilePaymentsPendingTransactions('CR123')).toEqual([]);
    });

    it('upserts by transaction id and caps the list', () => {
        const base = { createdAt: 1, status: 's', updatedAt: 1, type: 'DEPOSIT' as const };
        let list = upsertMobilePaymentsPendingTransaction([], { ...base, transactionId: 't1' });
        list = upsertMobilePaymentsPendingTransaction(list, { ...base, transactionId: 't2' });
        list = upsertMobilePaymentsPendingTransaction(list, { ...base, transactionId: 't1', status: 's2' });
        expect(list.map(item => item.transactionId)).toEqual(['t1', 't2']);
        expect(list[0].status).toBe('s2');
    });

    it('migrates a pre-rename legacy store once and retires the old key', () => {
        const entry = {
            createdAt: 1,
            status: 'DEPOSIT_STK_PENDING',
            transactionId: 'a'.repeat(24),
            type: 'DEPOSIT' as const,
            updatedAt: 2,
        };
        localStorage.setItem('dcash_pending_transactions:CR123', JSON.stringify([entry]));

        // The first read picks the legacy store up...
        expect(loadMobilePaymentsPendingTransactions('CR123')).toEqual([entry]);
        // ...moves it to the current key and retires the old one in one visit.
        expect(localStorage.getItem('mobile_payments_pending_transactions:CR123')).toContain('DEPOSIT_STK_PENDING');
        expect(localStorage.getItem('dcash_pending_transactions:CR123')).toBeNull();

        // Later reads use only the current key.
        expect(loadMobilePaymentsPendingTransactions('CR123')).toEqual([entry]);
    });
});

describe('mobilePaymentsRequest', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('unwraps a successful proxy response', async () => {
        const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
            ok: true,
            headers: new Headers(),
            json: async () => ({ success: true, data: { connected: true } }),
        } as unknown as Response);

        const data = await mobilePaymentsRequest<{ connected: boolean }>('status', { token: 'tok' });

        expect(data.connected).toBe(true);
        const [url, init] = fetchMock.mock.calls[0];
        expect(String(url)).toContain('action=status');
        expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer tok' });
    });

    it('throws a MobilePaymentsApiError carrying the upstream code', async () => {
        jest.spyOn(global, 'fetch').mockResolvedValue({
            ok: false,
            status: 409,
            headers: new Headers(),
            json: async () => ({
                success: false,
                error: { code: 'WITHDRAWAL_ALREADY_ACTIVE', message: 'One withdrawal is already active.' },
            }),
        } as unknown as Response);

        await expect(
            mobilePaymentsRequest('withdraw-verify', { method: 'POST', token: 'tok', body: {} })
        ).rejects.toMatchObject({
            code: 'WITHDRAWAL_ALREADY_ACTIVE',
            status: 409,
        });
    });

    it('maps network failures to MPAY_NETWORK_ERROR', async () => {
        jest.spyOn(global, 'fetch').mockRejectedValue(new TypeError('network down'));
        await expect(mobilePaymentsRequest('corridors', { token: 'tok' })).rejects.toMatchObject({
            code: 'MPAY_NETWORK_ERROR',
            status: 0,
        });
        expect(new MobilePaymentsApiError('x', 0)).toMatchObject({ name: 'MobilePaymentsApiError' });
    });
});

describe('SSE buffer parsing', () => {
    it('parses complete events and keeps the remainder', () => {
        const { events, rest } = parseMobilePaymentsSseBuffer('event: status\ndata: {"id":"1"}\n\nevent: heartb');
        expect(events).toEqual([{ event: 'status', data: '{"id":"1"}' }]);
        expect(rest).toBe('event: heartb');
    });

    it('handles CRLF and multi-line data', () => {
        const { events } = parseMobilePaymentsSseBuffer('event: complete\r\ndata: line1\ndata: line2\r\n\r\n');
        expect(events).toEqual([{ event: 'complete', data: 'line1\nline2' }]);
    });

    it('treats bare data lines as messages', () => {
        const { events } = parseMobilePaymentsSseBuffer('data: {"ts":1}\n\n');
        expect(events).toEqual([{ event: 'message', data: '{"ts":1}' }]);
    });
});

describe('amount display helpers', () => {
    it('labels deposit and withdrawal amounts from the record', () => {
        expect(
            getMobilePaymentsTransactionAmountLabel({
                id: 'x',
                type: 'DEPOSIT',
                amounts: { inputLocal: 700, currency: 'KES' },
            })
        ).toBe('700 KES');
        expect(
            getMobilePaymentsTransactionAmountLabel({
                id: 'x',
                type: 'WITHDRAWAL',
                amounts: { inputUsd: 5, outputLocal: 640, currency: 'KES' },
            })
        ).toBe('5 USD → 640 KES');
        expect(getMobilePaymentsTransactionAmountLabel({ id: 'x' })).toBe('');
    });

    it('estimates USD credit and local payout from the corridor rates', () => {
        const rates = { currency: 'KES', depositRate: 129, withdrawRate: 128 };
        expect(getMobilePaymentsEstimatedUsd('1290', rates)).toBe('10.00');
        expect(getMobilePaymentsEstimatedUsd('12.5', rates)).toBe('');
        expect(getMobilePaymentsEstimatedLocal('10', rates)).toBe('1280 KES');
        expect(getMobilePaymentsEstimatedLocal('10.5', rates)).toBe('1344 KES');
    });
});

describe('market memory', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('remembers each mode’s pick under the account’s own key', () => {
        rememberMobilePaymentsMarket('CR9001', 'deposit', 'TZ');
        rememberMobilePaymentsMarket('CR9001', 'withdraw', 'KE');
        expect(localStorage.getItem('mobile_payments_selected_market:CR9001')).toBe('{"deposit":"TZ","withdraw":"KE"}');
        expect(loadMobilePaymentsMarketMemory('CR9001')).toEqual({ deposit: 'TZ', withdraw: 'KE' });
    });

    it('keeps accounts isolated and ignores empty picks', () => {
        rememberMobilePaymentsMarket('CR9001', 'deposit', 'TZ');
        rememberMobilePaymentsMarket('CR9002', 'deposit', 'KE');
        expect(loadMobilePaymentsMarketMemory('CR9001').deposit).toBe('TZ');
        expect(loadMobilePaymentsMarketMemory('CR9002').deposit).toBe('KE');

        rememberMobilePaymentsMarket('CR9001', 'withdraw', '');
        expect(loadMobilePaymentsMarketMemory('CR9001').withdraw).toBeUndefined();
    });

    it('lets a mode with no pick of its own inherit the other mode’s pick', () => {
        rememberMobilePaymentsMarket('CR9001', 'deposit', 'TZ');
        expect(resolveMobilePaymentsRememberedMarket('CR9001', 'deposit')).toBe('TZ');
        expect(resolveMobilePaymentsRememberedMarket('CR9001', 'withdraw')).toBe('TZ');

        rememberMobilePaymentsMarket('CR9001', 'withdraw', 'KE');
        expect(resolveMobilePaymentsRememberedMarket('CR9001', 'withdraw')).toBe('KE');
        expect(resolveMobilePaymentsRememberedMarket('CR9001', 'deposit')).toBe('TZ');
    });

    it('survives junk storage and an unknown account without throwing', () => {
        localStorage.setItem('mobile_payments_selected_market:CR9001', 'not-json{');
        expect(loadMobilePaymentsMarketMemory('CR9001')).toEqual({});

        localStorage.setItem('mobile_payments_selected_market:CR9001', '["deposit"]');
        expect(loadMobilePaymentsMarketMemory('CR9001')).toEqual({});

        localStorage.setItem('mobile_payments_selected_market:CR9001', '{"deposit":42,"withdraw":null}');
        expect(loadMobilePaymentsMarketMemory('CR9001')).toEqual({});

        expect(loadMobilePaymentsMarketMemory('')).toEqual({});
        expect(resolveMobilePaymentsRememberedMarket('', 'deposit')).toBe('');
    });
});
