// ═══════════════════════════════════════════════════════════════════════
// Signal Seeker enhancement — Prediction Barrier Settings card (spec §2)
// and per-user presentation persistence (spec §1).
// ═══════════════════════════════════════════════════════════════════════

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { CARD_ORDER_STORAGE_KEY, CARD_REGISTRY, useCardOrder } from '../card-reorder';
import CollapsibleCard from '../collapsible-card';
import { DEFAULT_CONFIG } from '../digit-trading-engine';
import SignalSeekerBarrierCard from '../signal-seeker-barrier-card';
import {
    SIGNAL_SEEKER_DEFAULT_BARRIERS,
    SIGNAL_SEEKER_SERIES_B_BARRIERS,
    SIGNAL_SEEKER_SERIES_B_SIDES,
    SIGNAL_SEEKER_STAGE_SIDES,
} from '../signal-seeker-strategy';

afterEach(() => {
    localStorage.clear();
});

// ─── Prediction Barrier Settings card ───────────────────────────────────

type TSide = 'over' | 'under';

/** Each stage row holds TWO dropdowns: the contract-type (Over/Under)
 * dropdown FIRST, then the digit dropdown. */
const sideTriggerOf = (row: Element) => row.querySelector('.dtl__ss-field-pair .dtl__mm-dropdown-trigger');
const digitTriggerOf = (row: Element) =>
    row.querySelector('.dtl__ss-field-pair .dtl__mm-dropdown-trigger:nth-of-type(2)') ??
    row.querySelectorAll('.dtl__ss-field-pair .dtl__mm-dropdown-trigger')[1];

const renderCard = (
    overrides: {
        sides?: Record<string, TSide>;
        barriers?: Record<string, number>;
        sidesB?: Record<string, TSide>;
        barriersB?: Record<string, number>;
        resetBlocked?: boolean;
    } = {}
) => {
    const onSideChange = jest.fn();
    const onChange = jest.fn();
    const onSideChangeB = jest.fn();
    const onChangeB = jest.fn();
    const onEnhancedChange = jest.fn();
    const onOffThresholdChange = jest.fn();
    const onReset = jest.fn();
    render(
        <SignalSeekerBarrierCard
            sides={{ ...SIGNAL_SEEKER_STAGE_SIDES, ...overrides.sides } as never}
            barriers={{ ...SIGNAL_SEEKER_DEFAULT_BARRIERS, ...overrides.barriers }}
            sidesB={{ ...SIGNAL_SEEKER_SERIES_B_SIDES, ...overrides.sidesB } as never}
            barriersB={{ ...SIGNAL_SEEKER_SERIES_B_BARRIERS, ...overrides.barriersB }}
            onSideChange={onSideChange}
            onChange={onChange}
            onSideChangeB={onSideChangeB}
            onChangeB={onChangeB}
            enhanced={{
                A: { side: DEFAULT_CONFIG.predictionSideEnhancedA, barrier: DEFAULT_CONFIG.predictionBarrierEnhancedA },
                B: { side: DEFAULT_CONFIG.predictionSideEnhancedB, barrier: DEFAULT_CONFIG.predictionBarrierEnhancedB },
            }}
            onEnhancedChange={onEnhancedChange}
            offThresholds={{
                A: { standard: 10.0, enhanced: 9.8, cap: 10.0 },
                B: { standard: 10.0, enhanced: 9.8, cap: 10.0 },
            }}
            onOffThresholdChange={onOffThresholdChange}
            onReset={onReset}
            resetBlocked={overrides.resetBlocked ?? false}
            foldPersistenceKey='dtl_ss_fold::TEST::prediction_barriers'
        />
    );
    // Ship collapsed — unfold before querying the rows.
    fireEvent.click(screen.getByRole('button', { name: /expand prediction barrier settings/i }));
    return {
        onSideChange,
        onChange,
        onSideChangeB,
        onChangeB,
        onEnhancedChange,
        onOffThresholdChange,
        onReset,
    };
};

const openDropdown = (trigger: Element | null): void => {
    fireEvent.click(trigger as HTMLElement);
};

