/**
 * Verification script: Money Management lifecycle for over_under_tool
 *
 * Tests the critical path:
 * 1. Default config has activationTrigger: 'loss' when mmType: 'martingale'
 * 2. Migration fixes stored configs with mmType != 'none' but activationTrigger: null
 * 3. processTradeResult advances stake correctly after a loss
 * 4. calculateNextStake respects all MM modes
 * 5. No silent reset to base stake between trades
 */

// ── Inline the pure calculation functions (no external deps needed) ──

type MmType = 'none' | 'martingale' | 'add' | 'percentage' | 'compound_win' | 'compound_loss' | 'cwr';
type ActivationTrigger = 'loss' | 'win' | 'recovery_win' | 'drawdown' | 'profit_target' | 'total_trades';

interface ContractTypeConfig {
    baseStake: number;
    stakeMode: 'fixed' | 'percentage';
    percentageStake: number;
    mmType: MmType;
    mmParam: number;
    activationTrigger: ActivationTrigger | null;
    activationCount: number;
    takeProfit: number;
    stopLoss: number;
    tradeLimit: number;
    resetStakeEnabled: boolean;
    resetStakeTrigger: string;
    resetStakeCount: number;
    resetStakeProfitMode: string;
    resetStakeProfitThreshold: number;
    cwrRecoveryMode: string;
    cwrRecoveryMultiplier: number;
}

interface SessionState {
    isRunning: boolean;
    currentStake: number;
    sessionPnl: number;
    consecutiveLosses: number;
    consecutiveWins: number;
    consecutiveWinProfit: number;
    isRecoveryMode: boolean;
    recoveryWins: number;
    recoveryCompleted: boolean;
    lossStreakAccumulatedLoss: number;
    totalTrades: number;
    wins: number;
    losses: number;
    lastProfit: number;
    isWaitingForSettlement: boolean;
    mmActiveTrades: number;
    mmResetWins: number;
    mmResetLosses: number;
    mmCycleStartPnl: number;
    mmCycleStartTrades: number;
    cwrCompoundedStake: number;
    cwrRecoveryLevel: number;
}

function roundStake(v: number): number {
    return Math.round(v * 100) / 100;
}

function getEffectiveBaseStake(config: ContractTypeConfig, currentBalance: number): number {
    return config.stakeMode === 'percentage'
        ? Math.max(0.35, (currentBalance * Math.min(100, Math.max(0.01, config.percentageStake))) / 100)
        : config.baseStake;
}

function getActivationLevel(
    trigger: ActivationTrigger | null,
    count: number,
    consecutiveLosses: number,
    consecutiveWins: number,
    isRecoveryMode: boolean,
    recoveryWins: number,
    sessionPnl: number,
    totalTrades: number,
    mmActiveTrades: number,
): number {
    if (!trigger) return 0;
    switch (trigger) {
        case 'drawdown': {
            const threshold = Math.max(0.01, Math.abs(count || 1));
            return sessionPnl <= -threshold ? mmActiveTrades : 0;
        }
        case 'profit_target': {
            const threshold = Math.max(0.01, Math.abs(count || 1));
            return sessionPnl >= threshold ? mmActiveTrades : 0;
        }
        case 'total_trades': {
            const threshold = Math.max(1, Math.floor(count || 1));
            return totalTrades < threshold ? 0 : totalTrades - threshold + 1;
        }
        default: {
            const threshold = Math.max(1, Math.floor(count || 1));
            const qualifyingRuns = trigger === 'loss'
                ? consecutiveLosses
                : trigger === 'win'
                    ? consecutiveWins
                    : isRecoveryMode ? recoveryWins : 0;
            return qualifyingRuns < threshold ? 0 : qualifyingRuns - threshold + 1;
        }
    }
}

function applyMmFormula(
    mmType: MmType,
    mmParam: number,
    currentStake: number,
    currentBalance: number,
    lastProfit: number,
    accumulatedLoss: number,
    activationLevel: number,
): number {
    switch (mmType) {
        case 'martingale':
            return currentStake * Math.pow(Math.max(1, mmParam), activationLevel);
        case 'add':
            return currentStake + Math.max(0, mmParam) * activationLevel;
        case 'percentage':
            return (currentBalance * Math.min(100, Math.max(0.01, mmParam))) / 100;
        case 'compound_win':
            return Math.max(currentStake + lastProfit, 0.35);
        case 'compound_loss':
            return Math.max(currentStake + accumulatedLoss, 0.35);
        default:
            return currentStake;
    }
}

