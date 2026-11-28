// Bubble Lab's OWN authoritative trading configuration.
//
// MASTER PRECISION AUDIT §1 — Independent Bubble Lab Configuration:
// Bubble Lab must operate independently of the contract currently selected
// in the Trading Lab. This module is the single owner of that independent
// state: Bubble Lab's selected contract, market, digit barrier and the
// per-family trade configuration (stake, duration, money management,
// prediction, execution mode, ...).
//
//   • Seeded ONCE from the Trading Lab's published catalog (sane per-family
//     starting values — including each family's own verified duration), then
//     fully user-controlled. Trading Lab edits NEVER propagate afterwards.
//   • Every Bubble Lab edit lands HERE — never in the Trading Lab's stored
//     configuration, and Trading Lab selections never overwrite this one.
//   • Starts from Bubble Lab hand the execution engine an EXPLICIT, FROZEN
//     run configuration (buildFrozenRun) so a pending purchase can never be
//     mutated by any later configuration change on either surface.
//   • Tracks the contract ids purchased by Bubble Lab-origin runs so the
//     Stats tab presents Bubble Lab's independent history scope.
//
// Persistence follows the established bubble-lab-preference pattern (cached
// snapshot + subscriber set + useSyncExternalStore-compatible API). Only
// configuration and presentation scope persist — no run state, nothing that
// could restart execution.

import { ContractTypeConfig, DEFAULT_CONFIG, DigitContractType } from '@/pages/digit-trading-lab/digit-trading-engine';

export const BUBBLE_LAB_CONFIG_STORAGE_KEY = 'bubble_lab_config_v1';

/** How many purchased-contract identities the independent history scope retains. */
const OWNED_CONTRACT_IDS_LIMIT = 500;

/**
 * The Bubble Lab trading configuration state. `contractType`/`symbol` are
 * null until the one-time seed (the overlay then renders the lab's published
 * context as a display-only fallback until the first seed lands).
 */
export type TBubbleLabConfigState = {
    /** True after the one-time seed from the lab's catalog. */
    seeded: boolean;
    /** Bubble Lab's own selected contract family. */
    contractType: DigitContractType | null;
    /** Bubble Lab's own selected market. */
    symbol: string | null;
    /** Bubble Lab's own digit barrier (Over/Under). */
    barrierDigit: number;
    /** Per-family configurations — independent of the Trading Lab's. */
    configs: Partial<Record<DigitContractType, ContractTypeConfig>>;
    /** Contracts purchased by Bubble Lab-origin runs (independent history scope). */
    ownedContractIds: string[];
    /** BIDIRECTIONAL SYNC (MASTER INTEGRATION §3) — which surface produced
     *  the latest configuration change. 'bubble' = a Bubble Lab edit (the lab
     *  mirrors it); 'lab' = a lab-side edit or reconciliation propagated here
     *  (the lab never mirrors it back — loop guard). Selection APIs do not
     *  touch this tag. Not persisted-relevant: consumed within the session. */
    lastEditor: 'bubble' | 'lab' | null;
    /** Monotonic configuration-change counter (event-driven sync: consumers
     *  process each revision exactly once). */
    revision: number;
};

const EMPTY_STATE: TBubbleLabConfigState = {
    seeded: false,
    contractType: null,
    symbol: null,
    barrierDigit: 0,
    configs: {},
    ownedContractIds: [],
    lastEditor: null,
    revision: 0,
};

let state: TBubbleLabConfigState = loadState();
const subscribers = new Set<() => void>();

const notify = () => {
    subscribers.forEach(callback => callback());
};

function loadState(): TBubbleLabConfigState {
    try {
        const raw = window.localStorage?.getItem(BUBBLE_LAB_CONFIG_STORAGE_KEY);
        if (!raw) return { ...EMPTY_STATE };
        const parsed = JSON.parse(raw) as Partial<TBubbleLabConfigState>;
        const configs: Partial<Record<DigitContractType, ContractTypeConfig>> = {};
        // Stored families merge over the shared defaults so config fields
        // introduced by app updates can never be undefined at run time
        // (the SAME merge strategy the Trading Lab's own loader applies).
        Object.entries(parsed.configs || {}).forEach(([family, stored]) => {
            if (stored && typeof stored === 'object') {
                configs[family as DigitContractType] = { ...DEFAULT_CONFIG, ...(stored as ContractTypeConfig) };
            }
        });
        return {
            seeded: Boolean(parsed.seeded),
            contractType: parsed.contractType ?? null,
            symbol: typeof parsed.symbol === 'string' ? parsed.symbol : null,
            barrierDigit: Number.isFinite(parsed.barrierDigit) ? Number(parsed.barrierDigit) : 0,
            configs,
            ownedContractIds: Array.isArray(parsed.ownedContractIds)
                ? parsed.ownedContractIds.filter(id => typeof id === 'string' && id).slice(-OWNED_CONTRACT_IDS_LIMIT)
                : [],
            // Editor tag / revision are session-scoped sync metadata — never
            // restored from storage (a stale tag must not gate fresh syncs).
            lastEditor: null,
            revision: 0,
        };
    } catch {
        return { ...EMPTY_STATE };
    }
}

