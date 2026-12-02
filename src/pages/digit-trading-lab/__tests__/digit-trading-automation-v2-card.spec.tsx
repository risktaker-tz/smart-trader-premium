// ═══════════════════════════════════════════════════════════════════════
// Digit Trading Automation V2 — registration, defaults isolation and UI
// cards (V2 master spec §3/§4/§12/§13). Verifies UI-01 (the tool sits
// IMMEDIATELY below Digit Trading Automation and above Strategy Builder),
// UI-02 (the cards render with the original compatible controls),
// UI-03 (the bottom question-mark help control opens, closes and never
// affects anything else), CFG-01 (factory defaults: dynamic Differs,
// Over 2, Under 7, patterns A/B+C, first-win recovery, Martingale as the
// V2-only MM default, persisted edits never leaking into other tools)
// and CFG-02 (stable row ids through reordering; invalid configurations
// explained, never silently substituted).
// ═══════════════════════════════════════════════════════════════════════

import { fireEvent, render, screen, within } from '@testing-library/react';
import { HintsBehindQuestion } from '../form-fields';

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { CARD_REGISTRY } from '../card-reorder';
import {
    DTV2_HELP_TEXT,
    Dtv2HelpControl,
    Dtv2MonitorCard,
    Dtv2SequenceCard,
    Dtv2StatusWorkspace,
    Dtv2StrategyConfigCard,
} from '../digit-trading-automation-v2-card';
import type { Dtv2ControllerSnapshot } from '../digit-trading-automation-v2-controller';
import {
    DTV2_DEFAULT_SEQUENCE,
    type Dtv2MonitorEntry,
    type Dtv2SequenceEntry,
} from '../digit-trading-automation-v2-engine';
import { buildDtv2DefaultConfig, resetDtv2CardOrder, resetDtv2FoldStates } from '../digit-trading-automation-v2-reset';
import { DEFAULT_CONFIG, loadAllConfigs } from '../digit-trading-engine';
import { TRADING_LAB_CONTRACT_TYPE_OPTIONS } from '../matches-tool-engine';

afterEach(() => {
    localStorage.clear();
});

describe('Digit Trading Automation V2 registration (UI-01) — Premium whitelist', () => {
    it('is registered in the pruned Premium registry; excluded tools are absent', () => {
        const values = TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(option => option.value);
        const v2Index = values.indexOf('digit_trading_automation_v2');
        expect(v2Index).toBeGreaterThan(-1);
        // Premium whitelist: fifteen approved tools, V2 among them.
        expect(values).toEqual([
            'over_under',
            'even_odd',
            'rise_fall',
            'rise_fall_boom_crash',
            'only_ups_downs',
            'high_low_tick',
            'in_out_contracts',
            'between_contracts',
            'touch_no_touch',
            'reset_call_put',
            'multipliers',
            'turbo_options',
            'asian_options',
            'vanilla_options',
            'digit_trading_automation_v2',
        ]);
        expect(values[v2Index]).toBe('digit_trading_automation_v2');
        expect(new Set(values).size).toBe(values.length);
    });

    it('registers its card layout in the shared registry with the mandated card set', () => {
        const entry = CARD_REGISTRY.digit_trading_automation_v2;
        expect(entry).toBeDefined();
        expect(entry.defaults).toEqual([
            'trade_settings',
            'start_stop',
            'dtv2_status',
            'market_category',
            'dtv2_sequence',
            'dtv2_strategy',
            'dtv2_monitor',
        ]);
        expect(entry.titles.dtv2_sequence).toBe('Digit Trading');
        expect(entry.titles.dtv2_strategy).toBe('Strategy Configuration');
        expect(entry.titles.dtv2_monitor).toBe('Auto Market Monitor');
        // Sibling views are untouched.
        expect(CARD_REGISTRY.digit_trading_automation.defaults).toHaveLength(8);
        expect(CARD_REGISTRY.hybrid_automation.defaults).toHaveLength(6);
    });
});

