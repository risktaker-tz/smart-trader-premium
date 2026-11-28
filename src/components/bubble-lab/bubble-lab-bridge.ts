// Bubble Lab ⇄ Trading Lab bridge.
//
// The Trading Lab page registers itself as the single canonical source of
// trading context (contract/tool selection, market, configuration, session
// state, settlements) while it is mounted; the Bubble Lab overlay only
// READS that state and DISPATCHES the lab's own existing commands. No trade
// logic, validation, subscription or settlement handling lives here — see
// MASTER_IMPLEMENTATION.md §8 ("one canonical source per concern").
//
// When the Trading Lab is not mounted (feature lives only inside the
// Trading Lab tab), the bridge is unregistered and the overlay renders
// nothing — "enabled" is never evidence of a runnable session.

export type TBubbleLabPredictionOption = {
    value: string;
    label: string;
};

export type TBubbleLabContractOption = {
    value: string;
    label: string;
    /** True when the tool reads its direction from config.prediction (shared control). */
    uses_prediction: boolean;
    /** True when the tool trades the shared digit barrier component state. */
    uses_digit_barrier: boolean;
    /** True when the tool has dedicated controls that live only in its Trading Lab card. */
    has_dedicated_controls: boolean;
};

export type TBubbleLabMarketOption = {
    symbol: string;
    name: string;
    /** Canonical Trading Lab category path (`market › submarket`). Null for
     *  flat contract-specific lists (e.g. Boom/Crash Rise/Fall discovery). */
    groupLabel?: string | null;
    /** Availability copied from the authoritative Trading Lab catalog. */
    status?: 'open' | 'closed' | 'suspended';
    /** Localized status label shown alongside closed/suspended markets. */
    statusLabel?: string;
};

export type TBubbleLabConfigSnapshot = {
    baseStake: number;
    stakeMode: string;
    percentageStake: number;
    takeProfit: number;
    stopLoss: number;
    tradeLimit: number;
    purchaseDuration: number;
    durationUnit: string;
    mmType: string;
    mmParam: number;
    executionMode: string;
    tickSpeed: string;
    prediction: string | null;
};

export type TBubbleLabSessionSnapshot = {
    isRunning: boolean;
    isWaitingForSettlement: boolean;
    totalTrades: number;
    wins: number;
    losses: number;
    sessionPnl: number;
    grossWin: number;
    grossLoss: number;
    lastProfit: number;
    currentStake: number;
};

export type TBubbleLabDurationRange = { min: number; max: number };

/**
 * The authoritative duration capability of the CURRENTLY selected contract
 * and market — built by the Trading Lab from the SAME helpers its own card
 * renders (getDurationLimits / family unit options / Boom-Crash provider
 * ranges). Bubble Lab renders its duration controls FROM THIS, so value,
 * unit and validity always match the lab.
 */
export type TBubbleLabDurationSupport = {
    /** True when the contract exposes no shared duration control at all. */
    hidden: boolean;
    /** Supported duration units for the current contract/market, in order. */
    units: { value: string; label: string }[];
    /** Continuous clamp bounds per unit (the lab card's own min/max). */
    limits: Record<string, TBubbleLabDurationRange>;
    /** Discrete provider-verified ranges per unit (Boom/Crash). When present
     *  a value must fall inside one of the ranges; null = continuous range. */
    allowed: Record<string, TBubbleLabDurationRange[]> | null;
};

export type TBubbleLabLabSelection = {
    /** The Trading Lab's OWN active card contract family. */
    contractType: string;
    /** The Trading Lab page's selected market. */
    symbol: string;
    /** The Trading Lab's shared digit barrier. */
    barrierDigit: number;
    /** True when THIS selection snapshot differs from the previous one
     *  because of a deliberate user action on the lab. Snapshot-level tag:
     *  the overlay compares keys and applies only user-initiated deltas. */
    userInitiated?: boolean;
};

export type TBubbleLabLabAnalysis = {
    /** The lab's general "Ticks to Analyse" configuration (histogram fidelity:
     *  PRIMARY sections resolve from it exactly like the lab's own cards). */
    tickCount: number;
    /** The lab's O/U barrier mode ('manual' | 'ranked'). */
    barrierMode: string;
    /** The lab's ranked-barrier selection ('most_1' … 'least_3'). */
    barrierRank: string;
};

