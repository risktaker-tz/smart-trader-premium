// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — HYBRID AUTOMATION EXECUTION LATENCY RECORDER
//
// Lightweight application-side timing for the execution pipeline
// (latency-optimization spec §5). Pure module state — no React renders,
// no journal writes, no broker I/O: recording is a handful of Date.now()
// assignments per trade, so it can never delay a purchase or a
// settlement.
//
// Stages (per executed trade):
//   signalToRequestMs        qualifying signal arrival → first purchase
//                            request leaves for Deriv
//   requestToAcceptedMs      purchase request → broker-accepted buy
//                            (proposal + buy round trips)
//   acceptedToSubscribedMs   accepted buy → settlement subscription
//                            registered (target: ~0 — same tick)
//   settledToLocalMs         Deriv's confirmed settlement callback
//                            invocation → local state fully processed
//                            (money management, journal, transition,
//                            rotation commit — all synchronous)
//   settledToNextRequestMs   processed settlement → the NEXT purchase
//                            request (null while no follow-up ran)
//
// The same `?lab_settlement_timing=1` virtual-account gate the standard
// Over/Under tool uses turns on a one-line console trace per trade, so
// both tools can be compared under identical conditions. Deriv's network
// and server latency is INSIDE requestToAcceptedMs / settledToLocalMs by
// nature; the application-controlled overhead is everything the
// recorder observes around it.
// ═══════════════════════════════════════════════════════════════════════

export type HybridLatencySample = {
    seq: number;
    symbol: string;
    contractType: string;
    /** Qualifying signal arrival → first purchase request. */
    signalToRequestMs: number | null;
    /** First purchase request → broker-accepted buy. */
    requestToAcceptedMs: number | null;
    /** Accepted buy → settlement subscription registered. */
    acceptedToSubscribedMs: number | null;
    /** Settlement callback invocation → local state fully processed. */
    settledToLocalMs: number | null;
    /** Processed settlement → the NEXT purchase request. */
    settledToNextRequestMs: number | null;
};

const LATENCY_BUFFER_LIMIT = 25;

const samples: HybridLatencySample[] = [];
let sampleSeq = 0;
/** When the most recent trade's local settlement processing finished —
 * the anchor for the settledToNextRequestMs of that trade's sample. */
let lastSettledProcessedAt: number | null = null;
/** The most recently BUFFERED sample — the follow-up purchase request
 * stamp lands on THIS trade's record (it answers "how long after MY
 * settlement did the next request leave?"). */
let lastPushedSample: HybridLatencySample | null = null;

export type HybridLatencyTrace = {
    readonly sample: HybridLatencySample;
    readonly consoleEnabled: boolean;
    readonly signalAt: number;
    requestAt: number | null;
    acceptedAt: number | null;
    subscribedAt: number | null;
};

/** Begin a trace for one executed trade. `signalAt` is the moment the
 * consumed signal arrived (the queued breakout tick), so the measured
 * signal→request window covers the coordinator's own decision overhead
 * only — never an artificial wait. */
export const startHybridLatencyTrace = (
    symbol: string,
    contractType: string,
    signalAt: number,
    consoleEnabled = false
): HybridLatencyTrace => {
    const sample: HybridLatencySample = {
        seq: ++sampleSeq,
        symbol,
        contractType,
        signalToRequestMs: null,
        requestToAcceptedMs: null,
        acceptedToSubscribedMs: null,
        settledToLocalMs: null,
        settledToNextRequestMs: null,
    };
    if (lastPushedSample && lastPushedSample.settledToNextRequestMs === null) {
        lastPushedSample.settledToNextRequestMs = Math.max(0, Date.now() - (lastSettledProcessedAt ?? Date.now()));
    }
    lastSettledProcessedAt = null;
    return { sample, consoleEnabled, signalAt, requestAt: null, acceptedAt: null, subscribedAt: null };
};

/** The first purchase request is leaving for Deriv. Idempotent: retry
 * attempts never overwrite the first request timestamp. */
export const markHybridPurchaseRequest = (trace: HybridLatencyTrace): void => {
    if (trace.requestAt !== null) return;
    trace.requestAt = Date.now();
    trace.sample.signalToRequestMs = Math.max(0, trace.requestAt - trace.signalAt);
};

/** The broker accepted the buy (proposal + buy completed). */
export const markHybridPurchaseAccepted = (trace: HybridLatencyTrace): void => {
    if (trace.acceptedAt !== null) return;
    trace.acceptedAt = Date.now();
    if (trace.requestAt !== null) trace.sample.requestToAcceptedMs = Math.max(0, trace.acceptedAt - trace.requestAt);
};

/** The settlement subscription is registered (same tick as acceptance in
 * the optimized pipeline). */
export const markHybridSettlementSubscribed = (trace: HybridLatencyTrace): void => {
    if (trace.subscribedAt !== null) return;
    trace.subscribedAt = Date.now();
    if (trace.acceptedAt !== null) {
        trace.sample.acceptedToSubscribedMs = Math.max(0, trace.subscribedAt - trace.acceptedAt);
    }
};

/** Local settlement processing (money management, journal, transition,
 * rotation commit) finished after Deriv's confirmed result arrived. The
 * sample is finalized and buffered here. */
export const markHybridSettlementProcessed = (trace: HybridLatencyTrace, settledNotificationAt: number): void => {
    if (trace.sample.settledToLocalMs !== null) return;
    const processedAt = Date.now();
    trace.sample.settledToLocalMs = Math.max(0, processedAt - settledNotificationAt);
    lastSettledProcessedAt = processedAt;
    samples.push(trace.sample);
    lastPushedSample = trace.sample;
    if (samples.length > LATENCY_BUFFER_LIMIT) samples.shift();
    if (trace.consoleEnabled) {
        console.info('[DigitLab entry timing]', {
            tool: 'hybrid_automation',
            symbol: trace.sample.symbol,
            contractType: trace.sample.contractType,
            signalToRequestMs: trace.sample.signalToRequestMs,
            requestToAcceptedMs: trace.sample.requestToAcceptedMs,
            acceptedToSubscribedMs: trace.sample.acceptedToSubscribedMs,
            settledToLocalMs: trace.sample.settledToLocalMs,
            settledToNextRequestMs: trace.sample.settledToNextRequestMs,
        });
    }
};

/** A copy of the recorded samples (tests + diagnostics only). */
export const getHybridLatencySamples = (): HybridLatencySample[] => samples.map(sample => ({ ...sample }));

/** Test/diagnostic reset. */
export const resetHybridLatencySamples = (): void => {
    samples.length = 0;
    sampleSeq = 0;
    lastSettledProcessedAt = null;
    lastPushedSample = null;
};
