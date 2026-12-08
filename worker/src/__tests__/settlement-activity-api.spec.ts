/** @jest-environment node */
import { handleSettlementActivity } from '../settlement-activity-api';
import { getUserFromRequest, serviceClient } from '../../../api/_premium_handlers/_prem.js';

jest.mock('../../../api/_premium_handlers/_prem.js', () => ({
    getUserFromRequest: jest.fn(), serviceClient: jest.fn(),
    consumeRateLimit: jest.fn(() => ({ allowed: true })),
}));

const auth = getUserFromRequest as unknown as jest.Mock;
const service = serviceClient as unknown as jest.Mock;
const base = 'https://dsmarttraders.com/premium/api/premium/settlement-activity';
const query = (data: unknown[]) => {
    const builder = { select: jest.fn(), eq: jest.fn(), in: jest.fn(), or: jest.fn(), order: jest.fn(), limit: jest.fn(),
        then: (handle: (value: { data: unknown[]; error: null }) => unknown) => Promise.resolve({ data, error: null }).then(handle) };
    for (const method of [builder.select, builder.eq, builder.in, builder.or, builder.order, builder.limit]) method.mockReturnValue(builder);
    return builder;
};

beforeEach(() => { auth.mockReset(); service.mockReset(); });

test('forbids writes and origins and requires authenticated identity before reading', async () => {
    expect((await handleSettlementActivity(new Request(base, { method: 'POST' }))).status).toBe(405);
    expect((await handleSettlementActivity(new Request(base, { headers: { Origin: 'https://other.example' } }))).status).toBe(403);
    expect((await handleSettlementActivity(new Request(base))).status).toBe(401);
    expect(service).not.toHaveBeenCalled();
});

test('fetches only the authenticated member’s selected account and lab, and never releases another field', async () => {
    auth.mockResolvedValue({ id: 'signed-in-owner' });
    const sample = query([{
        id: 'settlement', session_id: 'distinct-layer', settled_at: '2026-12-08T20:00:00Z', profit: -3, user_id: 'signed-in-owner',
        broker_contracts: { stake: 3, status: 'settled', symbol: 'R_100', contract_type: 'PUT',
            bot_sessions: { stop_reason: 'take_profit', status: 'completed', currency: 'USD', cumulative_pl: 4 } },
    }]);
    const open = query([]);
    const intents = query([]);
    const from = jest.fn((table: string) => ({ trade_settlements: sample, broker_contracts: open, trade_intents: intents })[table]);
    service.mockReturnValue({ rpc: jest.fn().mockResolvedValue({ data: true }), from });
    const response = await handleSettlementActivity(new Request(base + '?lab=trading&variant=gold&loginid=VRT12345&user_id=foreign'));
    expect(response.status).toBe(200);
    expect(sample.eq).toHaveBeenCalledWith('broker_contracts.bot_sessions.strategy_key', 'rise_fall_settlement');
    expect(sample.eq).toHaveBeenCalledWith('broker_contracts.bot_sessions.strategy_config->>goldRiseFall', 'true');
    for (const tableQuery of [sample, open, intents]) {
        expect(tableQuery.eq).toHaveBeenCalledWith('user_id', 'signed-in-owner');
        expect(tableQuery.eq).toHaveBeenCalledWith('loginid', 'VRT12345');
    }
    expect(await response.json()).toEqual({ settlements: [{
        id: 'settlement', layer: 'ct-layer', settledAt: '2026-12-08T20:00:00Z', stake: 3, profit: -3,
        layerProfit: 4, currency: 'USD', symbol: 'R_100', contractType: 'PUT', sold: false,
        action: 'Stopped · take-profit reached', nextEntry: null,
    }] });
});
