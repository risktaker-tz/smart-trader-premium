import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
jest.mock('@/external/bot-skeleton/services/api/appId', () => ({
    V2GetActiveClientId: () => 'VRTC1234',
    V2GetActiveToken: () => 'active-account-token',
}));

import {
    __resetSharingRecheckForTest,
    abortCopyTradingExecution,
    deleteCopierJournal,
    deleteCopierJournalRecords,
    deleteCopyTradingJournal,
    deleteCopyTradingJournalRecords,
    exportCopyTradingJournal,
    getCopierAccountBalances,
    getCopierJournalSummary,
    getCopyTradingJournalSummary,
    getTraderExecutionStatus,
    registerTraderExecutionToken,
    joinTraderByCode,
    listCopierJournalEntries,
    listCopyTradingJournalEntries,
    makeCopySourceTransactionId,
    notifyCopyTradingPurchase,
    notifyCopyTradingSettlement,
    registerCopierToken,
    setCopierCredentialEnabled,
    setCopierTraderName,
    updateTraderCode,
} from '../copy-trading-service';

const parameters = {
    amount: 1,
    basis: 'stake',
    contract_type: 'DIGITOVER',
    currency: 'USD',
    duration: 1,
    duration_unit: 't',
    symbol: 'R_100',
};

describe('copy trading purchase notification', () => {
    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        global.fetch = jest.fn();
    });

    it('persists registered shared mode as metadata and suppresses legacy purchase notifications', async () => {
        (fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ sharing_enabled: true, execution_token_registered: true }) });
        await getTraderExecutionStatus();
        expect(localStorage.getItem(premiumDerivKey('copy_trading_purchase_route:VRTC1234'))).toBe('true');
        await notifyCopyTradingPurchase(parameters, 'shared-suppressed');
        expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('allows the Lab independent-trader protocol to notify copiers without changing shared registration', async () => {
        localStorage.setItem(premiumDerivKey('copy_trading_purchase_route:VRTC1234'), 'true');
        (fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ copied: 1 }) });
        await notifyCopyTradingPurchase(parameters, 'lab-independent', { independentTrader: true });
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(JSON.parse((fetch as jest.Mock).mock.calls[0][1].body)).toMatchObject({
            action: 'execute', purchase_protocol: 'independent-trader-v1', source_transaction_id: 'lab-independent',
        });
        expect(localStorage.getItem(premiumDerivKey('copy_trading_purchase_route:VRTC1234'))).toBe('true');
    });

    it('registers a trader PAT only through the authenticated API without storing it in browser storage', async () => {
        (fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ registered: true }) });
        await registerTraderExecutionToken('synthetic-trader-pat');
        expect(JSON.parse((fetch as jest.Mock).mock.calls[0][1].body)).toMatchObject({ action: 'register_trader_token', execution_token: 'synthetic-trader-pat', loginid: 'VRTC1234' });
        expect(localStorage.length).toBe(0);
        expect(sessionStorage.length).toBe(0);
    });

    it('dispatches the first trade immediately and learns sharing is off from the execute response', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({ copied: 0, skipped: true, reason: 'sharing_disabled' }),
        });

        __resetSharingRecheckForTest();
        // Fresh session, no marker anywhere: the FIRST trade must fire the
        // real execute dispatch instantly — the execute itself is the probe,
        // and no overview round trip may ever sit in front of the fan-out.
        await notifyCopyTradingPurchase(parameters, 101);
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual(
            expect.objectContaining({ action: 'execute', loginid: 'VRTC1234' })
        );
        // The server's own answer is authoritative: the off state persists
        // across stores so future sessions skip the probe instantly.
        expect(sessionStorage.getItem(premiumDerivKey('copy_trading_sharing:VRTC1234'))).toBe('false');
        expect(localStorage.getItem(premiumDerivKey('copy_trading_sharing:VRTC1234'))).toBe('false');

        // Inside the recheck window the cached-off marker stays silent.
        await notifyCopyTradingPurchase(parameters, 102);
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('probes once per interval so re-enabled sharing starts mirroring without a reload', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ copied: 1 }) });

        __resetSharingRecheckForTest();
        // Cached 'false' marker (e.g. sharing was paused in this tab) — the
        // interval-elapsed probe is a REAL execute of the accepted trade, and
        // the copied response flips the marker to 'true' on the spot.
        sessionStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1234'), 'false');
        await notifyCopyTradingPurchase(parameters, 401);

        expect(global.fetch).toHaveBeenCalledTimes(1);
        const firstAction = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body).action;
        expect(firstAction).toBe('execute');
        expect(sessionStorage.getItem(premiumDerivKey('copy_trading_sharing:VRTC1234'))).toBe('true');

        // Sharing is on: the very next trade dispatches immediately too.
        await notifyCopyTradingPurchase(parameters, 402);
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body).action).toBe('execute');
    });

    it('dispatches the accepted transaction once sharing is active', async () => {
        sessionStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1234'), 'true');
        (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ copied: 1 }) });

        await notifyCopyTradingPurchase(parameters, 202);

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
            action: 'execute',
            loginid: 'VRTC1234',
            contract_parameters: parameters,
            source_transaction_id: '202',
        });
        // The dispatch is keepalive so closing or navigating the tab right
        // after a purchase can never silently drop the replication fan-out.
        expect((global.fetch as jest.Mock).mock.calls[0][1].keepalive).toBe(true);
    });

    it('seeds the sharing marker across sessions so the first trade skips the overview wait', async () => {
        // A previous session persisted the marker; the fresh session has an
        // empty sessionStorage. The first accepted trade must dispatch
        // IMMEDIATELY — no overview round trip in front of the fan-out.
        localStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1234'), 'true');
        (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ copied: 1 }) });

        await notifyCopyTradingPurchase(parameters, 909);

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body).action).toBe('execute');
        expect((global.fetch as jest.Mock).mock.calls[0][1].keepalive).toBe(true);
        expect(sessionStorage.getItem(premiumDerivKey('copy_trading_sharing:VRTC1234'))).toBe('true');
    });

    it('does not dispatch the same accepted transaction twice', async () => {
        sessionStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1234'), 'true');
        (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ copied: 1 }) });

        await Promise.all([notifyCopyTradingPurchase(parameters, 303), notifyCopyTradingPurchase(parameters, 303)]);

        expect(global.fetch).toHaveBeenCalledTimes(1);
    });
});

