import { evaluatePrediction, resolvePredictionTarget } from '../configuration';
import type {
    APDDetectorConfig,
    APDEvent,
    APDPattern,
    APDPatternObservation,
    APDPredictionTarget,
    APDResolvedTarget,
    APDSignal,
    APDTick,
} from '../types';
import { RingBuffer } from './ring-buffer';
import {
    betaPosteriorMean,
    clamp,
    exponentiallyWeightedMean,
    totalVariationDistance,
    wilsonInterval,
} from './statistics';

type PatternEngineOptions = {
    sessionId: string;
    symbol: string;
    displayName: string;
    historySize: number;
    duration: number;
    maximumNormalRounds: number;
    targets: APDPredictionTarget[];
    detector: APDDetectorConfig;
    signalBindings?: Map<string, string[]>;
    /**
     * Contract configurations for bound executors that are deliberately NOT
     * analysis roots (advanced signal qualification). Used only to resolve the
     * executed contract at trigger time — they never discover patterns.
     */
    executorTargetsById?: Map<string, APDPredictionTarget>;
    onEvent?: (event: APDEvent) => void;
};

type CandidateRecord = {
    key: string;
    targetId: string;
    context: number[];
    createdAtTick: number;
    lastObservedAtTick: number;
    observations: APDPatternObservation[];
};

type PendingObservation = {
    candidateKey: string;
    target: APDResolvedTarget;
    context: number[];
    startedAtTick: number;
    nextRound: number;
    rounds: boolean[];
};

type CandidateScore = {
    candidate: CandidateRecord;
    target: APDResolvedTarget;
    sampleSize: number;
    hitRate: number;
    recentHitRate: number;
    baselineRate: number;
    confidence: number;
    lowerConfidenceBound: number;
    expectedRunLength: number;
    allowedRounds: number;
};

const REFRESH_INTERVAL_TICKS = 8;

export class APDPatternEngine {
    private readonly history: RingBuffer<APDTick>;
    private readonly counts = new Array(10).fill(0) as number[];
    private readonly candidates = new Map<string, CandidateRecord>();
    private readonly candidateScoreCache = new Map<string, CandidateScore>();
    private readonly dirtyCandidateKeys = new Set<string>();
    private readonly pending: PendingObservation[] = [];
    private readonly patternsByTarget = new Map<string, APDPattern>();
    private readonly targetById: Map<string, APDPredictionTarget>;
    private readonly emittedCandidateKeys = new Set<string>();
    private readonly lastSignalTickByPattern = new Map<string, number>();
    private latestTickKey = '';
    private tickIndex = -1;
    private isSeeding = false;

    constructor(private readonly options: PatternEngineOptions) {
        this.history = new RingBuffer(options.historySize);
        this.targetById = new Map(options.targets.filter(target => target.enabled).map(target => [target.id, target]));
    }

    seed(ticks: APDTick[]): void {
        this.reset();
        this.isSeeding = true;
        ticks.slice(-this.options.historySize).forEach(tick => this.ingestInternal(tick));
        this.isSeeding = false;
        this.refreshPatterns(true);
        this.lastSignalTickByPattern.clear();
        this.emit(
            'APD_MARKET_WARMED',
            `${this.options.displayName} is ready with ${this.history.size()} validated ticks.`,
            {
                tickCount: this.history.size(),
            }
        );
    }

    ingest(tick: APDTick): APDSignal[] {
        return this.ingestInternal(tick);
    }

    reset(): void {
        this.history.clear();
        this.counts.fill(0);
        this.candidates.clear();
        this.candidateScoreCache.clear();
        this.dirtyCandidateKeys.clear();
        this.pending.length = 0;
        this.patternsByTarget.clear();
        this.emittedCandidateKeys.clear();
        this.lastSignalTickByPattern.clear();
        this.latestTickKey = '';
        this.tickIndex = -1;
    }

    getPatterns(): APDPattern[] {
        return Array.from(this.patternsByTarget.values())
            .sort((left, right) => right.confidence - left.confidence)
            .map(pattern => ({ ...pattern, context: [...pattern.context], distribution: [...pattern.distribution] }));
    }

    getTicks(): APDTick[] {
        return this.history.toArray().map(tick => ({ ...tick }));
    }