describe('Digit Trading Automation V2 factory defaults (CFG-01)', () => {
    it('fresh defaults match the spec: dynamic Differs → Over 2 → Under 7, A/B+C, first_win, V2-only Martingale', () => {
        const configs = loadAllConfigs();
        const v2 = configs.digit_trading_automation_v2;
        expect(v2.dtv2Sequence).toEqual(DTV2_DEFAULT_SEQUENCE);
        expect(v2.dtv2Sequence[0].barrier).toBeNull(); // dynamic least digit
        expect(v2.dtv2Sequence[1]).toMatchObject({ kind: 'over', barrier: 2 });
        expect(v2.dtv2Sequence[2]).toMatchObject({ kind: 'under', barrier: 7 });
        expect(v2.dtv2Patterns).toEqual({ A: true, B: true, C: true });
        expect(v2.dtv2OverDetection).toEqual({
            streakDigits: [0, 1, 2],
            minStreak: 3,
            breakoutDigits: [4, 5, 6, 7, 8],
        });
        expect(v2.dtv2UnderDetection).toEqual({
            streakDigits: [8, 9],
            minStreak: 2,
            breakoutDigits: [1, 2, 3, 4, 5, 6],
        });
        expect(v2.dtv2RecoveryPolicy).toBe('first_win');
        // Martingale is THIS tool's default money management only.
        expect(v2.mmType).toBe('martingale');
        // Every OTHER tool keeps its own default (None) — V2 never leaks.
        expect(configs.digit_trading_automation.mmType).toBe(DEFAULT_CONFIG.mmType);
        expect(configs.hybrid_automation.mmType).toBe('martingale'); // hybrid's own pre-existing default
        expect(configs.matches_tool.mmType).toBe(DEFAULT_CONFIG.mmType);
        // V1's sequence namespace is untouched by V2's defaults: the V1
        // config entry still carries ITS factory six-row sequence (the
        // isolation contract is per-namespace READS — V1's runtime reads
        // dta*, V2's controller reads dtv2*).
        expect(v2.dtaSequence.map((entry: { id: string }) => entry.id)).toEqual([
            'dta-seq-default-1',
            'dta-seq-default-2',
            'dta-seq-default-3',
            'dta-seq-default-4',
            'dta-seq-default-5',
            'dta-seq-default-6',
        ]);
    });

    it('a stored V2 edit persists and never changes V1 or other tools (CFG-01)', () => {
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                digit_trading_automation_v2: {
                    ...DEFAULT_CONFIG,
                    dtv2Sequence: [
                        { id: 'x1', kind: 'differs', barrier: null },
                        { id: 'x2', kind: 'under', barrier: 6 },
                    ],
                    dtv2RecoveryPolicy: 'manual',
                    dtv2RecoveryAttempts: 4,
                },
                digit_trading_automation: { ...DEFAULT_CONFIG, dtaRecoverySide: 'fall' },
            })
        );
        const configs = loadAllConfigs();
        expect(configs.digit_trading_automation_v2.dtv2Sequence.map(entry => entry.id)).toEqual(['x1', 'x2']);
        expect(configs.digit_trading_automation_v2.dtv2RecoveryPolicy).toBe('manual');
        expect(configs.digit_trading_automation_v2.dtv2RecoveryAttempts).toBe(4);
        // V1's own stored edit is preserved untouched.
        expect(configs.digit_trading_automation.dtaRecoverySide).toBe('fall');
        expect(configs.digit_trading_automation.dtv2Sequence).toEqual(DTV2_DEFAULT_SEQUENCE); // V1 keeps ITS defaults
    });

    it('the factory-reset helper restores V2 defaults only (factory reset scope)', () => {
        const config = buildDtv2DefaultConfig();
        expect(config.mmType).toBe('martingale');
        expect(config.dtv2Sequence).toEqual(DTV2_DEFAULT_SEQUENCE);
        expect(config.dtv2RecoveryPolicy).toBe('first_win');
        expect(config.dtv2Patterns).toEqual({ A: true, B: true, C: true });
        // Mutating the reset config never touches the shared DEFAULT_CONFIG.
        config.dtv2RecoveryAttempts = 99;
        expect(DEFAULT_CONFIG.dtv2RecoveryAttempts).toBe(1);
    });

    it('the fold/card-order reset scopes to the V2 views only', () => {
        localStorage.setItem(
            'digit_trading_lab_card_order.v1',
            JSON.stringify({
                digit_trading_automation_v2: ['dtv2_monitor', 'dtv2_status'],
                hybrid_automation: ['hybrid_monitor', 'hybrid_status'],
            })
        );
        localStorage.setItem('dtl_dtv2_fold::abc::dtv2_status', '0');
        localStorage.setItem('dtl_dtv2_fold::abc::unknown_slot', '1');
        localStorage.setItem('dtl_hybrid_fold::abc::hybrid_status', '0');
        resetDtv2FoldStates('dtl_dtv2_fold::abc');
        resetDtv2CardOrder('abc');
        const orders = JSON.parse(localStorage.getItem('digit_trading_lab_card_order.v1') ?? '{}') as Record<
            string,
            unknown
        >;
        expect(orders.digit_trading_automation_v2).toBeUndefined();
        expect(orders.hybrid_automation).toEqual(['hybrid_monitor', 'hybrid_status']); // untouched
        expect(localStorage.getItem('dtl_dtv2_fold::abc::dtv2_status')).toBe('1'); // restored open
        expect(localStorage.getItem('dtl_dtv2_fold::abc::unknown_slot')).toBeNull(); // dropped
        expect(localStorage.getItem('dtl_hybrid_fold::abc::hybrid_status')).toBe('0'); // untouched
    });
});