const persist = () => {
    try {
        // Sync metadata (lastEditor/revision) is session-scoped — stripped
        // from the persisted snapshot.
        const { lastEditor: _lastEditor, revision: _revision, ...persistent } = state;
        window.localStorage?.setItem(BUBBLE_LAB_CONFIG_STORAGE_KEY, JSON.stringify(persistent));
    } catch {
        /* session-only fallback — configuration still applies for this session */
    }
};

const setState = (next: TBubbleLabConfigState) => {
    state = next;
    persist();
    notify();
};

export const getBubbleLabConfigState = (): TBubbleLabConfigState => state;

export const subscribeBubbleLabConfig = (callback: () => void) => {
    subscribers.add(callback);
    return () => {
        subscribers.delete(callback);
    };
};

/** Snapshot returned before hydration/first publish (stable reference). */
export const getEmptyBubbleLabConfigState = (): TBubbleLabConfigState => EMPTY_STATE;

/**
 * ONE-TIME seed from the Trading Lab's published per-family catalog. The
 * lab's CURRENT selection (contract/market/barrier) materializes as Bubble
 * Lab's own starting selection — a one-time snapshot that establishes the
 * per-family configuration BASE. Afterwards the surfaces stay independent in
 * SELECTION (each keeps its own contract/market/barrier), while family
 * configuration EDITS propagate bidirectionally with explicit source tags
 * (patchBubbleLabConfig / applyLabFamilyPatch — MASTER INTEGRATION §3).
 */
export const seedBubbleLabCatalog = (
    catalog: Record<string, Partial<ContractTypeConfig>>,
    selection?: { contractType?: string; symbol?: string; barrierDigit?: number }
) => {
    if (state.seeded) return false;
    const configs: Partial<Record<DigitContractType, ContractTypeConfig>> = {};
    Object.entries(catalog || {}).forEach(([family, config]) => {
        if (config && typeof config === 'object') {
            configs[family as DigitContractType] = { ...DEFAULT_CONFIG, ...JSON.parse(JSON.stringify(config)) };
        }
    });
    setState({
        ...state,
        seeded: true,
        configs,
        contractType:
            (selection?.contractType as DigitContractType) || (Object.keys(configs)[0] as DigitContractType) || null,
        symbol: selection?.symbol || null,
        barrierDigit: Number.isFinite(selection?.barrierDigit) ? Number(selection?.barrierDigit) : 0,
        lastEditor: null,
        revision: state.revision + 1,
    });
    return true;
};

/**
 * Seeds a single family that the stored state does not know yet (a contract
 * family introduced after the original seed). Already-known families are
 * never touched — independence is preserved.
 */
export const ensureBubbleLabFamilyConfig = (family: DigitContractType, catalogConfig?: Partial<ContractTypeConfig>) => {
    if (!family || state.configs[family]) return;
    const source = catalogConfig && typeof catalogConfig === 'object' ? catalogConfig : DEFAULT_CONFIG;
    setState({
        ...state,
        configs: { ...state.configs, [family]: { ...DEFAULT_CONFIG, ...JSON.parse(JSON.stringify(source)) } },
    });
};

/** Bubble Lab's effective configuration for `family` (seeded state wins). */
export const getBubbleLabFamilyConfig = (family: DigitContractType, fallback: ContractTypeConfig): ContractTypeConfig =>
    state.configs[family] ?? fallback;

export const setBubbleLabContract = (family: DigitContractType) => {
    if (!family || state.contractType === family) return;
    setState({ ...state, contractType: family });
};

export const setBubbleLabSymbol = (symbol: string) => {
    if (!symbol || state.symbol === symbol) return;
    setState({ ...state, symbol });
};

export const setBubbleLabBarrierDigit = (digit: number) => {
    const normalized = Math.min(9, Math.max(0, Math.round(digit)));
    if (state.barrierDigit === normalized) return;
    setState({ ...state, barrierDigit: normalized });
};

/**
 * Patches Bubble Lab's configuration for `family`, tagged as a BUBBLE edit.
 * BIDIRECTIONAL SYNC (MASTER INTEGRATION §3): the Trading Lab mirrors
 * bubble-tagged changes into its own per-family configuration; this tag is
 * the loop guard — a lab-side propagation (applyLabFamilyPatch) is never
 * mirrored back.
 */
export const patchBubbleLabConfig = (family: DigitContractType, patch: Partial<ContractTypeConfig>) => {
    if (!family || !patch || typeof patch !== 'object') return;
    const current = state.configs[family] ?? DEFAULT_CONFIG;
    if (!configPatchChangesValue(current, patch)) return;
    setState({
        ...state,
        configs: { ...state.configs, [family]: { ...current, ...patch } },
        lastEditor: 'bubble',
        revision: state.revision + 1,
    });
};