    getTickCount(): number {
        return this.history.size();
    }

    getLatestDigit(): number | null {
        return this.history.at(-1)?.digit ?? null;
    }

    isPatternCurrent(patternId: string, version: number): boolean {
        return Array.from(this.patternsByTarget.values()).some(
            pattern => pattern.id === patternId && pattern.version === version && pattern.state === 'armed'
        );
    }

    private ingestInternal(tick: APDTick): APDSignal[] {
        if (!Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 || !Number.isFinite(tick.epoch))
            return [];
        const tickKey = `${tick.epoch}|${tick.price}`;
        if (tickKey === this.latestTickKey) return [];
        this.latestTickKey = tickKey;
        this.tickIndex += 1;

        const removed = this.history.push(tick);
        if (removed) this.counts[removed.digit] -= 1;
        this.counts[tick.digit] += 1;

        this.resolvePendingObservations(tick.digit);
        this.createPendingObservations();

        if (!this.isSeeding && (this.tickIndex % REFRESH_INTERVAL_TICKS === 0 || this.patternsByTarget.size === 0)) {
            this.refreshPatterns(false);
        } else if (!this.isSeeding) {
            this.refreshPatternLifecycles();
        }

        if (this.isSeeding) return [];
        return this.detectSignals(tick);
    }

    private resolvePendingObservations(outcomeDigit: number): void {
        const minimumTick = this.tickIndex - this.options.historySize;
        for (let index = this.pending.length - 1; index >= 0; index -= 1) {
            const pending = this.pending[index];
            const dueAt = pending.startedAtTick + this.options.duration * pending.nextRound;
            if (this.tickIndex < dueAt) continue;
            if (this.tickIndex > dueAt) {
                this.pending.splice(index, 1);
                continue;
            }
            pending.rounds.push(evaluatePrediction(pending.target, outcomeDigit));
            pending.nextRound += 1;
            if (pending.nextRound <= this.options.maximumNormalRounds) continue;

            let candidate = this.candidates.get(pending.candidateKey);
            if (!candidate) {
                candidate = {
                    key: pending.candidateKey,
                    targetId: pending.target.targetId,
                    context: pending.context,
                    createdAtTick: pending.startedAtTick,
                    lastObservedAtTick: this.tickIndex,
                    observations: [],
                };
                this.candidates.set(candidate.key, candidate);
            }
            candidate.lastObservedAtTick = this.tickIndex;
            candidate.observations.push({ tickIndex: pending.startedAtTick, rounds: pending.rounds });
            while (candidate.observations[0]?.tickIndex < minimumTick) candidate.observations.shift();
            this.dirtyCandidateKeys.add(candidate.key);
            this.pending.splice(index, 1);
        }
        while (this.pending[0] && this.pending[0].startedAtTick < minimumTick) this.pending.shift();
    }

    private createPendingObservations(): void {
        if (this.history.size() < this.options.detector.maximumContextDepth) return;
        for (let depth = 1; depth <= this.options.detector.maximumContextDepth; depth += 1) {
            const context = this.history.last(depth).map(tick => tick.digit);
            if (context.length !== depth) continue;
            this.targetById.forEach(target => {
                const resolvedTarget = resolvePredictionTarget(target, this.counts);
                const candidateKey = `${target.id}|${context.join('')}`;
                this.pending.push({
                    candidateKey,
                    target: resolvedTarget,
                    context,
                    startedAtTick: this.tickIndex,
                    nextRound: 1,
                    rounds: [],
                });
            });
        }
    }

    private currentDistribution(): number[] {
        const total = Math.max(1, this.history.size());
        return this.counts.map(count => count / total);
    }

    private baselineFor(target: APDResolvedTarget): number {
        const total = Math.max(1, this.history.size());
        let successes = 0;
        this.counts.forEach((count, digit) => {
            if (evaluatePrediction(target, digit)) successes += count;
        });
        return successes / total;
    }

