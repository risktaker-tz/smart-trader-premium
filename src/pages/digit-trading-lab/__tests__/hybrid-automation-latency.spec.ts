// ═══════════════════════════════════════════════════════════════════════
// Hybrid Automation execution latency recorder — unit tests (latency
// spec §5). The recorder must never lose a stage, must tolerate retry
// attempts and repeated settlement callbacks, must cap its buffer, and
// must anchor each trade's settledToNextRequestMs on the PREVIOUS
// trade's record.
// ═══════════════════════════════════════════════════════════════════════

import {
    getHybridLatencySamples,
    markHybridPurchaseAccepted,
    markHybridPurchaseRequest,
    markHybridSettlementProcessed,
    markHybridSettlementSubscribed,
    resetHybridLatencySamples,
    startHybridLatencyTrace,
} from '../hybrid-automation-latency';

describe('Hybrid Automation latency recorder', () => {
    beforeEach(() => {
        resetHybridLatencySamples();
        jest.spyOn(Date, 'now');
    });

    afterEach(() => {
        (Date.now as jest.Mock).mockRestore();
    });

    const advance = (ms: number): void => {
        const current = (Date.now as jest.Mock).getMockImplementation() ?? (() => 0);
        (Date.now as jest.Mock).mockImplementation(() => current() + ms);
    };

    it('records every stage of one executed trade', () => {
        const clock = 1_000_000;
        (Date.now as jest.Mock).mockImplementation(() => clock);
        const trace = startHybridLatencyTrace('R_10', 'DIGITOVER', clock, false);
        advance(3);
        markHybridPurchaseRequest(trace);
        advance(120);
        markHybridPurchaseAccepted(trace);
        advance(1);
        markHybridSettlementSubscribed(trace);
        advance(2_050); // the contract's life passes; Deriv confirms the result
        markHybridSettlementProcessed(trace, Date.now()); // local processing is immediate
        const samples = getHybridLatencySamples();
        expect(samples).toHaveLength(1);
        expect(samples[0]).toMatchObject({
            symbol: 'R_10',
            contractType: 'DIGITOVER',
            signalToRequestMs: 3,
            requestToAcceptedMs: 120,
            acceptedToSubscribedMs: 1,
            settledToLocalMs: 0,
            settledToNextRequestMs: null,
        });
    });

    it('is idempotent against retries and duplicate settlement callbacks', () => {
        const clock = 2_000_000;
        (Date.now as jest.Mock).mockImplementation(() => clock);
        const trace = startHybridLatencyTrace('R_20', 'DIGITDIFF', clock, false);
        markHybridPurchaseRequest(trace);
        advance(50);
        markHybridPurchaseRequest(trace); // retry attempt must not overwrite
        markHybridPurchaseAccepted(trace);
        advance(5);
        markHybridPurchaseAccepted(trace);
        advance(1);
        markHybridSettlementSubscribed(trace);
        markHybridSettlementSubscribed(trace);
        advance(900);
        markHybridSettlementProcessed(trace, Date.now());
        markHybridSettlementProcessed(trace, Date.now()); // duplicate settle callback
        const samples = getHybridLatencySamples();
        expect(samples).toHaveLength(1); // ONE finalized trade, not duplicates
        expect(samples[0].signalToRequestMs).toBe(0); // stamped by the FIRST request
        expect(samples[0].requestToAcceptedMs).toBe(50);
        expect(samples[0].acceptedToSubscribedMs).toBe(6); // accepted at +50, subscribed at +56
        expect(samples[0].settledToLocalMs).toBe(0);
    });

    it('anchors settledToNextRequestMs on the PREVIOUS trade’s record', () => {
        const clock = 3_000_000;
        (Date.now as jest.Mock).mockImplementation(() => clock);
        const first = startHybridLatencyTrace('R_10', 'DIGITOVER', clock, false);
        markHybridPurchaseRequest(first);
        markHybridPurchaseAccepted(first);
        markHybridSettlementSubscribed(first);
        markHybridSettlementProcessed(first, clock);
        advance(140);
        const second = startHybridLatencyTrace('R_20', 'DIGITUNDER', clock + 140, false);
        markHybridPurchaseRequest(second);
        markHybridPurchaseAccepted(second);
        markHybridSettlementSubscribed(second);
        markHybridSettlementProcessed(second, clock + 141);
        const samples = getHybridLatencySamples();
        expect(samples).toHaveLength(2);
        // The FIRST trade's record answers "how long after MY settlement
        // did the NEXT request leave?" — 140 ms here.
        expect(samples[0].settledToNextRequestMs).toBe(140);
        expect(samples[1].settledToNextRequestMs).toBeNull(); // no third trade yet
    });

    it('caps the buffer at the 25 most recent trades', () => {
        const clock = 4_000_000;
        (Date.now as jest.Mock).mockImplementation(() => clock);
        for (let index = 0; index < 30; index += 1) {
            const trace = startHybridLatencyTrace(`R_${index}`, 'DIGITDIFF', clock, false);
            markHybridPurchaseRequest(trace);
            markHybridPurchaseAccepted(trace);
            markHybridSettlementSubscribed(trace);
            markHybridSettlementProcessed(trace, clock);
            advance(10);
        }
        const samples = getHybridLatencySamples();
        expect(samples).toHaveLength(25);
        expect(samples[0].symbol).toBe('R_5'); // oldest evicted
        expect(samples[24].symbol).toBe('R_29');
    });

    it('the console trace stays silent unless explicitly enabled', () => {
        const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => undefined);
        const clock = 5_000_000;
        (Date.now as jest.Mock).mockImplementation(() => clock);
        const silent = startHybridLatencyTrace('R_10', 'DIGITDIFF', clock, false);
        markHybridPurchaseRequest(silent);
        markHybridPurchaseAccepted(silent);
        markHybridSettlementSubscribed(silent);
        markHybridSettlementProcessed(silent, clock);
        expect(infoSpy).not.toHaveBeenCalled();
        const loud = startHybridLatencyTrace('R_10', 'DIGITOVER', clock, true);
        markHybridPurchaseRequest(loud);
        markHybridPurchaseAccepted(loud);
        markHybridSettlementSubscribed(loud);
        markHybridSettlementProcessed(loud, clock);
        expect(infoSpy).toHaveBeenCalledTimes(1);
        expect(infoSpy.mock.calls[0][0]).toBe('[DigitLab entry timing]');
        infoSpy.mockRestore();
    });
});
