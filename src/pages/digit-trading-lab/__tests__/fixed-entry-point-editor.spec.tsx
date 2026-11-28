// ═══════════════════════════════════════════════════════════════════
// Fixed Entry Point editor — the trigger-mode UI matrix.
//
// Covers the Phase-15 Entry Point requirements: Entry Point is OFF by
// default and OFF keeps the plain trading workflow; Manual Trigger is
// preserved with its digit/movement/candle controls and now offers the
// Any candle direction; Candle Sniper Entry can be selected and exposes
// Opening Candle / Closed Candle modes, the Seconds/Minutes/Hours/Days
// timeframe fields and the configurable closed-candle count.
// ═══════════════════════════════════════════════════════════════════

jest.mock('../form-fields', () => ({
    DropdownField: ({
        label,
        value,
        options,
        onChange,
    }: {
        label: string;
        value: string;
        options: Array<{ value: string; label: string }>;
        onChange: (value: string) => void;
    }) => (
        <select data-testid={`dropdown-${label}`} value={value} onChange={event => onChange(event.target.value)}>
            {options.map(option => (
                <option key={option.value} value={option.value}>
                    {option.label}
                </option>
            ))}
        </select>
    ),
    NumberField: ({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) => (
        <input data-testid={`number-${label}`} value={value} onChange={event => onChange(Number(event.target.value))} />
    ),
}));

jest.mock('@/components/shared_ui/toggle-switch/toggle-switch', () => {
    const ToggleSwitchMock = (props: { is_enabled: boolean; handleToggle: () => void }) => (
        <button type='button' data-testid='entry-point-toggle' onClick={props.handleToggle}>
            {props.is_enabled ? 'enabled' : 'disabled'}
        </button>
    );
    return ToggleSwitchMock;
});

import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ContractTypeConfig } from '../digit-trading-engine';
import { DEFAULT_CONFIG } from '../digit-trading-engine';
import { FixedEntryPointEditor } from '../fixed-entry-point-editor';

const makeConfig = (entryPointOverrides: Partial<ContractTypeConfig['entryPoint']> = {}): ContractTypeConfig => ({
    ...DEFAULT_CONFIG,
    entryPoint: { ...DEFAULT_CONFIG.entryPoint, ...entryPointOverrides },
});

const dropdown = (label: string) => screen.getByTestId(`dropdown-${label}`) as HTMLSelectElement;
const pick = (label: string, value: string) =>
    act(() => {
        fireEvent.change(dropdown(label), { target: { value } });
    });

describe('FixedEntryPointEditor — Entry Point trigger matrix', () => {
    it('renders Entry Point OFF by default — the plain workflow is untouched', () => {
        const onChange = jest.fn();
        render(<FixedEntryPointEditor contractType='rise_fall' config={makeConfig()} onChange={onChange} />);
        expect(screen.getByTestId('entry-point-toggle')).toHaveTextContent('disabled');
        // No trigger controls while disabled — no hidden conditions apply.
        expect(screen.queryByTestId('dropdown-Trigger mode')).not.toBeInTheDocument();
    });

    it('offers Manual Trigger and Candle Sniper Entry — Smart Trigger is gone', () => {
        render(
            <FixedEntryPointEditor
                contractType='rise_fall'
                config={makeConfig({ enabled: true })}
                onChange={jest.fn()}
            />
        );
        const options = Array.from(dropdown('Trigger mode').options).map(option => option.value);
        expect(options).toEqual(['manual', 'sniper']);
        expect(options).not.toContain('smart');
        expect(screen.getByTestId('dropdown-Trigger mode')).toContainHTML('Candle Sniper Entry');
    });

    it('selecting Candle Sniper Entry exposes the Opening Candle mode fields', () => {
        const onChange = jest.fn();
        render(
            <FixedEntryPointEditor
                contractType='rise_fall_boom_crash'
                config={makeConfig({ enabled: true, mode: 'sniper' })}
                onChange={onChange}
            />
        );
        expect(dropdown('Sniper entry mode')).toBeInTheDocument();
        expect(Array.from(dropdown('Sniper entry mode').options).map(option => option.label)).toEqual([
            'Opening Candle',
            'Closed Candle',
        ]);
        expect(dropdown('Timeframe Unit')).toBeInTheDocument();
        expect(Array.from(dropdown('Timeframe Unit').options).map(option => option.value)).toEqual([
            's',
            'm',
            'h',
            'd',
        ]);
        // Opening Candle mode needs no closed-candle count or direction.
        expect(screen.queryByTestId('number-Required Closed Candles')).not.toBeInTheDocument();
        expect(screen.queryByTestId('dropdown-Candle Direction')).not.toBeInTheDocument();
    });

    it('Closed Candle mode adds the configurable candle count and the Any direction', () => {
        const onChange = jest.fn();
        render(
            <FixedEntryPointEditor
                contractType='rise_fall'
                config={makeConfig({ enabled: true, mode: 'sniper', sniperMode: 'closed' })}
                onChange={onChange}
            />
        );
        expect(screen.getByTestId('number-Required Closed Candles')).toBeInTheDocument();
        const direction = Array.from(dropdown('Candle Direction').options).map(option => option.value);
        expect(direction).toEqual(['bullish', 'bearish', 'any']);
        pick('Candle Direction', 'any');
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ candleDirection: 'any' }));
        pick('Sniper entry mode', 'opening');
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ sniperMode: 'opening' }));
    });

    it('preserves the Manual Trigger controls and offers Any for closed candles', () => {
        const onChange = jest.fn();
        render(
            <FixedEntryPointEditor
                contractType='rise_fall'
                config={makeConfig({ enabled: true, mode: 'manual', source: 'candles' })}
                onChange={onChange}
            />
        );
        expect(screen.getByTestId('number-Closed Candles')).toBeInTheDocument();
        expect(Array.from(dropdown('Candle Direction').options).map(option => option.value)).toEqual([
            'bullish',
            'bearish',
            'any',
        ]);
        pick('Candle Direction', 'any');
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ candleDirection: 'any' }));
        // Switching the trigger mode keeps the source-compatible contract.
        pick('Trigger mode', 'sniper');
        expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'sniper' }));
    });
});