describe('copy trading enrollment flow', () => {
    beforeEach(() => {
        global.fetch = jest.fn();
    });

    it('sends copier token material only through the trader registration action', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({ credentials: [{ id: 'credential-id' }] }),
        });

        await registerCopierToken('trade-enabled-copier-token');

        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
            action: 'register_copier_token',
            loginid: 'VRTC1234',
            copier_token: 'trade-enabled-copier-token',
        });
    });

    it('lets the trader pause and resume a registered copier account', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({ credential: { id: 'credential-id', is_enabled: false } }),
        });

        await setCopierCredentialEnabled('credential-id', false);

        const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
        expect(body).toEqual({
            action: 'set_copier_credential_enabled',
            loginid: 'VRTC1234',
            credential_id: 'credential-id',
            enabled: false,
        });
        expect(body).not.toHaveProperty('copier_token');
    });

    it('sends the trader code plus the copier token through the join action', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({
                credentials: [{ id: 'credential-id' }],
                trader: { display_name: 'Trader', public_code: 'ABC12345', is_enabled: true },
            }),
        });

        await joinTraderByCode('abc12345', 'copier-trade-token');

        // The service passes the code through verbatim — the copier UI and
        // the API route both normalize it to uppercase. The trader name is
        // optional; omitting it sends an empty label.
        const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
        expect(body).toEqual({
            action: 'join_by_trader_code',
            loginid: 'VRTC1234',
            trader_code: 'abc12345',
            copier_token: 'copier-trade-token',
            trader_name: '',
        });

        await joinTraderByCode('abc12345', 'copier-trade-token', ' My Copier Label ');

        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body)).toEqual(
            expect.objectContaining({ trader_name: ' My Copier Label ' })
        );
    });

    it('sends an explicit or auto-generated code through the update action', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({ profile: { id: 'profile-id', public_code: 'MYCODE99' } }),
        });

        await updateTraderCode('mycode99');

        // Pass-through: the trader tab uppercases before calling; the API
        // normalizes again server-side.
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
            action: 'update_trader_code',
            loginid: 'VRTC1234',
            code: 'mycode99',
        });

        await updateTraderCode();

        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body)).toEqual({
            action: 'update_trader_code',
            loginid: 'VRTC1234',
            code: '',
        });
    });

    it('requests balances without sending or returning any token material', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({
                balances: [{ credential_id: 'credential-id', copier_loginid: 'VRTC1234', status: 'ok', balance: 10 }],
            }),
        });

        const balances = await getCopierAccountBalances();

        const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
        expect(body).toEqual(expect.objectContaining({ action: 'get_copier_account_balances' }));
        expect(body).not.toHaveProperty('copier_token');
        expect(balances).toEqual([
            { credential_id: 'credential-id', copier_loginid: 'VRTC1234', status: 'ok', balance: 10 },
        ]);
    });
});

