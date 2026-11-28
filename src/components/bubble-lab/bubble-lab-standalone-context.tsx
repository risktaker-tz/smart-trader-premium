// Bubble Lab — STANDALONE runtime context (Phase 2: independent initialization).
//
// Bubble Lab must work from EVERY app entry point — Bot Builder, TradingView,
// any other section — WITHOUT mounting the Trading Lab first. Until now the
// bridge context existed only while the lab page was mounted, so a fresh
// mobile session that opened Bubble Lab directly saw "Open Trading Lab to
// access Bubble Lab". This hook builds the SAME canonical context from the
// app's own shared infrastructure:
//
//   • account identity — the client store (same fields the lab publishes);
//   • contract/tool options — buildBubbleLabContractOptions (the canonical
//     24-tool registry — ONE builder, shared with the lab);
//   • market options — the shared market catalog (the authoritative registry
//     the lab's MarketSelector renders) or, for Rise/Fall Boom & Crash, the
//     SAME shared Boom/Crash discovery store (requests coalesced — no
//     duplicate WebSocket traffic when both surfaces are live);
//   • duration capability — buildBubbleLabDurationSupport (the ONE builder);
//   • analysis settings — the lab's own persisted "Ticks to Analyse"
//     configuration (same storage key, same reader);
//   • configuration — bubble-lab-config (Bubble Lab's OWN independent store,
//     one-time seeded from loadAllConfigs() — the SAME per-family catalog
//     builder the lab seeds from; whichever surface initializes first wins
//     the guarded one-time seed);
//   • session — all-zero idle (nothing runs outside the lab; the engine and
//     its commands live with the lab page — the established execution
//     policy). Start honestly reports the engine requirement instead of
//     pretending a run is possible.
//
// NO trade logic, NO validation, NO subscriptions of its own beyond the
// shared catalog/discovery stores. Returns null while the lab bridge is
// mounted (the live lab context is strictly more current) and while there is
// no account identity to bind the context to.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { TActiveSymbol } from '@/components/shared_ui/market-selector/market-catalog';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { useStore } from '@/hooks/useStore';
import {
    buildBubbleLabBoomCrashMarketOptions,
    buildBubbleLabContractOptions,
    buildBubbleLabDurationSupport,
    buildBubbleLabFullMarketOptions,
    buildBubbleLabPredictionOptions,
    readTradingLabAnalysisSettings,
} from '@/pages/digit-trading-lab/bubble-lab-duration-support';
import type { ContractTypeConfig, DigitContractType } from '@/pages/digit-trading-lab/digit-trading-engine';
import { hasExecutionPrediction, loadAllConfigs } from '@/pages/digit-trading-lab/digit-trading-engine';
import { useBoomCrashDiscovery } from '@/pages/digit-trading-lab/rise-fall-boom-crash';
import {
    getBoomCrashRangesForConfig,
    RISE_FALL_BOOM_CRASH,
} from '@/pages/digit-trading-lab/rise-fall-boom-crash-engine';
import { isBubbleLabMounted, subscribeBubbleLab, TBubbleLabContext } from './bubble-lab-bridge';
import {
    getBubbleLabConfigState,
    getEmptyBubbleLabConfigState,
    seedBubbleLabCatalog,
    subscribeBubbleLabConfig,
} from './bubble-lab-config';

/** Validates a persisted family against the canonical registry. */
const isKnownContractFamily = (value: unknown): value is DigitContractType =>
    typeof value === 'string' && buildBubbleLabContractOptions().some(option => option.value === value);

/**
 * The canonical contract option set is static per session — build it once.
 */
const STATIC_CONTRACT_OPTIONS = buildBubbleLabContractOptions();

