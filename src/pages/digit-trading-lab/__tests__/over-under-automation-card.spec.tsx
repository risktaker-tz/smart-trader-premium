// ═══════════════════════════════════════════════════════════════════════
// Over & Under Automation workspace — reference-parity, selector
// independence, per-panel sampling and intra-histogram comparison tests
// (final refinement master prompt §1–§5 + the intra-histogram addendum):
//   • Live Digit Distribution renders the ORIGINAL digit-cycle wheel
//     (ten circular indicators 0–9 with live percentages), omits ONLY
//     the two auxiliary insight boxes, and splits into TWO
//     market-specific sections in Both mode.
//   • Single-side Over default: Major analyses Over 6 data while the
//     trade prediction is Over 3; Confirmation defaults to
//     Predicting Over 3 | Analyzing Over 3 data.
//   • Every panel exposes INDEPENDENT Display prediction + Displayed
//     data selectors with the FULL 18-option catalog (Over 0–8,
//     Under 9–1) plus a per-panel DEFAULT/CUSTOM sampling window;
//     changing a visual selector never changes the trade prediction,
//     the analysis series, or any signal input.
//   • The Major panels keep the AUTHORITATIVE Trade prediction and
//     Analysis data (signal) controls — preserved explicit bindings.
//   • Signal rows name the exact intra-panel pairing (Over Major's own
//     Over-vs-Under series; Under Major mirrored) and market.
//   • Truthful sample labels: "Default ticks sampled" in Default mode —
//     never a literal default count; honest warm-up in Custom mode.
// ═══════════════════════════════════════════════════════════════════════

