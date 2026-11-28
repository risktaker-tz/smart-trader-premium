import { getMessageData } from '../message-data';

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
