// ═══════════════════════════════════════════════════════════════════
// Fixed Entry Point editor — the Trading Lab's per-contract Entry Point
// section, extracted verbatim from digit-trading-lab.tsx so the trigger
// matrix is directly testable.
//
// The trigger modes:
//   • Manual Trigger — the original behaviour, preserved: digit,
//     movement or closed-candle conditions gate the configured purchase
//     on live ticks. Its candle-direction selector offers Bullish,
//     Bearish and Any (Any removes the bullish-versus-bearish
//     restriction; a doji keeps failing bullish and bearish).
//   • Candle Sniper Entry — REPLACED the retired Smart Trigger: an
//     event-driven candle-boundary engine with Opening Candle and
//     Closed Candle modes over Seconds/Minutes/Hours/Days timeframes
//     (the eligibility math lives in ./candle-sniper-entry.ts). Both
//     modes stay inside the shared execution pipeline, so stake, trade
//     limits, money management and recovery all still apply.
// ═══════════════════════════════════════════════════════════════════
import React from 'react';
import Text from '@/components/shared_ui/text';
import ToggleSwitch from '@/components/shared_ui/toggle-switch/toggle-switch';
import {
    BarrierCountDirection,
    BarrierCountMatchMode,
    ContractTypeConfig,
    DigitContractType,
    FixedEntryPointMode,
    FixedEntryPointSource,
    FixedSniperMode,
    isRiseFallFamily,
    resolveParityEntryTrigger,
} from './digit-trading-engine';
import { DropdownField, NumberField } from './form-fields';
import { PERCENTAGE_RANK_OPTIONS } from './strategy-builder-engine';

