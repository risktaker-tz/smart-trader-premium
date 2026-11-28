import { evaluatePrediction, getEnabledPredictions } from '../configuration';
import type { APDConfig, APDEvent, APDSignal, APDTick } from '../types';
import { APDPatternEngine } from './pattern-engine';

export interface APDReplayResult {
    ticksProcessed: number;
    signals: APDSignal[];
    events: APDEvent[];
    evaluatedSignals: number;
    wins: number;
    losses: number;
    hitRate: number;
}

export const replayAPDTicks = (
    symbol: string,
    displayName: string,
    ticks: APDTick[],
    config: APDConfig,
    warmupTicks = Math.min(config.historySize, Math.max(100, Math.floor(ticks.length * 0.2)))
): APDReplayResult => {
    const events: APDEvent[] = [];
    const signals: APDSignal[] = [];
    const signalIndexes = new Map<string, number>();
    const engine = new APDPatternEngine({
        sessionId: 'deterministic-replay',
        symbol,
        displayName,
        historySize: config.historySize,
        duration: config.duration,
        maximumNormalRounds: config.maximumNormalRounds,
        targets: getEnabledPredictions(config),
        detector: config.detector,
        onEvent: event => events.push(event),
    });
    engine.seed(ticks.slice(0, warmupTicks));
    for (let index = warmupTicks; index < ticks.length; index += 1) {
        engine.ingest(ticks[index]).forEach(signal => {
            signals.push(signal);
            signalIndexes.set(signal.activationId, index);
        });
    }

    let wins = 0;
    let losses = 0;
    signals.forEach(signal => {
        const signalIndex = signalIndexes.get(signal.activationId);
        if (signalIndex === undefined) return;
        const outcome = ticks[signalIndex + config.duration];
        if (!outcome) return;
        if (evaluatePrediction(signal.target, outcome.digit)) wins += 1;
        else losses += 1;
    });
    const evaluatedSignals = wins + losses;
    return {
        ticksProcessed: ticks.length,
        signals,
        events,
        evaluatedSignals,
        wins,
        losses,
        hitRate: evaluatedSignals ? wins / evaluatedSignals : 0,
    };
};