const pickOption = (label: string): void => {
    const item = Array.from(document.querySelectorAll('.dtl__dropdown-item')).find(
        option => option.textContent === label
    );
    fireEvent.click(item as HTMLElement);
};

describe('Prediction Barrier Settings card', () => {
    it('UI-01: ships collapsed when the user has no saved fold preference', () => {
        render(
            <SignalSeekerBarrierCard
                sides={{ ...SIGNAL_SEEKER_STAGE_SIDES }}
                barriers={{ ...SIGNAL_SEEKER_DEFAULT_BARRIERS }}
                sidesB={{ ...SIGNAL_SEEKER_SERIES_B_SIDES }}
                barriersB={{ ...SIGNAL_SEEKER_SERIES_B_BARRIERS }}
                onSideChange={() => undefined}
                onChange={() => undefined}
                onSideChangeB={() => undefined}
                onChangeB={() => undefined}
                enhanced={{
                    A: { side: 'over', barrier: 2 },
                    B: { side: 'under', barrier: 7 },
                }}
                onEnhancedChange={() => undefined}
                offThresholds={{
                    A: { standard: 10.0, enhanced: 9.8, cap: 10.0 },
                    B: { standard: 10.0, enhanced: 9.8, cap: 10.0 },
                }}
                onOffThresholdChange={() => undefined}
                onReset={() => undefined}
                resetBlocked={false}
                foldPersistenceKey='dtl_ss_fold::TEST::prediction_barriers'
            />
        );
        expect(screen.getByRole('button', { name: /expand prediction barrier settings/i })).toHaveAttribute(
            'aria-expanded',
            'false'
        );
    });

    it('DS-01 (§2/§14.2): ONE card, TWO series sections — Series A defaults Over 1/Under 6/Over 2/Under 6, Series B defaults Under 8/Over 3/Under 7/Over 3', () => {
        const { container } = render(
            <SignalSeekerBarrierCard
                sides={{ ...SIGNAL_SEEKER_STAGE_SIDES }}
                barriers={{ ...SIGNAL_SEEKER_DEFAULT_BARRIERS }}
                sidesB={{ ...SIGNAL_SEEKER_SERIES_B_SIDES }}
                barriersB={{ ...SIGNAL_SEEKER_SERIES_B_BARRIERS }}
                onSideChange={() => undefined}
                onChange={() => undefined}
                onSideChangeB={() => undefined}
                onChangeB={() => undefined}
                enhanced={{
                    A: { side: 'over', barrier: 2 },
                    B: { side: 'under', barrier: 7 },
                }}
                onEnhancedChange={() => undefined}
                offThresholds={{
                    A: { standard: 10.0, enhanced: 9.8, cap: 10.0 },
                    B: { standard: 10.0, enhanced: 9.8, cap: 10.0 },
                }}
                onOffThresholdChange={() => undefined}
                onReset={() => undefined}
                resetBlocked={false}
                foldPersistenceKey='dtl_ss_fold::TEST::prediction_barriers'
            />
        );
        fireEvent.click(screen.getByRole('button', { name: /expand prediction barrier settings/i }));
        const sections = Array.from(container.querySelectorAll('.dtl__ss-series-section'));
        expect(sections).toHaveLength(2);
        expect(sections[0].textContent).toContain('Series A — Over-side');
        expect(sections[1].textContent).toContain('Series B — Under-side');
        const rowsOf = (section: Element) =>
            Array.from(section.querySelectorAll('.dtl__ss-field')).filter(row =>
                row.querySelector('.dtl__ss-field-pair')
            );
        const sidesOf = (rows: Element[]) => rows.map(row => sideTriggerOf(row)?.textContent?.trim());
        const digitsOf = (rows: Element[]) => rows.map(row => digitTriggerOf(row)?.textContent?.trim());
        // Each series: its four stages PLUS the Filter-OFF-only enhanced
        // Stage 1 candidate (§2.2 — defaults Over 2 / Under 7).
        expect(sidesOf(rowsOf(sections[0]))).toEqual(['Over', 'Under', 'Over', 'Under', 'Over']);
        expect(digitsOf(rowsOf(sections[0]))).toEqual(['1', '6', '2', '6', '2']);
        expect(sidesOf(rowsOf(sections[1]))).toEqual(['Under', 'Over', 'Under', 'Over', 'Under']);
        expect(digitsOf(rowsOf(sections[1]))).toEqual(['8', '3', '7', '3', '7']);
        expect(sections[0].textContent).toContain('Stage 1 enhanced');
        expect(sections[1].textContent).toContain('Stage 1 enhanced');
    });

    it('DS-02 (§2/§14.3): a SERIES B stage commits only itself through the B handlers — independent of Series A', () => {
        const { onSideChange, onChange, onSideChangeB, onChangeB } = renderCard();
        const rows = document.querySelectorAll('.dtl__ss-field');
        // Series B's stage rows are 5–8 now (row 4 = A's enhanced slot);
        // edit its Stage 1 side and Stage 2 digit.
        openDropdown(sideTriggerOf(rows[5]));
        pickOption('Over');
        expect(onSideChangeB).toHaveBeenCalledTimes(1);
        expect(onSideChangeB).toHaveBeenCalledWith('stage_1_initial_over', 'over');
        expect(onSideChange).not.toHaveBeenCalled();

        openDropdown(digitTriggerOf(rows[6]));
        pickOption('4');
        expect(onChangeB).toHaveBeenCalledTimes(1);
        expect(onChangeB).toHaveBeenCalledWith('stage_2_first_under', 4);
        expect(onChange).not.toHaveBeenCalled();
    });

    it('DS-03 (§2.2/§8.2): the enhanced candidate and the tier thresholds commit INDEPENDENTLY through their own handlers', () => {
        const { onEnhancedChange, onOffThresholdChange, onSideChange } = renderCard();
        const rows = document.querySelectorAll('.dtl__ss-field');
        // Series A's enhanced slot (row 4): flip its side — only the
        // enhanced handler fires, never the standard stage handlers.
        openDropdown(sideTriggerOf(rows[4]));
        pickOption('Under');
        expect(onEnhancedChange).toHaveBeenCalledTimes(1);
        expect(onEnhancedChange).toHaveBeenCalledWith('A', 'side', 'under');
        expect(onSideChange).not.toHaveBeenCalled();

        // The tier-threshold grid: Series A's standard-avg input commits
        // only the A standard value.
        const offGridA = document.querySelectorAll('.dtl__ss-thresholds')[0];
        const offStd = offGridA.querySelector('input[type="number"]') as HTMLInputElement;
        fireEvent.change(offStd, { target: { value: '9.5' } });
        expect(onOffThresholdChange).toHaveBeenCalledWith('A', 'standard', 9.5);
        expect(onSideChange).not.toHaveBeenCalled();
        // The enhanced handler fired exactly once — from the side flip above.
        expect(onEnhancedChange).toHaveBeenCalledTimes(1);
    });

    it('BR-01: shows exactly four stage rows per series in execution order', () => {
        const { container } = render(
            <SignalSeekerBarrierCard
                sides={{ ...SIGNAL_SEEKER_STAGE_SIDES }}
                barriers={{ ...SIGNAL_SEEKER_DEFAULT_BARRIERS }}
                sidesB={{ ...SIGNAL_SEEKER_SERIES_B_SIDES }}
                barriersB={{ ...SIGNAL_SEEKER_SERIES_B_BARRIERS }}
                onSideChange={() => undefined}
                onChange={() => undefined}
                onSideChangeB={() => undefined}
                onChangeB={() => undefined}
                enhanced={{
                    A: { side: 'over', barrier: 2 },
                    B: { side: 'under', barrier: 7 },
                }}
                onEnhancedChange={() => undefined}
                offThresholds={{
                    A: { standard: 10.0, enhanced: 9.8, cap: 10.0 },
                    B: { standard: 10.0, enhanced: 9.8, cap: 10.0 },
                }}
                onOffThresholdChange={() => undefined}
                onReset={() => undefined}
                resetBlocked={false}
                foldPersistenceKey='dtl_ss_fold::TEST::prediction_barriers'
            />
        );
        fireEvent.click(screen.getByRole('button', { name: /expand prediction barrier settings/i }));
        const stageRows = Array.from(container.querySelectorAll('.dtl__ss-field')).filter(row =>
            row.querySelector('.dtl__ss-field-pair')
        );
        expect(stageRows).toHaveLength(10); // 4 stages + 1 enhanced per series
        const labels = stageRows.map(row => row.querySelector('.dtl__mm-labelrow')?.textContent ?? '');
        expect(labels[0]).toContain('Stage 1');
        expect(labels[3]).toContain('Stage 4');
        expect(labels[4]).toContain('Stage 1 enhanced');
        expect(labels[5]).toContain('Stage 1');
        expect(labels[8]).toContain('Stage 4');
        expect(labels[9]).toContain('Stage 1 enhanced');
    });

    it('the contract-type dropdown offers EXACTLY Over and Under', () => {
        renderCard();
        const rows = document.querySelectorAll('.dtl__ss-field');
        openDropdown(sideTriggerOf(rows[0]));
        const options = Array.from(document.querySelectorAll('.dtl__dropdown-item')).map(
            option => option.textContent ?? ''
        );
        expect(options).toEqual(['Over', 'Under']);
    });

    it('SIDE-01: selecting Under on stage 1 commits ONLY stage 1', () => {
        const { onSideChange, onChange } = renderCard();
        const rows = document.querySelectorAll('.dtl__ss-field');
        openDropdown(sideTriggerOf(rows[0]));
        pickOption('Under');
        expect(onSideChange).toHaveBeenCalledTimes(1);
        expect(onSideChange).toHaveBeenCalledWith('stage_1_initial_over', 'under');
        expect(onChange).not.toHaveBeenCalled(); // digit untouched by a valid side switch
    });

    it('SIDE-02: each stage side is independent — stage 3 side change never touches stages 1/2/4', () => {
        const { onSideChange } = renderCard();
        const rows = document.querySelectorAll('.dtl__ss-field');
        openDropdown(sideTriggerOf(rows[2]));
        pickOption('Under');
        expect(onSideChange).toHaveBeenCalledTimes(1);
        expect(onSideChange).toHaveBeenCalledWith('stage_3_recovery_over', 'under');
    });

    it('BR-02: editing stage 2 commits ONLY stage 2 (stage 4 stays independent despite the shared default 6)', () => {
        const { onChange } = renderCard();
        const rows = document.querySelectorAll('.dtl__ss-field');
        openDropdown(digitTriggerOf(rows[1]));
        pickOption('5');
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith('stage_2_first_under', 5);
    });

    it('BR-03: editing stage 1 commits ONLY stage 1 (stage 3 stays independent despite both being Over)', () => {
        const { onChange } = renderCard();
        const rows = document.querySelectorAll('.dtl__ss-field');
        openDropdown(digitTriggerOf(rows[0]));
        pickOption('3');
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith('stage_1_initial_over', 3);
    });

    it('BR-05: a digit dropdown only ever offers its CURRENT side’s valid range — Over 0–8, Under 1–9', () => {
        renderCard();
        const rows = document.querySelectorAll('.dtl__ss-field');

        const readDigitOptions = (rowIndex: number): string[] => {
            openDropdown(digitTriggerOf(rows[rowIndex]));
            const values = Array.from(document.querySelectorAll('.dtl__dropdown-item')).map(
                option => option.textContent ?? ''
            );
            openDropdown(digitTriggerOf(rows[rowIndex])); // close
            return values;
        };

        expect(readDigitOptions(0)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8']); // Over
        expect(readDigitOptions(1)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']); // Under
        expect(readDigitOptions(2)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8']); // Over
        expect(readDigitOptions(3)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']); // Under
    });

    it('BR-05: a digit dropdown follows the stage’s USER-SELECTED side (stage 2 set to Over offers 0–8)', () => {
        renderCard({ sides: { stage_2_first_under: 'over' } });
        const rows = document.querySelectorAll('.dtl__ss-field');
        expect(sideTriggerOf(rows[1])?.textContent?.trim()).toBe('Over');
        openDropdown(digitTriggerOf(rows[1]));
        const values = Array.from(document.querySelectorAll('.dtl__dropdown-item')).map(
            option => option.textContent ?? ''
        );
        expect(values).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8']);
    });

    it('shows a concise default indicator once a stage differs from its default', () => {
        renderCard({ barriers: { stage_1_initial_over: 3 } });
        const rows = document.querySelectorAll('.dtl__ss-field');
        expect(rows[0].querySelector('.dtl__mm-labelrow')?.textContent).toContain('(default 1)');
        expect(rows[1].querySelector('.dtl__mm-labelrow')?.textContent).not.toContain('(default');
    });

    it('MF-REMOVED (matrix #1): the Market Qualification Filter UI no longer exists anywhere in the card', () => {
        const { onChange, onSideChange, onChangeB, onSideChangeB, onEnhancedChange, onOffThresholdChange, onReset } =
            renderCard();
        // The toggle and the Filter-ON per-digit threshold grid are gone.
        expect(screen.queryByText('Market Qualification Filter')).not.toBeInTheDocument();
        expect(screen.queryByText('Filter-ON per-digit maxima')).not.toBeInTheDocument();
        // No checkbox toggle remains inside the card.
        expect(document.querySelector('.dtl__strategy-auto-toggle input[type="checkbox"]')).toBeNull();
        // The surviving controls keep working untouched.
        const rows = document.querySelectorAll('.dtl__ss-field');
        openDropdown(sideTriggerOf(rows[0]));
        pickOption('Under');
        expect(onSideChange).toHaveBeenCalledTimes(1);
        expect(onChange).not.toHaveBeenCalled();
        expect(onChangeB).not.toHaveBeenCalled();
        expect(onSideChangeB).not.toHaveBeenCalled();
        expect(onEnhancedChange).not.toHaveBeenCalled();
        expect(onOffThresholdChange).not.toHaveBeenCalled();
        expect(onReset).not.toHaveBeenCalled();
    });

    it('RESET-UI: confirm flow — Reset (confirmed) calls onReset once; Cancel changes nothing', () => {
        const { onReset } = renderCard();
        fireEvent.click(screen.getByRole('button', { name: 'Reset to Defaults' }));
        expect(screen.getByText('Restore Signal Seeker Auto settings to defaults?')).toBeInTheDocument();
        expect(onReset).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onReset).not.toHaveBeenCalled();
        expect(screen.queryByText('Restore Signal Seeker Auto settings to defaults?')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Reset to Defaults' }));
        fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
        expect(onReset).toHaveBeenCalledTimes(1);
    });

    it('RESET-UI: while the bot runs, the confirm offers no reset — only "Stop Signal Seeker Auto to reset."', () => {
        const { onReset } = renderCard({ resetBlocked: true });
        fireEvent.click(screen.getByRole('button', { name: 'Reset to Defaults' }));
        expect(screen.getByText('Stop Signal Seeker Auto to reset.')).toBeInTheDocument();
        expect(screen.queryByText('Restore Signal Seeker Auto settings to defaults?')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument();
        expect(onReset).not.toHaveBeenCalled();
    });
});

// ─── Per-user presentation persistence (spec §1) ────────────────────────

describe('fold persistence (CollapsibleCard legacy migration + per-user keys)', () => {
    const PRIMARY = 'dtl_ss_fold::VR123::signal_config';
    const LEGACY = 'digit_trading_lab_signal_seeker_config_open';

    it('UI-01: no stored preference → defaultOpen=false wins (fresh users see collapsed cards)', () => {
        render(
            <CollapsibleCard title='C' defaultOpen={false} persistenceKey={PRIMARY}>
                No body
            </CollapsibleCard>
        );
        expect(screen.getByRole('button', { name: /expand c/i })).toHaveAttribute('aria-expanded', 'false');
    });

    it('UI-06/UI-08: a legacy global fold choice migrates per user (existing preference wins)', () => {
        localStorage.setItem(LEGACY, '1');
        render(
            <CollapsibleCard title='C' defaultOpen={false} persistenceKey={PRIMARY} legacyKeys={[LEGACY]}>
                No body
            </CollapsibleCard>
        );
        expect(screen.getByRole('button', { name: /collapse c/i })).toHaveAttribute('aria-expanded', 'true');
        // Toggling writes ONLY the new per-user key.
        fireEvent.click(screen.getByRole('button', { name: /collapse c/i }));
        expect(localStorage.getItem(PRIMARY)).toBe('0');
        expect(localStorage.getItem(LEGACY)).toBe('1'); // untouched
    });

    it('UI-03/UI-04: the user choice persists across re-mounts and wins over defaults', () => {
        localStorage.setItem(PRIMARY, '1');
        const { unmount } = render(
            <CollapsibleCard title='C' defaultOpen={false} persistenceKey={PRIMARY}>
                No body
            </CollapsibleCard>
        );
        expect(screen.getByRole('button', { name: /collapse c/i })).toHaveAttribute('aria-expanded', 'true');
        unmount();
        // User collapses and comes back — the collapsed choice persists.
        localStorage.setItem(PRIMARY, '0');
        render(
            <CollapsibleCard title='C' defaultOpen persistenceKey={PRIMARY}>
                No body
            </CollapsibleCard>
        );
        expect(screen.getByRole('button', { name: /expand c/i })).toHaveAttribute('aria-expanded', 'false');
    });
});

describe('per-user card order (useCardOrder fallback migration)', () => {
    const defaults = CARD_REGISTRY.signal_seeker.defaults;
    const LEGACY_GLOBAL = 'signal_seeker';

    const seedOrders = (orders: Record<string, string[]>) =>
        localStorage.setItem(CARD_ORDER_STORAGE_KEY, JSON.stringify(orders));

    it('UI-08: a per-user view with no saved order adopts a legacy global order (read-only) with the new card appended', () => {
        seedOrders({ [LEGACY_GLOBAL]: ['start_stop', 'trade_settings', 'signal_config', 'auto_market_monitor'] });
        const { result } = renderHook(() =>
            useCardOrder('signal_seeker::VR123', defaults, { fallbackViews: ['signal_seeker'] })
        );
        // Legacy custom order preserved; the NEW card appended exactly once.
        expect(result.current.order.slice(0, 4)).toEqual([
            'start_stop',
            'trade_settings',
            'signal_config',
            'auto_market_monitor',
        ]);
        expect(result.current.order.at(-1)).toBe('prediction_barrier_settings');
        // Read-only: nothing was written back to storage yet.
        const stored = JSON.parse(localStorage.getItem(CARD_ORDER_STORAGE_KEY) ?? '{}');
        expect(stored['signal_seeker::VR123']).toBeUndefined();
    });

    it('UI-05/UI-08: a reorder persists under the per-user view only — the legacy entry stays untouched', () => {
        seedOrders({ [LEGACY_GLOBAL]: ['trade_settings', 'start_stop', 'signal_config', 'auto_market_monitor'] });
        const { result } = renderHook(() =>
            useCardOrder('signal_seeker::VR123', defaults, { fallbackViews: ['signal_seeker'] })
        );
        act(() => {
            result.current.moveCard('start_stop', 'trade_settings', 'before');
        });
        const stored = JSON.parse(localStorage.getItem(CARD_ORDER_STORAGE_KEY) ?? '{}');
        expect(stored['signal_seeker::VR123']?.slice(0, 2)).toEqual(['start_stop', 'trade_settings']);
        expect(stored[LEGACY_GLOBAL]).toEqual(['trade_settings', 'start_stop', 'signal_config', 'auto_market_monitor']);
    });

    it('UI-05: without a fallback the view keeps its own saved order (other tools unaffected)', () => {
        seedOrders({ over_under: ['analysis', 'trading'] });
        const { result } = renderHook(() => useCardOrder('over_under', CARD_REGISTRY.over_under.defaults));
        expect(result.current.order.slice(0, 2)).toEqual(['analysis', 'trading']);
    });
});
