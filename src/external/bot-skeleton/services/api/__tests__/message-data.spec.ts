import { createBalanceReadFence, createBrokerBalanceReader, getMessageData, isBalanceRead } from '../message-data';

describe('shared API message boundary', () => {
    it('ignores missing and malformed observer payloads', () => {
        expect(getMessageData(undefined)).toBeNull();
        expect(getMessageData(null)).toBeNull();
        expect(getMessageData({})).toBeNull();
        expect(getMessageData({ data: null })).toBeNull();
    });

    it('returns valid Deriv message data unchanged', () => {
        const data = { msg_type: 'tick', tick: { symbol: 'R_10' } };
        expect(getMessageData({ data })).toBe(data);
    });
});

test('normalizes confirmed purchase and settlement balances without stake arithmetic', () => {
    const read = createBrokerBalanceReader();
    expect(read({ msg_type: 'transaction', transaction: {
        action: 'buy', loginid: 'CR1', contract_id: 21, balance_after: '99.91',
    } }, 'CR1')).toMatchObject({ balance: 99.91, loginid: 'CR1' });
    expect(read({ msg_type: 'transaction', transaction: {
        action: 'sell', loginid: 'CR1', contract_id: 21, balance: '102.01',
    } }, 'CR1')).toMatchObject({ balance: 102.01, loginid: 'CR1' });
    expect(read({ msg_type: 'buy', buy: { contract_id: 22, balance_after: '0' } }, 'CR1')?.balance).toBe(0);
    expect(read({ msg_type: 'buy', buy: { contract_id: 23, balance_after: '' } }, 'CR1')).toBeNull();
    expect(read({ msg_type: 'transaction', transaction: { action: 'sell', loginid: 'VRTC2', balance_after: 14 } }, 'CR1')).toBeNull();
    expect(read({ msg_type: 'proposal_open_contract', proposal_open_contract: { is_expired: true, balance_after: 4 } }, 'CR1')).toBeNull();
});

test('ignores duplicate receipts and older broker transaction snapshots', () => {
    const read = createBrokerBalanceReader();
    expect(read({ msg_type: 'buy', buy: { contract_id: 22, purchase_time: 30, balance_after: 45 } }, 'CR1')?.balance).toBe(45);
    expect(read({ msg_type: 'transaction', transaction: { action: 'buy', contract_id: 22, balance_after: 44 } }, 'CR1')).toBeNull();
    expect(read({ msg_type: 'transaction', transaction: {
        action: 'sell', contract_id: 21, transaction_time: 29, balance_after: 50,
    } }, 'CR1')).toBeNull();
    expect(read({ msg_type: 'proposal_open_contract', proposal_open_contract: {
        is_sold: true, contract_id: 22, sell_time: 32, balance_after: 58,
    } }, 'CR1')?.balance).toBe(58);
});

test('separates one-shot balance reads from real-time balance pushes', () => {
    expect(isBalanceRead({ accountBalanceRead: true }, { msg_type: 'balance' })).toBe(true);
    expect(isBalanceRead({}, { msg_type: 'balance', echo_req: { balance: 1, subscribe: 1 } })).toBe(false);
    expect(isBalanceRead({}, { msg_type: 'balance', echo_req: { balance: 1 } })).toBe(true);
    const fence = createBalanceReadFence();
    const first = fence.capture();
    const newest = fence.capture();
    expect(fence.current(first)).toBe(false);
    expect(fence.current(newest)).toBe(true);
    fence.invalidate();
    expect(fence.current(newest)).toBe(false);
});
