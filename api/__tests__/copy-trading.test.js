/* eslint-disable @typescript-eslint/no-require-imports */
describe('secure copy trading boundary', () => {
    const originalKey = process.env.COPY_TRADING_ENCRYPTION_KEY;

    beforeEach(() => {
        process.env.COPY_TRADING_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
        jest.resetModules();
    });

    afterAll(() => {
        process.env.COPY_TRADING_ENCRYPTION_KEY = originalKey;
    });

    it('encrypts copier tokens and decrypts them only with the server key', () => {
        const { __test } = require('../copy-trading');
        const encrypted = __test.encryptToken('safe-personal-access-token');

        expect(encrypted.encrypted_token).not.toContain('safe-personal-access-token');
        expect(__test.decryptToken(encrypted)).toBe('safe-personal-access-token');
    });

    it('passes only supported contract fields to bulk purchase', () => {
        const { __test } = require('../copy-trading');
        const parameters = __test.validateContractParameters({
            amount: '1.25',
            basis: 'stake',
            contract_type: 'DIGITOVER',
            currency: 'usd',
            duration: '1',
            duration_unit: 't',
            symbol: 'R_100',
            barrier: '2',
            attacker_controlled: 'must-not-pass',
        });

        expect(parameters).toEqual({
            amount: 1.25,
            basis: 'stake',
            contract_type: 'DIGITOVER',
            currency: 'USD',
            duration: 1,
            duration_unit: 't',
            symbol: 'R_100',
            barrier: '2',
        });
    });

    it('accepts open-ended multiplier contracts without a duration', () => {
        const { __test } = require('../copy-trading');
        const parameters = __test.validateContractParameters({
            amount: 10,
            basis: 'stake',
            contract_type: 'MULTUP',
            currency: 'USD',
            multiplier: 100,
            symbol: 'R_100',
        });

        expect(parameters).toEqual(
            expect.objectContaining({ contract_type: 'MULTUP', multiplier: 100, symbol: 'R_100' })
        );
        expect(parameters).not.toHaveProperty('duration');
    });

    it('normalises the legacy symbol field for the v1 bulk-purchase endpoint', () => {
        const { __test } = require('../copy-trading');
        expect(__test.toBulkPurchaseParameters({ amount: 1, symbol: 'R_100' })).toEqual({
            amount: 1,
            underlying_symbol: 'R_100',
        });
        expect(__test.toBulkPurchaseParameters({ amount: 1, underlying_symbol: 'R_100' })).toEqual({
            amount: 1,
            underlying_symbol: 'R_100',
        });
    });

    it('derives a working encryption key from the service secret when the dedicated key is missing', () => {
        const previousKey = process.env.COPY_TRADING_ENCRYPTION_KEY;
        delete process.env.COPY_TRADING_ENCRYPTION_KEY;
        process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
        try {
            const { __test } = require('../copy-trading');
            const encrypted = __test.encryptToken('safe-personal-access-token');
            expect(encrypted.encrypted_token).not.toContain('safe-personal-access-token');
            expect(__test.decryptToken(encrypted)).toBe('safe-personal-access-token');
        } finally {
            process.env.COPY_TRADING_ENCRYPTION_KEY = previousKey;
            delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        }
    });

    it.each([
        [{ amount: 0, duration: 1, contract_type: 'CALL', currency: 'USD', duration_unit: 't', symbol: 'R_100' }],
        [{ amount: 1, duration: -1, contract_type: 'CALL', currency: 'USD', duration_unit: 't', symbol: 'R_100' }],
        [{ amount: 1, duration: 1, contract_type: '../CALL', currency: 'USD', duration_unit: 't', symbol: 'R_100' }],
        [{ amount: 1, duration: 1, contract_type: 'CALL', currency: 'USD', duration_unit: 't' }],
    ])('rejects unsafe or incomplete contract parameters', parameters => {
        const { __test } = require('../copy-trading');
        expect(() => __test.validateContractParameters(parameters)).toThrow();
    });

    it('never exposes encrypted token material in relationship responses', () => {
        const { __test } = require('../copy-trading');
        const result = __test.publicSubscription({
            id: 'relationship-id',
            trader_profile_id: 'profile-id',
            copier_loginid: 'VRTC1234',
            copier_account_type: 'demo',
            copier_currency: 'USD',
            encrypted_token: 'ciphertext',
            token_iv: 'iv',
            token_tag: 'tag',
            status: 'pending',
            is_enabled: true,
            updated_at: '2026-09-08T00:00:00.000Z',
            copy_trading_profiles: { display_name: 'Example trader', public_code: 'ABC12345' },
        });

        expect(result).toEqual(expect.objectContaining({ copier_loginid: 'VRTC1234' }));
        expect(result).not.toHaveProperty('max_stake');
        expect(result).not.toHaveProperty('encrypted_token');
        expect(result).not.toHaveProperty('token_iv');
        expect(result).not.toHaveProperty('token_tag');
    });

    it('returns only non-secret copier credential metadata to the trader', () => {
        const { __test } = require('../copy-trading');
        const result = __test.publicCredential({
            id: 'credential-id',
            copier_loginid: 'VRTC1234',
            copier_account_type: 'demo',
            copier_currency: 'USD',
            encrypted_token: 'ciphertext',
            token_iv: 'iv',
            token_tag: 'tag',
            is_enabled: true,
            last_validated_at: '2026-09-13T00:00:00.000Z',
            updated_at: '2026-09-13T00:00:00.000Z',
        });

        expect(result).toEqual(expect.objectContaining({ id: 'credential-id', copier_loginid: 'VRTC1234' }));
        expect(result).not.toHaveProperty('encrypted_token');
        expect(result).not.toHaveProperty('token_iv');
        expect(result).not.toHaveProperty('token_tag');
    });

    it('creates an approved, enabled relationship record without any token material', () => {
        const { __test } = require('../copy-trading');
        const record = __test.buildApprovedSubscriptionRecord(
            { id: 'profile-id' },
            {
                id: 'credential-id',
                copier_loginid: 'VRTC1234',
                copier_account_type: 'demo',
                copier_currency: 'USD',
                encrypted_token: 'must-not-copy',
            },
            '2026-09-13T00:00:00.000Z'
        );

        expect(record).toEqual(
            expect.objectContaining({
                trader_profile_id: 'profile-id',
                credential_id: 'credential-id',
                copier_loginid: 'VRTC1234',
                status: 'approved',
                is_enabled: true,
            })
        );
        expect(record).not.toHaveProperty('copier_token');
        expect(record).not.toHaveProperty('encrypted_token');
    });

    it('creates a separate encrypted credential for every account returned by a copier token', () => {
        const { __test } = require('../copy-trading');
        const records = __test.buildCredentialRecords(
            'profile-id',
            [
                { loginid: 'VRTC1234', account_type: 'demo', currency: 'USD', is_virtual: 1 },
                { loginid: 'CR5678', account_type: 'real', currency: 'USD', is_virtual: 0 },
            ],
            'safe-personal-access-token',
            '2026-09-13T00:00:00.000Z'
        );

        expect(records.map(record => record.copier_loginid)).toEqual(['VRTC1234', 'CR5678']);
        expect(records[0].token_iv).not.toBe(records[1].token_iv);
        expect(records.every(record => __test.decryptToken(record) === 'safe-personal-access-token')).toBe(true);
        expect(records.every(record => !Object.hasOwn(record, 'copier_token'))).toBe(true);
    });

    it('fans out only through credentials that match the approved copier relationship', () => {
        const { __test } = require('../copy-trading');
        const matchingCredential = {
            id: 'credential-1',
            copier_loginid: 'VRTC1234',
            ...__test.encryptToken('safe-personal-access-token'),
        };
        const mismatchedCredential = {
            id: 'credential-2',
            copier_loginid: 'CR9999',
            ...__test.encryptToken('another-safe-token'),
        };

        expect(
            __test.buildBulkAccounts(
                [
                    { credential_id: 'credential-1', copier_loginid: 'VRTC1234' },
                    { credential_id: 'credential-2', copier_loginid: 'CR5678' },
                ],
                [matchingCredential, mismatchedCredential]
            )
        ).toEqual([{ token: 'safe-personal-access-token', account_id: 'VRTC1234' }]);
    });

    it('fans out through a credential Map snapshot the same as through row arrays', () => {
        const { __test } = require('../copy-trading');
        const credential = {
            id: 'credential-1',
            copier_loginid: 'VRTC1234',
            ...__test.encryptToken('snapshot-token'),
        };

        expect(
            __test.buildBulkAccounts([{ credential_id: 'credential-1', copier_loginid: 'VRTC1234' }], new Map([
                [credential.id, credential],
            ]))
        ).toEqual([{ token: 'snapshot-token', account_id: 'VRTC1234' }]);
    });

    it('skips a credential that can no longer be decrypted instead of failing the fan-out', () => {
        const { __test } = require('../copy-trading');
        const brokenCredential = {
            id: 'credential-3',
            copier_loginid: 'CR1234',
            encrypted_token: 'corrupt-ciphertext',
            token_iv: 'corrupt-iv',
            token_tag: 'corrupt-tag',
        };

        expect(
            __test.buildBulkAccounts([{ credential_id: 'credential-3', copier_loginid: 'CR1234' }], [brokenCredential])
        ).toEqual([]);
    });
});