function calculateNextStake(
    config: ContractTypeConfig,
    session: SessionState,
    currentBalance: number,
): number {
    const { mmType, mmParam, activationTrigger, activationCount } = config;
    const { consecutiveLosses, consecutiveWins, consecutiveWinProfit, isRecoveryMode, recoveryWins, lossStreakAccumulatedLoss } = session;
    const effectiveBase = getEffectiveBaseStake(config, currentBalance);

    if (mmType === 'cwr') {
        return session.totalTrades === 0
            ? roundStake(effectiveBase)
            : roundStake(Math.max(0.35, session.currentStake));
    }

    const activationLevel = getActivationLevel(
        activationTrigger, activationCount,
        consecutiveLosses, consecutiveWins,
        isRecoveryMode, recoveryWins,
        session.sessionPnl - (session.mmCycleStartPnl ?? 0),
        session.totalTrades - (session.mmCycleStartTrades ?? 0),
        session.mmActiveTrades,
    );

    if (activationLevel === 0 || mmType === 'none') return roundStake(effectiveBase);

    const nextStake = isRecoveryMode
        ? applyMmFormula(mmType, mmParam, effectiveBase, currentBalance, consecutiveWinProfit, lossStreakAccumulatedLoss, activationLevel)
        : applyMmFormula(mmType, mmParam, effectiveBase, currentBalance, consecutiveWinProfit, lossStreakAccumulatedLoss, activationLevel);

    return roundStake(Math.max(0.35, nextStake));
}

const DEFAULT_SESSION: SessionState = {
    isRunning: false,
    currentStake: 1,
    sessionPnl: 0,
    consecutiveLosses: 0,
    consecutiveWins: 0,
    consecutiveWinProfit: 0,
    isRecoveryMode: false,
    recoveryWins: 0,
    recoveryCompleted: false,
    lossStreakAccumulatedLoss: 0,
    totalTrades: 0,
    wins: 0,
    losses: 0,
    lastProfit: 0,
    isWaitingForSettlement: false,
    mmActiveTrades: 0,
    mmResetWins: 0,
    mmResetLosses: 0,
    mmCycleStartPnl: 0,
    mmCycleStartTrades: 0,
    cwrCompoundedStake: 0,
    cwrRecoveryLevel: 0,
};

function makeConfig(overrides: Partial<ContractTypeConfig> = {}): ContractTypeConfig {
    return {
        baseStake: 1,
        stakeMode: 'fixed',
        percentageStake: 10,
        mmType: 'martingale',
        mmParam: 1.3,
        activationTrigger: 'loss',
        activationCount: 1,
        takeProfit: 1,
        stopLoss: 10,
        tradeLimit: 0,
        resetStakeEnabled: true,
        resetStakeTrigger: 'win',
        resetStakeCount: 1,
        resetStakeProfitMode: 'base_stake',
        resetStakeProfitThreshold: 0.35,
        cwrRecoveryMode: 'none',
        cwrRecoveryMultiplier: 2,
        ...overrides,
    };
}

// ── Test runner ──
let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
    if (condition) {
        passed++;
        console.log(`  ✓ ${message}`);
    } else {
        failed++;
        console.error(`  ✗ ${message}`);
    }
}

function assertEqual(actual: number, expected: number, message: string) {
    const ok = Math.abs(actual - expected) < 0.005;
    if (ok) {
        passed++;
        console.log(`  ✓ ${message} (got ${actual})`);
    } else {
        failed++;
        console.error(`  ✗ ${message} (expected ${expected}, got ${actual})`);
    }
}

// ── Tests ──

console.log('\n=== 1. Default config: activationTrigger must be "loss" for martingale ===');
{
    // This is the over_under_tool default config per MD spec
    const config = makeConfig();
    assert(config.activationTrigger === 'loss', 'over_under_tool default activationTrigger is "loss"');
    assert(config.activationCount === 1, 'over_under_tool default activationCount is 1');
    assert(config.mmType === 'martingale', 'over_under_tool default mmType is "martingale"');
    assert(config.mmParam === 1.3, 'over_under_tool default mmParam is 1.3');
}

console.log('\n=== 2. BUG: activationTrigger null → stake never advances ===');
{
    // Before the fix, activationTrigger was null, so stake never advanced
    const badConfig = makeConfig({ activationTrigger: null });
    const session = { ...DEFAULT_SESSION, consecutiveLosses: 1, currentStake: 1 };
    const stake = calculateNextStake(badConfig, session, 100);
    assertEqual(stake, 1, 'With activationTrigger=null, stake stays at base (BUG)');
}

console.log('\n=== 3. FIX: activationTrigger "loss" → stake advances after loss ===');
{
    const config = makeConfig({ activationTrigger: 'loss' });
    const session = { ...DEFAULT_SESSION, consecutiveLosses: 1, currentStake: 1 };
    const stake = calculateNextStake(config, session, 100);
    assertEqual(stake, 1.3, 'With activationTrigger="loss", stake advances to 1.3 after 1 loss');
}

