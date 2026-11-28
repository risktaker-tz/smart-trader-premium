import * as fs from 'node:fs';
import * as path from 'node:path';

import { DEFAULT_APD_CONFIG } from '../../src/pages/auto-pattern-detector/configuration';
import { replayAPDTicks } from '../../src/pages/auto-pattern-detector/engine/replay-engine';
import type { APDEventName, APDTick } from '../../src/pages/auto-pattern-detector/types';

type HistoricalDataset = {
    metadata: Record<string, unknown> & { symbol: string; displayName: string; tickCount: number };
    ticks: APDTick[];
};

const inputDirectory = path.resolve(process.argv[2] || 'tool-results/apd-history');
const outputFile = path.join(inputDirectory, 'calibration-report.json');
const symbols = ['1HZ10V', 'R_100'];

const datasets = symbols.map(symbol => {
    const filePath = path.join(inputDirectory, `${symbol}.json`);
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as HistoricalDataset;
});

const results = datasets.map(dataset => {
    const startedAt = Date.now();
    const replay = replayAPDTicks(
        dataset.metadata.symbol,
        dataset.metadata.displayName,
        dataset.ticks,
        DEFAULT_APD_CONFIG,
        DEFAULT_APD_CONFIG.historySize,
    );
    const eventCounts = replay.events.reduce<Record<string, number>>((counts, event) => {
        counts[event.name] = (counts[event.name] || 0) + 1;
        return counts;
    }, {});
    const targetSignals = replay.signals.reduce<Record<string, number>>((counts, signal) => {
        counts[signal.target.targetId] = (counts[signal.target.targetId] || 0) + 1;
        return counts;
    }, {});
    return {
        metadata: dataset.metadata,
        walkForwardTicks: dataset.ticks.length - DEFAULT_APD_CONFIG.historySize,
        warmupTicks: DEFAULT_APD_CONFIG.historySize,
        signals: replay.signals.length,
        evaluatedSignals: replay.evaluatedSignals,
        wins: replay.wins,
        losses: replay.losses,
        observedHitRate: replay.hitRate,
        targetSignals,
        eventCounts: eventCounts as Partial<Record<APDEventName, number>>,
        elapsedMilliseconds: Date.now() - startedAt,
    };
});

const report = {
    generatedAt: new Date().toISOString(),
    methodology: 'Chronological walk-forward replay. The first 1,000 ticks warm each market independently; every later decision uses only earlier ticks.',
    detectorDefaults: DEFAULT_APD_CONFIG.detector,
    safeguards: [
        'Beta posterior mean prevents zero-probability estimates.',
        'Wilson lower bounds penalize small samples.',
        'Minimum edge compares conditional results with the current market baseline.',
        'Recent, medium, and broad estimates must remain stable.',
        'Pattern age and total-variation drift expire stale regimes.',
        'No observed market trigger is written into production configuration.',
    ],
    datasets: results,
};

fs.writeFileSync(outputFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