/** Deep-enough equality for config values (arrays/objects compared by JSON). */
const configValueEqual = (left: unknown, right: unknown): boolean => {
    if (left === right) return true;
    if (typeof left === 'object' && typeof right === 'object' && left !== null && right !== null) {
        try {
            return JSON.stringify(left) === JSON.stringify(right);
        } catch {
            return false;
        }
    }
    return false;
};

/** True when at least one patch key differs from the current value. */
const configPatchChangesValue = (current: ContractTypeConfig, patch: Partial<ContractTypeConfig>): boolean =>
    (Object.keys(patch) as Array<keyof ContractTypeConfig>).some(key => !configValueEqual(current[key], patch[key]));

/**
 * BIDIRECTIONAL SYNC (MASTER INTEGRATION §3.2) — merges a LAB-side family
 * configuration change into this store, tagged 'lab'. Value-equal calls are
 * a strict no-op (an echoed patch can never bump the revision or flip the
 * editor tag), so lab→bubble→lab propagation always terminates.
 * Returns true when the store actually changed. Selection (contract/market/
 * barrier) is NEVER touched here — the frozen run snapshot and the user's
 * selection stay authoritative (§3.4 active-execution separation).
 */
export const applyLabFamilyPatch = (family: DigitContractType, patch: Partial<ContractTypeConfig>): boolean => {
    if (!family || !patch || typeof patch !== 'object') return false;
    const current = state.configs[family];
    if (!current) return false; // unknown family — the one-time seed owns first materialization
    if (!configPatchChangesValue(current, patch)) return false;
    setState({
        ...state,
        configs: { ...state.configs, [family]: { ...current, ...patch } },
        lastEditor: 'lab',
        revision: state.revision + 1,
    });
    return true;
};

/** Records a contract purchased by a Bubble Lab-origin run (history scope). */
export const recordBubbleLabContract = (contractId: string) => {
    const id = String(contractId ?? '');
    if (!id || state.ownedContractIds.includes(id)) return;
    const ownedContractIds = [...state.ownedContractIds, id];
    if (ownedContractIds.length > OWNED_CONTRACT_IDS_LIMIT) {
        ownedContractIds.splice(0, ownedContractIds.length - OWNED_CONTRACT_IDS_LIMIT);
    }
    // Persist directly — a settlement burst may record many ids while the
    // caller holds no other pending change.
    state = { ...state, ownedContractIds };
    persist();
    notify();
};

/** True when the id belongs to Bubble Lab's independent history scope. */
export const isBubbleLabOwnedContract = (contractId: unknown): boolean => {
    const id = contractId === undefined || contractId === null ? '' : String(contractId);
    return Boolean(id) && state.ownedContractIds.includes(id);
};

/**
 * "Clear Bubble Lab history" — resets the independent HISTORY SCOPE only.
 * `keepContractIds` preserves the identities of UNSETTLED obligations (open
 * contracts) so their live monitoring and later settlement reconciliation
 * continue after the clear (MASTER PRECISION AUDIT §6.4 — clearing must
 * never lose essential transaction state). Configuration, selection and all
 * broker records are untouched.
 */
export const clearBubbleLabHistoryScope = (keepContractIds?: string[]) => {
    const kept = Array.isArray(keepContractIds) ? keepContractIds.filter(id => typeof id === 'string' && id) : [];
    if (!state.ownedContractIds.length && !kept.length) return;
    state = { ...state, ownedContractIds: kept };
    persist();
    notify();
};

/**
 * The EXPLICIT, IMMUTABLE trade configuration handed to the shared execution
 * engine for a Bubble Lab-origin start (MASTER PRECISION AUDIT §1.7):
 * every read inside the run resolves to this frozen snapshot — later edits
 * on either surface can never mutate a pending purchase or its settlement
 * money management.
 */
export type TBubbleLabFrozenRun = {
    config: ContractTypeConfig;
    symbol: string;
    barrier: number;
};

export const buildFrozenBubbleLabRun = (family: DigitContractType | null): TBubbleLabFrozenRun | null => {
    const target = family ?? state.contractType;
    if (!target) return null;
    const config = state.configs[target];
    if (!config) return null;
    const frozen: TBubbleLabFrozenRun = {
        config: Object.freeze({ ...config }),
        symbol: state.symbol || '',
        barrier: state.barrierDigit,
    };
    Object.freeze(frozen);
    return frozen;
};

/** Test/branch reset (never called in the app). */
export const resetBubbleLabConfigForTests = () => {
    state = { ...EMPTY_STATE, configs: {}, ownedContractIds: [] };
    try {
        window.localStorage?.removeItem(BUBBLE_LAB_CONFIG_STORAGE_KEY);
    } catch {
        /* ignore */
    }
    notify();
};
