import { evaluateQualifiedDigitEntry, nextQualifiedDigitCycleAction, createQualifiedDigitMonitor } from '../qualified-digit-entry';

const counts = [97, 97, 80, 96, 150, 120, 95, 85, 90, 90];
const observe = (digit, epoch, options = {}) => evaluateQualifiedDigitEntry({
    counts, size: 1000, requiredSize: 1000, threshold: 9.8, side: 'over', tick: { digit, epoch }, ...options,
});

it('uses the least frequent eligible touch and requires the next permitted digit', () => {
    const touch = observe(2, 1);
    expect(touch).toMatchObject({ entryDigit: 2, touched: true, signal: false });
    expect(observe(4, 2, { previous: touch }).signal).toBe(true);
    expect(observe(9, 2, { previous: touch }).signal).toBe(false);
    expect(observe(4, 1, { previous: touch }).signal).toBe(false);
});

it('invalidates an armed touch at the exact threshold and on incomplete samples', () => {
    const touch = observe(2, 1);
    const changed = [...counts];
    changed[0] = 98;
    expect(observe(4, 2, { previous: touch, counts: changed })).toBeNull();
    expect(observe(4, 2, { previous: touch, size: 999 })).toBeNull();
    expect(observe(4, 3).signal).toBe(false);
});

it('applies the mirror touch and breakout boundaries for Under', () => {
    const touch = observe(7, 1, { side: 'under' });
    expect(touch.entryDigit).toBe(7);
    expect(observe(0, 2, { side: 'under', previous: touch }).signal).toBe(false);
    expect(observe(5, 2, { side: 'under', previous: touch }).signal).toBe(true);
});


it('continues after the first win, rotates at the selected limit, and ends after one recovery', () => {
    const cycle = { phase: 'normal', normalTrades: 1, maxNormalTrades: 2 };
    expect(nextQualifiedDigitCycleAction({ ...cycle, result: 'win' })).toBe('continue');
    expect(nextQualifiedDigitCycleAction({ ...cycle, normalTrades: 2, result: 'win' })).toBe('rotate');
    expect(nextQualifiedDigitCycleAction({ ...cycle, result: 'loss' })).toBe('recovery');
    expect(nextQualifiedDigitCycleAction({ ...cycle, phase: 'recovery', result: 'win' })).toBe('rotate');
    expect(nextQualifiedDigitCycleAction({ ...cycle, phase: 'recovery', result: 'loss' })).toBe('rotate');
    expect(nextQualifiedDigitCycleAction({ ...cycle, result: 'error' })).toBe('wait');
});


it('keeps rolling market windows separate and rejects a signal after its stream is invalidated', () => {
    const monitor = createQualifiedDigitMonitor({ size: 5, threshold: 30 });
    monitor.seed('A', [5, 5, 5, 2, 3].map((digit, epoch) => ({ digit, epoch })));
    monitor.seed('B', [0, 0, 0, 0, 0].map((digit, epoch) => ({ digit, epoch })));
    expect(monitor.observe('A', { digit: 1, epoch: 5 })).toEqual([]);
    expect(monitor.observe('B', { digit: 4, epoch: 6 })).toEqual([]);
    const signal = monitor.observe('A', { digit: 4, epoch: 6 }).find(entry => entry.side === 'over');
    expect(signal).toEqual({ symbol: 'A', side: 'over', epoch: 6 });
    expect(monitor.isCurrent(signal)).toBe(true);
    monitor.invalidate('A');
    expect(monitor.isCurrent(signal)).toBe(false);
});

it('clears a failed breakout and rejects a touch tied to the previous lowest digit', () => {
    const touch = observe(2, 1);
    const failed = observe(9, 2, { previous: touch });
    expect(observe(4, 3, { previous: failed }).signal).toBe(false);

    const changed = [...counts];
    changed[1] = 79;
    const newLowest = observe(4, 2, { previous: touch, counts: changed });
    expect(newLowest).toMatchObject({ entryDigit: 1, touched: false, signal: false });
    const freshTouch = observe(1, 3, { previous: newLowest, counts: changed });
    expect(observe(4, 4, { previous: freshTouch, counts: changed }).signal).toBe(true);
});

it.each([
    ['over', 0, 2], ['over', 1, 2], ['over', 2, 2], ['over', 3, 2],
    ['under', 6, 7], ['under', 7, 7], ['under', 8, 7], ['under', 9, 7],
])('blocks %s when mandatory digit %i is exactly at the selected threshold', (side, digit, touchDigit) => {
    const distribution = [...counts];
    distribution[digit] = 98;
    distribution[4] -= 98 - counts[digit];
    expect(observe(touchDigit, 1, { side, counts: distribution })).toBeNull();
    expect(observe(touchDigit, 1, { side, counts: distribution, threshold: 9.9 })).not.toBeNull();
});