    private scoreCandidate(candidate: CandidateRecord): CandidateScore | null {
        const targetConfig = this.targetById.get(candidate.targetId);
        const minimumTick = this.tickIndex - this.options.historySize;
        while (candidate.observations[0]?.tickIndex < minimumTick) candidate.observations.shift();
        if (!targetConfig || !candidate.observations.length) return null;
        const target = resolvePredictionTarget(targetConfig, this.counts);
        const observations = candidate.observations;
        const firstRound = observations.map(observation => Number(observation.rounds[0]));
        const sampleSize = firstRound.length;
        const successes = firstRound.reduce((total, value) => total + value, 0);
        const recentValues = firstRound.slice(-Math.min(60, sampleSize));
        const mediumValues = firstRound.slice(-Math.min(200, sampleSize));
        const hitRate = betaPosteriorMean(successes, sampleSize);
        const recentHitRate = betaPosteriorMean(
            recentValues.reduce((total, value) => total + value, 0),
            recentValues.length
        );
        const mediumHitRate = betaPosteriorMean(
            mediumValues.reduce((total, value) => total + value, 0),
            mediumValues.length
        );
        const recentEwma = exponentiallyWeightedMean(recentValues, 0.2);
        const interval = wilsonInterval(successes, sampleSize);
        const baselineRate = this.baselineFor(target);
        const evidence = 1 - Math.exp(-sampleSize / Math.max(1, this.options.detector.minimumObservations * 1.5));
        const stability = clamp(1 - (Math.abs(recentHitRate - mediumHitRate) + Math.abs(mediumHitRate - hitRate)) * 3);
        const recency = Math.exp(
            -(this.tickIndex - candidate.lastObservedAtTick) / Math.max(1, this.options.detector.maximumPatternAgeTicks)
        );
        const uncertainty = clamp(1 - (interval.upper - interval.lower));
        const edge = hitRate - baselineRate;
        const edgeStrength = clamp(
            (edge - this.options.detector.minimumEdge / 2) / Math.max(0.04, this.options.detector.minimumEdge * 4)
        );
        const recentAgreement = clamp(1 - Math.abs(recentEwma - hitRate) * 2.5);
        const confidence = clamp(
            evidence * 0.22 +
                stability * 0.2 +
                recency * 0.13 +
                uncertainty * 0.15 +
                edgeStrength * 0.2 +
                recentAgreement * 0.1
        );

        let allowedRounds = 1;
        let expectedRunLength = hitRate;
        for (let round = 1; round < this.options.maximumNormalRounds; round += 1) {
            const eligible = observations.filter(observation => observation.rounds.slice(0, round).every(Boolean));
            const roundSuccesses = eligible.filter(observation => observation.rounds[round]).length;
            const roundProbability = betaPosteriorMean(roundSuccesses, eligible.length);
            expectedRunLength += roundProbability;
            if (
                eligible.length >= Math.max(12, Math.floor(this.options.detector.minimumObservations / 2)) &&
                roundProbability >= Math.max(0.58, baselineRate) &&
                wilsonInterval(roundSuccesses, eligible.length).lower >= baselineRate - 0.08
            ) {
                allowedRounds = round + 1;
            }
        }

        return {
            candidate,
            target,
            sampleSize,
            hitRate,
            recentHitRate,
            baselineRate,
            confidence,
            lowerConfidenceBound: interval.lower,
            expectedRunLength,
            allowedRounds,
        };
    }