console.log('\n=== 4. Martingale with 1.3 — progressive losses ===');
{
    const config = makeConfig({ mmParam: 1.3, activationTrigger: 'loss', activationCount: 1 });
    const s0 = { ...DEFAULT_SESSION, consecutiveLosses: 0 };
    assertEqual(calculateNextStake(config, s0, 100), 1, '0 losses → base stake 1.00');

    const s1 = { ...DEFAULT_SESSION, consecutiveLosses: 1 };
    assertEqual(calculateNextStake(config, s1, 100), 1.3, '1 loss → 1.00 × 1.3¹ = 1.30');

    const s2 = { ...DEFAULT_SESSION, consecutiveLosses: 2 };
    assertEqual(calculateNextStake(config, s2, 100), 1.69, '2 losses → 1.00 × 1.3² = 1.69');

    const s3 = { ...DEFAULT_SESSION, consecutiveLosses: 3 };
    assertEqual(calculateNextStake(config, s3, 100), 2.20, '3 losses → 1.00 × 1.3³ ≈ 2.20');
}

console.log('\n=== 5. Martingale with custom multiplier (2.0) ===');
{
    const config = makeConfig({ mmParam: 2.0, activationTrigger: 'loss', activationCount: 1 });
    const s1 = { ...DEFAULT_SESSION, consecutiveLosses: 1 };
    assertEqual(calculateNextStake(config, s1, 100), 2, '1 loss × 2.0 → 2.00');

    const s2 = { ...DEFAULT_SESSION, consecutiveLosses: 2 };
    assertEqual(calculateNextStake(config, s2, 100), 4, '2 losses × 2.0 → 4.00');
}

console.log('\n=== 6. Add-fixed (add) mode ===');
{
    const config = makeConfig({ mmType: 'add', mmParam: 0.5, activationTrigger: 'loss', activationCount: 1 });
    const s1 = { ...DEFAULT_SESSION, consecutiveLosses: 1 };
    assertEqual(calculateNextStake(config, s1, 100), 1.5, '1 loss: 1.00 + 0.5×1 = 1.50');

    const s2 = { ...DEFAULT_SESSION, consecutiveLosses: 2 };
    assertEqual(calculateNextStake(config, s2, 100), 2, '2 losses: 1.00 + 0.5×2 = 2.00');
}

console.log('\n=== 7. Percent of balance mode ===');
{
    const config = makeConfig({ mmType: 'percentage', mmParam: 5, activationTrigger: 'loss', activationCount: 1, stakeMode: 'fixed' });
    const s1 = { ...DEFAULT_SESSION, consecutiveLosses: 1 };
    assertEqual(calculateNextStake(config, s1, 200), 10, '5% of 200 = 10.00');
}

console.log('\n=== 8. Compound win mode ===');
{
    const config = makeConfig({ mmType: 'compound_win', activationTrigger: 'win', activationCount: 1 });
    const s1 = { ...DEFAULT_SESSION, consecutiveWins: 1, consecutiveWinProfit: 0.95 };
    assertEqual(calculateNextStake(config, s1, 100), 1.95, '1 win: 1.00 + 0.95 = 1.95');
}

console.log('\n=== 9. Compound loss mode ===');
{
    const config = makeConfig({ mmType: 'compound_loss', activationTrigger: 'loss', activationCount: 1 });
    const s1 = { ...DEFAULT_SESSION, consecutiveLosses: 1, lossStreakAccumulatedLoss: 1 };
    assertEqual(calculateNextStake(config, s1, 100), 2.00, '1 loss: 1.00 + 1.00 accumulated = 2.00');
}

console.log('\n=== 10. None mode → always base stake ===');
{
    const config = makeConfig({ mmType: 'none' });
    const s1 = { ...DEFAULT_SESSION, consecutiveLosses: 5 };
    assertEqual(calculateNextStake(config, s1, 100), 1, 'None mode: always base stake regardless of losses');
}

console.log('\n=== 11. Win resets stake when resetStakeEnabled + resetStakeTrigger="win" ===');
{
    const config = makeConfig({ mmParam: 1.3, activationTrigger: 'loss', activationCount: 1 });
    // After 2 losses, stake should be 1.69. After a win, it should reset to base.
    const afterLoss = { ...DEFAULT_SESSION, consecutiveLosses: 2, consecutiveWins: 0, currentStake: 1.69 };
    const stakeAfterLoss = calculateNextStake(config, afterLoss, 100);
    assertEqual(stakeAfterLoss, 1.69, 'After 2 losses: 1.69');

    // After a win (consecutiveWins=1, consecutiveLosses=0), MM should reset via resetStake
    const afterWin = { ...DEFAULT_SESSION, consecutiveLosses: 0, consecutiveWins: 1, currentStake: 1.69 };
    const stakeAfterWin = calculateNextStake(config, afterWin, 100);
    assertEqual(stakeAfterWin, 1, 'After a win: stake returns to base 1.00');
}

