/* eslint-disable @typescript-eslint/no-require-imports */
const { handleSharedCopyAction, safeTraderBuy } = require('../_copy_shared');

// Table-aware fake: records writes and enforces the durable purchase ID.
const setup = () => {
    const writes = [];
    const reservations = new Set();
    const data = {
        copy_trading_profiles: { id: 'profile', is_enabled: true },
        copy_trading_trader_credentials: { loginid: 'VRTC1', account_type: 'demo', currency: 'USD', is_enabled: true },
        copy_trading_subscriptions: [{ id: 'sub', credential_id: 'cred', copier_loginid: 'VRTC2' }],
        copy_trading_copier_credentials: [{ id: 'cred' }],
    };
    const supabase = {
        from: table => {
            let operation = 'select';
            let payload;
            const read = () => {
                if (operation === 'insert') {
                    if (reservations.has(payload.source_transaction_id)) return { error: { code: '23505' } };
                    reservations.add(payload.source_transaction_id);
                }
                if (operation !== 'select') writes.push({ table, operation, payload });
                return { data: operation === 'insert' ? { id: 'execution' } : data[table], error: null };
            };
            const query = {
                then: (resolve, reject) => Promise.resolve(read()).then(resolve, reject),
                maybeSingle: async () => read(),
            };
            for (const method of ['select', 'eq', 'neq', 'order', 'limit']) query[method] = () => query;
            for (const method of ['insert', 'upsert', 'update'])
                query[method] = value => {
                    operation = method;
                    payload = value;
                    return query;
                };
            return query;
        },
    };
    const helpers = {
        encryptToken: jest.fn(() => ({ encrypted_token: 'ciphertext', token_iv: 'iv', token_tag: 'tag' })),
        decryptToken: jest.fn(() => 'trader-secret'),
        listAccounts: jest.fn(async () => [{ loginid: 'VRTC1', account_type: 'demo', currency: 'USD' }]),
        validateParameters: value => value,
        buildAccounts: jest.fn(rows => rows.map(row => ({ account_id: row.copier_loginid, token: 'copier-secret' }))),
        callBulk: jest.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                data: {
                    transactions: [
                        {
                            account_id: 'VRTC1',
                            contract_id: 111,
                            transaction_id: 222,
                            buy_price: 1,
                            token: 'must-not-escape',
                        },
                        { account_id: 'VRTC2', contract_id: 333 },
                    ],
                },
            }),
        })),
        buildJournalRows: jest.fn(() => []),
        insertJournalRows: jest.fn(async () => true),
        sourcePattern: /^[\w:-]+$/,
        tokenPattern: /^[\w-]+$/,
        restBase: 'https://broker.invalid',
        appId: 'test',
    };
    const context = {
        action: 'shared_purchase',
        body: {
            source_transaction_id: 'shared:one',
            contract_parameters: {
                basis: 'stake',
                currency: 'USD',
                amount: 1,
                contract_type: 'DIGITEVEN',
                duration: 1,
                duration_unit: 't',
                symbol: 'R_100',
            },
        },
        supabase,
        account: { loginid: 'VRTC1', is_virtual: true },
        helpers,
    };
    return { context, helpers, data, writes };
};

