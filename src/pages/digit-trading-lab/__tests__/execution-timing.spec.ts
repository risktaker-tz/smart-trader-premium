// Execution timing instrumentation + Medium=Normal/2 derivation (Phase 3).
import {
    NORMAL_POST_SETTLEMENT_DELAY_MS,
    getExecutionTimingReport,
    getMediumTickDelayMs,
    getObservedProcessingMs,
    getTickDelay,
    recordExecutionSample,
    resetExecutionTimingForTests,
} from '../digit-trading-engine';

describe('execution timing instrumentation', () => {
    beforeEach(() => {
        resetExecutionTimingForTests();
    });

    it('returns empty entries before any samples exist', () => {
        const report = getExecutionTimingReport();
        expect(report.settlement_processing_ms.count).toBe(0);
        expect(report.dispatch_overshoot_ms.count).toBe(0);
    });

    it('computes average, median, min, max and p95 with monotonic wall-clock samples', () => {
        [120, 80, 200, 90, 10, 300, 100, 140, 160, 110].forEach(ms =>
            recordExecutionSample('settlement_processing_ms', ms)
        );
        const report = getExecutionTimingReport().settlement_processing_ms;
        expect(report.count).toBe(10);
        expect(report.minMs).toBe(10);
        expect(report.maxMs).toBe(300);
        expect(report.medianMs).toBe(120); // sorted: 10,80,90,100,110,120,140,160,200,300
        expect(report.averageMs).toBe(131); // (1310)/10 rounded
        expect(report.p95Ms).toBe(300); // ceil(0.95*10)=10th → max
    });

    it('rejects invalid samples and keeps the ring buffer bounded', () => {
        recordExecutionSample('dispatch_overshoot_ms', -5);
        recordExecutionSample('dispatch_overshoot_ms', Number.NaN);
        expect(getExecutionTimingReport().dispatch_overshoot_ms.count).toBe(0);
        for (let index = 0; index < 250; index += 1) recordExecutionSample('dispatch_overshoot_ms', index);
        expect(getExecutionTimingReport().dispatch_overshoot_ms.count).toBe(200);
    });
});

describe('speed calibration — Normal baseline, Medium = Normal ÷ 2, Fast preserved', () => {
    beforeEach(() => {
        resetExecutionTimingForTests();
    });

    it('Normal keeps its calibrated 1,000 ms pause and Fast stays tick-driven', () => {
        expect(NORMAL_POST_SETTLEMENT_DELAY_MS).toBe(1000);
        expect(getTickDelay('normal')).toBe(1000);
        expect(getTickDelay('fast')).toBe(0);
    });

    it('Medium derives its delay so the TOTAL interval is half of Normal\u2019s (measured overhead included)', () => {
        // Simulate the observed application overhead: settlement handling
        // 200ms + dispatch overshoot 100ms → δ = 300ms.
        for (let index = 0; index < 20; index += 1) recordExecutionSample('settlement_processing_ms', 200);
        for (let index = 0; index < 20; index += 1) recordExecutionSample('dispatch_overshoot_ms', 100);
        expect(getObservedProcessingMs()).toBe(300);
        const mediumDelay = getMediumTickDelayMs();
        expect(mediumDelay).toBe(350); // (1000 − 300) / 2
        // Medium TOTAL interval = delay + observed overhead = Normal ÷ 2.
        expect(mediumDelay + getObservedProcessingMs()).toBe((getTickDelay('normal') + getObservedProcessingMs()) / 2);
        expect(getTickDelay('medium')).toBe(mediumDelay);
    });

    it('floors Medium at zero when the overhead exceeds the Normal pause (never negative)', () => {
        for (let index = 0; index < 10; index += 1) recordExecutionSample('settlement_processing_ms', 1000);
        for (let index = 0; index < 10; index += 1) recordExecutionSample('dispatch_overshoot_ms', 400);
        expect(getTickDelay('medium')).toBe(0);
    });

    it('falls back to half the Normal pause before any samples exist', () => {
        expect(getTickDelay('medium')).toBe(500);
    });
});