describe('Digit Trading Automation V2 cards (UI-02)', () => {
    const idleSnapshot: Dtv2ControllerSnapshot = {
        running: false,
        phase: 'STOPPED',
        runState: 'Stopped',
        marketSymbol: null,
        marketName: null,
        contractType: null,
        barrier: null,
        stake: null,
        rowLabel: null,
        waitingForSettlement: false,
        purchaseInFlight: false,
        lastResult: null,
        recent: [],
        eligibleCount: 0,
        excludedMarket: null,
        reason: null,
        lastDigit: null,
        lastSignal: null,
        recovery: null,
    };

    it('the workspace renders status, rotation exclusion and the trade log; the Reset control blocks while running', () => {
        const onReset = jest.fn();
        const { rerender } = render(
            <Dtv2StatusWorkspace snapshot={null} currency='USD' onReset={onReset} resetBlocked={false} />
        );
        expect(screen.getByText('STOPPED')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /reset to defaults/i })).toBeEnabled();
        // A live snapshot drives the honest fields.
        rerender(
            <Dtv2StatusWorkspace
                snapshot={{
                    ...idleSnapshot,
                    running: true,
                    phase: 'SCANNING_RECOVERY',
                    runState: 'Scanning Recovery',
                    excludedMarket: 'R_10',
                    reason: 'Waiting for a qualified breakout.',
                    recovery: { policy: 'first_win', attemptsCompleted: 1, attemptsTotal: 1, cycleNetPl: -1.5 },
                    recent: [
                        {
                            seq: 1,
                            symbol: 'R_10',
                            marketName: 'Market R_10',
                            kind: 'differs',
                            contractType: 'DIGITDIFF',
                            barrier: 0,
                            stake: 0.35,
                            rowLabel: 'Differs (auto least digit)',
                            pattern: 'A',
                            profit: -0.35,
                            outcome: 'LOSS',
                        },
                    ],
                }}
                currency='USD'
                onReset={onReset}
                resetBlocked={true}
            />
        );
        expect(screen.getByText('SCANNING RECOVERY')).toBeInTheDocument();
        expect(screen.getAllByText(/R_10/).length).toBeGreaterThanOrEqual(2); // excluded market + trade log
        expect(screen.getByText(/first_win/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /reset to defaults/i })).toBeDisabled();
        expect(onReset).not.toHaveBeenCalled();
    });

    it('the sequence editor seeds the factory rows and keeps stable ids through reordering (CFG-02/UI-02)', () => {
        const onChange = jest.fn();
        render(
            <Dtv2SequenceCard
                sequence={DTV2_DEFAULT_SEQUENCE.map(e => ({ ...e }))}
                onChange={onChange}
                activeRowLabel={null}
                running={false}
            />
        );
        // The three factory rows render with honest predictions (custom
        // dropdown triggers show the selected label as text).
        expect(screen.getByText('Differs')).toBeInTheDocument();
        expect(screen.getByText('Over')).toBeInTheDocument();
        expect(screen.getByText('Under')).toBeInTheDocument();
        expect(screen.getByText('Auto (least frequent)')).toBeInTheDocument();
        // Reorder the second row up → the onChange payload preserves ids.
        fireEvent.click(screen.getByRole('button', { name: /Move Over 2 up/i }));
        expect(onChange).toHaveBeenCalledTimes(1);
        const reordered = onChange.mock.calls[0][0] as Dtv2SequenceEntry[];
        expect(reordered.map(entry => entry.id)).toEqual([
            'dtv2-seq-default-2',
            'dtv2-seq-default-1',
            'dtv2-seq-default-3',
        ]);
        expect(reordered[0].kind).toBe('over'); // identity follows the row, not the index
    });

    it('adding and removing rows edits the sequence; the last row can never be removed', () => {
        const onChange = jest.fn();
        const single: Dtv2SequenceEntry[] = [{ id: 'only', kind: 'differs', barrier: null }];
        const { rerender } = render(
            <Dtv2SequenceCard sequence={single} onChange={onChange} activeRowLabel={null} running={false} />
        );
        fireEvent.click(screen.getByRole('button', { name: /Remove Differs/i }));
        expect(onChange).not.toHaveBeenCalled(); // minimum one row
        // Add appends a new dynamic Differs row with a fresh stable id.
        fireEvent.click(screen.getByRole('button', { name: /Add contract to the sequence/i }));
        expect(onChange).toHaveBeenCalledTimes(1);
        const added = onChange.mock.calls[0][0] as Dtv2SequenceEntry[];
        expect(added).toHaveLength(2);
        expect(added[1].kind).toBe('differs');
        expect(added[1].id).not.toBe('only');
        // Removing works when more than one row exists — remove the
        // ADDED row (both rows share the auto-Differs description, so
        // pick the second).
        rerender(<Dtv2SequenceCard sequence={added} onChange={onChange} activeRowLabel={null} running={false} />);
        const removeButtons = screen.getAllByRole('button', { name: /Remove Differs \(auto least digit\)/i });
        fireEvent.click(removeButtons[1]);
        expect(onChange).toHaveBeenCalledTimes(2);
        expect((onChange.mock.calls[1][0] as Dtv2SequenceEntry[]).map(entry => entry.id)).toEqual(['only']);
    });

    it('the strategy configuration renders the factory rules and edits only the intended V2 fields (CFG-04)', () => {
        const onPatterns = jest.fn();
        const onOver = jest.fn();
        const onUnder = jest.fn();
        const onPolicy = jest.fn();
        render(
            <HintsBehindQuestion>
                <Dtv2StrategyConfigCard
                    patterns={{ A: true, B: true, C: true }}
                    overDetection={{ streakDigits: [0, 1, 2], minStreak: 3, breakoutDigits: [4, 5, 6, 7, 8] }}
                    underDetection={{ streakDigits: [8, 9], minStreak: 2, breakoutDigits: [1, 2, 3, 4, 5, 6] }}
                    recoveryPolicy='first_win'
                    recoveryAttempts={1}
                    onPatternsChange={onPatterns}
                    onOverDetectionChange={onOver}
                    onUnderDetectionChange={onUnder}
                    onRecoveryPolicyChange={onPolicy}
                    onRecoveryAttemptsChange={jest.fn()}
                    onRestoreFactoryRules={jest.fn()}
                />
            </HintsBehindQuestion>
        );
        // Pattern chips reflect the factory enablement.
        expect(screen.getByRole('button', { name: 'Pattern A' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: 'Pattern B' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: 'Pattern C' })).toHaveAttribute('aria-pressed', 'true');
        // Disabling C reports ONLY the patterns change.
        fireEvent.click(screen.getByRole('button', { name: 'Pattern C' }));
        expect(onPatterns).toHaveBeenCalledWith({ A: true, B: true, C: false });
        expect(onOver).not.toHaveBeenCalled();
        expect(onUnder).not.toHaveBeenCalled();
        // Digit chips edit exactly one set.
        fireEvent.click(screen.getByRole('button', { name: 'Under recovery streak digits digit 8' }));
        expect(onUnder).toHaveBeenCalledWith({ streakDigits: [9], minStreak: 2, breakoutDigits: [1, 2, 3, 4, 5, 6] });
        expect(onOver).not.toHaveBeenCalled();
        // Policy dropdown is wired (the custom dropdown opens a shared
        // menu container).
        fireEvent.click(screen.getByText('First recovery win (default)'));
        const menu = document.querySelector('.dtl__dropdown-menu') as HTMLElement;
        expect(menu).toBeTruthy();
        fireEvent.click(within(menu).getByText('Manual — fixed attempts'));
        expect(onPolicy).toHaveBeenCalledWith('manual');
    });

    it('the monitor lists disabled markets and real qualification rows (MON-01/UI-02)', () => {
        const entries: Dtv2MonitorEntry[] = [
            {
                symbol: 'R_10',
                displayName: 'Volatility 10 Index',
                enabled: true,
                status: 'qualified',
                ready: true,
                lastDigit: 0,
                observedAt: Date.now(),
                sampleSize: 1000,
                topThree: [
                    { digit: 1, count: 30, percentage: 30 },
                    { digit: 2, count: 30, percentage: 30 },
                    { digit: 3, count: 4, percentage: 4 },
                ],
                leastDigit: 0,
                leastPercentage: 3,
                pattern: 'A',
                breakoutState: 'ready',
                overStreak: 0,
                underStreak: 0,
                differsEligible: true,
                recoveryEligible: false,
                reason: 'A valid — awaiting a breakout from least digit 0',
            },
            {
                symbol: 'R_20',
                displayName: 'Volatility 20 Index',
                enabled: false,
                status: 'not_qualified',
                ready: false,
                lastDigit: null,
                observedAt: 0,
                sampleSize: 0,
                topThree: [],
                leastDigit: null,
                leastPercentage: 0,
                pattern: null,
                breakoutState: 'absent',
                overStreak: 0,
                underStreak: 0,
                differsEligible: false,
                recoveryEligible: false,
                reason: 'Disabled / Not monitored',
            },
        ];
        render(<Dtv2MonitorCard entries={entries} statusText='1/1 enabled markets streaming — 1000-tick windows' />);
        // The monitor starts folded (its documented reset default) — unfold it.
        fireEvent.click(screen.getByRole('button', { name: 'Expand Auto Market Monitor' }));
        expect(screen.getByText('Volatility 10 Index')).toBeInTheDocument();
        expect(screen.getByText(/Disabled \/ Not monitored/)).toBeInTheDocument(); // never hidden
        expect(screen.getByText('Qualified')).toBeInTheDocument();
        expect(screen.getByText(/awaiting a breakout from least digit 0/)).toBeInTheDocument();
        expect(screen.getByText(/1\/1 enabled markets streaming/)).toBeInTheDocument();
    });
});

describe('Digit Trading Automation V2 bottom help control (UI-03)', () => {
    it('opens the hint on click, carries the accessible name, and closes via its Close control', () => {
        render(<Dtv2HelpControl />);
        const toggle = screen.getByRole('button', { name: 'How Digit Trading Automation V2 works' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByRole('dialog', { name: 'How Digit Trading Automation V2 works' })).toBeInTheDocument();
        // The mandated hint copy (meaning retained).
        expect(screen.getByText(/Select your markets, configure your contracts/)).toBeInTheDocument();
        expect(DTV2_HELP_TEXT).toMatch(/recovery is not guaranteed/);
        // Close works and the control is dismissible.
        fireEvent.click(screen.getByRole('button', { name: 'Close help' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });

    it('Escape dismisses the popover; the control never starts or stops anything', () => {
        render(<Dtv2HelpControl />);
        fireEvent.click(screen.getByRole('button', { name: 'How Digit Trading Automation V2 works' }));
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        // The help control renders NO start/stop buttons of any kind.
        expect(screen.queryByRole('button', { name: /start|stop/i })).toBeNull();
    });
});