describe('one-request shared purchases', () => {
    it('does not block ordinary trading on a copy credential preparation failure before submission', async () => {
        const { context, helpers } = setup();
        helpers.decryptToken.mockImplementation(() => { throw new Error('bad encrypted copy credential'); });
        expect((await handleSharedCopyAction(context)).body).toMatchObject({
            fallback_allowed: true, purchase_not_sent: true, shared_purchase_required: false,
        });
        expect(helpers.callBulk).not.toHaveBeenCalled();
    });
    it('keeps the accepted trader receipt when a zero-balance copier is rejected', async () => {
        const { context, helpers } = setup();
        helpers.callBulk.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { transactions: [
            { account_id: 'VRTC1', contract_id: 111, buy_price: 1 },
            { account_id: 'VRTC2', error: { code: 'InsufficientBalance' } },
        ] } }) });
        const result = await handleSharedCopyAction(context);
        expect(result.body.buy.contract_id).toBe(111);
        expect(result.body.copied).toBe(0);
        expect(result.body.fallback_allowed).toBe(false);
        expect(helpers.callBulk).toHaveBeenCalledTimes(1);
    });
    it('never permits fallback from a validation reply that also contains transaction results', async () => {
        const { context, helpers } = setup();
        helpers.callBulk.mockResolvedValue({ ok: false, status: 400, json: async () => ({
            errors: [{ field: 'accounts[0].account_id' }],
            data: { transactions: [{ account_id: 'VRTC2', contract_id: 333 }] },
        }) });
        expect((await handleSharedCopyAction(context)).body.fallback_allowed).toBe(false);
        expect(helpers.callBulk).toHaveBeenCalledTimes(1);
    });
    it('reports account-validation rejection without exposing broker messages or credentials', async () => {
        const { context, helpers, writes } = setup();
        helpers.callBulk.mockResolvedValue({
            ok: false,
            status: 400,
            json: async () => ({
                errors: [
                    {
                        code: 'BadInputRequest',
                        field: 'accounts[0].account_id',
                        message: 'Token trader-secret rejected',
                        token: 'copier-secret',
                    },
                ],
            }),
        });
        const result = await handleSharedCopyAction(context);
        expect(result.body.purchase_not_sent).toBe(true);
        expect(result.body.fallback_allowed).toBe(true);
        expect(writes.at(-1).payload.result_summary.broker_failure).toBe('account_validation');
        expect(writes.at(-1).payload.result_summary.broker_status).toBe(400);
        expect(JSON.stringify({ result, writes })).not.toMatch(/trader-secret|copier-secret|BadInputRequest/);
        expect(helpers.callBulk).toHaveBeenCalledTimes(1);
    });
    it('includes trader and offline copier once in the same broker call, without exposing tokens', async () => {
        const { context, helpers, writes } = setup();
        const result = await handleSharedCopyAction(context);
        expect(result.status).toBe(200);
        expect(helpers.callBulk).toHaveBeenCalledTimes(1);
        expect(helpers.callBulk).toHaveBeenCalledWith('demo', context.body.contract_parameters, [
            { account_id: 'VRTC1', token: 'trader-secret' },
            { account_id: 'VRTC2', token: 'copier-secret' },
        ]);
        expect(result.body.buy.contract_id).toBe(111);
        expect(JSON.stringify(result)).not.toMatch(/secret|must-not-escape/);
        expect(writes[0].payload.result_summary.shared_request).toBe(true);
    });
    it('deduplicates follower rows before building the broker audience', async () => {
        const { context, helpers, data } = setup();
        data.copy_trading_subscriptions.push({ ...data.copy_trading_subscriptions[0], id: 'duplicate' });
        await handleSharedCopyAction(context);
        expect(helpers.buildAccounts.mock.calls[0][0]).toHaveLength(1);
        expect(helpers.callBulk.mock.calls[0][2]).toHaveLength(2);
    });
    it('does not split more than 99 copiers into staggered requests', async () => {
        const { context, helpers, data } = setup();
        data.copy_trading_subscriptions = Array.from({ length: 100 }, (_, i) => ({ copier_loginid: `VRTC${i + 2}` }));
        expect((await handleSharedCopyAction(context)).body.purchase_not_sent).toBe(true);
        expect(helpers.callBulk).not.toHaveBeenCalled();
    });
    it('accepts exactly 99 unique copiers with the trader in one request', async () => {
        const { context, helpers, data } = setup();
        data.copy_trading_subscriptions = Array.from({ length: 99 }, (_, i) => ({ copier_loginid: `VRTC${i + 2}` }));
        expect((await handleSharedCopyAction(context)).status).toBe(200);
        expect(helpers.callBulk.mock.calls[0][2]).toHaveLength(100);
    });
    it.each(['type', 'currency'])('rejects a trader credential %s mismatch before buying', async field => {
        const { context, helpers, data } = setup();
        if (field === 'type') data.copy_trading_trader_credentials.account_type = 'real';
        else data.copy_trading_trader_credentials.currency = 'EUR';
        expect((await handleSharedCopyAction(context)).body.purchase_not_sent).toBe(true);
        expect(helpers.callBulk).not.toHaveBeenCalled();
    });
    it.each(['json', 'transactions'])('does not retry a malformed broker %s response', async field => {
        const { context, helpers } = setup();
        helpers.callBulk.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => {
                if (field === 'json') throw new SyntaxError('malformed');
                return { data: {} };
            },
        });
        expect((await handleSharedCopyAction(context)).body.fallback_allowed).toBe(false);
        expect((await handleSharedCopyAction(context)).status).toBe(409);
        expect(helpers.callBulk).toHaveBeenCalledTimes(1);
    });
    it('ignores malformed, foreign and duplicate account results without losing the accepted trader receipt', async () => {
        const { context, helpers } = setup();
        helpers.callBulk.mockResolvedValue({
            ok: false,
            status: 502,
            json: async () => ({
                data: {
                    transactions: [
                        null,
                        { account_id: 'VRTC999', contract_id: 999 },
                        { account_id: 'VRTC1', contract_id: 111 },
                        { account_id: 'VRTC2', contract_id: 222 },
                        { account_id: 'VRTC2', contract_id: 222 },
                    ],
                },
            }),
        });
        const result = await handleSharedCopyAction(context);
        expect(result.status).toBe(200);
        expect(result.body.buy).toMatchObject({ contract_id: 111, currency: 'USD', loginid: 'VRTC1' });
        expect(result.body.copied).toBe(1);
        expect(helpers.buildJournalRows.mock.calls[0][1]).toHaveLength(1);
    });
    it.each(['trader', 'copier'])('fails before buying if a %s credential is unavailable', async kind => {
        const { context, helpers, data } = setup();
        if (kind === 'trader') data.copy_trading_trader_credentials = null;
        else helpers.buildAccounts.mockReturnValue([]);
        expect((await handleSharedCopyAction(context)).body.purchase_not_sent).toBe(true);
        expect(helpers.callBulk).not.toHaveBeenCalled();
    });
    it('leaves an uncertain reservation intact and never repeats its broker request', async () => {
        const { context, helpers } = setup();
        helpers.callBulk.mockRejectedValue(new Error('connection dropped'));
        expect((await handleSharedCopyAction(context)).body.fallback_allowed).toBe(false);
        expect((await handleSharedCopyAction(context)).status).toBe(409);
        expect(helpers.callBulk).toHaveBeenCalledTimes(1);
    });
    it.each(['journal', 'mapping'])('returns the actual trader purchase despite a %s failure', async kind => {
        const { context, helpers } = setup();
        if (kind === 'journal') helpers.insertJournalRows.mockRejectedValue(new Error('database unavailable'));
        else
            helpers.buildJournalRows.mockImplementation(() => {
                throw new Error('invalid accounting');
            });
        const result = await handleSharedCopyAction(context);
        expect(result.status).toBe(200);
        expect(result.body.buy.contract_id).toBe(111);
        expect(helpers.callBulk).toHaveBeenCalledTimes(1);
    });
    it('reports per-account failure without claiming atomic execution or leaking upstream token text', async () => {
        const { context, helpers } = setup();
        helpers.callBulk.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                data: {
                    transactions: [
                        { account_id: 'VRTC1', contract_id: 111 },
                        { account_id: 'VRTC2', error: { code: 'InvalidToken', message: 'copier-secret' } },
                    ],
                },
            }),
        });
        const result = await handleSharedCopyAction(context);
        expect(result.body.copied).toBe(0);
        expect(result.body.requested).toBe(1);
        expect(JSON.stringify(helpers.buildJournalRows.mock.calls)).not.toContain('copier-secret');
    });
    it('does not fall back when the trader is rejected but a copier may have bought', async () => {
        const { context, helpers } = setup();
        helpers.callBulk.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                data: {
                    transactions: [
                        { account_id: 'VRTC1', error: { code: 'InsufficientBalance' } },
                        { account_id: 'VRTC2', contract_id: 333 },
                    ],
                },
            }),
        });
        expect((await handleSharedCopyAction(context)).body.fallback_allowed).toBe(false);
        expect(helpers.callBulk).toHaveBeenCalledTimes(1);
    });
    it('allows the original purchase route only when sharing is definitively off', async () => {
        const { context, helpers, data } = setup();
        data.copy_trading_profiles.is_enabled = false;
        expect((await handleSharedCopyAction(context)).body).toEqual({
            sharing_enabled: false,
            fallback_allowed: true,
        });
        expect(helpers.callBulk).not.toHaveBeenCalled();
    });
    it('preserves ordinary trading for an empty eligible audience without requiring a trader PAT', async () => {
        const { context, helpers, data } = setup();
        data.copy_trading_subscriptions = [];
        data.copy_trading_trader_credentials = null;
        expect((await handleSharedCopyAction(context)).body).toEqual({
            shared_purchase_required: false,
            fallback_allowed: true,
        });
        expect(helpers.callBulk).not.toHaveBeenCalled();
    });
    it('status returns metadata only', async () => {
        const { context } = setup();
        context.action = 'shared_status';
        expect((await handleSharedCopyAction(context)).body).toEqual({
            sharing_enabled: true,
            execution_token_registered: true,
        });
    });
    it('registers only an owned, trade-verified token, encrypted at rest', async () => {
        const { context, helpers, writes } = setup();
        context.action = 'register_trader_token';
        context.body.execution_token = 'private-trader-pat';
        global.fetch = jest.fn(async () => ({ ok: true }));
        expect((await handleSharedCopyAction(context)).body).toEqual({ registered: true, loginid: 'VRTC1' });
        expect(helpers.encryptToken).toHaveBeenCalledWith('private-trader-pat');
        expect(JSON.stringify(writes)).not.toContain('private-trader-pat');
        expect(writes[0].payload.encrypted_token).toBe('ciphertext');
    });
    it.each(['ownership', 'permission'])('rejects registration on failed %s without persisting', async kind => {
        const { context, helpers, writes } = setup();
        context.action = 'register_trader_token';
        context.body.execution_token = 'private-trader-pat';
        global.fetch = jest.fn(async () => ({ ok: false }));
        if (kind === 'ownership') helpers.listAccounts.mockResolvedValue([{ loginid: 'VRTC999' }]);
        expect((await handleSharedCopyAction(context)).status).toBeGreaterThanOrEqual(400);
        expect(writes).toHaveLength(0);
    });
    it('whitelists safe buy fields', () => {
        expect(
            safeTraderBuy({ buy: { contract_id: 1, token: 'secret', transaction_ids: { buy: 2 }, start_time: 3 } })
        ).toEqual({ contract_id: 1, start_time: 3, buy_time: 3, transaction_id: 2 });
    });
});
