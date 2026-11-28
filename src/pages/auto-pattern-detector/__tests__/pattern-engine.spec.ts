jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { DEFAULT_APD_CONFIG } from '../configuration';
import { APDPatternEngine } from '../engine/pattern-engine';
import type { APDConfig, APDPredictionTarget, APDTick } from '../types';

const ticksFromDigits = (digits: number[], startEpoch = 1_000): APDTick[] =>
    digits.map((digit, index) => ({ epoch: startEpoch + index, price: 100 + digit / 100, digit }));

const overThreeConfig = (): APDConfig => ({
    ...DEFAULT_APD_CONFIG,
    historySize: 500,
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
        minimumEdge: 0.05,
        maximumContextDepth: 2,
        maximumPatternAgeTicks: 40,
    },
});

const createEngine = (
    symbol: string,
    config = overThreeConfig(),
    options: { targets?: APDPredictionTarget[]; signalBindings?: Map<string, string[]> } = {}
) =>
    new APDPatternEngine({
        sessionId: 'run-1',
        symbol,
        displayName: symbol,
        historySize: config.historySize,
        duration: config.duration,
        maximumNormalRounds: config.maximumNormalRounds,
        targets: options.targets ?? config.predictions.filter(target => target.enabled),
        detector: config.detector,
        signalBindings: options.signalBindings,
    });

