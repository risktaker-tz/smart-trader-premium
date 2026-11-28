import {
    consumeDefaultBotSignal,
    createDefaultBotSignal,
    validateDefaultBotSignal,
} from '../default-bot-signal-lifecycle';

describe('default bot signal lifecycle', () => {
    it('accepts and atomically consumes a fresh signal once', () => {
        const signal = createDefaultBotSignal({
            detectedAt: 1000,
            runtimeSessionId: 4,
            symbol: 'R_50',
            tickKey: '100:1',
            ttlMs: 500,
        });

        expect(consumeDefaultBotSignal(signal, { now: 1200, runtimeSessionId: 4, symbol: 'R_50' })).toEqual({
            valid: true,
            reason: 'consumed',
        });
        expect(consumeDefaultBotSignal(signal, { now: 1201, runtimeSessionId: 4, symbol: 'R_50' })).toEqual({
            valid: false,
            reason: 'already-consumed',
        });
    });

    it('rejects expired, wrong-market, and stale-runtime signals', () => {
        const signal = createDefaultBotSignal({
            detectedAt: 1000,
            runtimeSessionId: 4,
            symbol: 'R_50',
            ttlMs: 500,
        });

        expect(validateDefaultBotSignal(signal, { now: 1501, runtimeSessionId: 4, symbol: 'R_50' }).reason).toBe(
            'expired'
        );
        expect(validateDefaultBotSignal(signal, { now: 1200, runtimeSessionId: 5, symbol: 'R_50' }).reason).toBe(
            'stale-runtime'
        );
        expect(validateDefaultBotSignal(signal, { now: 1200, runtimeSessionId: 4, symbol: 'R_25' }).reason).toBe(
            'wrong-market'
        );
    });
});