    private refreshPatterns(force: boolean): void {
        const scoresByTarget = new Map<string, CandidateScore[]>();
        this.patternsByTarget.forEach(pattern => this.dirtyCandidateKeys.add(pattern.id));
        this.dirtyCandidateKeys.forEach(candidateKey => {
            const candidate = this.candidates.get(candidateKey);
            if (!candidate) {
                this.candidateScoreCache.delete(candidateKey);
                return;
            }
            const score = this.scoreCandidate(candidate);
            if (!score) {
                this.candidateScoreCache.delete(candidateKey);
                return;
            }
            this.candidateScoreCache.set(candidateKey, score);

            if (
                !this.emittedCandidateKeys.has(candidate.key) &&
                score.sampleSize >= Math.max(10, Math.floor(this.options.detector.minimumObservations / 2))
            ) {
                this.emittedCandidateKeys.add(candidate.key);
                this.emit(
                    'APD_PATTERN_DISCOVERED',
                    `${this.options.displayName} discovered a ${score.target.label} candidate after digit ${candidate.context.at(-1)}.`,
                    {
                        sampleSize: score.sampleSize,
                        hitRate: score.hitRate,
                    }
                );
            }
        });
        this.dirtyCandidateKeys.clear();

        this.candidateScoreCache.forEach(score => {
            const scores = scoresByTarget.get(score.candidate.targetId) || [];
            scores.push(score);
            scoresByTarget.set(score.candidate.targetId, scores);
        });

        this.targetById.forEach((_target, targetId) => {
            const scores = (scoresByTarget.get(targetId) || []).sort(
                (left, right) => right.confidence - left.confidence || right.sampleSize - left.sampleSize
            );
            const qualified = scores.find(
                score =>
                    score.sampleSize >= this.options.detector.minimumObservations &&
                    score.hitRate - score.baselineRate >= this.options.detector.minimumEdge &&
                    score.confidence >= this.options.detector.confidenceThreshold &&
                    this.tickIndex - score.candidate.lastObservedAtTick <= this.options.detector.maximumPatternAgeTicks
            );
            const current = this.patternsByTarget.get(targetId);
            if (!qualified) {
                if (current) this.weakenOrExpirePattern(current);
                return;
            }

            const distribution = this.currentDistribution();
            const materialChange =
                !current ||
                current.id !== qualified.candidate.key ||
                current.target.barrier !== qualified.target.barrier ||
                current.allowedRounds !== qualified.allowedRounds ||
                Math.abs(current.confidence - qualified.confidence) >= 0.08 ||
                current.state !== 'armed';
            const pattern: APDPattern = {
                id: qualified.candidate.key,
                market: this.options.symbol,
                targetId,
                target: qualified.target,
                context: [...qualified.candidate.context],
                trigger: qualified.candidate.context.at(-1) ?? 0,
                sampleSize: qualified.sampleSize,
                hitRate: qualified.hitRate,
                recentHitRate: qualified.recentHitRate,
                baselineRate: qualified.baselineRate,
                confidence: qualified.confidence,
                lowerConfidenceBound: qualified.lowerConfidenceBound,
                expectedRunLength: qualified.expectedRunLength,
                allowedRounds: Math.min(this.options.maximumNormalRounds, qualified.allowedRounds),
                state: 'armed',
                createdAtTick: current?.id === qualified.candidate.key ? current.createdAtTick : this.tickIndex,
                lastValidatedAtTick: qualified.candidate.lastObservedAtTick,
                version: materialChange ? (current?.version || 0) + 1 : current.version,
                distribution,
            };
            this.patternsByTarget.set(targetId, pattern);
            if (!current || current.id !== pattern.id || current.state !== 'armed') {
                this.emit(
                    'APD_PATTERN_VALIDATED',
                    `${this.options.displayName} validated ${pattern.target.label} with ${(pattern.hitRate * 100).toFixed(1)}% observed hits.`,
                    {
                        confidence: pattern.confidence,
                        sampleSize: pattern.sampleSize,
                    },
                    pattern
                );
                this.emit(
                    'APD_PATTERN_ARMED',
                    `${this.options.displayName} armed ${pattern.target.label}; waiting for digit ${pattern.trigger}.`,
                    {
                        allowedRounds: pattern.allowedRounds,
                    },
                    pattern
                );
            } else if (force) {
                this.patternsByTarget.set(targetId, pattern);
            }
        });
    }

    private refreshPatternLifecycles(): void {
        this.patternsByTarget.forEach(pattern => {
            const staleness = this.tickIndex - pattern.lastValidatedAtTick;
            const drift = totalVariationDistance(pattern.distribution, this.currentDistribution());
            if (
                staleness > this.options.detector.maximumPatternAgeTicks ||
                drift > this.options.detector.regimeChangeThreshold
            ) {
                this.expirePattern(
                    pattern,
                    staleness > this.options.detector.maximumPatternAgeTicks
                        ? 'stale evidence'
                        : 'market distribution changed'
                );
            }
        });
    }