describe('APD pattern engine', () => {
    it('discovers a repeatable trigger without hardcoding the trigger digit', () => {
        const engine = createEngine('MARKET_A');
        engine.seed(ticksFromDigits(Array.from({ length: 60 }, () => [0, 9, 8, 7]).flat()));
        const pattern = engine.getPatterns().find(item => item.state === 'armed');
        expect(pattern).toBeDefined();
        expect(pattern?.targetId).toBe('over:3');
        expect(pattern?.sampleSize).toBeGreaterThanOrEqual(12);
        expect(pattern?.allowedRounds).toBeGreaterThanOrEqual(1);
    });

    it('keeps market histories and pattern state isolated', () => {
        const marketA = createEngine('MARKET_A');
        const marketB = createEngine('MARKET_B');
        marketA.seed(ticksFromDigits(Array.from({ length: 60 }, () => [0, 9, 8, 7]).flat()));
        marketB.seed(ticksFromDigits(Array.from({ length: 60 }, () => [0, 1, 2, 3]).flat(), 5_000));
        expect(marketA.getPatterns().some(pattern => pattern.state === 'armed')).toBe(true);
        expect(marketB.getPatterns().some(pattern => pattern.state === 'armed')).toBe(false);
        expect(marketA.getTickCount()).toBe(marketB.getTickCount());
    });

    it('emits one versioned activation for a matching live trigger', () => {
        const engine = createEngine('MARKET_A');
        engine.seed(ticksFromDigits(Array.from({ length: 60 }, () => [0, 9, 8, 7]).flat()));
        const signals = ticksFromDigits(Array.from({ length: 5 }, () => [0, 9, 8, 7]).flat(), 20_000).flatMap(tick =>
            engine.ingest(tick)
        );
        expect(signals.length).toBeGreaterThan(0);
        expect(signals[0]).toMatchObject({
            market: 'MARKET_A',
            target: { targetId: 'over:3' },
        });
        expect(signals[0].patternVersion).toBeGreaterThan(0);
    });

    it('disarms a pattern after sustained contradictory evidence', () => {
        const engine = createEngine('MARKET_A');
        engine.seed(ticksFromDigits(Array.from({ length: 60 }, () => [0, 9, 8, 7]).flat()));
        expect(engine.getPatterns().some(pattern => pattern.state === 'armed')).toBe(true);
        ticksFromDigits(Array.from({ length: 160 }, () => [0, 1, 2, 3]).flat(), 30_000).forEach(tick =>
            engine.ingest(tick)
        );
        expect(engine.getPatterns().some(pattern => pattern.state === 'armed')).toBe(false);
    });

    it('emits identical self signals when a contract explicitly binds to its own qualification path', () => {
        const engine = createEngine('MARKET_A', overThreeConfig(), {
            signalBindings: new Map([['over:3', ['over:3']]]),
        });
        engine.seed(ticksFromDigits(Array.from({ length: 60 }, () => [0, 9, 8, 7]).flat()));
        const signals = ticksFromDigits(Array.from({ length: 5 }, () => [0, 9, 8, 7]).flat(), 20_000).flatMap(tick =>
            engine.ingest(tick)
        );
        expect(signals.length).toBeGreaterThan(0);
        signals.forEach(signal => {
            expect(signal.target.targetId).toBe('over:3');
            expect(signal.target.barrier).toBe(3);
        });
    });

    it('executes Over 2 while qualification runs on the Over 4 path', () => {
        const prediction = {
            ...DEFAULT_APD_CONFIG.predictions[0],
            id: 'over:2',
            kind: 'over' as const,
            barrier: 2,
            enabled: true,
            signalQualificationDigit: 4,
        };
        const qualificationTarget = { ...prediction, id: 'over:4', barrier: 4, signalQualificationDigit: undefined };
        const engine = createEngine('MARKET_A', overThreeConfig(), {
            targets: [prediction, qualificationTarget],
            signalBindings: new Map([['over:4', ['over:2']]]),
        });
        engine.seed(ticksFromDigits(Array.from({ length: 84 }, () => [0, 0, 0, 7, 7, 7, 9]).flat()));
        expect(engine.getPatterns().some(pattern => pattern.targetId === 'over:4' && pattern.state === 'armed')).toBe(
            true
        );
        const signals = ticksFromDigits(Array.from({ length: 14 }, () => [9, 0, 0, 0, 7, 7, 7]).flat(), 50_000).flatMap(
            tick => engine.ingest(tick)
        );
        expect(signals.length).toBeGreaterThan(0);
        signals.forEach(signal => {
            expect(signal.patternId).toContain('over:4|');
            expect(signal.target).toMatchObject({ targetId: 'over:2', kind: 'over', barrier: 2 });
            expect(signal.qualificationTarget).toMatchObject({ targetId: 'over:4', kind: 'over', barrier: 4 });
        });
    });

    it('executes Under 7 while qualification runs on the Under 4 path', () => {
        const prediction = {
            ...DEFAULT_APD_CONFIG.predictions[0],
            id: 'under:7',
            kind: 'under' as const,
            barrier: 7,
            enabled: true,
            signalQualificationDigit: 4,
        };
        const qualificationTarget = { ...prediction, id: 'under:4', barrier: 4, signalQualificationDigit: undefined };
        const engine = createEngine('MARKET_B', overThreeConfig(), {
            targets: [prediction, qualificationTarget],
            signalBindings: new Map([['under:4', ['under:7']]]),
        });
        engine.seed(ticksFromDigits(Array.from({ length: 84 }, () => [9, 9, 9, 1, 1, 1, 0]).flat()));
        expect(engine.getPatterns().some(pattern => pattern.targetId === 'under:4' && pattern.state === 'armed')).toBe(
            true
        );
        const signals = ticksFromDigits(Array.from({ length: 14 }, () => [0, 9, 9, 9, 1, 1, 1]).flat(), 70_000).flatMap(
            tick => engine.ingest(tick)
        );
        expect(signals.length).toBeGreaterThan(0);
        signals.forEach(signal => {
            expect(signal.patternId).toContain('under:4|');
            expect(signal.target).toMatchObject({ targetId: 'under:7', kind: 'under', barrier: 7 });
            expect(signal.qualificationTarget).toMatchObject({ targetId: 'under:4', kind: 'under', barrier: 4 });
        });
    });

    it('executes Over 2 while qualification runs on the cross-direction Under 4 path', () => {
        const prediction = {
            ...DEFAULT_APD_CONFIG.predictions[0],
            id: 'over:2',
            kind: 'over' as const,
            barrier: 2,
            enabled: true,
            signalQualificationDigit: 4,
            signalQualificationKind: 'under' as const,
        };
        const qualificationTarget = {
            ...prediction,
            id: 'under:4',
            kind: 'under' as const,
            barrier: 4,
            signalQualificationDigit: undefined,
            signalQualificationKind: undefined,
        };
        const engine = createEngine('MARKET_A', overThreeConfig(), {
            targets: [prediction, qualificationTarget],
            signalBindings: new Map([['under:4', ['over:2']]]),
        });
        engine.seed(ticksFromDigits(Array.from({ length: 84 }, () => [9, 9, 9, 1, 1, 1, 0]).flat()));
        expect(engine.getPatterns().some(pattern => pattern.targetId === 'under:4' && pattern.state === 'armed')).toBe(
            true
        );
        const signals = ticksFromDigits(Array.from({ length: 14 }, () => [0, 9, 9, 9, 1, 1, 1]).flat(), 60_000).flatMap(
            tick => engine.ingest(tick)
        );
        expect(signals.length).toBeGreaterThan(0);
        signals.forEach(signal => {
            expect(signal.patternId).toContain('under:4|');
            expect(signal.target).toMatchObject({ targetId: 'over:2', kind: 'over', barrier: 2 });
        });
    });

    it('fans one qualified trigger out to every contract bound to that qualification digit without cross-talk', () => {
        const makeOverPrediction = (barrier: number) => ({
            ...DEFAULT_APD_CONFIG.predictions[0],
            id: `over:${barrier}`,
            kind: 'over' as const,
            barrier,
            enabled: true,
            signalQualificationDigit: 4,
        });
        const overTwo = makeOverPrediction(2);
        const overSix = makeOverPrediction(6);
        const qualificationTarget = { ...overTwo, id: 'over:4', barrier: 4, signalQualificationDigit: undefined };
        const engine = createEngine('MARKET_A', overThreeConfig(), {
            targets: [overTwo, overSix, qualificationTarget],
            signalBindings: new Map([['over:4', ['over:2', 'over:6']]]),
        });
        engine.seed(ticksFromDigits(Array.from({ length: 84 }, () => [0, 0, 0, 7, 7, 7, 9]).flat()));
        const signals = ticksFromDigits(Array.from({ length: 7 }, () => [9, 0, 0, 0, 7, 7, 7]).flat(), 90_000).flatMap(
            tick => engine.ingest(tick)
        );
        expect(signals.length).toBeGreaterThanOrEqual(2);
        const executedIds = new Set(signals.map(signal => signal.target.targetId));
        expect(Array.from(executedIds).sort()).toEqual(['over:2', 'over:6']);
        signals.forEach(signal => {
            expect(['over:2', 'over:6']).toContain(signal.target.targetId);
            expect(signal.patternId).toContain('over:4|');
        });
        const activationIds = new Set(signals.map(signal => signal.activationId));
        expect(activationIds.size).toBe(signals.length);
        [overTwo, overSix].forEach(target => {
            expect(target.id).toBe(`over:${target.barrier}`);
            expect(target.barrier).not.toBe(4);
            expect(target.signalQualificationDigit).toBe(4);
        });
    });
});