export const FixedEntryPointEditor: React.FC<{
    contractType: DigitContractType;
    config: ContractTypeConfig;
    onChange: (entryPoint: ContractTypeConfig['entryPoint']) => void;
}> = ({ contractType, config, onChange }) => {
    const entry = config.entryPoint;
    const directionalContract =
        isRiseFallFamily(contractType) || contractType === 'rise_fall_tool' || contractType === 'only_ups_downs';
    const digitBarrierContract = contractType === 'over_under' || contractType === 'matches_differs';
    const parityContract = contractType === 'even_odd';
    const compatibleSource: FixedEntryPointSource =
        directionalContract && (entry.source === 'digits' || entry.source === 'percentage')
            ? 'movements'
            : digitBarrierContract || parityContract
              ? 'digits'
              : entry.source;
    const rankedTriggerOptions = PERCENTAGE_RANK_OPTIONS.filter(
        option => option.value.startsWith('most_') || option.value.startsWith('least_')
    );
    const supportsBarrierCountTrigger = contractType === 'over_under';
    const update = (patch: Partial<ContractTypeConfig['entryPoint']>) => onChange({ ...entry, ...patch });

    return (
        <section className='dtl__fixed-entry'>
            <div className='dtl__fixed-entry-heading'>
                <div>
                    <Text size='s' weight='bold' color='prominent'>
                        Entry Point
                    </Text>
                    <Text size='xxs' color='less-prominent'>
                        Optional
                    </Text>
                </div>
                <ToggleSwitch
                    id={`dtl-entry-point-${contractType}`}
                    name='Entry Point'
                    is_enabled={entry.enabled}
                    handleToggle={() => update({ enabled: !entry.enabled, source: compatibleSource })}
                />
            </div>
            {entry.enabled && (
                <div className='dtl__fixed-entry-controls'>
                    <DropdownField
                        label='Trigger mode'
                        value={entry.mode}
                        options={[
                            { value: 'manual', label: 'Manual Trigger' },
                            { value: 'sniper', label: 'Candle Sniper Entry' },
                        ]}
                        onChange={value => update({ mode: value as FixedEntryPointMode, source: compatibleSource })}
                    />
                    {entry.mode === 'sniper' && (
                        <>
                            <DropdownField
                                label='Sniper entry mode'
                                value={entry.sniperMode}
                                options={[
                                    { value: 'opening', label: 'Opening Candle' },
                                    { value: 'closed', label: 'Closed Candle' },
                                ]}
                                onChange={value => update({ sniperMode: value as FixedSniperMode })}
                            />
                            <NumberField
                                label='Candle Timeframe'
                                value={entry.candleTimeframe}
                                onChange={value => update({ candleTimeframe: Math.max(1, Math.round(value)) })}
                                min={1}
                                max={1440}
                                step={1}
                            />
                            <DropdownField
                                label='Timeframe Unit'
                                value={entry.candleTimeframeUnit}
                                options={[
                                    { value: 's', label: 'Seconds' },
                                    { value: 'm', label: 'Minutes' },
                                    { value: 'h', label: 'Hours' },
                                    { value: 'd', label: 'Days' },
                                ]}
                                onChange={value => update({ candleTimeframeUnit: value as 's' | 'm' | 'h' | 'd' })}
                            />
                            {entry.sniperMode === 'closed' && (
                                <>
                                    <NumberField
                                        label='Required Closed Candles'
                                        value={entry.candleCount}
                                        onChange={value => update({ candleCount: Math.max(1, Math.round(value)) })}
                                        min={1}
                                        max={100}
                                        step={1}
                                    />
                                    <DropdownField
                                        label='Candle Direction'
                                        value={entry.candleDirection}
                                        options={[
                                            { value: 'bullish', label: 'Bullish' },
                                            { value: 'bearish', label: 'Bearish' },
                                            { value: 'any', label: 'Any' },
                                        ]}
                                        onChange={value =>
                                            update({ candleDirection: value as 'bullish' | 'bearish' | 'any' })
                                        }
                                    />
                                </>
                            )}
                        </>
                    )}
                    {entry.mode === 'manual' && digitBarrierContract && (
                        <>
                            <DropdownField
                                label='Digit trigger'
                                value={entry.digitTrigger}
                                options={[
                                    { value: 'exact', label: 'Exact Digit' },
                                    ...(supportsBarrierCountTrigger
                                        ? [{ value: 'barrier_count', label: 'Digit Barrier Count' }]
                                        : []),
                                    ...rankedTriggerOptions,
                                ]}
                                onChange={value =>
                                    update({ digitTrigger: value as ContractTypeConfig['entryPoint']['digitTrigger'] })
                                }
                            />
                            {entry.digitTrigger === 'exact' && (
                                <NumberField
                                    label='Trigger Digit'
                                    value={entry.digitValue}
                                    onChange={value => update({ digitValue: Math.round(value) })}
                                    min={0}
                                    max={9}
                                    step={1}
                                />
                            )}
                            {entry.digitTrigger.includes('_') && entry.digitTrigger !== 'barrier_count' && (
                                <NumberField
                                    label='Distribution Ticks'
                                    value={entry.lookback}
                                    onChange={value =>
                                        update({ lookback: Math.max(10, Math.min(20000, Math.round(value))) })
                                    }
                                    min={10}
                                    max={20000}
                                    step={1}
                                />
                            )}
                            {entry.digitTrigger === 'barrier_count' && (
                                <>
                                    <NumberField
                                        label='Required Count'
                                        value={entry.barrierCountRequired}
                                        onChange={value =>
                                            update({
                                                barrierCountRequired: Math.max(1, Math.min(100, Math.round(value))),
                                            })
                                        }
                                        min={1}
                                        max={100}
                                        step={1}
                                    />
                                    <DropdownField
                                        label='Count Matching'
                                        value={entry.barrierCountMatch}
                                        options={[
                                            { value: 'exact', label: 'Exact' },
                                            { value: 'or_more', label: 'Or More' },
                                        ]}
                                        onChange={value =>
                                            update({ barrierCountMatch: value as BarrierCountMatchMode })
                                        }
                                    />
                                    <DropdownField
                                        label='Barrier Direction'
                                        value={entry.barrierCountDirection}
                                        options={[
                                            { value: 'below', label: 'Below' },
                                            { value: 'above', label: 'Above' },
                                        ]}
                                        onChange={value =>
                                            update({ barrierCountDirection: value as BarrierCountDirection })
                                        }
                                    />
                                    <NumberField
                                        label='Digit Barrier'
                                        value={entry.barrierDigit}
                                        onChange={value => update({ barrierDigit: Math.round(value) })}
                                        min={0}
                                        max={9}
                                        step={1}
                                    />
                                </>
                            )}
                        </>
                    )}
                    {entry.mode === 'manual' && parityContract && (
                        <>
                            <DropdownField
                                label='Observed digit condition'
                                value={resolveParityEntryTrigger(entry, config.prediction)}
                                options={[
                                    { value: 'even', label: 'Consecutive Even Digits' },
                                    { value: 'odd', label: 'Consecutive Odd Digits' },
                                ]}
                                onChange={value => update({ digitTrigger: value as 'even' | 'odd' })}
                            />
                            <NumberField
                                label='Consecutive Digits'
                                value={entry.digitCount || 1}
                                onChange={value =>
                                    update({ digitCount: Math.max(1, Math.min(100, Math.round(value))) })
                                }
                                min={1}
                                max={100}
                                step={1}
                            />
                        </>
                    )}
                    {entry.mode === 'manual' && directionalContract && (
                        <DropdownField
                            label='Trigger source'
                            value={compatibleSource}
                            options={[
                                { value: 'movements', label: 'Ticks / Movements' },
                                { value: 'candles', label: 'Closed Candles' },
                            ]}
                            onChange={value => update({ source: value as FixedEntryPointSource })}
                        />
                    )}
                    {entry.mode === 'manual' && directionalContract && compatibleSource === 'movements' && (
                        <>
                            <NumberField
                                label='Movement Count'
                                value={entry.movementCount}
                                onChange={value => update({ movementCount: Math.max(1, Math.round(value)) })}
                                min={1}
                                max={100}
                                step={1}
                            />
                            <DropdownField
                                label='Movement Direction'
                                value={entry.movementDirection}
                                options={[
                                    { value: 'rise', label: 'Rise' },
                                    { value: 'fall', label: 'Fall' },
                                ]}
                                onChange={value => update({ movementDirection: value as 'rise' | 'fall' })}
                            />
                        </>
                    )}
                    {entry.mode === 'manual' && directionalContract && compatibleSource === 'candles' && (
                        <>
                            <NumberField
                                label='Closed Candles'
                                value={entry.candleCount}
                                onChange={value => update({ candleCount: Math.max(1, Math.round(value)) })}
                                min={1}
                                max={100}
                                step={1}
                            />
                            <NumberField
                                label='Candle Timeframe'
                                value={entry.candleTimeframe}
                                onChange={value => update({ candleTimeframe: Math.max(1, Math.round(value)) })}
                                min={1}
                                max={1440}
                                step={1}
                            />
                            <DropdownField
                                label='Timeframe Unit'
                                value={entry.candleTimeframeUnit}
                                options={[
                                    { value: 's', label: 'Seconds' },
                                    { value: 'm', label: 'Minutes' },
                                    { value: 'h', label: 'Hours' },
                                    { value: 'd', label: 'Days' },
                                ]}
                                onChange={value => update({ candleTimeframeUnit: value as 's' | 'm' | 'h' | 'd' })}
                            />
                            <DropdownField
                                label='Candle Direction'
                                value={entry.candleDirection}
                                options={[
                                    { value: 'bullish', label: 'Bullish' },
                                    { value: 'bearish', label: 'Bearish' },
                                    { value: 'any', label: 'Any' },
                                ]}
                                onChange={value => update({ candleDirection: value as 'bullish' | 'bearish' | 'any' })}
                            />
                        </>
                    )}
                </div>
            )}
        </section>
    );
};