    private weakenOrExpirePattern(pattern: APDPattern): void {
        const candidate = this.candidates.get(pattern.id);
        const score = candidate ? this.scoreCandidate(candidate) : null;
        const staleness = this.tickIndex - pattern.lastValidatedAtTick;
        const drift = totalVariationDistance(pattern.distribution, this.currentDistribution());
        if (
            !score ||
            score.confidence < this.options.detector.confidenceThreshold - 0.12 ||
            staleness > this.options.detector.maximumPatternAgeTicks ||
            drift > this.options.detector.regimeChangeThreshold
        ) {
            this.expirePattern(pattern, 'confidence or regime validation failed');
            return;
        }
        if (pattern.state !== 'weakening') {
            const weakening = { ...pattern, state: 'weakening' as const, version: pattern.version + 1 };
            this.patternsByTarget.set(pattern.targetId, weakening);
            this.emit(
                'APD_PATTERN_WEAKENED',
                `${this.options.displayName} disarmed a weakening ${pattern.target.label} pattern.`,
                {
                    confidence: score.confidence,
                },
                weakening
            );
        }
    }

    private expirePattern(pattern: APDPattern, reason: string): void {
        if (pattern.state === 'expired') return;
        const expired = { ...pattern, state: 'expired' as const, version: pattern.version + 1 };
        this.patternsByTarget.set(pattern.targetId, expired);
        this.emit(
            'APD_PATTERN_EXPIRED',
            `${this.options.displayName} expired ${pattern.target.label}: ${reason}.`,
            { reason },
            expired
        );
    }

    private detectSignals(tick: APDTick): APDSignal[] {
        const signals: APDSignal[] = [];
        const currentDigits = this.history.toArray().map(item => item.digit);
        this.patternsByTarget.forEach(pattern => {
            if (pattern.state !== 'armed') return;
            const actualContext = currentDigits.slice(-pattern.context.length);
            if (
                actualContext.length !== pattern.context.length ||
                !actualContext.every((digit, index) => digit === pattern.context[index])
            )
                return;
            if (this.lastSignalTickByPattern.get(pattern.id) === this.tickIndex) return;
            const executorIds = this.options.signalBindings
                ? this.options.signalBindings.get(pattern.targetId) || []
                : [pattern.targetId];
            executorIds.forEach(executorId => {
                const targetConfig =
                    this.targetById.get(executorId) ?? this.options.executorTargetsById?.get(executorId);
                if (!targetConfig) return;
                const currentTarget = resolvePredictionTarget(targetConfig, this.counts);
                const activationId =
                    executorId === pattern.targetId
                        ? [
                              this.options.sessionId,
                              this.options.symbol,
                              pattern.id,
                              pattern.version,
                              this.tickIndex,
                          ].join(':')
                        : [
                              this.options.sessionId,
                              this.options.symbol,
                              pattern.id,
                              pattern.version,
                              this.tickIndex,
                              executorId,
                          ].join(':');
                const signal: APDSignal = {
                    id: activationId,
                    activationId,
                    sessionId: this.options.sessionId,
                    market: this.options.symbol,
                    marketName: this.options.displayName,
                    patternId: pattern.id,
                    patternVersion: pattern.version,
                    target: currentTarget,
                    ...(currentTarget.targetId !== pattern.target.targetId
                        ? { qualificationTarget: { ...pattern.target } }
                        : {}),
                    trigger: tick.digit,
                    context: [...pattern.context],
                    confidence: pattern.confidence,
                    hitRate: pattern.hitRate,
                    sampleSize: pattern.sampleSize,
                    allowedRounds: pattern.allowedRounds,
                    tickIndex: this.tickIndex,
                    epoch: tick.epoch,
                    createdAt: Date.now(),
                };
                signals.push(signal);
                this.emit(
                    'APD_TRIGGER_HIT',
                    `${this.options.displayName} detected trigger ${tick.digit} for ${currentTarget.label}.`,
                    {
                        confidence: pattern.confidence,
                        sampleSize: pattern.sampleSize,
                    },
                    pattern,
                    activationId
                );
            });
            this.lastSignalTickByPattern.set(pattern.id, this.tickIndex);
        });
        return signals.sort((left, right) => right.confidence - left.confidence || right.sampleSize - left.sampleSize);
    }

    private emit(
        name: APDEvent['name'],
        message: string,
        details?: Record<string, unknown>,
        pattern?: APDPattern,
        activationId?: string
    ): void {
        this.options.onEvent?.({
            name,
            timestamp: Date.now(),
            sessionId: this.options.sessionId,
            market: this.options.symbol,
            targetId: pattern?.targetId,
            patternId: pattern?.id,
            patternVersion: pattern?.version,
            activationId,
            message,
            details,
        });
    }
}