export const useBubbleLabStandaloneContext = (active: boolean): TBubbleLabContext | null => {
    const store = useStore();
    const client = store?.client;
    const chart_store = store?.chart_store;
    const loginid = client?.loginid || '';
    const currency = client?.currency || 'USD';
    const isVirtual = Boolean(client?.is_virtual);

    // Bridge reactivity: while the lab page mounts/unmounts, the bridge
    // notifies; the standalone context yields to the live lab context.
    useSyncExternalStore(subscribeBubbleLab, isBubbleLabMounted, () => false);
    // Bubble Lab's OWN configuration store — the context mirrors it live.
    const blConfigState = useSyncExternalStore(
        subscribeBubbleLabConfig,
        getBubbleLabConfigState,
        getEmptyBubbleLabConfigState
    );

    const labMounted = isBubbleLabMounted();

    // ── Authoritative market availability tick (same policy as the lab):
    // the catalog reacts to provider updates without an unrelated rerender;
    // the 1s compare costs nothing while idle. Gated to `active`.
    const [symbolsTick, setSymbolsTick] = useState(0);
    const symbolsSnapshotRef = useRef<{ reference: unknown; length: number }>({ reference: null, length: 0 });
    useEffect(() => {
        if (!active) return undefined;
        const timer = setInterval(() => {
            const symbols = api_base.active_symbols as unknown[] | undefined;
            const reference = symbols as unknown;
            const length = Array.isArray(symbols) ? symbols.length : 0;
            const snapshot = symbolsSnapshotRef.current;
            if (reference !== snapshot.reference || length !== snapshot.length) {
                symbolsSnapshotRef.current = { reference, length };
                setSymbolsTick(tick => tick + 1);
            }
        }, 1000);
        return () => clearInterval(timer);
    }, [active]);

    // One-time standalone seed from the SAME per-family catalog builder the
    // lab seeds from (loadAllConfigs — guarded by the store's seeded flag).
    // The selection seed prefers Bubble Lab's OWN persisted selection (its
    // store survives reloads) and falls back to the app's current chart
    // market — never an invented market.
    useEffect(() => {
        if (!active || !loginid) return;
        const state = getBubbleLabConfigState();
        if (state.seeded) return;
        const catalog = loadAllConfigs();
        const storedFamily = isKnownContractFamily(state.contractType)
            ? state.contractType
            : ('over_under' as DigitContractType);
        const storedSymbol = state.symbol || (typeof chart_store?.symbol === 'string' ? chart_store.symbol : '') || '';
        seedBubbleLabCatalog(catalog as unknown as Record<string, Partial<ContractTypeConfig>>, {
            contractType: storedFamily,
            symbol: storedSymbol,
            barrierDigit: state.barrierDigit || 0,
        });
    }, [active, loginid, chart_store]);

    // ── Boom/Crash discovery: the SHARED singleton store (identical to the
    // lab card's hook usage). Requests are coalesced and min-interval
    // guarded inside the store, so the lab and Bubble Lab never duplicate
    // provider traffic. Active only while Bubble Lab is the active surface,
    // an account is bound, and the Boom/Crash contract is the selection.
    const family = (blConfigState.contractType ?? null) as DigitContractType | null;
    const boomCrashActive = active && Boolean(loginid) && !labMounted && family === RISE_FALL_BOOM_CRASH;
    const boomCrashDiscoveryState = useBoomCrashDiscovery(boomCrashActive, loginid);

    return useMemo<TBubbleLabContext | null>(() => {
        if (labMounted) return null; // the live lab context is authoritative
        if (!active || !loginid) return null; // no surface / no account identity yet
        const seededFamily = isKnownContractFamily(blConfigState.contractType)
            ? blConfigState.contractType
            : ('over_under' as DigitContractType);
        const familyConfig = blConfigState.configs[seededFamily];
        if (!familyConfig) return null; // pre-seed — the seed effect lands first

        const activeSymbols = (api_base.active_symbols as unknown as TActiveSymbol[]) || [];
        const isBoomCrash = seededFamily === RISE_FALL_BOOM_CRASH;
        const marketOptions = isBoomCrash
            ? buildBubbleLabBoomCrashMarketOptions(boomCrashDiscoveryState.markets)
            : buildBubbleLabFullMarketOptions(activeSymbols, chart_store?.getMarketsOrder(activeSymbols));

        // Same starting-market policy as the app's own MarketSelector: an
        // EMPTY selection adopts the catalog's first entry once the provider
        // answers (a deliberate user selection is never replaced).
        let symbol = blConfigState.symbol || '';
        if (!symbol && marketOptions.length) {
            const firstTradable = marketOptions.find(option => !option.status || option.status === 'open');
            symbol = (firstTradable || marketOptions[0]).symbol;
        }
        const symbolInfo = ((api_base.active_symbols as Array<Record<string, unknown>> | undefined) || []).find(
            candidate => candidate.symbol === symbol
        );

        const config: ContractTypeConfig = familyConfig;
        const canStart = seededFamily === 'strategy_builder' ? true : hasExecutionPrediction(seededFamily, config);

        return {
            loginid,
            isVirtual,
            currency,
            contractType: seededFamily,
            contractLabel: STATIC_CONTRACT_OPTIONS.find(option => option.value === seededFamily)?.label || seededFamily,
            contractOptions: STATIC_CONTRACT_OPTIONS,
            symbol,
            symbolName: symbolInfo ? String(symbolInfo.display_name || symbolInfo.symbol) : symbol,
            marketOptions,
            barrierDigit: blConfigState.barrierDigit || 0,
            predictionOptions: buildBubbleLabPredictionOptions(seededFamily, blConfigState.barrierDigit || 0),
            config: {
                baseStake: config.baseStake,
                stakeMode: config.stakeMode,
                percentageStake: config.percentageStake,
                takeProfit: config.takeProfit,
                stopLoss: config.stopLoss,
                tradeLimit: config.tradeLimit,
                purchaseDuration: config.purchaseDuration,
                durationUnit: config.durationUnit,
                mmType: config.mmType,
                mmParam: config.mmParam,
                executionMode: config.executionMode,
                tickSpeed: config.tickSpeed,
                prediction: config.prediction,
            },
            // Nothing runs outside the lab — the honest idle session.
            session: {
                isRunning: false,
                isWaitingForSettlement: false,
                totalTrades: 0,
                wins: 0,
                losses: 0,
                sessionPnl: 0,
                grossWin: 0,
                grossLoss: 0,
                lastProfit: 0,
                currentStake: 0,
            },
            startBlockReason: canStart ? null : 'Complete the required setup first (direction or strategy selection).',
            durationSupport: buildBubbleLabDurationSupport(
                seededFamily,
                isBoomCrash
                    ? getBoomCrashRangesForConfig(
                          boomCrashDiscoveryState.markets.find(entry => entry.symbol === symbol) || null,
                          config
                      )
                    : null
            ),
            configByContract: undefined,
            selectionLocked: false,
            marketListScopedToContract: isBoomCrash,
            // No lab selection exists outside the lab — nothing to follow.
            labSelection: undefined,
            // The SAME analysis configuration the lab's own cards render.
            labAnalysis: readTradingLabAnalysisSettings(),
        };
        // symbolsTick is the intentional catalog refresh signal (same policy
        // as the lab's own catalog memo).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        active,
        loginid,
        isVirtual,
        currency,
        labMounted,
        blConfigState,
        boomCrashDiscoveryState,
        chart_store,
        symbolsTick, // eslint-disable-line react-hooks/exhaustive-deps -- catalog refresh signal
    ]);
};
