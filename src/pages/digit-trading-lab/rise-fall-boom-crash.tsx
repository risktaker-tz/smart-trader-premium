// Rise/Fall Boom and Crash Indices — market selector and duration fields.
//
// Both controls only show what Deriv currently advertises for the selected
// Boom / Crash index (see rise-fall-boom-crash-engine.ts): the list of
// markets follows live `contracts_for` answers, and the duration field offers
// exactly the provider's units and bounds — no fixed cap, no silent clamping.
import React, { useEffect, useRef, useState } from 'react';
import {
    CONNECTION_STATUS,
    connectionStatus$,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import type { DurationUnit } from './digit-trading-engine';
import { DropdownField } from './form-fields';
import {
    BOOM_CRASH_REFRESH_INTERVAL_MS,
    BOOM_CRASH_UNIT_ORDER,
    boomCrashDiscovery,
    BoomCrashDiscoverySnapshot,
    BoomCrashMarket,
    BoomCrashUnitRanges,
    isBoomCrashMarketFresh,
    validateBoomCrashDuration,
    type BoomCrashUnit,
} from './rise-fall-boom-crash-engine';

const UNIT_LABELS: Record<BoomCrashUnit, string> = {
    t: 'Ticks',
    s: 'Seconds',
    m: 'Minutes',
    h: 'Hours',
    d: 'Days',
};

/**
 * Keeps the verified Boom/Crash Rise/Fall list up to date. Refresh triggers:
 * entering the interface (or its run being active), an account change, a
 * reconnect, and every BOOM_CRASH_REFRESH_INTERVAL_MS while active. Runs are
 * coalesced by the store, so overlapping triggers never stack requests.
 */
export function useBoomCrashDiscovery(active: boolean, accountKey: string): BoomCrashDiscoverySnapshot {
    const [snapshot, setSnapshot] = useState(boomCrashDiscovery.getState);
    const activeRef = useRef(active);
    const accountRef = useRef(accountKey);
    activeRef.current = active;
    accountRef.current = accountKey;

    useEffect(() => {
        const unsubscribe = boomCrashDiscovery.subscribe(setSnapshot);
        return () => {
            unsubscribe();
        };
    }, []);

    // Entering the interface, or switching accounts: capability is per account.
    useEffect(() => {
        if (active) void boomCrashDiscovery.refresh({ accountKey });
    }, [active, accountKey]);

    // Periodic re-verification while the interface or its run is active.
    useEffect(() => {
        if (!active) return undefined;
        const timer = setInterval(
            () => void boomCrashDiscovery.refresh({ accountKey: accountRef.current, force: true }),
            BOOM_CRASH_REFRESH_INTERVAL_MS
        );
        return () => clearInterval(timer);
    }, [active]);

    // Reconnect: re-verify as soon as the connection is back.
    useEffect(() => {
        const subscription = connectionStatus$.subscribe(status => {
            if (status === CONNECTION_STATUS.OPENED && activeRef.current) {
                void boomCrashDiscovery.refresh({ accountKey: accountRef.current, force: true });
            }
        });
        return () => subscription.unsubscribe();
    }, []);

    return snapshot;
}

const describeSelection = (snapshot: BoomCrashDiscoverySnapshot, selected: BoomCrashMarket | undefined): string => {
    if (selected) {
        const offered = [selected.rise ? 'Rise' : null, selected.fall ? 'Fall' : null].filter(Boolean).join(' + ');
        const notes = [];
        if (!isBoomCrashMarketFresh(selected)) notes.push('not re-verified recently — new trades wait for a refresh');
        if (selected.isTradingSuspended || !selected.exchangeIsOpen) notes.push('currently closed or suspended');
        return `${selected.displayName} — ${offered} offered by Deriv${notes.length ? `; ${notes.join('; ')}` : ''}`;
    }
    if (snapshot.refreshing || snapshot.status === 'idle' || snapshot.status === 'loading') {
        return 'Loading the Boom/Crash indices Deriv offers for Rise/Fall…';
    }
    if (snapshot.error) return `${snapshot.error} New trades stay blocked until Deriv confirms the list.`;
    if (snapshot.status === 'empty') return 'Deriv currently lists no Boom/Crash index with Rise/Fall.';
    return 'Choose a Boom/Crash index.';
};

/** The Trading Lab card's Market field for Rise/Fall Boom and Crash Indices. */
export const BoomCrashMarketSelector: React.FC<{
    snapshot: BoomCrashDiscoverySnapshot;
    value: string;
    disabled?: boolean;
    onSelect: (symbol: string) => void;
}> = ({ snapshot, value, disabled, onSelect }) => {
    const selected = snapshot.markets.find(market => market.symbol === value);
    const options = snapshot.markets.map(market => {
        const directions = market.rise && market.fall ? '' : market.rise ? ' (Rise only)' : ' (Fall only)';
        const availability = market.isTradingSuspended || !market.exchangeIsOpen ? ' — unavailable' : '';
        return { value: market.symbol, label: `${market.displayName}${directions}${availability}` };
    });
    if (!selected) {
        options.unshift({ value: '', label: snapshot.markets.length ? 'Select a Boom/Crash index' : 'No eligible market' });
    }
    return (
        <DropdownField
            noLabel
            value={selected ? selected.symbol : ''}
            options={options}
            disabled={disabled || !snapshot.markets.length}
            hint={describeSelection(snapshot, selected)}
            onChange={symbol => {
                if (symbol) onSelect(symbol);
            }}
        />
    );
};

/**
 * Duration + Duration Unit with provider bounds. Unlike the shared NumberField
 * it never clamps: an out-of-range value is reported and simply left invalid,
 * and the purchase gate keeps it from ever reaching a proposal.
 */
export const BoomCrashDurationFields: React.FC<{
    ranges: BoomCrashUnitRanges | null;
    marketName?: string;
    duration: number;
    unit: DurationUnit;
    onChange: (duration: number, unit: DurationUnit) => void;
}> = ({ ranges, duration, unit, onChange, marketName }) => {
    // The text being typed (so "1e", "" or "7" are not rewritten under the user).
    const [draft, setDraft] = useState<string | null>(null);
    const units = ranges ? BOOM_CRASH_UNIT_ORDER.filter(entry => ranges[entry]?.length) : [];
    const shown = draft ?? String(duration);
    const check = ranges ? validateBoomCrashDuration(ranges, Number(shown), unit as BoomCrashUnit) : null;

    return (
        <>
            <div className='dtl__mm-field'>
                <label className='dtl__mm-labelrow' htmlFor='dtl-boom-crash-duration'>
                    Duration
                </label>
                <div className='dtl__mm-input-wrap'>
                    <input
                        id='dtl-boom-crash-duration'
                        className='dtl__mm-input'
                        type='number'
                        inputMode='numeric'
                        step={1}
                        value={shown}
                        disabled={!ranges}
                        onChange={event => {
                            const text = event.target.value;
                            setDraft(text);
                            const parsed = Number(text);
                            if (text.trim() !== '' && Number.isSafeInteger(parsed)) onChange(parsed, unit);
                        }}
                        onBlur={() => setDraft(null)}
                    />
                </div>
                <div className='dtl__mm-hint'>
                    {!ranges
                        ? (marketName ? `Waiting for Deriv duration limits for ${marketName}` :
                          'Select a Boom/Crash index first — Deriv sets the allowed duration for each market')
                        : check && !check.ok
                          ? `Not valid: ${check.reason}`
                          : ''}
                </div>
            </div>
            <DropdownField
                label='Duration Unit'
                hint='Units Deriv offers for this market and direction'
                value={units.includes(unit as BoomCrashUnit) ? unit : ''}
                options={
                    units.includes(unit as BoomCrashUnit)
                        ? units.map(entry => ({ value: entry, label: UNIT_LABELS[entry] }))
                        : [{ value: '', label: '—' }, ...units.map(entry => ({ value: entry, label: UNIT_LABELS[entry] }))]
                }
                disabled={!ranges}
                onChange={next => {
                    if (!ranges) return;
                    const nextUnit = next as BoomCrashUnit;
                    // Keep the number when it is valid in the new unit, otherwise
                    // start again from that unit's own minimum.
                    const minimum = ranges[nextUnit]?.[0]?.min ?? 1;
                    setDraft(null);
                    onChange(validateBoomCrashDuration(ranges, duration, nextUnit).ok ? duration : minimum, nextUnit);
                }}
            />
        </>
    );
};