export type TBubbleLabContext = {
    /** Canonical identity of the account the context belongs to. */
    loginid: string;
    isVirtual: boolean;
    currency: string;
    /** The BUBBLE Lab's own selected contract family (composed by the lab
     *  from bubble-lab-config — MASTER PRECISION AUDIT §1). */
    contractType: string;
    contractLabel: string;
    contractOptions: TBubbleLabContractOption[];
    /** The BUBBLE Lab's own selected market. */
    symbol: string;
    symbolName: string;
    marketOptions: TBubbleLabMarketOption[];
    /** Bubble Lab's own digit barrier (Over/Under). */
    barrierDigit: number;
    /** Direction choices for the CURRENT tool, built by the lab from its own option sets. */
    predictionOptions: TBubbleLabPredictionOption[];
    /** Bubble Lab's own configuration snapshot (from bubble-lab-config). */
    config: TBubbleLabConfigSnapshot;
    session: TBubbleLabSessionSnapshot;
    /** Same gating the lab's own Start button uses; null when start is allowed. */
    startBlockReason: string | null;
    /** Duration capability of the selected contract/market (optional only for
     *  backwards-compatible test fixtures; the lab always publishes it). */
    durationSupport?: TBubbleLabDurationSupport;
    /** One-time seed catalog: the LAB's own per-family configurations,
     *  published so bubble-lab-config can take its independent starting
     *  values. Read ONCE (guarded by the store's seeded flag) — afterwards
     *  the two surfaces are independent and this field is ignored. */
    configByContract?: Record<string, Record<string, unknown>>;
    /** True while a Bubble Lab-origin run is active: contract/market
     *  selection is locked so the running session's target can never be
     *  switched underneath it (the Start/Stop controls keep working). */
    selectionLocked?: boolean;
    /** True when marketOptions is the CONTRACT'S OWN scoped list (e.g.
     *  Rise/Fall Boom & Crash Indices → the discovered Boom/Crash indices),
     *  not the shared full catalog. Bubble Lab applies the lab's contract
     *  ⇄ market policy against a scoped list: a selection outside the list
     *  adapts to the list's first tradable market (Trading Lab parity). */
    marketListScopedToContract?: boolean;
    /** The Trading Lab's OWN selection (active card + page market + shared
     *  digit barrier). BIDIRECTIONAL SYNC §3.2: when the lab user CHANGES it,
     *  Bubble Lab's unlocked selection follows (change-event driven — the
     *  overlay never retro-applies a first observation, and a locked run is
     *  never retargeted). Selection never flows bubble→lab (§3.3 reflects
     *  configuration, not the lab's active card).
     *  `userInitiated` tags the CHANGE EVENT's origin: true only when the
     *  change was a deliberate user action on the lab (market-selector click,
     *  tool-card switch, barrier input). A Bot Builder start (which clobbers
     *  chart_store.symbol via updateSymbol) or the lab's own programmatic
     *  scanner/automation switches publish userInitiated:false — Bubble Lab
     *  records the new key but NEVER applies it (an unrelated trading
     *  operation must not overwrite Bubble Lab's analytical selection). */
    labSelection?: TBubbleLabLabSelection;
    /** The lab's shared analysis settings (Ticks to Analyse, O/U barrier
     *  mode/rank) — published so the Histograms section resolves its windows
     *  from the SAME configuration the lab's own cards render (§5.6). */
    labAnalysis?: TBubbleLabLabAnalysis;
};

export type TBubbleLabEventKind = 'settlement' | 'started' | 'stopped' | 'error' | 'info';

export type TBubbleLabEvent = {
    id: string;
    kind: TBubbleLabEventKind;
    profit: number | null;
    message: string;
    contractLabel: string;
    time: number;
};

export type TBubbleLabActions = {
    /** Starts the lab's own run for Bubble Lab's OWN selected contract,
     *  passing the explicit frozen Bubble Lab run configuration (MASTER
     *  PRECISION AUDIT §1.7). `origin: 'bubble_lab'` lets the lab record
     *  which surface initiated the run; the execution path is IDENTICAL. */
    start: (origin?: 'bubble_lab') => void;
    stop: () => void;
    resetSession: () => void;
    /** Sells an open contract through the proven direct sell path
     *  ({ sell: <contract_id>, price: 0 } — run-panel sellContractById).
     *  MASTER PRECISION AUDIT §5. */
    sell: (contractId: number | string) => void;
};

export type TBubbleLabSource = {
    getContext: () => TBubbleLabContext;
    getActions: () => TBubbleLabActions;
};

const EVENT_HISTORY_LIMIT = 50;

let source: TBubbleLabSource | null = null;
let context: TBubbleLabContext | null = null;
let events: TBubbleLabEvent[] = [];
let eventSequence = 0;

/**
 * Whether the Trading Lab page is currently mounted (its engine + commands
 * are live). The CONTEXT survives unmount — it is the last valid trading
 * context (MASTER_REPAIR §7.1: outside Trading Lab, keep the existing valid
 * trading context available rather than deriving an unrelated market from a
 * non-trading page) — but execution availability does not: the engine lives
 * with the lab page (the established policy), so the overlay blocks Start
 * while this flag is false instead of pretending a run is possible.
 */
let labMounted = false;

export const isBubbleLabMounted = (): boolean => labMounted;

const subscribers = new Set<() => void>();

const notifySubscribers = () => {
    subscribers.forEach(callback => callback());
};

export const subscribeBubbleLab = (callback: () => void) => {
    subscribers.add(callback);
    return () => {
        subscribers.delete(callback);
    };
};

