import React, { useEffect, useId, useMemo, useState } from 'react';
import classNames from 'classnames';
import { useDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import Icon from '@/components/shared_ui/icon/icon';
import Text from '@/components/shared_ui/text';
import {
    HISTOGRAM_CUSTOM_DEFAULT_TICKS,
    HISTOGRAM_WINDOW_MAX,
    HISTOGRAM_WINDOW_MIN,
    type TTradingLabHistogramDefaultsStatus,
    useTradingLabHistogramDefaults,
} from '@/utils/trading-lab-histogram-defaults';
import CollapsibleCard from './collapsible-card';
import type { MatchesRank } from './matches-tool-engine';
import { createMatchesDistribution, MATCHES_RANK_OPTIONS, resolveMatchesRank } from './matches-tool-engine';
import type { PercentageRank } from './strategy-builder-engine';
import { getRankedDigitsFromDigits } from './strategy-builder-engine';
// These cards are rendered OUTSIDE the Trading Lab page too — Bubble Lab's
// Histograms section reuses them verbatim — while the lab page itself is
// lazy-loaded (its chunk, and therefore this stylesheet, only exists after
// the user visits that route). The card owns its presentation: importing the
// stylesheet here guarantees the identical `dtl__histogram-*` geometry
// (chart grid, bars, axis, labels, window controls) everywhere the cards
// render, byte-for-byte the same rules the Trading Lab applies. Every rule
// in the file is namespaced under `dtl__`/`body.dtl-*`, so loading it on
// other pages cannot leak into them; inside the lab page the module is
// deduplicated to the SAME stylesheet the page already loads (one set of
// rules — zero cascade change).
import './digit-trading-lab.scss';

// ═══════════════════════════════════════════════════════════════════
// VERTICAL DISTRIBUTION HISTOGRAM CARDS
//
// Additional visualization layer for the Trading Lab. Every card renders
// a VERTICAL bar histogram beneath the existing distribution section and
// is COLLAPSED by default (CollapsibleCard defaultOpen={false}).
//
// Data sources (single source of truth — no second pipeline):
//   • Context cards consume useDigitAnalysisContext() — the exact same
//     tick stream used by Last10Digits / EvenOddPanel.
//   • Snapshot cards consume the exact distribution object rendered by
//     the existing Live Digit Distribution circles (tool workspaces).
//   • Rise/Fall cards consume the same quotes prop + tick window used
//     by RiseFallPanel.
//
// The existing circles, panels and calculations are untouched.
// ═══════════════════════════════════════════════════════════════════

export type HistogramBar = {
    label: string;
    percentage: number;
    rank?: number;
    color?: string;
};

// Structural subset shared by OverUnder / EvenOdd distribution snapshots.
export type DistributionSnapshotLike = {
    counts: number[];
    percentages: number[];
    sampleSize: number;
};

const EVEN_BAR_COLOR = '#22c55e';
const ODD_BAR_COLOR = '#f87171';
const RISE_BAR_COLOR = '#3b82f6';
const FALL_BAR_COLOR = '#f87171';
const EQUAL_BAR_COLOR = '#94a3b8';
// Over/Under barrier bars — OVER/UNDER colours match the existing
// Over/Under Analysis panel (Over indigo, Under amber); EQUAL uses the
// same neutral slate as the Rise/Fall card's EQUAL bar.
const OU_OVER_BAR_COLOR = '#818cf8';
const OU_UNDER_BAR_COLOR = '#f59e0b';
const OU_EQUAL_BAR_COLOR = '#94a3b8';

// Same ranking logic as the Live Digit Distribution circles
// (OverUnderDigitDistribution / EvenOddDigitDistribution) so each bar's
// colour matches the rank colour of its circle counterpart.
const rankDigits = (percentages: number[]): Map<number, number> => {
    const ranks = new Map<number, number>();
    percentages
        .map((percentage, digit) => ({ digit, percentage }))
        .sort((left, right) => right.percentage - left.percentage || left.digit - right.digit)
        .forEach((item, index) => ranks.set(item.digit, index + 1));
    return ranks;
};

// Fixed 0–100% Y-axis: every level from 0% to 100% is permanently
// available and each bar's height maps 1:1 to its percentage (a 64% bar is
// always exactly 64% of the chart height). The previous dynamic "nice
// step" rescaling jumped the axis top when the maximum crossed a step
// boundary (e.g. 60% → 64% switched the top from 60% to 80%, making the
// bar visually SHRINK while its percentage grew). A permanently fixed
// scale makes growth/shrinkage always match the data — zero guessing.

const SCALE_MAX = 100;
const GRIDLINE_VALUES = [100, 75, 50, 25, 0];

const HistogramEmptyState = ({ message }: { message: string }) => (
    <div className='dtl__empty'>
        <Text size='xs' color='less-prominent'>
            {message}
        </Text>
    </div>
);

// ───────────── Histogram tick windows (DEFAULT / CUSTOM) ─────────────
// Every configurable histogram section owns an INDEPENDENT tick window:
//   • DEFAULT — resolves from the section's designated default source:
//     – Even/Odd + Rise/Fall PRIMARY → the existing general Trading Lab
//       "Ticks to Analyse" configuration (user-editable, not confidential).
//     – Even/Odd + Rise/Fall CONFIRMATION and the Over/Under MAJOR and
//       MIRROR sections → the confidential admin-configured Trading Lab
//       histogram defaults (users only ever see the literal "DEFAULT";
//       the numerical value is never displayed anywhere).
//   • CUSTOM — the user's own tick quantity, validated against the same
//     limits as the existing inputs, persisted per section under the
//     card's own localStorage key so changing one window NEVER touches
//     any other section or the general tick configuration — and vice
//     versa: the general history lives in the engine config and is never
//     read or written from a histogram card. The first switch to CUSTOM
//     pre-fills the neutral public 200-tick seed (HISTOGRAM_CUSTOM_DEFAULT_TICKS)
//     — never the confidential admin default — and the user can edit it
//     freely within the supported range.
//
// DATA INTEGRITY: every window is computed from the shared legitimate
// tick stream (the 20,000-tick history buffer maintained by
// useDigitStream) — real market ticks of the current market only, never
// padded, duplicated or substituted. There is NO fallback: while a
// confidential default cannot be resolved, the affected section renders
// an explicit configuration-unavailable state instead of calculating
// from anything other than the correct configured source.

export const CONFIRMATION_HISTORY_MIN = 0;
// Display form of the window ceiling for labels (matches the existing
// "Confirmation History (0 – 20,000)" convention).
const HISTOGRAM_WINDOW_MAX_LABEL = '20,000';
// The ONE open/collapsed storage namespace for the lab's histogram cards.
// Exported for Bubble Lab's Histograms section: its reused cards consume the
// SAME keys per contract family, so the expanded/collapsed state and every
// per-section window preference are BYTE-TO-BYTE IDENTICAL to the Trading
// Lab's display for each specified contract (one storage namespace, zero
// drift, no separate Bubble Lab copy).
export const HISTOGRAM_OPEN_STORAGE_PREFIX = 'digit_trading_lab_histogram_open.';
const CONFIRMATION_STORAGE_PREFIX = 'digit_trading_lab_histogram_confirmation.';
const PRIMARY_STORAGE_PREFIX = 'digit_trading_lab_histogram_primary.';
const OU_MAJOR_STORAGE_PREFIX = 'digit_trading_lab_histogram_ou_major.';
const OU_MIRROR_STORAGE_PREFIX = 'digit_trading_lab_histogram_ou_mirror.';

const deriveHistogramStorageKey = (persistenceKey: string, prefix: string, fallbackSuffix: string): string =>
    persistenceKey.startsWith(HISTOGRAM_OPEN_STORAGE_PREFIX)
        ? prefix + persistenceKey.slice(HISTOGRAM_OPEN_STORAGE_PREFIX.length)
        : `${persistenceKey}.${fallbackSuffix}`;

export const toConfirmationStorageKey = (persistenceKey: string): string =>
    deriveHistogramStorageKey(persistenceKey, CONFIRMATION_STORAGE_PREFIX, 'confirmation_history');

export const toPrimaryStorageKey = (persistenceKey: string): string =>
    deriveHistogramStorageKey(persistenceKey, PRIMARY_STORAGE_PREFIX, 'primary_window');

export const toOuMajorStorageKey = (persistenceKey: string): string =>
    deriveHistogramStorageKey(persistenceKey, OU_MAJOR_STORAGE_PREFIX, 'ou_major_window');

export const toOuMirrorStorageKey = (persistenceKey: string): string =>
    deriveHistogramStorageKey(persistenceKey, OU_MIRROR_STORAGE_PREFIX, 'ou_mirror_window');

export type THistogramWindowMode = 'default' | 'custom';

export type THistogramWindowPreference = {
    mode: THistogramWindowMode;
    /** Custom tick quantity — present once the user has entered one (a
     * fresh CUSTOM switch seeds the neutral public 200-tick default). */
    ticks?: number;
};

const normalizeHistogramWindow = (value: number, min: number): number => {
    if (!Number.isFinite(value)) return min;
    return Math.min(HISTOGRAM_WINDOW_MAX, Math.max(min, Math.round(value)));
};

// Reads a persisted window preference. The legacy format (a bare number,
// e.g. "150" under digit_trading_lab_histogram_confirmation.<view>) was
// the user's explicit choice under the old fixed-default model and is
// preserved as CUSTOM so no user configuration is ever lost or reset.
const readStoredWindowPreference = (storageKey: string, min: number): THistogramWindowPreference => {
    let stored: string | null = null;
    try {
        stored = window.localStorage.getItem(storageKey);
    } catch {
        return { mode: 'default' };
    }
    if (stored === null) return { mode: 'default' };
    if (stored.startsWith('{')) {
        try {
            const parsed = JSON.parse(stored) as THistogramWindowPreference;
            if (parsed?.mode === 'custom') {
                const ticks = Number(parsed.ticks);
                if (Number.isFinite(ticks)) return { mode: 'custom', ticks: normalizeHistogramWindow(ticks, min) };
            }
            return { mode: 'default' };
        } catch {
            return { mode: 'default' };
        }
    }
    const asNumber = Number(stored);
    if (Number.isFinite(asNumber)) return { mode: 'custom', ticks: normalizeHistogramWindow(asNumber, min) };
    return { mode: 'default' };
};

// Window-preference state. Lives in the CARD component (above
// CollapsibleCard's children) so it survives fold/unfold, and persists to
// the section's own localStorage key so it survives reloads and market
// switches. DEFAULT mode persists only the mode — never a resolved
// default value (the confidential admin default is never written to any
// client storage). The general history is never read or written here.
export const useHistogramWindowPreference = (
    storageKey: string,
    min: number
): {
    preference: THistogramWindowPreference;
    setMode: (mode: THistogramWindowMode) => void;
    setCustomTicks: (ticks: number) => void;
} => {
    const [preference, setPreference] = useState<THistogramWindowPreference>(() =>
        readStoredWindowPreference(storageKey, min)
    );
    const persist = (next: THistogramWindowPreference) => {
        setPreference(next);
        try {
            window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
            /* best-effort — the window still applies */
        }
    };
    const setMode = (mode: THistogramWindowMode) => {
        persist(
            mode === 'custom'
                ? { mode: 'custom', ticks: preference.ticks ?? HISTOGRAM_CUSTOM_DEFAULT_TICKS }
                : { mode: 'default' }
        );
    };
    const setCustomTicks = (ticks: number) => {
        persist({ mode: 'custom', ticks: normalizeHistogramWindow(ticks, min) });
    };
    return { preference, setMode, setCustomTicks };
};

// DEFAULT / CUSTOM window selector — the same native select + chevron
// treatment as the mirror/barrier selects, rendered INLINE right after
// its section's role badge (no dedicated row below the title). In
// CUSTOM mode the compact tick input appears beside it (the same
// editing conventions as the "Ticks to Analyse" input: local string
// state, clamped commit on every keystroke, display restored on blur).
// In DEFAULT mode nothing numeric is ever rendered — the confidential
// default is never disclosed.
// Exported for the Over & Under Automation tool's per-panel window
// controls (same markup, additive export — the original sections'
// behavior is unchanged).
export const HistogramWindowControl = ({
    mode,
    customTicks,
    min,
    onModeChange,
    onCustomTicksChange,
    selectAriaLabel,
    inputAriaLabel,
}: {
    mode: THistogramWindowMode;
    customTicks?: number;
    min: number;
    onModeChange: (mode: THistogramWindowMode) => void;
    onCustomTicksChange: (ticks: number) => void;
    selectAriaLabel: string;
    inputAriaLabel: string;
}) => {
    const [local, setLocal] = useState(customTicks === undefined ? '' : customTicks.toString());
    useEffect(() => {
        setLocal(customTicks === undefined ? '' : customTicks.toString());
    }, [customTicks]);

    return (
        <div className='dtl__histogram-window-control'>
            <span className='dtl__histogram-window-select-wrap'>
                <select
                    className='dtl__histogram-window-select'
                    value={mode}
                    aria-label={selectAriaLabel}
                    onChange={event => onModeChange(event.target.value === 'custom' ? 'custom' : 'default')}
                >
                    <option value='default'>DEFAULT</option>
                    <option value='custom'>CUSTOM</option>
                </select>
                <Icon icon='IcChevronDown' className='dtl__histogram-window-select-chevron' />
            </span>
            {mode === 'custom' ? (
                <>
                    <input
                        type='number'
                        className='dtl__histogram-window-input'
                        value={local}
                        min={min}
                        max={HISTOGRAM_WINDOW_MAX}
                        step={1}
                        aria-label={inputAriaLabel}
                        onChange={event => {
                            const raw = event.target.value;
                            setLocal(raw);
                            if (raw !== '') {
                                const parsed = parseInt(raw, 10);
                                if (!Number.isNaN(parsed)) onCustomTicksChange(parsed);
                            }
                        }}
                        onBlur={() => setLocal(customTicks === undefined ? '' : customTicks.toString())}
                    />
                    <span className='dtl__histogram-confirmation-suffix'>ticks</span>
                </>
            ) : null}
        </div>
    );
};

// Resolution of a section's effective window while the user is in
// DEFAULT mode and the default source is a confidential admin-configured
// value. No fallback: while the value is missing the section reports it
// instead of substituting any other quantity.
export type THistogramDefaultWindowResolution =
    | { kind: 'window'; window: number }
    | { kind: 'loading' }
    | { kind: 'unavailable' };

export const resolveHistogramDefaultWindow = (
    adminValue: number | null,
    status: TTradingLabHistogramDefaultsStatus
): THistogramDefaultWindowResolution => {
    if (adminValue !== null) return { kind: 'window', window: adminValue };
    return status === 'idle' || status === 'loading' ? { kind: 'loading' } : { kind: 'unavailable' };
};

const WINDOW_CUSTOM_EMPTY_MESSAGE = 'Enter a custom tick value.';
const WINDOW_CONFIG_LOADING_MESSAGE = 'Loading configuration...';
const WINDOW_CONFIG_UNAVAILABLE_MESSAGE = 'Default configuration unavailable.';

// Per-section empty-state message while a window cannot be resolved
// (DEFAULT source missing, or — defensively — CUSTOM without a quantity,
// which the neutral 200-tick seed makes unreachable through the normal
// control flows).
const histogramWindowEmptyMessage = (
    preference: THistogramWindowPreference,
    resolution: THistogramDefaultWindowResolution
): string | null => {
    if (preference.mode === 'custom') return preference.ticks === undefined ? WINDOW_CUSTOM_EMPTY_MESSAGE : null;
    if (resolution.kind === 'loading') return WINDOW_CONFIG_LOADING_MESSAGE;
    if (resolution.kind === 'unavailable') return WINDOW_CONFIG_UNAVAILABLE_MESSAGE;
    return null;
};

// Shared section shell for the PRIMARY / CONFIRMATION dual layout — a
// centered bold title with its role badge, matching the existing
// dual-section design language of the Over/Under histogram cards. The
// optional control (the section's DEFAULT/CUSTOM window selector) rides
// INLINE right after the badge instead of occupying a row of its own.
const HistogramSectionTitle = ({
    title,
    badge,
    control,
}: {
    title: string;
    badge: string;
    /** Inline control rendered right after the role badge. */
    control?: React.ReactNode;
}) => (
    <div className='dtl__histogram-section-title'>
        {title}
        <span className='dtl__histogram-role-badge'>{badge}</span>
        {control ?? null}
    </div>
);

// Footer note shared by the PRIMARY + CONFIRMATION cards.
const CONFIRMATION_FOOTNOTE =
    "Primary and Confirmation analyse independent tick windows — DEFAULT follows each section's configured source (Ticks to Analyse / the admin-configured default) and CUSTOM analyses your own tick quantity. Changing either never changes the other, and neither ever changes Ticks to Analyse.";

// Exported for the Over & Under Automation tool's dual-side histogram —
// the exact same vertical bar chart every other histogram card renders.
export const DistributionHistogram = ({
    bars,
    chartLabel,
    shadow,
}: {
    bars: HistogramBar[];
    chartLabel: string;
    shadow?: { afterColumn: number; percentage: number; label: string };
}) => {
    const ariaSummary = `${chartLabel}. ${bars
        .map(bar => `${bar.label}: ${bar.percentage.toFixed(1)} percent`)
        .join(', ')}.${shadow ? ` ${shadow.label}.` : ''}`;

    return (
        <div className='dtl__histogram' role='img' aria-label={ariaSummary}>
            <div className='dtl__histogram-headroom' aria-hidden='true' />
            <div className='dtl__histogram-axis' aria-hidden='true'>
                {GRIDLINE_VALUES.map(value => (
                    <span
                        key={value}
                        className='dtl__histogram-axis-label'
                        style={{ bottom: `${(value / SCALE_MAX) * 100}%` }}
                    >
                        {value}%
                    </span>
                ))}
            </div>
            <div className='dtl__histogram-grid'>
                {GRIDLINE_VALUES.map(value => (
                    <span
                        key={value}
                        className={classNames('dtl__histogram-gridline', {
                            'dtl__histogram-gridline--baseline': value === 0,
                        })}
                        style={{ bottom: `${(value / SCALE_MAX) * 100}%` }}
                    />
                ))}
                <div className={classNames('dtl__histogram-bars', { 'dtl__histogram-bars--with-shadow': shadow })}>
                    {bars.map((bar, index) => {
                        // 1:1 mapping on the fixed 0–100% scale — height always
                        // equals the bar's percentage, so it can only grow when
                        // the percentage grows and shrink when it shrinks.
                        const height = Math.max(0, Math.min(100, (bar.percentage / SCALE_MAX) * 100));
                        return (
                            <div
                                key={`${bar.label}-${index}`}
                                className={classNames('dtl__histogram-col', {
                                    'dtl__histogram-col--pair': bars.length <= 2,
                                })}
                            >
                                <span className='dtl__histogram-value' style={{ bottom: `calc(${height}% + 0.4rem)` }}>
                                    {bar.percentage.toFixed(1)}%
                                </span>
                                {shadow?.afterColumn === index && (
                                    <div
                                        aria-hidden='true'
                                        className='dtl__histogram-shadow'
                                        style={{ height: `${shadow.percentage}%`, color: bar.color }}
                                    >
                                        <span className='dtl__histogram-shadow-value'>
                                            {shadow.percentage.toFixed(1)}%
                                        </span>
                                    </div>
                                )}
                                <div
                                    className={classNames('dtl__histogram-bar', {
                                        [`dtl__histogram-bar--rank-${bar.rank}`]: bar.rank,
                                    })}
                                    style={{
                                        height: `${height}%`,
                                        ...(bar.color ? { background: bar.color } : {}),
                                    }}
                                />
                            </div>
                        );
                    })}
                </div>
            </div>
            <div className='dtl__histogram-labels'>
                {bars.map((bar, index) => (
                    <span
                        key={`${bar.label}-${index}`}
                        className={classNames('dtl__histogram-label', {
                            'dtl__histogram-label--pair': bars.length <= 2,
                        })}
                    >
                        {bar.label}
                    </span>
                ))}
            </div>
        </div>
    );
};

// ───────────── Over/Under barrier histograms (O / U / E) ─────────────
// Every Over/Under histogram shows exactly THREE bars against the
// prediction barrier: OVER (digit > barrier), UNDER (digit < barrier)
// and EQUAL (digit === barrier). The three percentages always sum to
// exactly 100% and the analysed count always equals the distribution's
// full tick window — no digit is dropped from the denominator.
//
// MIRROR PAIRS (single-barrier contexts — the basic Over/Under contract
// and the Over and Under Tool's manual mode): the card is split into TWO
// EQUAL sections replicating the dual-section design of the Advanced
// Over and Under Pro card, but built around the user's OWN prediction:
//   • MAJOR  — the user's chosen prediction, e.g. OVER 3. The section
//     always shows the LIVE prediction ("PREDICTING OVER 3" + MAJOR
//     badge) above a Data dropdown that can repoint ONLY the displayed
//     distribution to any prediction barrier (Over 0 … 8, Under 9 … 1) —
//     default: the prediction itself; custom: anything else, marked with
//     a CUSTOM chip. The actual prediction (what the bot purchases with)
//     is NEVER changed from the histogram — it stays configured in the
//     trading panel.
//   • MIRROR — configurable through a dropdown holding EVERY prediction
//     barrier (Over 0 … Over 8 and Under 9 … Under 1). By default it
//     mirrors the prediction — the opposite side at barrier 9 − N, e.g.
//     OVER 3 mirrors UNDER 6 — and it re-defaults automatically the
//     moment the user changes the prediction side or barrier. Until then
//     any dropdown pick stays put, so the user can compare e.g. OVER 1
//     vs OVER 2 or OVER 1 vs UNDER 3 on the same live distribution.
// The MAJOR section is visually dominant (direction-coloured border +
// tint + MAJOR badge, full-strength bars) while a MIRROR side stays
// clearly readable but subdued (dashed border, MIRROR badge, dimmed
// bars) — EXCEPT when the mirror is set to the prediction itself
// (e.g. Over 3 vs Over 3): both sides then render IDENTICALLY as
// majors, so the user can instantly differentiate the chosen side from
// the unchosen mirror side and measure the major side's strength
// against it.

export type OverUnderHistogramSection = {
    key: string;
    label: string;
    barrier: number;
    /** Full prediction title override, e.g. "OVER 3" (defaults to "LABEL · Barrier N"). */
    title?: string;
    /** Prediction direction of this section — drives the win-side strength line. */
    direction?: 'over' | 'under';
    /** Emphasis role: 'major' (user's chosen prediction) or 'mirror' (opposite side at 9 − N). */
    role?: 'major' | 'mirror';
    /**
     * Visual treatment override — when the mirror is set to the prediction
     * itself (Over 3 mirrored against Over 3) both sides render IDENTICALLY
     * as majors: solid direction-coloured box, full-strength bars.
     */
    emphasis?: 'major' | 'mirror';
    /** Direction colour used for the major highlight and role badges. */
    accent?: string;
    /**
     * Strength-line label override — when the MAJOR side displays custom
     * data (a barrier other than the prediction), the strength line reads
     * e.g. "Major data UNDER 5" instead of the prediction title.
     */
    strengthLabel?: string;
    /** Accessible chart-label override for custom major data ("data UNDER 5"). */
    chartTitle?: string;
};

export const buildOverUnderBars = (counts: number[], barrier: number) => {
    let overCount = 0;
    let underCount = 0;
    let equalCount = 0;
    counts.forEach((count, digit) => {
        if (digit > barrier) overCount += count;
        else if (digit < barrier) underCount += count;
        else equalCount += count;
    });
    const total = overCount + underCount + equalCount;
    if (!total) return null;
    return {
        sampleSize: total,
        bars: [
            { label: 'OVER', percentage: (overCount / total) * 100, color: OU_OVER_BAR_COLOR },
            { label: 'UNDER', percentage: (underCount / total) * 100, color: OU_UNDER_BAR_COLOR },
            { label: 'EQUAL', percentage: (equalCount / total) * 100, color: OU_EQUAL_BAR_COLOR },
        ],
    };
};

const ouAccentFor = (direction: 'over' | 'under') => (direction === 'over' ? OU_OVER_BAR_COLOR : OU_UNDER_BAR_COLOR);

// Digit-count distribution over the last `windowSize` real ticks of the
// shared stream — the same digit derivation as OverUnderPanel
// (q.toFixed(dp).slice(-1)). Returns null when no valid tick is
// available; the caller renders its empty state (never padded data).
export const computeDigitCounts = (
    quotes: number[],
    decimalPlaces: number | null,
    windowSize: number
): DistributionSnapshotLike | null => {
    if (windowSize <= 0 || !quotes.length || decimalPlaces === null) return null;
    const dp = decimalPlaces ?? 2;
    const relevant = quotes.slice(-windowSize);
    if (!relevant.length) return null;
    const counts = new Array(10).fill(0) as number[];
    let total = 0;
    relevant.forEach(quote => {
        const digit = Number(quote.toFixed(dp).slice(-1));
        if (Number.isInteger(digit) && digit >= 0 && digit <= 9) {
            counts[digit] += 1;
            total += 1;
        }
    });
    if (!total) return null;
    return { counts, percentages: [] as number[], sampleSize: total };
};

export const OU_MIRROR_FOOTNOTE =
    'Mirror = opposite side at barrier 9 - N (Over 0 mirrors Under 9 ... Over 8 mirrors Under 1).';

// ───────────── Configurable MIRROR barrier ─────────────
// The MIRROR side of a MAJOR vs MIRROR pair is user-configurable through
// a dropdown holding EVERY prediction barrier: Over 0 … Over 8 and
// Under 9 … Under 1. By default the mirror follows the prediction — the
// opposite side at barrier 9 − N (Over 3 mirrors Under 6) — and it
// re-defaults automatically the moment the user changes the prediction
// side or barrier. Until then any barrier picked from the dropdown stays
// put, so the user can compare e.g. OVER 1 vs OVER 2 or OVER 1 vs
// UNDER 3 against the same live distribution. Selecting the prediction
// itself (e.g. Over 3 mirrored against Over 3) renders both sides
// identically as majors.

export type MirrorBarrierSelection = {
    direction: 'over' | 'under';
    barrier: number;
};

// Every barrier offered by the mirror dropdown: all Over barriers
// (0 – 8) and all Under barriers (9 – 1).
const MIRROR_OVER_BARRIERS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const MIRROR_UNDER_BARRIERS = [9, 8, 7, 6, 5, 4, 3, 2, 1];

const mirrorOptionKey = (direction: 'over' | 'under', barrier: number) => `${direction}:${barrier}`;

const parseMirrorOptionKey = (key: string): MirrorBarrierSelection | null => {
    const separator = key.indexOf(':');
    if (separator < 0) return null;
    const direction = key.slice(0, separator);
    const barrier = Number(key.slice(separator + 1));
    if ((direction !== 'over' && direction !== 'under') || !Number.isInteger(barrier) || barrier < 0 || barrier > 9) {
        return null;
    }
    return { direction, barrier };
};

const clampBarrier = (barrier: number) => Math.max(0, Math.min(9, Math.round(barrier)));

// Default mirror of a prediction: the opposite side at barrier 9 − N.
export const defaultMirrorOf = (prediction: 'over' | 'under', barrier: number): MirrorBarrierSelection => ({
    direction: prediction === 'over' ? 'under' : 'over',
    barrier: 9 - clampBarrier(barrier),
});

const sameMirrorSelection = (
    left: MirrorBarrierSelection | null | undefined,
    right: MirrorBarrierSelection | null | undefined
) => Boolean(left && right && left.direction === right.direction && left.barrier === right.barrier);

// Mirror-barrier dropdown state. A custom selection survives ticks, card
// folds and market switches, but resets to the DEFAULT mirror the moment
// the prediction side or effective barrier changes (manual edit,
// ranked-digit resolution, prediction flip) — "first mirror by default,
// then leave the user to override".
// Lifted to the lab so the lab-level render and this card receive the
// identical state object.
export const useMirrorBarrierSelection = (
    prediction: 'over' | 'under' | null | undefined,
    barrier: number
): {
    mirrorSelection: MirrorBarrierSelection | null;
    setMirrorSelection: (selection: MirrorBarrierSelection) => void;
} => {
    const predictionKey = prediction ? `${prediction}:${clampBarrier(barrier)}` : null;
    const [state, setState] = useState<{ predictionKey: string | null; custom: MirrorBarrierSelection | null }>({
        predictionKey: null,
        custom: null,
    });
    // Adjust during render (React's recommended pattern for prop-derived
    // state): a changed prediction key synchronously drops the custom
    // selection, so the mirror never flashes a stale custom barrier
    // against a freshly changed prediction.
    if (state.predictionKey !== predictionKey) {
        setState({ predictionKey, custom: null });
    }
    return {
        mirrorSelection: prediction
            ? ((state.predictionKey === predictionKey ? state.custom : null) ?? defaultMirrorOf(prediction, barrier))
            : null,
        setMirrorSelection: (selection: MirrorBarrierSelection) => setState({ predictionKey, custom: selection }),
    };
};

// Major-DATA barrier dropdown state — the analysis-only companion of the
// mirror dropdown. The MAJOR section's histogram can display the
// distribution of ANY prediction barrier (a "what if" view — e.g.
// analysing the more risky Under 5 while purchasing the less risky
// Over 3 configured in the panel), while the actual prediction — the
// side + barrier the bot purchases with — stays completely untouched.
// By default the data follows the prediction itself; a custom selection
// survives ticks, card folds and market switches, and resets to the
// prediction the moment the prediction side or effective barrier changes
// (manual edit, ranked-digit resolution, prediction flip).
// Lifted alongside useMirrorBarrierSelection.
export const useMajorDataSelection = (
    prediction: 'over' | 'under' | null | undefined,
    barrier: number
): {
    majorDataSelection: MirrorBarrierSelection | null;
    setMajorDataSelection: (selection: MirrorBarrierSelection) => void;
} => {
    const predictionKey = prediction ? `${prediction}:${clampBarrier(barrier)}` : null;
    const [state, setState] = useState<{ predictionKey: string | null; custom: MirrorBarrierSelection | null }>({
        predictionKey: null,
        custom: null,
    });
    // Adjust during render (same pattern as the mirror hook): a changed
    // prediction key synchronously drops the custom data selection, so
    // the major histogram never flashes a stale custom barrier against
    // a freshly changed prediction.
    if (state.predictionKey !== predictionKey) {
        setState({ predictionKey, custom: null });
    }
    return {
        majorDataSelection: prediction
            ? ((state.predictionKey === predictionKey ? state.custom : null) ?? {
                  direction: prediction,
                  barrier: clampBarrier(barrier),
              })
            : null,
        setMajorDataSelection: (selection: MirrorBarrierSelection) => setState({ predictionKey, custom: selection }),
    };
};

// The shared barrier dropdown — every prediction barrier in one menu:
// Over 0 … Over 8 and Under 9 … Under 1 (plus the degenerate Over 9 /
// Under 0, listed only while they are the active value of an edge
// prediction). Used as the MIRROR side's live title AND as the MAJOR
// side's Data selector — it always shows the live barrier (default or
// custom) of whichever side it drives.
const BarrierSelect = ({
    value,
    onChange,
    wrapClassName,
    selectClassName,
    chevronClassName,
    ariaLabel,
    directions,
}: {
    value: MirrorBarrierSelection;
    onChange: (selection: MirrorBarrierSelection) => void;
    wrapClassName: string;
    selectClassName: string;
    chevronClassName: string;
    ariaLabel: string;
    /** Optional scope filter (additive): render ONLY the listed
     * directions' optgroups — e.g. the Over & Under Automation panels
     * scope each panel's selects to that panel's side. Undefined (the
     * original behavior) renders both Over and Under optgroups. */
    directions?: Array<'over' | 'under'>;
}) => {
    const selectId = useId();
    const showOver = !directions || directions.includes('over');
    const showUnder = !directions || directions.includes('under');
    const overBarriers =
        value.direction === 'over' && value.barrier === 9 ? [...MIRROR_OVER_BARRIERS, 9] : MIRROR_OVER_BARRIERS;
    const underBarriers =
        value.direction === 'under' && value.barrier === 0 ? [...MIRROR_UNDER_BARRIERS, 0] : MIRROR_UNDER_BARRIERS;
    return (
        <span className={wrapClassName}>
            <select
                id={selectId}
                className={selectClassName}
                value={mirrorOptionKey(value.direction, value.barrier)}
                aria-label={ariaLabel}
                onChange={event => {
                    const parsed = parseMirrorOptionKey(event.target.value);
                    if (parsed) onChange(parsed);
                }}
            >
                {showOver && (
                    <optgroup label='Over'>
                        {overBarriers.map(barrier => (
                            <option key={mirrorOptionKey('over', barrier)} value={mirrorOptionKey('over', barrier)}>
                                {`Over ${barrier}`}
                            </option>
                        ))}
                    </optgroup>
                )}
                {showUnder && (
                    <optgroup label='Under'>
                        {underBarriers.map(barrier => (
                            <option key={mirrorOptionKey('under', barrier)} value={mirrorOptionKey('under', barrier)}>
                                {`Under ${barrier}`}
                            </option>
                        ))}
                    </optgroup>
                )}
            </select>
            <Icon icon='IcChevronDown' className={chevronClassName} />
        </span>
    );
};

// Exported for the Over & Under Automation panels — the exact original
// histogram barrier dropdown (identical classes and option list), with
// the optional side-scope filter for side-fixed panels.
export { BarrierSelect };

// The MAJOR section's live control — the actual prediction, then the
// data barrier. The prediction line ("PREDICTING OVER 3" + MAJOR badge)
// is the user's REAL configured prediction and is never editable here:
// the bot always purchases with the panel-configured prediction barrier.
// The section's DEFAULT/CUSTOM window selector rides INLINE right after
// the MAJOR badge. The Data dropdown below it switches ONLY the
// distribution displayed in the major histogram — default: the
// prediction itself; custom: any barrier (Over 0 … 8, Under 9 … 1),
// marked with a CUSTOM chip so the split between "predicting X" and
// "viewing data Y" is instantly visible at first glance.
const MajorDataControl = ({
    prediction,
    barrier,
    dataSelection,
    onChangeDataSelection,
    windowControl,
}: {
    prediction: 'over' | 'under';
    barrier: number;
    dataSelection: MirrorBarrierSelection;
    onChangeDataSelection: (selection: MirrorBarrierSelection) => void;
    /** DEFAULT/CUSTOM window selector rendered inline right after the MAJOR badge. */
    windowControl?: React.ReactNode;
}) => {
    const clamped = clampBarrier(barrier);
    const isCustom = dataSelection.direction !== prediction || dataSelection.barrier !== clamped;
    const accent = ouAccentFor(prediction);
    return (
        <span className='dtl__histogram-major-control'>
            <span className='dtl__histogram-major-prediction-row'>
                <span className='dtl__histogram-major-prediction' style={{ color: accent }}>
                    {`PREDICTING ${prediction.toUpperCase()} ${clamped}`}
                </span>
                <span
                    className={classNames('dtl__histogram-role-badge', 'dtl__histogram-role-badge--major')}
                    style={{ color: accent, borderColor: `${accent}66`, background: `${accent}1a` }}
                >
                    MAJOR
                </span>
                {windowControl ?? null}
            </span>
            <span className='dtl__histogram-major-data-row'>
                <span className='dtl__histogram-major-data-label'>Data</span>
                <BarrierSelect
                    value={dataSelection}
                    onChange={onChangeDataSelection}
                    wrapClassName='dtl__histogram-major-select-wrap'
                    selectClassName='dtl__histogram-major-select'
                    chevronClassName='dtl__histogram-major-select-chevron'
                    ariaLabel='Major data barrier'
                />
                {isCustom ? <span className='dtl__histogram-major-custom-chip'>CUSTOM</span> : null}
            </span>
        </span>
    );
};

// Subtitle suffix for a MAJOR side displaying custom data — the card
// header keeps the prediction identity first and notes the data barrier
// in brackets, e.g. "OVER 3 (data UNDER 5) vs UNDER 6 · 1000 of 1000 ticks".
const majorDataSuffix = (
    prediction: 'over' | 'under' | null | undefined,
    barrier: number,
    dataSelection: MirrorBarrierSelection | null | undefined
): string => {
    if (!prediction || !dataSelection) return '';
    const clamped = clampBarrier(barrier);
    if (dataSelection.direction === prediction && dataSelection.barrier === clamped) return '';
    return ` (data ${dataSelection.direction.toUpperCase()} ${dataSelection.barrier})`;
};

// Footer note for MAJOR vs MIRROR cards — reflects the LIVE mirror mode:
// the default mirror (9 − N rule), a custom dropdown selection, or the
// identical case where the mirror matches the prediction itself.
const mirrorFooterFor = (
    prediction: 'over' | 'under' | null | undefined,
    barrier: number,
    mirrorSelection: MirrorBarrierSelection | null
): React.ReactNode => {
    if (!prediction || !mirrorSelection) return null;
    if (sameMirrorSelection(mirrorSelection, { direction: prediction, barrier: clampBarrier(barrier) })) {
        return `Mirror = your prediction (${mirrorSelection.direction.toUpperCase()} ${mirrorSelection.barrier}): both sides are identical majors.`;
    }
    if (sameMirrorSelection(mirrorSelection, defaultMirrorOf(prediction, barrier))) {
        return OU_MIRROR_FOOTNOTE;
    }
    return `Mirror is custom-set to ${mirrorSelection.direction.toUpperCase()} ${mirrorSelection.barrier} — changing the prediction side or barrier restores the default mirror.`;
};

// Combined footer for the MAJOR vs MIRROR cards — reflects BOTH live
// dropdown modes: the MAJOR side's data barrier (default: the prediction
// itself; custom: any barrier picked from the major Data dropdown, with
// an explicit reminder that the bot always uses the configured
// prediction barrier) followed by the mirror note.
const ouPairFooterFor = (
    prediction: 'over' | 'under' | null | undefined,
    barrier: number,
    majorDataSelection: MirrorBarrierSelection | null | undefined,
    mirrorSelection: MirrorBarrierSelection | null
): React.ReactNode => {
    if (!prediction) return null;
    const clamped = clampBarrier(barrier);
    const majorNote =
        majorDataSelection && (majorDataSelection.direction !== prediction || majorDataSelection.barrier !== clamped)
            ? `Major data is custom (${majorDataSelection.direction.toUpperCase()} ${majorDataSelection.barrier}) — your prediction stays ${prediction.toUpperCase()} ${clamped}; the bot always uses your configured prediction barrier.`
            : `Major data = your prediction (${prediction.toUpperCase()} ${clamped}).`;
    const mirrorNote = mirrorFooterFor(prediction, barrier, mirrorSelection);
    return mirrorNote ? `${majorNote} ${mirrorNote}` : majorNote;
};

// Builds the MAJOR + MIRROR section pair for a single-barrier prediction.
// Default mirror rule: Over X mirrors Under 9 − X (Over 0 ↔ Under 9 …
// Over 8 ↔ Under 1); `mirrorSelection` overrides it with any barrier the
// user picked from the mirror dropdown. When no side has been chosen yet,
// the pair renders NEUTRALLY (no MAJOR/MIRROR emphasis) so the card never
// invents a prediction — a hint tells the user to pick Over or Under to
// highlight their major side.
export const buildOverUnderMirrorSections = (
    prediction: 'over' | 'under' | null | undefined,
    barrier: number,
    mirrorSelection?: MirrorBarrierSelection | null,
    majorDataSelection?: MirrorBarrierSelection | null
): OverUnderHistogramSection[] => {
    const clamped = clampBarrier(barrier);
    const mirror = 9 - clamped;
    if (prediction === 'over' || prediction === 'under') {
        const opposite = prediction === 'over' ? 'under' : 'over';
        const selection = mirrorSelection ?? { direction: opposite, barrier: mirror };
        // Mirroring the prediction itself (e.g. Over 3 vs Over 3): both
        // sides render IDENTICALLY as majors — same solid direction-
        // coloured box, same accent, full-strength bars on both sections.
        const identical = selection.direction === prediction && selection.barrier === clamped;
        // MAJOR data view — defaults to the prediction itself. A custom
        // selection swaps ONLY the displayed distribution (barrier +
        // win-side direction for the strength line); the prediction
        // identity (title, accent, MAJOR badge) always stays the user's
        // configured prediction — the bot never trades off the histogram.
        const data = majorDataSelection ?? { direction: prediction, barrier: clamped };
        const dataIsPrediction = data.direction === prediction && data.barrier === clamped;
        const dataTitle = `data ${data.direction.toUpperCase()} ${data.barrier}`;
        return [
            {
                key: 'major',
                label: prediction.toUpperCase(),
                title: `${prediction.toUpperCase()} ${clamped}`,
                barrier: data.barrier,
                direction: data.direction,
                role: 'major',
                accent: ouAccentFor(prediction),
                ...(dataIsPrediction ? {} : { strengthLabel: dataTitle, chartTitle: dataTitle }),
            },
            {
                key: 'mirror',
                label: selection.direction.toUpperCase(),
                title: `${selection.direction.toUpperCase()} ${selection.barrier}`,
                barrier: selection.barrier,
                direction: selection.direction,
                role: 'mirror',
                emphasis: identical ? 'major' : 'mirror',
                accent: ouAccentFor(selection.direction),
            },
        ];
    }
    return [
        { key: 'over-side', label: 'OVER', title: `OVER ${clamped}`, barrier: clamped, direction: 'over' },
        { key: 'under-side', label: 'UNDER', title: `UNDER ${mirror}`, barrier: mirror, direction: 'under' },
    ];
};

// Basic Over/Under contract — consumes the shared tick stream (same
// source as OverUnderPanel) and resolves the effective prediction
// barrier exactly like the trade logic: the manual barrier value, or
// the ranked digit resolved from the same tick window when the config
// is in Ranked Digit mode. The card is split into TWO EQUAL sections —
// the MAJOR side (the user's chosen Over/Under prediction from the
// Over/Under Trading panel) and its MIRROR (default: the opposite side
// at barrier 9 − N; configurable to ANY prediction barrier via the
// mirror dropdown, re-defaulting whenever the prediction changes) — so
// the user can measure the strength of their major side against any
// mirror side in real time. The MAJOR side's Data dropdown can
// additionally repoint ONLY the displayed distribution to any barrier
// (default: the prediction itself) — the actual prediction barrier the
// bot purchases with is never changed from the histogram.

export type TBarrierSelectionState = {
    value: MirrorBarrierSelection | null;
    set: (selection: MirrorBarrierSelection) => void;
};

export const OverUnderHistogramCard = ({
    tickCount,
    barrier,
    barrierMode,
    barrierRank,
    prediction,
    persistenceKey,
    /** Controlled selection state lifted by the lab — when provided, the
     * card mirrors it exactly (the lab shares this state across its
     * Over/Under render). */
    mirrorSelectionState,
    majorDataSelectionState,
}: {
    tickCount: number;
    barrier: number;
    barrierMode: 'manual' | 'ranked';
    barrierRank: PercentageRank;
    prediction?: 'over' | 'under' | null;
    persistenceKey: string;
    mirrorSelectionState?: TBarrierSelectionState;
    majorDataSelectionState?: TBarrierSelectionState;
}) => {
    const { quotes, decimalPlaces, isLoading, error } = useDigitAnalysisContext();
    const { status: defaultsStatus, getValue } = useTradingLabHistogramDefaults();

    // Independent window preferences — the MAJOR and MIRROR sections
    // never share state, and neither ever touches the general tick
    // configuration (which keeps driving the barrier resolution below
    // exactly like the trade logic).
    const {
        preference: majorPreference,
        setMode: setMajorMode,
        setCustomTicks: setMajorCustomTicks,
    } = useHistogramWindowPreference(toOuMajorStorageKey(persistenceKey), HISTOGRAM_WINDOW_MIN);
    const {
        preference: mirrorPreference,
        setMode: setMirrorMode,
        setCustomTicks: setMirrorCustomTicks,
    } = useHistogramWindowPreference(toOuMirrorStorageKey(persistenceKey), HISTOGRAM_WINDOW_MIN);

    // MAJOR / MIRROR windows — DEFAULT resolves each side independently
    // from its confidential admin-configured Trading Lab default (never
    // displayed); CUSTOM analyses the user's own quantity.
    const ouMajorDefault = getValue('ouMajor');
    const ouMinorDefault = getValue('ouMinor');
    const majorResolution = useMemo<THistogramDefaultWindowResolution>(
        () =>
            majorPreference.mode === 'custom'
                ? majorPreference.ticks !== undefined
                    ? { kind: 'window', window: majorPreference.ticks }
                    : { kind: 'unavailable' }
                : resolveHistogramDefaultWindow(ouMajorDefault, defaultsStatus),
        [majorPreference, ouMajorDefault, defaultsStatus]
    );
    const mirrorResolution = useMemo<THistogramDefaultWindowResolution>(
        () =>
            mirrorPreference.mode === 'custom'
                ? mirrorPreference.ticks !== undefined
                    ? { kind: 'window', window: mirrorPreference.ticks }
                    : { kind: 'unavailable' }
                : resolveHistogramDefaultWindow(ouMinorDefault, defaultsStatus),
        [mirrorPreference, ouMinorDefault, defaultsStatus]
    );
    const majorWindow = majorResolution.kind === 'window' ? majorResolution.window : null;
    const mirrorWindow = mirrorResolution.kind === 'window' ? mirrorResolution.window : null;

    // Effective barrier — identical to the trade logic (manual barrier,
    // or the ranked digit resolved over the same general tick window).
    // Kept separate from the section builder so the mirror dropdown
    // state can key off the EFFECTIVE barrier (ranked mode resolves it
    // live from the stream). The histogram windows above never influence
    // the barrier resolution, and vice versa.
    const effectiveBarrier = useMemo(() => {
        if (!quotes.length || decimalPlaces === null) return barrier;
        const dp = decimalPlaces ?? 2;
        const relevant = quotes.slice(-tickCount);
        if (!relevant.length) return barrier;
        // Same digit derivation as OverUnderPanel (q.toFixed(dp).slice(-1)).
        const digits = relevant.map(quote => Number(quote.toFixed(dp).slice(-1)));
        let resolved = barrier;
        if (barrierMode === 'ranked') {
            try {
                const ranked = getRankedDigitsFromDigits(digits, tickCount, barrierRank);
                if (ranked && ranked.length > 0 && typeof ranked[0] === 'number') resolved = ranked[0];
            } catch {
                /* fall through to the manual barrier value */
            }
        }
        return resolved;
    }, [quotes, decimalPlaces, tickCount, barrier, barrierMode, barrierRank]);

    const mirrorState = useMirrorBarrierSelection(prediction, effectiveBarrier);
    const majorDataState = useMajorDataSelection(prediction, effectiveBarrier);
    const mirrorSelection = mirrorSelectionState ? mirrorSelectionState.value : mirrorState.mirrorSelection;
    const setMirrorSelection = mirrorSelectionState ? mirrorSelectionState.set : mirrorState.setMirrorSelection;
    const majorDataSelection = majorDataSelectionState
        ? majorDataSelectionState.value
        : majorDataState.majorDataSelection;
    const setMajorDataSelection = majorDataSelectionState
        ? majorDataSelectionState.set
        : majorDataState.setMajorDataSelection;

    // Independent per-section distributions, each computed from the
    // shared real-time tick stream over its OWN window — never padded,
    // never substituted, and reset by the stream itself on market switch.
    const majorDistribution = useMemo(
        () => (majorWindow === null ? null : computeDigitCounts(quotes, decimalPlaces, majorWindow)),
        [quotes, decimalPlaces, majorWindow]
    );
    const mirrorDistribution = useMemo(
        () => (mirrorWindow === null ? null : computeDigitCounts(quotes, decimalPlaces, mirrorWindow)),
        [quotes, decimalPlaces, mirrorWindow]
    );

    const prepared = useMemo(() => {
        const sections = buildOverUnderMirrorSections(
            prediction,
            effectiveBarrier,
            mirrorSelection,
            majorDataSelection
        );
        const majorTitle = sections[0].title ?? `Barrier ${effectiveBarrier}`;
        const mirrorTitle = sections[1]?.title ?? '';
        const majorPart =
            majorPreference.mode === 'custom' && majorPreference.ticks !== undefined
                ? `Major ${majorDistribution?.sampleSize ?? 0} of ${majorPreference.ticks} ticks`
                : 'Major DEFAULT';
        const mirrorPart =
            mirrorPreference.mode === 'custom' && mirrorPreference.ticks !== undefined
                ? `Mirror ${mirrorDistribution?.sampleSize ?? 0} of ${mirrorPreference.ticks} ticks`
                : 'Mirror DEFAULT';
        const distributionByKey: Record<string, DistributionSnapshotLike> = {};
        if (majorDistribution) distributionByKey[sections[0].key] = majorDistribution;
        if (mirrorDistribution && sections[1]) distributionByKey[sections[1].key] = mirrorDistribution;
        const emptyMessageByKey: Record<string, string> = {};
        const majorEmpty = histogramWindowEmptyMessage(majorPreference, majorResolution);
        if (majorEmpty) emptyMessageByKey[sections[0].key] = majorEmpty;
        const mirrorEmpty = histogramWindowEmptyMessage(mirrorPreference, mirrorResolution);
        if (mirrorEmpty && sections[1]) emptyMessageByKey[sections[1].key] = mirrorEmpty;
        return {
            sections,
            distributionByKey,
            emptyMessageByKey,
            subtitle: `${majorTitle}${majorDataSuffix(prediction, effectiveBarrier, majorDataSelection)} vs ${mirrorTitle} · ${majorPart} · ${mirrorPart}`,
        };
    }, [
        prediction,
        effectiveBarrier,
        mirrorSelection,
        majorDataSelection,
        majorPreference,
        mirrorPreference,
        majorResolution,
        mirrorResolution,
        majorDistribution,
        mirrorDistribution,
    ]);

    const footer =
        ouPairFooterFor(prediction, effectiveBarrier, majorDataSelection, mirrorSelection) ??
        'Select Over or Under in the Over/Under Trading panel to highlight your major side.';

    // Whole-card empty message — when neither window can resolve, the
    // configuration state (never a fabricated dataset) is what the user
    // must see.
    const anyWindow = majorWindow !== null || mirrorWindow !== null;
    const emptyMessage = !anyWindow
        ? defaultsStatus === 'idle' || defaultsStatus === 'loading'
            ? WINDOW_CONFIG_LOADING_MESSAGE
            : WINDOW_CONFIG_UNAVAILABLE_MESSAGE
        : isLoading
          ? 'Loading...'
          : (error ?? 'Waiting for data...');

    // DEFAULT/CUSTOM window selectors — rendered INLINE right after each
    // section's role badge: the MAJOR selector rides inside the major
    // control (immediately after its MAJOR badge) whenever a prediction
    // is live, and after the static title's badge otherwise; the MIRROR
    // selector always follows the MIRROR badge in the title row. Neither
    // ever occupies a dedicated row below the title.
    const majorWindowControl = prepared.sections[0] ? (
        <HistogramWindowControl
            mode={majorPreference.mode}
            customTicks={majorPreference.ticks}
            min={HISTOGRAM_WINDOW_MIN}
            onModeChange={setMajorMode}
            onCustomTicksChange={setMajorCustomTicks}
            selectAriaLabel='Major histogram tick source'
            inputAriaLabel={`Custom major histogram ticks (${HISTOGRAM_WINDOW_MIN} – ${HISTOGRAM_WINDOW_MAX_LABEL})`}
        />
    ) : null;
    const mirrorWindowControl = prepared.sections[1] ? (
        <HistogramWindowControl
            mode={mirrorPreference.mode}
            customTicks={mirrorPreference.ticks}
            min={HISTOGRAM_WINDOW_MIN}
            onModeChange={setMirrorMode}
            onCustomTicksChange={setMirrorCustomTicks}
            selectAriaLabel='Mirror histogram tick source'
            inputAriaLabel={`Custom mirror histogram ticks (${HISTOGRAM_WINDOW_MIN} – ${HISTOGRAM_WINDOW_MAX_LABEL})`}
        />
    ) : null;

    return (
        <OverUnderBarrierHistogramCard
            sections={prepared.sections}
            sectionDistributions={prepared.distributionByKey}
            tickCount={tickCount}
            persistenceKey={persistenceKey}
            subtitle={prepared.subtitle}
            footer={footer}
            emptyMessage={emptyMessage}
            sectionEmptyMessages={prepared.emptyMessageByKey}
            windowControls={{
                ...(majorWindowControl && prepared.sections[0]
                    ? { [prepared.sections[0].key]: majorWindowControl }
                    : {}),
                ...(mirrorWindowControl && prepared.sections[1]
                    ? { [prepared.sections[1].key]: mirrorWindowControl }
                    : {}),
            }}
            mirrorControl={
                prediction && mirrorSelection ? (
                    <BarrierSelect
                        value={mirrorSelection}
                        onChange={setMirrorSelection}
                        wrapClassName='dtl__histogram-mirror-select-wrap'
                        selectClassName='dtl__histogram-mirror-select'
                        chevronClassName='dtl__histogram-mirror-select-chevron'
                        ariaLabel='Mirror barrier'
                    />
                ) : undefined
            }
            majorControl={
                prediction && majorDataSelection ? (
                    <MajorDataControl
                        prediction={prediction}
                        barrier={effectiveBarrier}
                        dataSelection={majorDataSelection}
                        onChangeDataSelection={setMajorDataSelection}
                        windowControl={majorWindowControl}
                    />
                ) : undefined
            }
        />
    );
};

// Generic barrier histogram card driven by pre-resolved sections.
// One section renders a single full-width histogram; two sections split
// the card into TWO EQUAL columns (e.g. one for the Over barrier and one
// for the Under barrier), each with its own three O/U/E bars computed
// from the same real-time distribution of the current market.
// Sections carrying a MAJOR/MIRROR role get the emphasis treatment:
// the MAJOR side (user's chosen prediction) is boxed with its direction
// colour and a MAJOR badge, while the MIRROR side is dashed, dimmed and
// badged MIRROR — instantly differentiable at a glance. A mirror set to
// the prediction itself renders IDENTICALLY as a major instead. When a
// `mirrorControl` is provided (the mirror barrier dropdown), it replaces
// the MIRROR section's static title with the live dropdown; when a
// `majorControl` is provided (the prediction line + Data dropdown), it
// replaces the MAJOR section's static title — carrying its own MAJOR
// badge — so the actual prediction stays vivid while the Data dropdown
// switches only the displayed distribution.

type OverUnderBarsResult = ReturnType<typeof buildOverUnderBars>;

const sectionWinPercentage = (
    section: OverUnderHistogramSection,
    result: NonNullable<OverUnderBarsResult>
): number | null => {
    if (section.direction === 'over') return result.bars[0].percentage;
    if (section.direction === 'under') return result.bars[1].percentage;
    return null;
};

export const OverUnderBarrierHistogramCard = ({
    sections,
    distribution,
    sectionDistributions,
    tickCount,
    persistenceKey,
    subtitle,
    footer,
    emptyMessage = 'Waiting for data...',
    sectionEmptyMessages,
    windowControls,
    mirrorControl,
    majorControl,
}: {
    sections: OverUnderHistogramSection[];
    /** Shared distribution analysed by every section (single-window consumers). */
    distribution?: DistributionSnapshotLike;
    /**
     * Per-section distributions — a section whose key is present here
     * analyses its OWN independent tick window; sections without an
     * entry fall back to the shared `distribution`. When a section has
     * neither, it renders its empty state (never another section's data).
     */
    sectionDistributions?: Record<string, DistributionSnapshotLike>;
    tickCount: number;
    persistenceKey: string;
    subtitle?: string;
    footer?: React.ReactNode;
    emptyMessage?: string;
    /** Per-section empty-state overrides (e.g. configuration states). */
    sectionEmptyMessages?: Record<string, string>;
    /** Per-section DEFAULT/CUSTOM window controls rendered inline right after the section's role badge. */
    windowControls?: Record<string, React.ReactNode>;
    /** Live barrier dropdown rendered as the MIRROR section's title (configurable mirror). */
    mirrorControl?: React.ReactNode;
    /** Prediction line + Data dropdown rendered as the MAJOR section's title (analysis-only data view). */
    majorControl?: React.ReactNode;
}) => {
    const results = useMemo(
        () =>
            sections.map(section => {
                const sectionDistribution = sectionDistributions?.[section.key] ?? distribution;
                return {
                    section,
                    result: sectionDistribution?.counts?.length
                        ? buildOverUnderBars(sectionDistribution.counts, section.barrier)
                        : null,
                };
            }),
        [sections, distribution, sectionDistributions]
    );
    const sampleSize = results.find(item => item.result)?.result?.sampleSize ?? 0;
    const isDual = sections.length === 2;

    // Win-side strength line for MAJOR vs MIRROR cards: each side's
    // directional bar (the OVER bar for an Over prediction, the UNDER bar
    // for an Under prediction) is that side's winning percentage, so the
    // line reads the major side's strength directly against its mirror.
    const major = results.find(item => item.section.role === 'major');
    const mirror = results.find(item => item.section.role === 'mirror');
    const strengthLine =
        major?.result && mirror?.result ? (
            <div className='dtl__histogram-strength' role='status'>
                <span
                    className='dtl__histogram-strength-item'
                    style={major.section.accent ? { color: major.section.accent } : undefined}
                >
                    {`Major ${major.section.strengthLabel ?? major.section.title}: ${(sectionWinPercentage(major.section, major.result) ?? 0).toFixed(1)}%`}
                </span>
                <span className='dtl__histogram-strength-sep' aria-hidden='true'>
                    ·
                </span>
                <span
                    className='dtl__histogram-strength-item dtl__histogram-strength-item--mirror'
                    style={mirror.section.accent ? { color: mirror.section.accent } : undefined}
                >
                    {`Mirror ${mirror.section.title}: ${(sectionWinPercentage(mirror.section, mirror.result) ?? 0).toFixed(1)}%`}
                </span>
            </div>
        ) : null;

    return (
        <CollapsibleCard
            title='Over/Under Histogram'
            subtitle={subtitle ?? `${sampleSize} of ${tickCount} ticks`}
            defaultOpen={false}
            persistenceKey={persistenceKey}
            className='dtl__histogram-card'
        >
            {sampleSize > 0 ? (
                <>
                    <div className={classNames('dtl__histogram-dual', { 'dtl__histogram-dual--single': !isDual })}>
                        {results.map(({ section, result }) => {
                            // Visual treatment: normally the section's role, but a
                            // mirror set to the prediction itself renders
                            // IDENTICALLY as a major (emphasis override).
                            const emphasis = section.emphasis ?? section.role;
                            return (
                                <div
                                    key={section.key}
                                    className={classNames('dtl__histogram-dual-section', {
                                        [`dtl__histogram-dual-section--${emphasis}`]: emphasis,
                                    })}
                                    style={
                                        emphasis === 'major' && section.accent
                                            ? { borderColor: section.accent, background: `${section.accent}14` }
                                            : undefined
                                    }
                                >
                                    <div className='dtl__histogram-section-title'>
                                        {section.role === 'major' && majorControl ? (
                                            // The major control carries its own MAJOR badge
                                            // (prediction line + Data dropdown) with the
                                            // section's window control inline right
                                            // after that badge.
                                            majorControl
                                        ) : (
                                            <>
                                                {section.role === 'mirror' && mirrorControl
                                                    ? mirrorControl
                                                    : (section.title ??
                                                      `${section.label} · Barrier ${section.barrier}`)}
                                                {section.role ? (
                                                    <span
                                                        className={classNames(
                                                            'dtl__histogram-role-badge',
                                                            `dtl__histogram-role-badge--${section.role}`
                                                        )}
                                                        style={
                                                            emphasis === 'major' && section.accent
                                                                ? {
                                                                      color: section.accent,
                                                                      borderColor: `${section.accent}66`,
                                                                      background: `${section.accent}1a`,
                                                                  }
                                                                : undefined
                                                        }
                                                    >
                                                        {section.role === 'major' ? 'MAJOR' : 'MIRROR'}
                                                    </span>
                                                ) : null}
                                                {windowControls?.[section.key] ? windowControls[section.key] : null}
                                            </>
                                        )}
                                    </div>
                                    {result ? (
                                        <DistributionHistogram
                                            bars={result.bars}
                                            chartLabel={`${section.chartTitle ?? section.title ?? section.label} barrier ${section.barrier} over versus under versus equal distribution histogram`}
                                        />
                                    ) : (
                                        <HistogramEmptyState
                                            message={sectionEmptyMessages?.[section.key] ?? 'Waiting for data...'}
                                        />
                                    )}
                                </div>
                            );
                        })}
                    </div>
                    {strengthLine}
                    {footer ? <div className='dtl__histogram-mirror-footer'>{footer}</div> : null}
                </>
            ) : (
                <HistogramEmptyState message={emptyMessage} />
            )}
        </CollapsibleCard>
    );
};

// ───────────── Context-based cards (basic contracts) ─────────────
// Consume the shared tick stream — identical source to Last10Digits
// and EvenOddPanel (no second subscription).

export const EvenOddHistogramCard = ({ tickCount, persistenceKey }: { tickCount: number; persistenceKey: string }) => {
    const { quotes, decimalPlaces, isLoading, error } = useDigitAnalysisContext();
    const { status: defaultsStatus, getValue } = useTradingLabHistogramDefaults();

    // Independent window preferences — PRIMARY and CONFIRMATION never
    // share state, and neither ever touches the general tick config.
    const {
        preference: primaryPreference,
        setMode: setPrimaryMode,
        setCustomTicks: setPrimaryCustomTicks,
    } = useHistogramWindowPreference(toPrimaryStorageKey(persistenceKey), HISTOGRAM_WINDOW_MIN);
    const {
        preference: confirmationPreference,
        setMode: setConfirmationMode,
        setCustomTicks: setConfirmationCustomTicks,
    } = useHistogramWindowPreference(toConfirmationStorageKey(persistenceKey), CONFIRMATION_HISTORY_MIN);

    // PRIMARY window — DEFAULT follows the existing general "Ticks to
    // Analyse" configuration; CUSTOM pins its own quantity.
    const primaryWindow = primaryPreference.mode === 'custom' ? (primaryPreference.ticks ?? null) : tickCount;

    // CONFIRMATION window — DEFAULT resolves from the confidential
    // admin-configured Trading Lab default (never displayed); CUSTOM
    // analyses the user's own quantity.
    const confirmationResolution: THistogramDefaultWindowResolution =
        confirmationPreference.mode === 'custom'
            ? confirmationPreference.ticks !== undefined
                ? { kind: 'window', window: confirmationPreference.ticks }
                : { kind: 'unavailable' }
            : resolveHistogramDefaultWindow(getValue('evenOddConfirmation'), defaultsStatus);
    const confirmationWindow = confirmationResolution.kind === 'window' ? confirmationResolution.window : null;

    // PRIMARY — the existing Trading Lab tick-history window. The
    // calculation is byte-identical to the card's original single
    // histogram (same parity derivation as EvenOddPanel).
    const primary = useMemo(() => {
        if (primaryWindow === null || !quotes.length || decimalPlaces === null) return null;
        const dp = decimalPlaces ?? 2;
        const relevant = quotes.slice(-primaryWindow);
        if (!relevant.length) return null;
        let evenCount = 0;
        relevant.forEach(quote => {
            const digit = Number(quote.toFixed(dp).slice(-1));
            if (digit % 2 === 0) evenCount += 1;
        });
        const total = relevant.length;
        const oddCount = total - evenCount;
        if (!total) return null;
        return {
            sampleSize: total,
            bars: [
                { label: 'EVEN', percentage: (evenCount / total) * 100, color: EVEN_BAR_COLOR },
                { label: 'ODD', percentage: (oddCount / total) * 100, color: ODD_BAR_COLOR },
            ],
        };
    }, [quotes, decimalPlaces, primaryWindow]);

    // CONFIRMATION — the short-term window over the latest confirmation
    // ticks. Completely independent of the primary window: changing
    // either never changes the other.
    const confirmation = useMemo(() => {
        if (confirmationWindow === null || !quotes.length || decimalPlaces === null) return null;
        const dp = decimalPlaces ?? 2;
        const relevant = quotes.slice(-confirmationWindow);
        if (!relevant.length) return null;
        let evenCount = 0;
        relevant.forEach(quote => {
            const digit = Number(quote.toFixed(dp).slice(-1));
            if (digit % 2 === 0) evenCount += 1;
        });
        const total = relevant.length;
        const oddCount = total - evenCount;
        if (!total) return null;
        return {
            sampleSize: total,
            bars: [
                { label: 'EVEN', percentage: (evenCount / total) * 100, color: EVEN_BAR_COLOR },
                { label: 'ODD', percentage: (oddCount / total) * 100, color: ODD_BAR_COLOR },
            ],
        };
    }, [quotes, decimalPlaces, confirmationWindow]);

    // Subtitle — the primary part keeps the existing convention (its
    // window is the user's own configuration); the confirmation part
    // shows only the literal DEFAULT in DEFAULT mode so the confidential
    // admin value is never disclosed numerically.
    const primarySubtitlePart =
        primaryPreference.mode === 'custom'
            ? primaryPreference.ticks !== undefined
                ? `Primary ${primary?.sampleSize ?? 0} of ${primaryPreference.ticks}`
                : 'Primary —'
            : `Primary ${primary?.sampleSize ?? 0} of ${tickCount}`;
    const confirmationSubtitlePart =
        confirmationPreference.mode === 'custom' && confirmationPreference.ticks !== undefined
            ? `Confirmation ${confirmation?.sampleSize ?? 0} of ${confirmationPreference.ticks} ticks`
            : 'Confirmation DEFAULT';
    const subtitle = `${primarySubtitlePart} · ${confirmationSubtitlePart}`;

    const confirmationEmptyMessage =
        confirmationPreference.mode === 'custom' && confirmationPreference.ticks === undefined
            ? WINDOW_CUSTOM_EMPTY_MESSAGE
            : confirmationWindow === null
              ? defaultsStatus === 'idle' || defaultsStatus === 'loading'
                  ? WINDOW_CONFIG_LOADING_MESSAGE
                  : WINDOW_CONFIG_UNAVAILABLE_MESSAGE
              : confirmationWindow === 0
                ? 'Confirmation window is 0 ticks.'
                : isLoading
                  ? 'Loading...'
                  : 'Waiting for data...';

    if (error) {
        return (
            <CollapsibleCard
                title='Even/Odd Histogram'
                subtitle={subtitle}
                defaultOpen={false}
                persistenceKey={persistenceKey}
                className='dtl__histogram-card'
            >
                <HistogramEmptyState message={error} />
            </CollapsibleCard>
        );
    }

    return (
        <CollapsibleCard
            title='Even/Odd Histogram'
            subtitle={subtitle}
            defaultOpen={false}
            persistenceKey={persistenceKey}
            className='dtl__histogram-card'
        >
            <div className='dtl__histogram-dual'>
                <div className='dtl__histogram-dual-section dtl__histogram-dual-section--primary'>
                    <HistogramSectionTitle
                        title='PRIMARY / MAJOR DISTRIBUTION'
                        badge='PRIMARY'
                        control={
                            <HistogramWindowControl
                                mode={primaryPreference.mode}
                                customTicks={primaryPreference.ticks}
                                min={HISTOGRAM_WINDOW_MIN}
                                onModeChange={setPrimaryMode}
                                onCustomTicksChange={setPrimaryCustomTicks}
                                selectAriaLabel='Primary tick source'
                                inputAriaLabel={`Custom primary ticks (${HISTOGRAM_WINDOW_MIN} – ${HISTOGRAM_WINDOW_MAX_LABEL})`}
                            />
                        }
                    />
                    {primary ? (
                        <DistributionHistogram
                            bars={primary.bars}
                            chartLabel='Even versus odd primary distribution histogram'
                        />
                    ) : (
                        <HistogramEmptyState
                            message={
                                primaryWindow === null
                                    ? WINDOW_CUSTOM_EMPTY_MESSAGE
                                    : isLoading
                                      ? 'Loading...'
                                      : 'Waiting for data...'
                            }
                        />
                    )}
                </div>
                <div className='dtl__histogram-dual-section dtl__histogram-dual-section--confirmation'>
                    <HistogramSectionTitle
                        title='CONFIRMATION DISTRIBUTION'
                        badge='CONFIRMATION'
                        control={
                            <HistogramWindowControl
                                mode={confirmationPreference.mode}
                                customTicks={confirmationPreference.ticks}
                                min={CONFIRMATION_HISTORY_MIN}
                                onModeChange={setConfirmationMode}
                                onCustomTicksChange={setConfirmationCustomTicks}
                                selectAriaLabel='Confirmation tick source'
                                inputAriaLabel={`Custom confirmation ticks (${CONFIRMATION_HISTORY_MIN} – ${HISTOGRAM_WINDOW_MAX_LABEL})`}
                            />
                        }
                    />
                    {confirmation ? (
                        <DistributionHistogram
                            bars={confirmation.bars}
                            chartLabel='Even versus odd confirmation distribution histogram'
                        />
                    ) : (
                        <HistogramEmptyState message={confirmationEmptyMessage} />
                    )}
                </div>
            </div>
            <div className='dtl__histogram-mirror-footer'>{CONFIRMATION_FOOTNOTE}</div>
        </CollapsibleCard>
    );
};

// ───────────── Quotes-based card (Rise/Fall) ─────────────
// Consumes the same quotes prop as RiseFallPanel and splits into TWO
// sections over the same real-time quote stream (no second pipeline):
//   • PRIMARY / MAJOR — the existing Trading Lab tick-history window
//     (DEFAULT follows "Ticks to Analyse"; CUSTOM pins its own quantity;
//     tickCount ticks ⇒ tickCount tick-to-tick movements, so exactly
//     that many transitions are classified — never fewer due to equal
//     ticks being dropped). Every movement is accounted for as RISE,
//     FALL or EQUAL — the three percentages always sum to exactly 100%
//     and sampleSize always equals the number of analysed ticks.
//   • CONFIRMATION — a short-term window over the latest confirmation
//     ticks (DEFAULT resolves from the confidential admin-configured
//     Trading Lab default — never displayed; CUSTOM analyses the user's
//     own quantity; fully independent of the primary window).

export const RiseFallHistogramCard = ({
    quotes,
    tickCount,
    persistenceKey,
}: {
    quotes: number[];
    tickCount: number;
    persistenceKey: string;
}) => {
    const { status: defaultsStatus, getValue } = useTradingLabHistogramDefaults();

    // Independent window preferences — PRIMARY and CONFIRMATION never
    // share state, and neither ever touches the general tick config.
    const {
        preference: primaryPreference,
        setMode: setPrimaryMode,
        setCustomTicks: setPrimaryCustomTicks,
    } = useHistogramWindowPreference(toPrimaryStorageKey(persistenceKey), HISTOGRAM_WINDOW_MIN);
    const {
        preference: confirmationPreference,
        setMode: setConfirmationMode,
        setCustomTicks: setConfirmationCustomTicks,
    } = useHistogramWindowPreference(toConfirmationStorageKey(persistenceKey), CONFIRMATION_HISTORY_MIN);

    // PRIMARY window — DEFAULT follows the existing general "Ticks to
    // Analyse" configuration; CUSTOM pins its own quantity.
    const primaryWindow = primaryPreference.mode === 'custom' ? (primaryPreference.ticks ?? null) : tickCount;

    // CONFIRMATION window — DEFAULT resolves from the confidential
    // admin-configured Trading Lab default (never displayed); CUSTOM
    // analyses the user's own quantity.
    const confirmationResolution: THistogramDefaultWindowResolution =
        confirmationPreference.mode === 'custom'
            ? confirmationPreference.ticks !== undefined
                ? { kind: 'window', window: confirmationPreference.ticks }
                : { kind: 'unavailable' }
            : resolveHistogramDefaultWindow(getValue('riseFallConfirmation'), defaultsStatus);
    const confirmationWindow = confirmationResolution.kind === 'window' ? confirmationResolution.window : null;

    // PRIMARY — the existing calculation, byte-identical to the card's
    // original single histogram.
    const primary = useMemo(() => {
        if (primaryWindow === null) return null;
        // primaryWindow movements require primaryWindow + 1 consecutive quotes.
        const relevant = quotes.slice(-(primaryWindow + 1));
        if (relevant.length < 2) return null;
        let riseCount = 0;
        let fallCount = 0;
        let equalCount = 0;
        for (let i = 1; i < relevant.length; i++) {
            if (relevant[i] > relevant[i - 1]) riseCount += 1;
            else if (relevant[i] < relevant[i - 1]) fallCount += 1;
            else equalCount += 1;
        }
        const total = riseCount + fallCount + equalCount;
        if (!total) return null;
        return {
            sampleSize: total,
            bars: [
                { label: 'RISE', percentage: (riseCount / total) * 100, color: RISE_BAR_COLOR },
                { label: 'FALL', percentage: (fallCount / total) * 100, color: FALL_BAR_COLOR },
                { label: 'EQUAL', percentage: (equalCount / total) * 100, color: EQUAL_BAR_COLOR },
            ],
        };
    }, [quotes, primaryWindow]);

    // CONFIRMATION — the same classification over the latest
    // confirmation ticks. Completely independent of the primary
    // window: changing either never changes the other.
    const confirmation = useMemo(() => {
        if (confirmationWindow === null) return null;
        // confirmationWindow movements require confirmationWindow + 1
        // consecutive quotes.
        const relevant = quotes.slice(-(confirmationWindow + 1));
        if (relevant.length < 2) return null;
        let riseCount = 0;
        let fallCount = 0;
        let equalCount = 0;
        for (let i = 1; i < relevant.length; i++) {
            if (relevant[i] > relevant[i - 1]) riseCount += 1;
            else if (relevant[i] < relevant[i - 1]) fallCount += 1;
            else equalCount += 1;
        }
        const total = riseCount + fallCount + equalCount;
        if (!total) return null;
        return {
            sampleSize: total,
            bars: [
                { label: 'RISE', percentage: (riseCount / total) * 100, color: RISE_BAR_COLOR },
                { label: 'FALL', percentage: (fallCount / total) * 100, color: FALL_BAR_COLOR },
                { label: 'EQUAL', percentage: (equalCount / total) * 100, color: EQUAL_BAR_COLOR },
            ],
        };
    }, [quotes, confirmationWindow]);

    // Subtitle — the primary part keeps the existing convention (its
    // window is the user's own configuration); the confirmation part
    // shows only the literal DEFAULT in DEFAULT mode so the confidential
    // admin value is never disclosed numerically.
    const primarySubtitlePart =
        primaryPreference.mode === 'custom'
            ? primaryPreference.ticks !== undefined
                ? `Primary ${primary?.sampleSize ?? 0} of ${primaryPreference.ticks}`
                : 'Primary —'
            : `Primary ${primary?.sampleSize ?? 0} of ${tickCount}`;
    const confirmationSubtitlePart =
        confirmationPreference.mode === 'custom' && confirmationPreference.ticks !== undefined
            ? `Confirmation ${confirmation?.sampleSize ?? 0} of ${confirmationPreference.ticks} ticks`
            : 'Confirmation DEFAULT';
    const subtitle = `${primarySubtitlePart} · ${confirmationSubtitlePart}`;

    const confirmationEmptyMessage =
        confirmationPreference.mode === 'custom' && confirmationPreference.ticks === undefined
            ? WINDOW_CUSTOM_EMPTY_MESSAGE
            : confirmationWindow === null
              ? defaultsStatus === 'idle' || defaultsStatus === 'loading'
                  ? WINDOW_CONFIG_LOADING_MESSAGE
                  : WINDOW_CONFIG_UNAVAILABLE_MESSAGE
              : confirmationWindow === 0
                ? 'Confirmation window is 0 ticks.'
                : 'Waiting for data...';

    return (
        <CollapsibleCard
            title='Rise/Fall Histogram'
            subtitle={subtitle}
            defaultOpen={false}
            persistenceKey={persistenceKey}
            className='dtl__histogram-card'
        >
            <div className='dtl__histogram-dual'>
                <div className='dtl__histogram-dual-section dtl__histogram-dual-section--primary'>
                    <HistogramSectionTitle
                        title='PRIMARY / MAJOR DISTRIBUTION'
                        badge='PRIMARY'
                        control={
                            <HistogramWindowControl
                                mode={primaryPreference.mode}
                                customTicks={primaryPreference.ticks}
                                min={HISTOGRAM_WINDOW_MIN}
                                onModeChange={setPrimaryMode}
                                onCustomTicksChange={setPrimaryCustomTicks}
                                selectAriaLabel='Primary tick source'
                                inputAriaLabel={`Custom primary ticks (${HISTOGRAM_WINDOW_MIN} – ${HISTOGRAM_WINDOW_MAX_LABEL})`}
                            />
                        }
                    />
                    {primary ? (
                        <DistributionHistogram
                            bars={primary.bars}
                            chartLabel='Rise versus fall primary distribution histogram'
                        />
                    ) : (
                        <HistogramEmptyState
                            message={primaryWindow === null ? WINDOW_CUSTOM_EMPTY_MESSAGE : 'Waiting for data...'}
                        />
                    )}
                </div>
                <div className='dtl__histogram-dual-section dtl__histogram-dual-section--confirmation'>
                    <HistogramSectionTitle
                        title='CONFIRMATION DISTRIBUTION'
                        badge='CONFIRMATION'
                        control={
                            <HistogramWindowControl
                                mode={confirmationPreference.mode}
                                customTicks={confirmationPreference.ticks}
                                min={CONFIRMATION_HISTORY_MIN}
                                onModeChange={setConfirmationMode}
                                onCustomTicksChange={setConfirmationCustomTicks}
                                selectAriaLabel='Confirmation tick source'
                                inputAriaLabel={`Custom confirmation ticks (${CONFIRMATION_HISTORY_MIN} – ${HISTOGRAM_WINDOW_MAX_LABEL})`}
                            />
                        }
                    />
                    {confirmation ? (
                        <DistributionHistogram
                            bars={confirmation.bars}
                            chartLabel='Rise versus fall confirmation distribution histogram'
                        />
                    ) : (
                        <HistogramEmptyState message={confirmationEmptyMessage} />
                    )}
                </div>
            </div>
            <div className='dtl__histogram-mirror-footer'>{CONFIRMATION_FOOTNOTE}</div>
        </CollapsibleCard>
    );
};

// ───────────── Snapshot-based cards (tool workspaces) ─────────────
// Consume the exact distribution object rendered by the existing Live
// Digit Distribution circles (manual window or scanner snapshot).

export const SnapshotHistogramCard = ({
    variant,
    distribution,
    tickCount,
    persistenceKey,
}: {
    variant: 'digits' | 'even-odd';
    distribution: DistributionSnapshotLike;
    tickCount: number;
    persistenceKey: string;
}) => {
    const result = useMemo(() => {
        if (!distribution || distribution.sampleSize <= 0) return null;
        if (variant === 'even-odd') {
            // Same aggregation as the Even/Odd analysis parity strip.
            const counts = distribution.counts;
            const evenCount = counts[0] + counts[2] + counts[4] + counts[6] + counts[8];
            const oddCount = counts[1] + counts[3] + counts[5] + counts[7] + counts[9];
            const total = evenCount + oddCount;
            if (!total) return null;
            return {
                sampleSize: total,
                bars: [
                    { label: 'EVEN', percentage: (evenCount / total) * 100, color: EVEN_BAR_COLOR },
                    { label: 'ODD', percentage: (oddCount / total) * 100, color: ODD_BAR_COLOR },
                ],
            };
        }
        const percentages = distribution.percentages;
        if (!percentages?.length) return null;
        const ranks = rankDigits(percentages);
        return {
            sampleSize: distribution.sampleSize,
            bars: percentages.map((percentage, digit) => ({
                label: String(digit),
                percentage,
                rank: ranks.get(digit) ?? 10,
            })),
        };
    }, [distribution, variant]);

    return (
        <CollapsibleCard
            title={variant === 'even-odd' ? 'Even/Odd Histogram' : 'Digit Distribution Histogram'}
            subtitle={`${result?.sampleSize ?? 0} of ${tickCount} ticks`}
            defaultOpen={false}
            persistenceKey={persistenceKey}
            className='dtl__histogram-card'
        >
            {result ? (
                <DistributionHistogram
                    bars={result.bars}
                    chartLabel={
                        variant === 'even-odd'
                            ? 'Even versus odd distribution histogram'
                            : 'Last digit distribution histogram'
                    }
                />
            ) : (
                <HistogramEmptyState message='Waiting for data...' />
            )}
        </CollapsibleCard>
    );
};

// ───────────── Match/Differs rank-comparison card ─────────────
// ONE card in the Over/Under dual format: the shared
// dtl__histogram-dual grid splits the card into TWO equal
// side-by-side halves (stacking below 600px) over the SAME configured
// tick history (the existing "Ticks to Analyse" window — there is NO
// primary/confirmation split inside Match/Differs):
//   • LEFT HALF — MOST-APPEARING DIGIT COMPARISON: two independent rank
//     dropdowns (1st … 10th Most Appearing; defaults 1st vs 2nd).
//   • RIGHT HALF — LEAST-APPEARING DIGIT COMPARISON: two independent rank
//     dropdowns (1st … 10th Least Appearing; defaults 1st vs 2nd).
// Both halves carry EQUAL visual weight — there is deliberately NO
// major/minor hierarchy (unlike Over/Under's MAJOR vs MIRROR); they are
// told apart by their titles + MOST/LEAST badges, in the same boxed
// dual-section format, each with its own precise data.
// Ranks are POSITIONS in the live frequency ranking, never permanent
// digits: every render resolves each selected rank to the digit that
// currently holds it, reusing the existing resolveMatchesRank convention
// (deterministic tie-handling: count descending/ascending, then digit
// ascending). Same-rank selections (e.g. 1st vs 1st) are fully supported
// and displayed exactly as configured — the user controls the
// comparison. Digit frequencies come from the same real-time tick
// stream as every other card (no second pipeline, no synthetic data),
// so new ticks update the rankings and both histograms live, and any
// selector change re-resolves immediately.

const MOST_RANK_OPTIONS = MATCHES_RANK_OPTIONS.filter(option => option.value.startsWith('most_'));
const LEAST_RANK_OPTIONS = MATCHES_RANK_OPTIONS.filter(option => option.value.startsWith('least_'));

// Positional comparison colours — the same left/right accent pair the
// lab already uses for two-sided comparisons (indigo vs amber).
const COMPARISON_LEFT_COLOR = '#818cf8';
const COMPARISON_RIGHT_COLOR = '#f59e0b';

// Compact rank dropdown — the same native select + chevron treatment as
// the mirror/major barrier selects, at section-title scale.
const RankSelect = ({
    value,
    options,
    onChange,
    ariaLabel,
}: {
    value: MatchesRank;
    options: Array<{ value: MatchesRank; label: string }>;
    onChange: (value: MatchesRank) => void;
    ariaLabel: string;
}) => (
    <span className='dtl__histogram-rank-select-wrap'>
        <select
            className='dtl__histogram-rank-select'
            value={value}
            aria-label={ariaLabel}
            onChange={event => onChange(event.target.value as MatchesRank)}
        >
            {options.map(option => (
                <option key={option.value} value={option.value}>
                    {option.label}
                </option>
            ))}
        </select>
        <Icon icon='IcChevronDown' className='dtl__histogram-rank-select-chevron' />
    </span>
);

// One half of the dual-split card: a boxed dtl__histogram-dual-section
// (the Over/Under dual format) holding the section title + badge, the
// two independent rank dropdowns with a VS between them, the resolved
// actual digits, and the two-bar comparison histogram of those digits'
// live frequencies.
const RankComparisonSection = ({
    title,
    badge,
    emphasis,
    options,
    leftRank,
    rightRank,
    onLeftRankChange,
    onRightRankChange,
    left,
    right,
    chartLabel,
}: {
    title: string;
    badge: string;
    emphasis: 'most' | 'least';
    options: Array<{ value: MatchesRank; label: string }>;
    leftRank: MatchesRank;
    rightRank: MatchesRank;
    onLeftRankChange: (value: MatchesRank) => void;
    onRightRankChange: (value: MatchesRank) => void;
    left: { digit: number; percentage: number } | null;
    right: { digit: number; percentage: number } | null;
    chartLabel: string;
}) => (
    <div className={classNames('dtl__histogram-dual-section', `dtl__histogram-dual-section--${emphasis}`)}>
        <HistogramSectionTitle title={title} badge={badge} />
        <div className='dtl__histogram-comparison-controls'>
            <RankSelect
                value={leftRank}
                options={options}
                onChange={onLeftRankChange}
                ariaLabel={`${title} first rank`}
            />
            <span className='dtl__histogram-comparison-vs' aria-hidden='true'>
                VS
            </span>
            <RankSelect
                value={rightRank}
                options={options}
                onChange={onRightRankChange}
                ariaLabel={`${title} second rank`}
            />
        </div>
        {left && right ? (
            <>
                <div className='dtl__histogram-comparison-actual' role='status'>
                    {`Actual: Digit ${left.digit} vs Digit ${right.digit}`}
                </div>
                <DistributionHistogram
                    bars={[
                        { label: `DIGIT ${left.digit}`, percentage: left.percentage, color: COMPARISON_LEFT_COLOR },
                        { label: `DIGIT ${right.digit}`, percentage: right.percentage, color: COMPARISON_RIGHT_COLOR },
                    ]}
                    chartLabel={chartLabel}
                />
            </>
        ) : (
            <HistogramEmptyState message='Waiting for data...' />
        )}
    </div>
);

export const MatchDiffersHistogramCard = ({
    tickCount,
    persistenceKey,
}: {
    tickCount: number;
    persistenceKey: string;
}) => {
    const { quotes, decimalPlaces, isLoading, error } = useDigitAnalysisContext();

    // Four INDEPENDENT rank selections — the two dropdowns inside each
    // section are not linked (any combination, including the same rank on
    // both sides, is valid), and the two sections do not share selections.
    // State lives here, above CollapsibleCard's children, so it survives
    // card folds; it re-resolves against the live ranking on every tick.
    const [mostLeftRank, setMostLeftRank] = useState<MatchesRank>('most_1');
    const [mostRightRank, setMostRightRank] = useState<MatchesRank>('most_2');
    const [leastLeftRank, setLeastLeftRank] = useState<MatchesRank>('least_1');
    const [leastRightRank, setLeastRightRank] = useState<MatchesRank>('least_2');

    // ONE shared dataset: the existing configured tick history drives the
    // digit-frequency snapshot, and BOTH comparison sections resolve
    // their ranks against it (never separate windows).
    const analysis = useMemo(() => {
        if (!quotes.length || decimalPlaces === null) return null;
        const dp = decimalPlaces ?? 2;
        const relevant = quotes.slice(-tickCount);
        if (!relevant.length) return null;
        // Same digit derivation as EvenOddHistogramCard / OverUnderHistogramCard.
        const digits = relevant.map(quote => Number(quote.toFixed(dp).slice(-1)));
        const snapshot = createMatchesDistribution(digits, tickCount);
        if (!snapshot.sampleSize) return null;
        return {
            snapshot,
            mostLeft: resolveMatchesRank(snapshot, mostLeftRank),
            mostRight: resolveMatchesRank(snapshot, mostRightRank),
            leastLeft: resolveMatchesRank(snapshot, leastLeftRank),
            leastRight: resolveMatchesRank(snapshot, leastRightRank),
        };
    }, [quotes, decimalPlaces, tickCount, mostLeftRank, mostRightRank, leastLeftRank, leastRightRank]);

    return (
        <CollapsibleCard
            title='Match/Differs Histogram'
            subtitle={`${analysis?.snapshot.sampleSize ?? 0} of ${tickCount} ticks`}
            defaultOpen={false}
            persistenceKey={persistenceKey}
            className='dtl__histogram-card'
        >
            {error ? (
                <HistogramEmptyState message={error} />
            ) : analysis ? (
                <>
                    {/* The Over/Under one-card dual-split format: TWO equal
                        side-by-side halves (dtl__histogram-dual grid) —
                        MOST-APPEARING left, LEAST-APPEARING right, stacking
                        below 600px. No major/minor hierarchy. */}
                    <div className='dtl__histogram-dual'>
                        <RankComparisonSection
                            title='MOST-APPEARING DIGIT COMPARISON'
                            badge='MOST'
                            emphasis='most'
                            options={MOST_RANK_OPTIONS}
                            leftRank={mostLeftRank}
                            rightRank={mostRightRank}
                            onLeftRankChange={setMostLeftRank}
                            onRightRankChange={setMostRightRank}
                            left={analysis.mostLeft}
                            right={analysis.mostRight}
                            chartLabel='Most appearing digit rank comparison histogram'
                        />
                        <RankComparisonSection
                            title='LEAST-APPEARING DIGIT COMPARISON'
                            badge='LEAST'
                            emphasis='least'
                            options={LEAST_RANK_OPTIONS}
                            leftRank={leastLeftRank}
                            rightRank={leastRightRank}
                            onLeftRankChange={setLeastLeftRank}
                            onRightRankChange={setLeastRightRank}
                            left={analysis.leastLeft}
                            right={analysis.leastRight}
                            chartLabel='Least appearing digit rank comparison histogram'
                        />
                    </div>
                    <div className='dtl__histogram-mirror-footer'>
                        Both comparison halves analyse the same configured tick history — each selected rank resolves
                        live to the digit currently holding it.
                    </div>
                </>
            ) : (
                <HistogramEmptyState message={isLoading ? 'Loading...' : 'Waiting for data...'} />
            )}
        </CollapsibleCard>
    );
};