jest.mock('@/components/shared_ui/icon/icon', () => ({
    __esModule: true,
    default: ({ className }: { className?: string }) => <span data-testid='mock-icon' className={className} />,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { ContractTypeConfig, DEFAULT_CONFIG } from '../digit-trading-engine';
import {
    type OuaActiveSelection,
    type OuaActiveSelections,
    type OuaAutomationRuntime,
    OverUnderAutomationWorkspace,
} from '../over-under-automation-card';
import { buildOuaScannerResult, createOuaDistributionFromCounts } from '../over-under-automation-engine';

// Integer counts on a 1,000-tick sample — exact percentages.
// digits 0–4 = 97, 96, 97, 97, 95 · digit 5 = 134 · digits 6–9 = 96, 97, 95, 96
const OVER_ELIGIBLE_COUNTS = [97, 96, 97, 97, 95, 134, 96, 97, 95, 96];

const countsToDigits = (counts: number[]): number[] => {
    const digits: number[] = [];
    counts.forEach((count, digit) => {
        for (let index = 0; index < count; index += 1) digits.push(digit);
    });
    return digits;
};

const makeConfig = (overrides: Partial<ContractTypeConfig> = {}): ContractTypeConfig => ({
    ...DEFAULT_CONFIG,
    prediction: 'over',
    ...overrides,
});

const selectionOf = (
    symbol: string,
    displayName: string,
    counts: number[] = OVER_ELIGIBLE_COUNTS
): OuaActiveSelection => {
    const digits = countsToDigits(counts);
    return {
        symbol,
        displayName,
        snapshot: createOuaDistributionFromCounts(
            counts,
            counts.reduce((sum, count) => sum + count, 0),
            1000,
            5,
            Date.now(),
            true
        ),
        lastDigit: 7,
        recentDigits: [3, 7],
        digits,
    };
};

const RUNTIME_SINGLE_OVER: OuaAutomationRuntime = {
    running: false,
    switching: false,
    inFlight: false,
    waitingSettlement: false,
    lastReason: null,
    configError: null,
    sides: {
        over: {
            enabled: true,
            marketSymbol: 'R_100',
            marketDisplayName: 'Volatility 100 Index',
            watchOnly: false,
            lastTickAt: Date.now(),
            nextStake: null,
        },
        under: {
            enabled: false,
            marketSymbol: null,
            marketDisplayName: null,
            watchOnly: false,
            lastTickAt: null,
            nextStake: null,
        },
    },
};

const renderWorkspace = (
    overrides: {
        config?: Partial<ContractTypeConfig>;
        activeSelections?: OuaActiveSelections;
        marketPreview?: OuaActiveSelection;
        runtime?: OuaAutomationRuntime;
        scannerStatus?: 'idle' | 'loading' | 'scanning';
        scannerResults?: ReturnType<typeof buildOuaScannerResult>[];
        onConfigChange?: jest.Mock;
    } = {}
) => {
    const onConfigChange = overrides.onConfigChange ?? jest.fn();
    return {
        onConfigChange,
        ...render(
            <OverUnderAutomationWorkspace
                config={makeConfig(overrides.config)}
                onConfigChange={onConfigChange}
                tickCount={1000}
                activeSelections={
                    overrides.activeSelections ?? { over: selectionOf('R_100', 'Volatility 100 Index'), under: null }
                }
                marketPreview={overrides.marketPreview}
                signalStatus={{ over: null, under: null }}
                runtime={overrides.runtime ?? RUNTIME_SINGLE_OVER}
                scannerResults={overrides.scannerResults ?? []}
                scannerStatus={overrides.scannerStatus ?? 'scanning'}
                disconnected={false}
                isRunning={false}
            />
        ),
    };
};

const selectByAriaLabel = (label: string): HTMLSelectElement => screen.getByLabelText(label) as HTMLSelectElement;

describe('Over & Under Automation workspace — Live Digit Distribution (original parity)', () => {
    it('shows selected-market charts while scanning and keeps assigned market data on its own side', () => {
        const { container } = renderWorkspace({
            config: { ouAutomationBothEnabled: true },
            scannerStatus: 'loading',
            activeSelections: { over: selectionOf('R_100', 'Assigned Over market'), under: null },
            marketPreview: selectionOf('R_10', 'Selected market'),
        });
        const sections = container.querySelectorAll('.dtl__oua-digit-section');
        expect(sections[0]).toHaveTextContent('Assigned Over market');
        expect(sections[1]).toHaveTextContent('Selected market');
        expect(sections[1]).toHaveTextContent('Market preview');
        expect(sections[1].querySelectorAll('.digit-cycle__cell')).toHaveLength(10);
        expect(screen.getByRole('img', { name: /Under — Major Histogram/ })).toBeInTheDocument();
        expect(screen.getByText('MARKET PREVIEW', { exact: true })).toBeInTheDocument();
    });

    it('renders the original ten circular digit indicators 0–9 with live percentages', () => {
        const { container } = renderWorkspace();
        const cells = container.querySelectorAll('.digit-cycle__cell');
        expect(cells.length).toBe(10);
        const digitLabels = Array.from(container.querySelectorAll('.digit-cycle__digit')).map(node => node.textContent);
        expect(digitLabels).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
        // 134/1000 = 13.4% on the divider digit; 95/1000 = 9.5%.
        expect(screen.getByText('13.4%')).toBeInTheDocument();
        expect(screen.getAllByText('9.5%').length).toBe(2);
        // The original two-row wheel + divider structure.
        expect(container.querySelectorAll('.digit-cycle__row').length).toBe(2);
        expect(container.querySelector('.digit-cycle__divider')).toBeInTheDocument();
        // The latest tick's indicator is highlighted.
        expect(container.querySelectorAll('.digit-cycle__cell--active').length).toBe(1);
    });

    it('omits ONLY the two auxiliary insight boxes — never the circles', () => {
        const { container } = renderWorkspace();
        expect(screen.queryByText('Consistently Gaining')).not.toBeInTheDocument();
        expect(screen.queryByText('Maintaining Distribution')).not.toBeInTheDocument();
        expect(container.querySelectorAll('.digit-cycle__cell').length).toBe(10);
    });

    it('shows a truthful waiting state instead of fabricated circles while no sample exists', () => {
        renderWorkspace({
            activeSelections: { over: null, under: null },
            scannerStatus: 'idle',
        });
        expect(screen.getByText('Scanner off — turn on Scan Eligible Markets to stream a market.')).toBeInTheDocument();
    });

    it('single-side mode renders ONE market-specific section tagged with the assigned market', () => {
        renderWorkspace();
        expect(screen.getByText('Over — Live Digit Distribution')).toBeInTheDocument();
        expect(screen.queryByText('Under — Live Digit Distribution')).not.toBeInTheDocument();
        expect(screen.getByText('Volatility 100 Index')).toBeInTheDocument();
    });

    it('Both mode splits into TWO independently updated sections — each with its OWN market tag and status', () => {
        const { container } = renderWorkspace({
            config: { ouAutomationBothEnabled: true },
            activeSelections: {
                over: selectionOf('R_100', 'Volatility 100 Index'),
                under: selectionOf('R_10', 'Volatility 10 Index'),
            },
            runtime: {
                ...RUNTIME_SINGLE_OVER,
                sides: {
                    over: RUNTIME_SINGLE_OVER.sides.over,
                    under: {
                        ...RUNTIME_SINGLE_OVER.sides.under,
                        enabled: true,
                        marketSymbol: 'R_10',
                        marketDisplayName: 'Volatility 10 Index',
                        lastTickAt: Date.now(),
                    },
                },
            },
        });
        expect(screen.getByText('Over — Live Digit Distribution')).toBeInTheDocument();
        expect(screen.getByText('Under — Live Digit Distribution')).toBeInTheDocument();
        // Each section tags its OWN real market name and a status chip.
        expect(screen.getByText('Volatility 100 Index')).toBeInTheDocument();
        expect(screen.getByText('Volatility 10 Index')).toBeInTheDocument();
        expect(container.querySelectorAll('.dtl__oua-digit-section').length).toBe(2);
        // Two independent wheels — never a mixed dataset.
        expect(container.querySelectorAll('.digit-cycle__wheel').length).toBe(2);
    });
});

describe('Over & Under Automation workspace — histogram mapping table (§3D)', () => {
    it('Over-only default: buy Over 3 — Major analyses Over 6 data, Confirmation defaults to Over 3 data', () => {
        renderWorkspace();
        expect(screen.getByText('Major Histogram')).toBeInTheDocument();
        expect(screen.getByText('Confirmation Histogram')).toBeInTheDocument();
        expect(screen.getAllByText('Predicting Over 3').length).toBe(2); // untouched visuals follow the trade prediction
        expect(screen.getByText('Analyzing Over 6 data')).toBeInTheDocument();
        expect(screen.getByText('Analyzing Over 3 data')).toBeInTheDocument();
    });

    it('edited prediction Over 4 (visuals untouched): Major keeps Over 6 data, Confirmation follows to Over 4 data', () => {
        renderWorkspace({ config: { ouAutomationOverPrediction: 4 } });
        expect(screen.getAllByText('Predicting Over 4').length).toBe(2);
        expect(screen.getByText('Analyzing Over 6 data')).toBeInTheDocument();
        expect(screen.getByText('Analyzing Over 4 data')).toBeInTheDocument();
    });

    it('edited MAJOR analysis barrier is respected — never silently forced back to 6', () => {
        renderWorkspace({ config: { ouAutomationOverPrediction: 4, ouAutomationOverDataBarrier: 5 } });
        expect(screen.getByText('Analyzing Over 5 data')).toBeInTheDocument();
        // The untouched Confirmation keeps following the purchase prediction.
        expect(screen.getByText('Analyzing Over 4 data')).toBeInTheDocument();
    });

    it('Under-only default: buy Under 6 — Major analyses Under 3 data, Confirmation defaults to Under 6 data', () => {
        renderWorkspace({
            config: { prediction: 'under' },
            activeSelections: { over: null, under: selectionOf('R_100', 'Volatility 100 Index') },
            runtime: {
                ...RUNTIME_SINGLE_OVER,
                sides: {
                    over: {
                        ...RUNTIME_SINGLE_OVER.sides.over,
                        enabled: false,
                        marketSymbol: null,
                        marketDisplayName: null,
                    },
                    under: {
                        ...RUNTIME_SINGLE_OVER.sides.under,
                        enabled: true,
                        marketSymbol: 'R_100',
                        marketDisplayName: 'Volatility 100 Index',
                        lastTickAt: Date.now(),
                    },
                },
            },
        });
        expect(screen.getByText('Major Histogram')).toBeInTheDocument();
        expect(screen.getByText('Confirmation Histogram')).toBeInTheDocument();
        expect(screen.getAllByText('Predicting Under 6').length).toBe(2);
        expect(screen.getByText('Analyzing Under 3 data')).toBeInTheDocument();
        expect(screen.getByText('Analyzing Under 6 data')).toBeInTheDocument();
    });

    it('Both mode: two full MAJOR panels on their OWN markets — never a Confirmation panel', () => {
        renderWorkspace({
            config: { ouAutomationBothEnabled: true },
            activeSelections: {
                over: selectionOf('R_100', 'Volatility 100 Index'),
                under: selectionOf('R_10', 'Volatility 10 Index'),
            },
            runtime: {
                ...RUNTIME_SINGLE_OVER,
                sides: {
                    over: RUNTIME_SINGLE_OVER.sides.over,
                    under: {
                        ...RUNTIME_SINGLE_OVER.sides.under,
                        enabled: true,
                        marketSymbol: 'R_10',
                        watchOnly: true,
                        marketDisplayName: 'Volatility 10 Index',
                        lastTickAt: Date.now(),
                    },
                },
            },
        });
        expect(screen.getByText('Over — Major Histogram')).toBeInTheDocument();
        expect(screen.getByText('Under — Major Histogram')).toBeInTheDocument();
        const overChart = screen.getByRole('img', { name: /Trade prediction Over 3: [\d.]+ percent/ });
        const underChart = screen.getByRole('img', { name: /Trade prediction Under 6: [\d.]+ percent/ });
        const overColumns = overChart.querySelectorAll('.dtl__histogram-col');
        const underColumns = underChart.querySelectorAll('.dtl__histogram-col');
        expect(overColumns[0].querySelector('.dtl__histogram-shadow-value')).toHaveTextContent(/^[\d.]+%$/);
        expect(underColumns[1].querySelector('.dtl__histogram-shadow-value')).toHaveTextContent(/^[\d.]+%$/);
        expect(screen.queryByText(/Trade prediction .*\(shadow\)/)).not.toBeInTheDocument();
        expect(screen.queryByText('Confirmation Histogram')).not.toBeInTheDocument();
        // Each side's panel carries ITS OWN market tag with ITS OWN data.
        expect(screen.getByText('Market: Volatility 100 Index')).toBeInTheDocument();
        expect(screen.getByText('Market: Volatility 10 Index')).toBeInTheDocument();
        expect(screen.getByText('Predicting Over 3')).toBeInTheDocument();
        expect(screen.getByText('Predicting Under 6')).toBeInTheDocument();
        expect(screen.getByText('Analyzing Over 6 data')).toBeInTheDocument();
        expect(screen.getByText('Analyzing Under 3 data')).toBeInTheDocument();
    });
});

describe('Over & Under Automation workspace — independent visual selectors (full catalog)', () => {
    it('Major selectors use their lane’s barrier range and Confirmation offers all 18 options', () => {
        renderWorkspace();
        const displayPrediction = selectByAriaLabel('Major Histogram display prediction');
        const displayedData = selectByAriaLabel('Major Histogram displayed data series');
        expect(displayPrediction.options.length).toBe(9);
        expect(displayedData.options.length).toBe(9);
        const confirmationPrediction = selectByAriaLabel(
            'Confirmation Histogram display prediction (visual inspection only)'
        );
        const confirmationData = selectByAriaLabel(
            'Confirmation Histogram displayed data series (visual inspection only)'
        );
        expect(confirmationPrediction.options.length).toBe(18);
        expect(confirmationData.options.length).toBe(18);
    });

    it('uses the edited prediction for each shadow and the edited displayed data for each foreground', () => {
        const counts = [0, 0, 9, 0, 0, 12, 0, 0, 9, 0];
        renderWorkspace({
            config: {
                ouAutomationBothEnabled: true,
                ouAutomationOverPrediction: 5,
                ouAutomationOverDataBarrier: 4,
                ouAutomationUnderPrediction: 5,
                ouAutomationUnderDataBarrier: 7,
            },
            activeSelections: {
                over: selectionOf('R_100', 'Over market', counts),
                under: selectionOf('R_10', 'Under market', counts),
            },
        });
        const overChart = screen.getByRole('img', { name: /Over — Major Histogram Over 4.*OVER: 70.0 percent.*Trade prediction Over 5: 30.0 percent/ });
        const underChart = screen.getByRole('img', { name: /Under — Major Histogram Under 7.*UNDER: 70.0 percent.*Trade prediction Under 5: 30.0 percent/ });
        expect(overChart.querySelector('.dtl__histogram-shadow-value')).toHaveTextContent('30.0%');
        expect(underChart.querySelector('.dtl__histogram-shadow-value')).toHaveTextContent('30.0%');
    });

    it('keeps only the display selectors and sampling mode inside the Major Histogram controls', () => {
        const { container } = renderWorkspace();
        const major = container.querySelector('.dtl__oua-panel');
        expect(major?.querySelectorAll('select')).toHaveLength(3);
        expect(screen.getByLabelText('Over Prediction')).toHaveValue(3);
        expect(screen.queryByLabelText('Major Histogram trade prediction')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Major Histogram analysis data barrier')).not.toBeInTheDocument();
    });

    it('changes the actual prediction and signal barrier from the Major selectors', () => {
        const { onConfigChange } = renderWorkspace();
        fireEvent.change(selectByAriaLabel('Major Histogram display prediction'), {
            target: { value: 'over:4' },
        });
        fireEvent.change(selectByAriaLabel('Major Histogram displayed data series'), {
            target: { value: 'over:7' },
        });
        expect(onConfigChange.mock.calls).toEqual([
            [{ ouAutomationOverPrediction: 4 }],
            [{ ouAutomationOverDataBarrier: 7 }],
        ]);
    });

    it('changing the AUTHORITATIVE controls keeps their existing bindings (trade prediction / analysis series)', () => {
        const { onConfigChange } = renderWorkspace();
        fireEvent.change(screen.getByLabelText('Over Prediction'), { target: { value: '4' } });
        expect(onConfigChange).toHaveBeenCalledWith({ ouAutomationOverPrediction: 4 });
        onConfigChange.mockClear();
        fireEvent.click(screen.getByRole('button', { name: 'Expand Automation' }));
        fireEvent.change(screen.getByLabelText('Over signal data barrier'), { target: { value: '7' } });
        localStorage.removeItem('digit_trading_lab_oua_automation_open');
        expect(onConfigChange).toHaveBeenCalledWith({ ouAutomationOverDataBarrier: 7 });
    });

    it('old Major display preferences cannot silently change trade settings', () => {
        renderWorkspace({
            config: {
                ouAutomationPanelSettings: {
                    singleMajor: {
                        displayPrediction: { direction: 'under', barrier: 5 },
                        displayedData: { direction: 'over', barrier: 2 },
                    },
                    confirmation: { displayPrediction: null, displayedData: null },
                    overMajor: { displayPrediction: null, displayedData: null },
                    underMajor: { displayPrediction: null, displayedData: null },
                },
            },
        });
        expect(selectByAriaLabel('Major Histogram display prediction')).toHaveValue('over:3');
        expect(selectByAriaLabel('Major Histogram displayed data series')).toHaveValue('over:6');
        expect(screen.getByText('Signal compares Over 6 vs Under 3 · analysis sample')).toBeInTheDocument();
        expect(screen.getByLabelText('Over Prediction')).toHaveValue(3);
    });

    it('the Confirmation panel is fully customizable visual inspection — never the signal comparison source', () => {
        const { onConfigChange } = renderWorkspace();
        expect(
            screen.getByLabelText('Confirmation Histogram display prediction (visual inspection only)')
        ).toBeInTheDocument();
        // Exactly ONE identity line — the Major's; the Confirmation never carries one.
        expect(screen.getAllByText(/Signal compares/).length).toBe(1);
        fireEvent.change(selectByAriaLabel('Confirmation Histogram displayed data series (visual inspection only)'), {
            target: { value: 'under:9' },
        });
        const patch = onConfigChange.mock.calls[0][0] as Partial<ContractTypeConfig>;
        expect(patch.ouAutomationPanelSettings!.confirmation.displayedData).toEqual({ direction: 'under', barrier: 9 });
    });
});

describe('Over & Under Automation workspace — per-panel sampling windows', () => {
    it('DEFAULT mode reads the literal "Default ticks sampled" — never a numeric default count', () => {
        renderWorkspace();
        expect(screen.getAllByText('Default ticks sampled').length).toBe(2);
        expect(screen.queryByText(/30 ticks sampled/)).not.toBeInTheDocument();
        expect(screen.queryByText(/1000 of 1000 ticks sampled/)).not.toBeInTheDocument();
    });

    it('CUSTOM mode analyses the panel window over ITS OWN market digits and labels the exact count', () => {
        window.localStorage.setItem(
            'digit_trading_lab_oua_histogram.single_major.window',
            JSON.stringify({ mode: 'custom', ticks: 50 })
        );
        renderWorkspace();
        expect(screen.getByText('50 ticks sampled')).toBeInTheDocument();
        window.localStorage.clear();
    });

    it('an unfulfilled CUSTOM window reports an honest warm-up instead of claiming N ticks', () => {
        window.localStorage.setItem(
            'digit_trading_lab_oua_histogram.single_major.window',
            JSON.stringify({ mode: 'custom', ticks: 2000 })
        );
        renderWorkspace(); // the market buffer holds 1000 digits
        expect(screen.getByText('Loading custom sample — 1000 of 2000')).toBeInTheDocument();
        window.localStorage.clear();
    });

    it('each panel owns its window preference — a custom Major window never leaks to the Confirmation', () => {
        window.localStorage.setItem(
            'digit_trading_lab_oua_histogram.single_major.window',
            JSON.stringify({ mode: 'custom', ticks: 50 })
        );
        renderWorkspace();
        expect(screen.getByText('50 ticks sampled')).toBeInTheDocument();
        expect(screen.getAllByText('Default ticks sampled').length).toBe(1); // the Confirmation stays on Default
        window.localStorage.clear();
    });
});

describe('Over & Under Automation workspace — intra-histogram signal surfacing (addendum)', () => {
    const renderWithAutomationOpen = (overrides: Parameters<typeof renderWorkspace>[0] = {}) => {
        window.localStorage.setItem('digit_trading_lab_oua_automation_open', '1');
        const result = renderWorkspace(overrides);
        return result;
    };

    it('the Over row compares Over 6 vs Under 3 on the OVER market; the Under row mirrors it', () => {
        renderWithAutomationOpen();
        window.localStorage.clear();
        expect(screen.getByText('Over 6 vs Under 3 · Volatility 100 Index')).toBeInTheDocument();
        // Single-side mode: the disabled Under side shows its pairing without a market.
        expect(screen.getByText('Under 3 vs Over 6')).toBeInTheDocument();
    });

    it('the Major panels surface the authoritative comparison identity — the Confirmation never does', () => {
        renderWorkspace();
        expect(screen.getByText('Signal compares Over 6 vs Under 3 · analysis sample')).toBeInTheDocument();
        expect(screen.getAllByText('Signal compares Over 6 vs Under 3 · analysis sample').length).toBe(1);
    });

    it('Both mode: each Major carries ITS OWN pairing identity for its own market', () => {
        window.localStorage.setItem('digit_trading_lab_oua_automation_open', '1');
        renderWorkspace({
            config: { ouAutomationBothEnabled: true },
            activeSelections: {
                over: selectionOf('R_100', 'Volatility 100 Index'),
                under: selectionOf('R_10', 'Volatility 10 Index'),
            },
            runtime: {
                ...RUNTIME_SINGLE_OVER,
                sides: {
                    over: RUNTIME_SINGLE_OVER.sides.over,
                    under: {
                        ...RUNTIME_SINGLE_OVER.sides.under,
                        enabled: true,
                        marketSymbol: 'R_10',
                        marketDisplayName: 'Volatility 10 Index',
                        lastTickAt: Date.now(),
                    },
                },
            },
        });
        expect(screen.getByText('Signal compares Over 6 vs Under 3 · analysis sample')).toBeInTheDocument();
        expect(screen.getByText('Signal compares Under 3 vs Over 6 · analysis sample')).toBeInTheDocument();
        expect(screen.getByText('Over 6 vs Under 3 · Volatility 100 Index')).toBeInTheDocument();
        expect(screen.getByText('Under 3 vs Over 6 · Volatility 10 Index')).toBeInTheDocument();
        window.localStorage.clear();
    });
});

describe('Over & Under Automation workspace — truthful statuses', () => {
    it("shows Qualified on a side whose assigned market passes that side's gate", () => {
        const snapshot = createOuaDistributionFromCounts(OVER_ELIGIBLE_COUNTS, 1000, 1000, 5, Date.now(), true);
        renderWorkspace({
            scannerResults: [
                buildOuaScannerResult('R_100', 'Volatility 100 Index', snapshot, 3, 6, 9.8, ['over', 'under']),
            ],
        });
        expect(screen.getByText('Qualified')).toBeInTheDocument();
    });

    it('shows Watching for a watch-only assignment; single-side mode renders no other side section', () => {
        const { container } = renderWorkspace({
            runtime: {
                ...RUNTIME_SINGLE_OVER,
                sides: {
                    over: { ...RUNTIME_SINGLE_OVER.sides.over, watchOnly: true, lastTickAt: Date.now() },
                    under: RUNTIME_SINGLE_OVER.sides.under,
                },
            },
            activeSelections: { over: selectionOf('R_100', 'Volatility 100 Index'), under: null },
        });
        expect(screen.getByText('Watching')).toBeInTheDocument();
        // One section only — the active side's; the disabled side is not rendered.
        expect(container.querySelectorAll('.dtl__oua-digit-section').length).toBe(1);
        expect(screen.queryByText('Under — Live Digit Distribution')).not.toBeInTheDocument();
    });

    it('shows Scanning while the active side has no armed market yet', () => {
        renderWorkspace({
            activeSelections: { over: null, under: null },
        });
        expect(screen.getByText('Scanning')).toBeInTheDocument();
    });

    it('shows Stale when the assigned market stopped ticking', () => {
        renderWorkspace({
            runtime: {
                ...RUNTIME_SINGLE_OVER,
                sides: {
                    over: { ...RUNTIME_SINGLE_OVER.sides.over, lastTickAt: Date.now() - 60000 },
                    under: RUNTIME_SINGLE_OVER.sides.under,
                },
            },
        });
        expect(screen.getByText('Stale')).toBeInTheDocument();
    });
});

describe('Over & Under Automation workspace — compact presentation (MD §2.5)', () => {
    it('the histogram card carries NO verbose explanatory footer paragraph', () => {
        const { container } = renderWorkspace({ config: { ouAutomationBothEnabled: true } });
        expect(container.querySelector('.dtl__histogram-mirror-footer')).toBeNull();
        expect(screen.queryByText(/Both panels are full majors on their OWN markets/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Single-side mode: the Major panel's Trade prediction/)).not.toBeInTheDocument();
    });

    it('each histogram panel keeps the compact truthful identity + meta rows (no prose inflation)', () => {
        const { container } = renderWorkspace({
            config: { ouAutomationBothEnabled: true },
            activeSelections: {
                over: selectionOf('R_100', 'Volatility 100 Index'),
                under: selectionOf('R_10', 'Volatility 10 Index'),
            },
        });
        // Two Major panels — each with exactly ONE signal-identity line.
        expect(container.querySelectorAll('.dtl__oua-signal-identity').length).toBe(2);
        // Sample labels stay truthful and compact.
        expect(screen.getAllByText('Default ticks sampled').length).toBeGreaterThanOrEqual(2);
    });

    it('does not claim the unassigned panel has sampled its default window', () => {
        renderWorkspace({ config: { ouAutomationBothEnabled: true } });
        expect(screen.getByText('Loading Default sample')).toBeInTheDocument();
    });

    it('single-side distribution subtitle reports the sample WITHOUT revealing the literal default count (§3.2)', () => {
        renderWorkspace();
        expect(screen.getByText('Volatility 100 Index · Default ticks sampled')).toBeInTheDocument();
        expect(screen.queryByText(/1000 of 1000/)).not.toBeInTheDocument();
    });

    it('Both-mode digit sections render as two visibly separated subpanels', () => {
        const { container } = renderWorkspace({
            config: { ouAutomationBothEnabled: true },
            activeSelections: {
                over: selectionOf('R_100', 'Volatility 100 Index'),
                under: selectionOf('R_10', 'Volatility 10 Index'),
            },
            runtime: {
                ...RUNTIME_SINGLE_OVER,
                sides: {
                    over: RUNTIME_SINGLE_OVER.sides.over,
                    under: {
                        ...RUNTIME_SINGLE_OVER.sides.under,
                        enabled: true,
                        marketSymbol: 'R_10',
                        marketDisplayName: 'Volatility 10 Index',
                        lastTickAt: Date.now(),
                    },
                },
            },
        });
        const sections = container.querySelectorAll('.dtl__oua-digit-section');
        expect(sections.length).toBe(2);
        // The dual container wraps BOTH sections — the CSS renders them
        // as bordered subpanels; single mode never gets the dual class.
        expect(container.querySelector('.dtl__oua-digit-sections--dual')).not.toBeNull();
    });

    it('the digit wheel no longer repeats an inner "Live Digit Distribution" header under the section head', () => {
        const { container } = renderWorkspace();
        expect(container.querySelector('.digit-cycle__header')).toBeNull();
        expect(screen.getByText('Over — Live Digit Distribution')).toBeInTheDocument();
    });
});
