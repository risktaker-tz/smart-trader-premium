jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { DEFAULT_APD_CONFIG } from '../configuration';
import { replayAPDTicks } from '../engine/replay-engine';
import type { APDConfig, APDTick } from '../types';

const makeTicks = (digits: number[]): APDTick[] =>
    digits.map((digit, index) => ({ epoch: 10_000 + index, price: 100 + digit / 100, digit }));

const replayConfig = (): APDConfig => ({
    ...DEFAULT_APD_CONFIG,
    historySize: 120,
    duration: 2,
    maximumNormalRounds: 3,
    predictions: DEFAULT_APD_CONFIG.predictions.map(target => ({
        ...target,
        enabled: target.id === 'over:3',
        moneyManagement: { ...target.moneyManagement },
    })),
    detector: {
        ...DEFAULT_APD_CONFIG.detector,
        minimumObservations: 12,
        confidenceThreshold: 0.55,
        minimumEdge: 0.04,
        maximumPatternAgeTicks: 50,
    },
});

const signalProjection = (result: ReturnType<typeof replayAPDTicks>) =>
    result.signals.map(signal => ({
        activationId: signal.activationId,
        tickIndex: signal.tickIndex,
        trigger: signal.trigger,
        target: signal.target,
        allowedRounds: signal.allowedRounds,
    }));

describe('APD deterministic walk-forward replay', () => {
    it('produces the same decisions for the same chronological stream', () => {
        const ticks = makeTicks(Array.from({ length: 180 }, () => [0, 9, 8, 7]).flat());
        const first = replayAPDTicks('R_TEST', 'Replay market', ticks, replayConfig(), 120);
        const second = replayAPDTicks('R_TEST', 'Replay market', ticks, replayConfig(), 120);

        expect(signalProjection(first)).toEqual(signalProjection(second));
        expect(first.evaluatedSignals).toBe(second.evaluatedSignals);
        expect(first.signals.every(signal => signal.allowedRounds <= 3)).toBe(true);
    });

    it('does not let later ticks alter signals created earlier in the stream', () => {
        const prefix = Array.from({ length: 120 }, () => [0, 9, 8, 7]).flat();
        const original = makeTicks([...prefix, ...Array.from({ length: 50 }, () => [0, 9, 8, 7]).flat()]);
        const changedFuture = makeTicks([...prefix, ...Array.from({ length: 50 }, () => [0, 1, 2, 3]).flat()]);
        const originalReplay = replayAPDTicks('R_TEST', 'Replay market', original, replayConfig(), 120);
        const changedReplay = replayAPDTicks('R_TEST', 'Replay market', changedFuture, replayConfig(), 120);
        const futureChangeStartsAt = prefix.length;

        expect(signalProjection(originalReplay).filter(signal => signal.tickIndex < futureChangeStartsAt)).toEqual(
            signalProjection(changedReplay).filter(signal => signal.tickIndex < futureChangeStartsAt)
        );
    });
});