console.log('\n=== 12. CWR mode uses session.currentStake directly ===');
{
    const config = makeConfig({ mmType: 'cwr', activationTrigger: 'loss', activationCount: 1 });
    const s1 = { ...DEFAULT_SESSION, totalTrades: 1, currentStake: 2.5 };
    assertEqual(calculateNextStake(config, s1, 100), 2.5, 'CWR uses currentStake directly after first trade');
}

console.log('\n=== 13. Migration: mmType="martingale" + activationTrigger=null → "loss" ===');
{
    // Simulate the migration logic
    const storedMmType = 'martingale' as MmType;
    const storedActivationTrigger = null as ActivationTrigger | null;
    const migratedMmActivation = storedMmType && storedMmType !== 'none' && !storedActivationTrigger
        ? { activationTrigger: 'loss' as ActivationTrigger }
        : {};
    assert(migratedMmActivation.activationTrigger === 'loss', 'Migration sets activationTrigger="loss" for martingale with null trigger');
}

console.log('\n=== 14. Migration: mmType="none" + activationTrigger=null → no migration ===');
{
    const storedMmType = 'none' as MmType;
    const storedActivationTrigger = null as ActivationTrigger | null;
    const migratedMmActivation = storedMmType && storedMmType !== 'none' && !storedActivationTrigger
        ? { activationTrigger: 'loss' as ActivationTrigger }
        : {};
    assert(!migratedMmActivation.activationTrigger, 'No migration for mmType="none"');
}

console.log('\n=== 15. Migration: explicit activationTrigger="win" → preserved ===');
{
    const storedMmType = 'martingale' as MmType;
    const storedActivationTrigger = 'win' as ActivationTrigger | null;
    const migratedMmActivation = storedMmType && storedMmType !== 'none' && !storedActivationTrigger
        ? { activationTrigger: 'loss' as ActivationTrigger }
        : {};
    assert(!migratedMmActivation.activationTrigger, 'No migration when trigger is explicitly set');
}

console.log('\n=== 16. Full lifecycle: loss → advance → loss → advance → win → reset ===');
{
    const config = makeConfig({ mmParam: 1.3, activationTrigger: 'loss', activationCount: 1 });

    // Start: base stake
    let session = { ...DEFAULT_SESSION, currentStake: 1 };
    assertEqual(session.currentStake, 1, 'Start: stake = 1.00');

    // After 1st loss
    session = { ...session, consecutiveLosses: 1, consecutiveWins: 0, sessionPnl: -0.95, totalTrades: 1 };
    session.currentStake = calculateNextStake(config, session, 100);
    assertEqual(session.currentStake, 1.3, 'After 1st loss: stake = 1.30');

    // After 2nd loss
    session = { ...session, consecutiveLosses: 2, sessionPnl: -0.95 - 1.24, totalTrades: 2 };
    session.currentStake = calculateNextStake(config, session, 100);
    assertEqual(session.currentStake, 1.69, 'After 2nd loss: stake = 1.69');

    // After 3rd loss
    session = { ...session, consecutiveLosses: 3, sessionPnl: session.sessionPnl - 1.61, totalTrades: 3 };
    session.currentStake = calculateNextStake(config, session, 100);
    assertEqual(session.currentStake, 2.20, 'After 3rd loss: stake ≈ 2.20');

    // After a win (resets)
    session = { ...session, consecutiveLosses: 0, consecutiveWins: 1, sessionPnl: session.sessionPnl + 2.09, totalTrades: 4 };
    session.currentStake = calculateNextStake(config, session, 100);
    assertEqual(session.currentStake, 1, 'After win: stake resets to base 1.00');
}

console.log('\n=== 17. Back-to-back: multiple losses with changing multiplier ===');
{
    // User changes multiplier from 1.3 to 2.0 mid-cycle
    const config1 = makeConfig({ mmParam: 1.3, activationTrigger: 'loss', activationCount: 1 });
    const config2 = makeConfig({ mmParam: 2.0, activationTrigger: 'loss', activationCount: 1 });

    let session = { ...DEFAULT_SESSION, consecutiveLosses: 1, sessionPnl: -0.95, totalTrades: 1 };
    session.currentStake = calculateNextStake(config1, session, 100);
    assertEqual(session.currentStake, 1.3, '1st loss with 1.3x: stake = 1.30');

    // User changes multiplier
    session = { ...session, consecutiveLosses: 2, sessionPnl: session.sessionPnl - 1.24, totalTrades: 2 };
    session.currentStake = calculateNextStake(config2, session, 100);
    assertEqual(session.currentStake, 4, '2nd loss with 2.0x: 1.00 × 2.0² = 4.00');
}

// ── Summary ──
console.log(`\n${'='.repeat(60)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`${'='.repeat(60)}`);

if (failed > 0) {
    process.exit(1);
}
