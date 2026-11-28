jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { DEFAULT_APD_CONFIG } from '../configuration';
import { APDExecutionArbiter } from '../engine/execution-arbiter';
import type { APDSignal } from '../types';

const signal = (overrides: Partial<APDSignal> = {}): APDSignal => ({
    id: 'activation-1',
    activationId: 'activation-1',
    sessionId: 'run-1',
    market: 'R_100',
    marketName: 'Volatility 100 Index',
    patternId: 'over:3|0',
    patternVersion: 1,
    target: { targetId: 'over:3', kind: 'over', barrier: 3, label: 'Over 3' },
    trigger: 0,
    context: [0],
    confidence: 0.8,
    hitRate: 0.9,
    sampleSize: 50,
    allowedRounds: 1,
    tickIndex: 100,
    epoch: 1_000,
    createdAt: Date.now(),
    ...overrides,
});

describe('APD execution arbiter', () => {
    it('atomically rejects duplicate activations', () => {
        const arbiter = new APDExecutionArbiter();
        arbiter.start('run-1');
        const first = arbiter.reserve(signal(), DEFAULT_APD_CONFIG, 0, 0, () => true);
        const duplicate = arbiter.reserve(signal(), DEFAULT_APD_CONFIG, 0, 0, () => true);
        expect(first.accepted).toBe(true);
        expect(duplicate).toEqual({ accepted: false, reason: 'This signal activation was already consumed.' });
    });

    it('enforces exposure synchronously before a second worker can reserve', () => {
        const arbiter = new APDExecutionArbiter();
        arbiter.start('run-1');
        const config = { ...DEFAULT_APD_CONFIG, maximumActiveTrades: 1 };
        expect(arbiter.reserve(signal(), config, 0, 0, () => true).accepted).toBe(true);
        expect(
            arbiter.reserve(
                signal({ id: 'activation-2', activationId: 'activation-2', market: '1HZ10V' }),
                config,
                0,
                0,
                () => true
            )
        ).toEqual({
            accepted: false,
            reason: 'Maximum active trades reached.',
        });
    });

    it('makes stop authoritative for current and stale callbacks', () => {
        const arbiter = new APDExecutionArbiter();
        arbiter.start('run-1');
        const reservation = arbiter.reserve(signal(), DEFAULT_APD_CONFIG, 0, 0, () => true);
        expect(reservation.accepted).toBe(true);
        arbiter.stop();
        expect(arbiter.isCurrent('run-1', 'activation-1')).toBe(false);
        expect(
            arbiter.reserve(signal({ activationId: 'activation-2' }), DEFAULT_APD_CONFIG, 0, 0, () => true).accepted
        ).toBe(false);
    });
});