describe('copy trading activity journal', () => {
    beforeEach(() => {
        global.fetch = jest.fn();
    });

    it('edits only the trader label for one copy relationship', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({ subscriptions: [{ id: 'subscription-1', trader_name: 'Renamed' }] }),
        });

        await setCopierTraderName('subscription-1', 'Renamed');

        const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
        expect(body).toEqual({
            action: 'set_copier_trader_name',
            loginid: 'VRTC1234',
            subscription_id: 'subscription-1',
            trader_name: 'Renamed',
        });
        expect(body).not.toHaveProperty('copier_token');
    });

    it('loads aggregates, pages entries, and exports through dedicated actions', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({
                summary: { overall: [], by_account: [], by_contract_type: [] },
                synced_at: null,
                settled: 0,
                pending: 0,
                entries: [],
                exported_at: '2026-01-01T00:00:00.000Z',
                days: 90,
            }),
        });

        await getCopyTradingJournalSummary({ account_type: 'demo' });
        const summaryBody = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
        expect(summaryBody).toEqual(
            expect.objectContaining({ action: 'journal_summary', days: 90, account_type: 'demo' })
        );

        await listCopyTradingJournalEntries({ copier_loginid: 'CRFOLLOW1' }, 20, 40);
        const entriesBody = JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body);
        expect(entriesBody).toEqual(
            expect.objectContaining({
                action: 'journal_entries',
                limit: 20,
                offset: 40,
                copier_loginid: 'CRFOLLOW1',
            })
        );

        await exportCopyTradingJournal({ copier_loginid: 'CRFOLLOW1', account_type: 'real' });
        const exportBody = JSON.parse((global.fetch as jest.Mock).mock.calls[2][1].body);
        expect(exportBody).toEqual(
            expect.objectContaining({
                action: 'export_journal',
                days: 90,
                copier_loginid: 'CRFOLLOW1',
                account_type: 'real',
            })
        );
    });

    it('scopes journal deletion to historical records only', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ deleted: true }) });

        await deleteCopyTradingJournal({ copier_loginid: 'CRFOLLOW1' });

        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
            action: 'delete_journal',
            loginid: 'VRTC1234',
            scope: 'copy_account',
            copier_loginid: 'CRFOLLOW1',
        });

        await deleteCopyTradingJournal();

        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body)).toEqual({
            action: 'delete_journal',
            loginid: 'VRTC1234',
            scope: 'all',
        });
    });

    it('deletes individual records on the trader side via the selected scope', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ deleted: true, count: 1 }) });

        await deleteCopyTradingJournalRecords(['row-1', 'row-2']);

        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
            action: 'delete_journal',
            loginid: 'VRTC1234',
            scope: 'selected',
            ids: ['row-1', 'row-2'],
        });
    });

    it('gives the copier the same deletion powers over their own rows', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ deleted: true }) });

        await deleteCopierJournal({ traderProfileId: 'profile-9' });
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
            action: 'copier_delete_journal',
            loginid: 'VRTC1234',
            scope: 'trader',
            trader_profile_id: 'profile-9',
        });

        await deleteCopierJournal();
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body)).toEqual({
            action: 'copier_delete_journal',
            loginid: 'VRTC1234',
            scope: 'all',
        });

        await deleteCopierJournalRecords(['row-7']);
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[2][1].body)).toEqual({
            action: 'copier_delete_journal',
            loginid: 'VRTC1234',
            scope: 'selected',
            ids: ['row-7'],
        });
    });

    it('pushes a fire-and-forget settlement sync only while sharing is on', async () => {
        // Sharing off — the marker gate must skip the request entirely.
        sessionStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1234'), 'false');
        await notifyCopyTradingSettlement();
        expect(global.fetch).not.toHaveBeenCalled();

        // Sharing on — one keepalive journal_sync for the trader role.
        sessionStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1234'), 'true');
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({ settled: 3, pending: 0, synced_at: '2026-01-01T00:00:00.000Z' }),
        });
        await notifyCopyTradingSettlement();

        expect(global.fetch).toHaveBeenCalledTimes(1);
        const [, init] = (global.fetch as jest.Mock).mock.calls[0];
        expect(JSON.parse(init.body)).toEqual({
            action: 'journal_sync',
            loginid: 'VRTC1234',
            role: 'trader',
        });
        expect(init.keepalive).toBe(true);
    });

    it('dispatches exactly ONE execute call even when the server reports a remaining tail', async () => {
        sessionStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1234'), 'true');
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({ copied: 40, requested: 40, failed: 0, remaining: 61, execution_id: 'execution-1' }),
        });

        await notifyCopyTradingPurchase(parameters, 505);

        // The server drains the audience inside the single invocation (and its
        // own exact keyset continuation owns any budget tail). The browser
        // NEVER loops or re-fires: a client-driven retry is a duplicated-
        // purchase risk.
        expect(global.fetch).toHaveBeenCalledTimes(1);
        const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
        expect(body.action).toBe('execute');
        expect(body.source_transaction_id).toBe('505');
        expect(body).not.toHaveProperty('resume_execution_id');
    });

    it('never re-fires or resumes after a failed execute — no browser-side retries', async () => {
        sessionStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1234'), 'true');
        (global.fetch as jest.Mock).mockResolvedValueOnce({
            // The fan-out died mid-way — the server preserves the execution and
            // reports its id, but the client must NOT retry: only the
            // server-side exact continuation may ever finish that tail.
            ok: false,
            status: 500,
            json: async () => ({
                error: 'Copy trading request failed.',
                execution_id: 'execution-9',
                summary: { requested: 40, copied: 40, failed: 0, processed: 40 },
            }),
        });
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        await notifyCopyTradingPurchase(parameters, 606);

        expect(global.fetch).toHaveBeenCalledTimes(1);
        const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
        expect(body.action).toBe('execute');
        expect(body.source_transaction_id).toBe('606');
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it('gives up without resuming when a failure carries no execution id', async () => {
        sessionStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1234'), 'true');
        (global.fetch as jest.Mock).mockResolvedValueOnce({
            ok: false,
            status: 500,
            json: async () => ({ error: 'Copy trading request failed.' }),
        });
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        await notifyCopyTradingPurchase(parameters, 707);

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});

describe('parallel mirror dispatch + abort', () => {
    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        global.fetch = jest.fn();
        __resetSharingRecheckForTest();
    });

    it('generates a fresh correlation id per call', () => {
        const first = makeCopySourceTransactionId();
        const second = makeCopySourceTransactionId();
        expect(first).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
        expect(second).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
        expect(first).not.toBe(second);
    });

    it('sends the abort signal as a keepalive post keyed by the source id', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({ aborted: true, reason: 'before_dispatch' }),
        });

        await abortCopyTradingExecution('parallel-source-1');

        expect(global.fetch).toHaveBeenCalledTimes(1);
        const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
        expect(body).toEqual(
            expect.objectContaining({ action: 'abort_copy_execution', source_transaction_id: 'parallel-source-1' })
        );
        expect((global.fetch as jest.Mock).mock.calls[0][1].keepalive).toBe(true);
    });

    it('never retries or throws when the abort request itself fails', async () => {
        (global.fetch as jest.Mock).mockRejectedValue(new Error('network down'));

        await expect(abortCopyTradingExecution('parallel-source-2')).resolves.toBeUndefined();
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('ignores an abort without a source id', async () => {
        await abortCopyTradingExecution('');
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('routes the copier-side journal through dedicated actions', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({
                summary: { overall: [], by_contract_type: [], by_trader: [] },
                entries: [],
                exported_at: '2026-01-01T00:00:00.000Z',
                days: 90,
            }),
        });

        await getCopierJournalSummary(30, 'demo');
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual(
            expect.objectContaining({ action: 'copier_journal_summary', days: 30, account_type: 'demo' })
        );

        await listCopierJournalEntries(20, 40, { traderProfileId: 'profile-9' });
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body)).toEqual(
            expect.objectContaining({
                action: 'copier_journal_entries',
                limit: 20,
                offset: 40,
                trader_profile_id: 'profile-9',
            })
        );
    });
});