/** useSyncExternalStore-compatible snapshot: null while the lab is unmounted. */
export const getBubbleLabContext = (): TBubbleLabContext | null => context;

export const getBubbleLabEvents = (): TBubbleLabEvent[] => events;

export const getBubbleLabActions = (): TBubbleLabActions | null =>
    source
        ? {
              start: origin => source?.getActions().start(origin),
              stop: () => source?.getActions().stop(),
              resetSession: () => source?.getActions().resetSession(),
              sell: contractId => source?.getActions().sell(contractId),
          }
        : null;

// ─── Trading Lab side ───────────────────────────────────────────────────

/**
 * Register the mounted Trading Lab as the live context source. A previously
 * registered source (defensive — e.g. Strict Mode double effects) is replaced.
 */
export const registerBubbleLabSource = (registered: TBubbleLabSource) => {
    source = registered;
    labMounted = true;
    publishBubbleLabContext(registered.getContext());
};

export const unregisterBubbleLabSource = () => {
    source = null;
    labMounted = false;
    // Retain the last valid context for display (§7.1), but freeze its run
    // flags: the lab's engine and its run loops stop with the lab page (the
    // established execution policy — see MASTER_REPAIR §7). Nothing is
    // running outside the lab, so a retained isRunning=true would be false.
    // In-flight contracts already dispatched keep settling through the
    // existing transaction pipeline; their accounting stays canonical there.
    if (context && (context.session.isRunning || context.session.isWaitingForSettlement)) {
        context = {
            ...context,
            session: { ...context.session, isRunning: false, isWaitingForSettlement: false },
        };
    }
    notifySubscribers();
};

/**
 * Publish a fresh context snapshot. Shallow-compares the previous snapshot so
 * renders without observable changes stay cheap (the lab calls this on every
 * render of its context effect).
 */
export const publishBubbleLabContext = (next: TBubbleLabContext) => {
    if (context && isSameContext(context, next)) return;
    context = next;
    notifySubscribers();
};

const shallowEqual = (a: unknown, b: unknown) => {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
    const keysA = Object.keys(a as Record<string, unknown>);
    const keysB = Object.keys(b as Record<string, unknown>);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(key => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key]);
};

/** Stable value equality for the small nested option arrays (rebuilt each render). */
const jsonEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const isSameContext = (a: TBubbleLabContext, b: TBubbleLabContext) =>
    a.loginid === b.loginid &&
    a.currency === b.currency &&
    a.isVirtual === b.isVirtual &&
    a.contractType === b.contractType &&
    a.contractLabel === b.contractLabel &&
    a.symbol === b.symbol &&
    a.symbolName === b.symbolName &&
    a.barrierDigit === b.barrierDigit &&
    a.startBlockReason === b.startBlockReason &&
    Boolean(a.selectionLocked) === Boolean(b.selectionLocked) &&
    Boolean(a.marketListScopedToContract) === Boolean(b.marketListScopedToContract) &&
    jsonEqual(a.labSelection ?? null, b.labSelection ?? null) &&
    jsonEqual(a.labAnalysis ?? null, b.labAnalysis ?? null) &&
    shallowEqual(a.config, b.config) &&
    shallowEqual(a.session, b.session) &&
    jsonEqual(a.contractOptions, b.contractOptions) &&
    jsonEqual(a.predictionOptions, b.predictionOptions) &&
    jsonEqual(a.marketOptions, b.marketOptions) &&
    jsonEqual(a.durationSupport ?? null, b.durationSupport ?? null) &&
    // Seed catalog: compared by the lab's own config identity (stable per
    // edit) — a deep JSON compare of 24 full configs on every publish would
    // be wasteful, and the store reads this ONCE anyway.
    a.configByContract === b.configByContract;

/**
 * Push one real event into Bubble Lab's alert feed. Called by the lab at the
 * canonical settlement moment (the shared settlement-sound path) and by the
 * Bubble Lab toggle/stop path for start/stop transitions. Bounded history.
 */
export const pushBubbleLabEvent = (event: Omit<TBubbleLabEvent, 'id' | 'time'>) => {
    eventSequence += 1;
    events = [{ ...event, id: `bl-${eventSequence}`, time: Date.now() }, ...events].slice(0, EVENT_HISTORY_LIMIT);
    notifySubscribers();
};

/** Visual history only — canonical journal/ledger records are never cleared here. */
export const clearBubbleLabEvents = () => {
    events = [];
    notifySubscribers();
};

/**
 * Drop the retained trading context (account switch while the lab is not
 * mounted — §P02: no cross-account leakage). The next lab mount republishes
 * the new account's context.
 */
export const clearRetainedBubbleLabContext = () => {
    if (!context) return;
    context = null;
    notifySubscribers();
};

/** Account switch / logout: drop stale account-scoped UI data + retained context. */
export const resetBubbleLabAccountScope = () => {
    events = [];
    context = null;
    notifySubscribers();
};
