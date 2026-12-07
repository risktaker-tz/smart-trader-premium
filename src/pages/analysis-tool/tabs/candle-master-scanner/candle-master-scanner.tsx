import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import React from 'react';
import Button from '@/components/shared_ui/button';
import Input from '@/components/shared_ui/input';
import Text from '@/components/shared_ui/text';
import { api_base } from '@/external/bot-skeleton';
import { loadBotFromXmlString } from '@/utils/bot-loader';
import DBotStore from '@/external/bot-skeleton/scratch/dbot-store';
import './candle-master-scanner.scss';

type TDirection = 'auto' | 'rise' | 'fall';
type TDurationUnit = 't' | 's' | 'm' | 'h' | 'd';
type TScannerPhase = 'idle' | 'scanning' | 'ready' | 'executing' | 'tracking' | 'complete' | 'error';
type TSide = 'rise' | 'fall';

type TCandle = {
    open: number;
    high: number;
    low: number;
    close: number;
    epoch?: number;
};

type TMarketSymbol = {
    symbol: string;
    display_name: string;
    market?: string;
    market_display_name?: string;
    submarket?: string;
    submarket_display_name?: string;
    exchange_is_open?: boolean;
    is_trading_suspended?: boolean;
    supports_rise_fall?: boolean;
};

type TCandidate = {
    symbol: string;
    display_name: string;
    side: TSide;
    score: number;
    reasons: string[];
};

type TMarketGroup = {
    id: string;
    label: string;
    markets: TMarketSymbol[];
};

const CANDLE_MASTER_ENGINE_BOT_URL = '/generated-bots/candle-master-scanner-execution-engine.xml?v=1781199500';
const CANDLE_MASTER_ENGINE_BOT_NAME = 'CANDLE MASTER SCANNER EXECUTION ENGINE';
const CANDLE_MASTER_GROUPS = [
    { id: 'random_index', label: 'Continuous Indices' },
    { id: 'random_daily', label: 'Daily Reset Indices' },
    { id: 'jump_index', label: 'Jump Indices' },
    { id: 'step_index', label: 'Step Indices' },
];
const DEFAULT_ENABLED_GROUPS = new Set(CANDLE_MASTER_GROUPS.map(group => group.id));
const MAX_MARKET_COUNT = 200;
const RECOMMENDED_SCORE_THRESHOLD = 100;
const SCANNER_HANDOFF_STORAGE_KEY = 'smart-traders-candle-master-scanner';
const SCANNER_SETTINGS_STORAGE_PREFIX = 'smart-traders-candle-master-scanner-settings-v1';
const SCANNER_READY_LOG = 'Candle Master Pro Scanner Runner is ready. Configure the fields and run the scanner.';

type TScannerSettings = {
    stake: string;
    martingale: string;
    bbTime: string;
    bbTimeUnit: TDurationUnit;
    entryCandleTime: string;
    entryCandleUnit: TDurationUnit;
    purchaseDuration: string;
    purchaseDurationUnit: TDurationUnit;
    marketCount: string;
    profitCycles: string;
    minimumExecutionScore: string;
    direction: TDirection;
    topDownEnabled: boolean;
    useRecommendedCount: boolean;
    allowMixedDirections: boolean;
    selectedGroupIds: string[];
    expandedGroupId: string;
    qualityTimeframeEnabled: boolean;
    m1FilterEnabled: boolean;
    continuousScanEnabled: boolean;
    fullTimeframeAlignmentEnabled: boolean;
};

const DEFAULT_SCANNER_SETTINGS: TScannerSettings = {
    stake: '1',
    martingale: '2',
    bbTime: '15',
    bbTimeUnit: 'm',
    entryCandleTime: '15',
    entryCandleUnit: 'm',
    purchaseDuration: '14',
    purchaseDurationUnit: 'm',
    marketCount: '2',
    profitCycles: '1',
    minimumExecutionScore: `${RECOMMENDED_SCORE_THRESHOLD}`,
    direction: 'auto',
    topDownEnabled: true,
    useRecommendedCount: false,
    allowMixedDirections: false,
    selectedGroupIds: Array.from(DEFAULT_ENABLED_GROUPS),
    expandedGroupId: '',
    qualityTimeframeEnabled: false,
    m1FilterEnabled: false,
    continuousScanEnabled: false,
    fullTimeframeAlignmentEnabled: false,
};

const DURATION_UNITS: Array<{ label: string; value: TDurationUnit }> = [
    { label: 'Ticks', value: 't' },
    { label: 'Seconds', value: 's' },
    { label: 'Minutes', value: 'm' },
    { label: 'Hours', value: 'h' },
    { label: 'Days', value: 'd' },
];

const CANDLE_GRANULARITIES = [60, 120, 180, 300, 600, 900, 1200, 1800, 2700, 3600, 7200, 10800, 14400, 21600, 36000, 43200, 64800, 86400];
const CANDLE_TIMEFRAME_MODES = new Set([
    '1',
    '5',
    '10',
    '15',
    '30',
    '60',
    '120',
    '180',
    '300',
    '600',
    '900',
    '1200',
    '1800',
    '2700',
    '3600',
    '7200',
    '10800',
    '14400',
    '21600',
    '36000',
    '43200',
    '64800',
    '86400',
    '604800',   // Weekly
    '2592000',  // Monthly
    '31536000',
]);
const riseFallSupportCache = new Map<string, boolean>();
const durationUnitValues = new Set<TDurationUnit>(['t', 's', 'm', 'h', 'd']);
const directionValues = new Set<TDirection>(['auto', 'rise', 'fall']);

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const clampNumber = (value: number, min: number, max: number) => {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
};

const toNumber = (value: unknown) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : 0;
};

const normalizeCandles = (candles: unknown): TCandle[] => {
    if (!Array.isArray(candles)) return [];
    return candles
        .map(candle => {
            const raw = candle as Record<string, unknown>;
            return {
                open: toNumber(raw.open),
                high: toNumber(raw.high),
                low: toNumber(raw.low),
                close: toNumber(raw.close),
                epoch: typeof raw.epoch === 'number' ? raw.epoch : undefined,
            };
        })
        .filter(candle => candle.open > 0 && candle.high > 0 && candle.low > 0 && candle.close > 0);
};

const getLastClosedCandle = (candles: TCandle[]) => candles[Math.max(0, candles.length - 2)] ?? candles[candles.length - 1];

const calculateBands = (candles: TCandle[], period: number, deviation: number) => {
    if (candles.length < period + 2) return null;
    const closedIndex = Math.max(0, candles.length - 2);
    const window = candles.slice(closedIndex - period + 1, closedIndex + 1);
    if (window.length < period) return null;
    const values = window.map(candle => candle.close);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
    const std = Math.sqrt(variance);
    return {
        upper: mean + deviation * std,
        middle: mean,
        lower: mean - deviation * std,
    };
};

const getBodyStrength = (candle?: TCandle) => {
    if (!candle) return 0;
    const range = Math.max(candle.high - candle.low, 0.0000001);
    return Math.abs(candle.close - candle.open) / range;
};

const normalizeActiveSymbols = (activeSymbols: unknown[]): TMarketSymbol[] =>
    activeSymbols
        .map(symbolInfo => {
            const raw = symbolInfo as Record<string, unknown>;
            const symbol = `${raw.underlying_symbol || raw.symbol || ''}`;
            const submarket = `${raw.submarket || ''}`;
            const market = `${raw.market || ''}`;
            return {
                symbol,
                display_name: `${raw.display_name || symbol}`,
                market,
                market_display_name: `${raw.market_display_name || market}`,
                submarket,
                submarket_display_name: `${raw.submarket_display_name || submarket || market}`,
                exchange_is_open: raw.exchange_is_open !== false,
                is_trading_suspended: raw.is_trading_suspended === true,
            };
        })
        .filter(market => market.symbol && market.exchange_is_open && !market.is_trading_suspended);

const readContractTypes = (value: unknown, contractTypes = new Set<string>()) => {
    if (!value) return contractTypes;
    if (Array.isArray(value)) {
        value.forEach(item => readContractTypes(item, contractTypes));
        return contractTypes;
    }
    if (typeof value === 'object') {
        const raw = value as Record<string, unknown>;
        if (typeof raw.contract_type === 'string') contractTypes.add(raw.contract_type);
        if (typeof raw.value === 'string' && ['CALL', 'PUT'].includes(raw.value)) contractTypes.add(raw.value);
        Object.values(raw).forEach(item => readContractTypes(item, contractTypes));
    }
    return contractTypes;
};

const hasRiseFallContractSupport = async (market: TMarketSymbol) => {
    if (riseFallSupportCache.has(market.symbol)) return riseFallSupportCache.get(market.symbol) ?? false;
    if (!api_base.api) return true;

    try {
        const response = await api_base.api.send({
            contracts_for: market.symbol,
        });
        const contractTypes = readContractTypes((response as { contracts_for?: unknown }).contracts_for);
        const supported = contractTypes.has('CALL') && contractTypes.has('PUT');
        riseFallSupportCache.set(market.symbol, supported);
        return supported;
    } catch (error) {
        return true;
    }
};

const filterRiseFallTradableMarkets = async (markets: TMarketSymbol[]) => {
    const supportedMarkets: TMarketSymbol[] = [];
    for (let index = 0; index < markets.length; index += 8) {
        const batch = markets.slice(index, index + 8);
        const results = await Promise.all(batch.map(market => hasRiseFallContractSupport(market)));
        results.forEach((supported, batchIndex) => {
            if (supported) supportedMarkets.push({ ...batch[batchIndex], supports_rise_fall: true });
        });
        if (index + batch.length < markets.length) await sleep(120);
    }
    return supportedMarkets;
};

const fetchAvailableMarkets = async (): Promise<TMarketSymbol[]> => {
    let activeSymbols = Array.isArray(api_base.active_symbols) ? api_base.active_symbols : [];
    if (!activeSymbols.length && api_base.active_symbols_promise) {
        await api_base.active_symbols_promise.catch(() => undefined);
        activeSymbols = Array.isArray(api_base.active_symbols) ? api_base.active_symbols : [];
    }
    if (!activeSymbols.length && api_base.api) {
        const response = await api_base.api.send({ active_symbols: 'brief' });
        activeSymbols = Array.isArray((response as { active_symbols?: unknown[] }).active_symbols)
            ? ((response as { active_symbols?: unknown[] }).active_symbols as [])
            : [];
        if (activeSymbols.length) api_base.active_symbols = activeSymbols;
    }
    const normalizedMarkets = normalizeActiveSymbols(activeSymbols as unknown[]).filter(market =>
        DEFAULT_ENABLED_GROUPS.has(market.submarket || market.market || 'other')
    );
    return filterRiseFallTradableMarkets(normalizedMarkets);
};

const groupMarkets = (markets: TMarketSymbol[]): TMarketGroup[] => {
    const grouped = new Map<string, TMarketGroup>();
    CANDLE_MASTER_GROUPS.forEach(group => {
        grouped.set(group.id, { ...group, markets: [] });
    });
    markets.forEach(market => {
        const id = market.submarket || market.market || 'other';
        const existing = grouped.get(id);
        if (existing) existing.markets.push(market);
    });
    return CANDLE_MASTER_GROUPS.map(group => grouped.get(group.id)).filter(
        (group): group is TMarketGroup => Boolean(group)
    );
};

const getMarketsForGroups = (markets: TMarketSymbol[], selectedGroupIds: string[]) => {
    const selected = new Set(selectedGroupIds);
    return markets.filter(market => selected.has(market.submarket || market.market || 'other'));
};

const getSideLabel = (side: TSide) => (side === 'rise' ? 'Rise' : 'Fall');

const setNumberShadow = (xmlDoc: XMLDocument, shadowId: string, value: string) => {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return;
    const field = xmlDoc.querySelector(`shadow#${shadowId} > field[name="NUM"]`);
    if (field) field.textContent = `${numeric}`;
};

const setField = (xmlDoc: XMLDocument, blockId: string, fieldName: string, value: string) => {
    const field = xmlDoc.querySelector(`block#${blockId} > field[name="${fieldName}"]`);
    if (field) field.textContent = value;
};

const getXmlDurationUnit = (durationUnit: TDurationUnit) => {
    if (durationUnit === 't') return 't';
    if (durationUnit === 's') return 's';
    if (durationUnit === 'h') return 'h';
    if (durationUnit === 'd') return 'd';
    return 'm';
};

const getDurationSeconds = (duration: string, durationUnit: TDurationUnit) => {
    const numericDuration = Math.max(1, Math.round(Number(duration) || 1));
    if (durationUnit === 's') return numericDuration;
    if (durationUnit === 'm') return numericDuration * 60;
    if (durationUnit === 'h') return numericDuration * 3600;
    if (durationUnit === 'd') return numericDuration * 86400;
    return 900;
};

const safeStorage = (storageType: 'localStorage' | 'sessionStorage') => {
    if (typeof window === 'undefined') return null;
    try {
        const storage = window[storageType];
        const testKey = `__smart_traders_${storageType}_test__`;
        storage.setItem(testKey, '1');
        storage.removeItem(testKey);
        return storage;
    } catch {
        return null;
    }
};

const getScannerSettingsStorageKey = () => {
    const localStorage = safeStorage('localStorage');
    const sessionStorage = safeStorage('sessionStorage');
    const accountId =
        localStorage?.getItem(premiumDerivKey('active_loginid')) ||
        sessionStorage?.getItem(premiumDerivKey('active_loginid')) ||
        localStorage?.getItem(premiumDerivKey('selected_account_id')) ||
        'guest';

    return `${SCANNER_SETTINGS_STORAGE_PREFIX}:${accountId}`;
};

const normalizeDurationUnit = (value: unknown, fallback: TDurationUnit): TDurationUnit =>
    durationUnitValues.has(value as TDurationUnit) ? (value as TDurationUnit) : fallback;

const normalizeDirection = (value: unknown, fallback: TDirection): TDirection =>
    directionValues.has(value as TDirection) ? (value as TDirection) : fallback;

const sanitizeSavedSettings = (settings: Partial<TScannerSettings> | null): TScannerSettings => ({
    stake: typeof settings?.stake === 'string' ? settings.stake : DEFAULT_SCANNER_SETTINGS.stake,
    martingale: typeof settings?.martingale === 'string' ? settings.martingale : DEFAULT_SCANNER_SETTINGS.martingale,
    bbTime: typeof settings?.bbTime === 'string' ? settings.bbTime : DEFAULT_SCANNER_SETTINGS.bbTime,
    bbTimeUnit: normalizeDurationUnit(settings?.bbTimeUnit, DEFAULT_SCANNER_SETTINGS.bbTimeUnit),
    entryCandleTime:
        typeof settings?.entryCandleTime === 'string'
            ? settings.entryCandleTime
            : DEFAULT_SCANNER_SETTINGS.entryCandleTime,
    entryCandleUnit: normalizeDurationUnit(settings?.entryCandleUnit, DEFAULT_SCANNER_SETTINGS.entryCandleUnit),
    purchaseDuration:
        typeof settings?.purchaseDuration === 'string'
            ? settings.purchaseDuration
            : DEFAULT_SCANNER_SETTINGS.purchaseDuration,
    purchaseDurationUnit: normalizeDurationUnit(
        settings?.purchaseDurationUnit,
        DEFAULT_SCANNER_SETTINGS.purchaseDurationUnit
    ),
    marketCount: typeof settings?.marketCount === 'string' ? settings.marketCount : DEFAULT_SCANNER_SETTINGS.marketCount,
    profitCycles:
        typeof settings?.profitCycles === 'string' ? settings.profitCycles : DEFAULT_SCANNER_SETTINGS.profitCycles,
    minimumExecutionScore:
        typeof settings?.minimumExecutionScore === 'string'
            ? settings.minimumExecutionScore
            : DEFAULT_SCANNER_SETTINGS.minimumExecutionScore,
    direction: normalizeDirection(settings?.direction, DEFAULT_SCANNER_SETTINGS.direction),
    topDownEnabled:
        typeof settings?.topDownEnabled === 'boolean'
            ? settings.topDownEnabled
            : DEFAULT_SCANNER_SETTINGS.topDownEnabled,
    useRecommendedCount:
        typeof settings?.useRecommendedCount === 'boolean'
            ? settings.useRecommendedCount
            : DEFAULT_SCANNER_SETTINGS.useRecommendedCount,
    allowMixedDirections:
        typeof settings?.allowMixedDirections === 'boolean'
            ? settings.allowMixedDirections
            : DEFAULT_SCANNER_SETTINGS.allowMixedDirections,
    selectedGroupIds:
        Array.isArray(settings?.selectedGroupIds) && settings.selectedGroupIds.length
            ? settings.selectedGroupIds.filter(groupId => typeof groupId === 'string')
            : DEFAULT_SCANNER_SETTINGS.selectedGroupIds,
    expandedGroupId:
        typeof settings?.expandedGroupId === 'string' ? settings.expandedGroupId : DEFAULT_SCANNER_SETTINGS.expandedGroupId,
    qualityTimeframeEnabled:
        typeof settings?.qualityTimeframeEnabled === 'boolean'
            ? settings.qualityTimeframeEnabled
            : DEFAULT_SCANNER_SETTINGS.qualityTimeframeEnabled,
    m1FilterEnabled:
        typeof settings?.m1FilterEnabled === 'boolean'
            ? settings.m1FilterEnabled
            : DEFAULT_SCANNER_SETTINGS.m1FilterEnabled,
    continuousScanEnabled:
        typeof settings?.continuousScanEnabled === 'boolean'
            ? settings.continuousScanEnabled
            : DEFAULT_SCANNER_SETTINGS.continuousScanEnabled,
    fullTimeframeAlignmentEnabled:
        typeof settings?.fullTimeframeAlignmentEnabled === 'boolean'
            ? settings.fullTimeframeAlignmentEnabled
            : DEFAULT_SCANNER_SETTINGS.fullTimeframeAlignmentEnabled,
});

const readSavedScannerSettings = () => {
    const sessionStorage = safeStorage('sessionStorage');
    if (!sessionStorage) return DEFAULT_SCANNER_SETTINGS;

    try {
        const rawSettings = sessionStorage.getItem(getScannerSettingsStorageKey());
        return sanitizeSavedSettings(rawSettings ? JSON.parse(rawSettings) : null);
    } catch {
        return DEFAULT_SCANNER_SETTINGS;
    }
};

const writeSavedScannerSettings = (settings: TScannerSettings) => {
    const sessionStorage = safeStorage('sessionStorage');
    if (!sessionStorage) return;

    try {
        sessionStorage.setItem(getScannerSettingsStorageKey(), JSON.stringify(settings));
    } catch {
        // Scanner preferences are a convenience feature; storage failures must never block trading tools.
    }
};

const getNearestCandleGranularity = (duration: string, durationUnit: TDurationUnit) => {
    const seconds = getDurationSeconds(duration, durationUnit);
    if (durationUnit === 't') return 900;
    return CANDLE_GRANULARITIES.reduce((closest, candidate) =>
        Math.abs(candidate - seconds) < Math.abs(closest - seconds) ? candidate : closest
    );
};

const getCandleTimeframeMode = (duration: string, durationUnit: TDurationUnit) => {
    const seconds = `${getDurationSeconds(duration, durationUnit)}`;
    return CANDLE_TIMEFRAME_MODES.has(seconds) ? seconds : 'custom';
};

const autoStartLoadedBot = async () => {
    await sleep(900);
    const runPanel = (DBotStore?.instance as unknown as { run_panel?: { is_running: boolean; onRunButtonClick: () => Promise<void> } } | null | undefined)?.run_panel;
    if (!runPanel || runPanel.is_running) return;
    await runPanel.onRunButtonClick();
};

const CandleMasterScanner = () => {
    const savedSettings = React.useMemo(() => readSavedScannerSettings(), []);
    const [stake, setStake] = React.useState(savedSettings.stake);
    const [martingale, setMartingale] = React.useState(savedSettings.martingale);
    const [bbTime, setBbTime] = React.useState(savedSettings.bbTime);
    const [bbTimeUnit, setBbTimeUnit] = React.useState<TDurationUnit>(savedSettings.bbTimeUnit);
    const [entryCandleTime, setEntryCandleTime] = React.useState(savedSettings.entryCandleTime);
    const [entryCandleUnit, setEntryCandleUnit] = React.useState<TDurationUnit>(savedSettings.entryCandleUnit);
    const [purchaseDuration, setPurchaseDuration] = React.useState(savedSettings.purchaseDuration);
    const [purchaseDurationUnit, setPurchaseDurationUnit] = React.useState<TDurationUnit>(
        savedSettings.purchaseDurationUnit
    );
    const [marketCount, setMarketCount] = React.useState(savedSettings.marketCount);
    const [profitCycles, setProfitCycles] = React.useState(savedSettings.profitCycles);
    const [minimumExecutionScore, setMinimumExecutionScore] = React.useState(savedSettings.minimumExecutionScore);
    const [direction, setDirection] = React.useState<TDirection>(savedSettings.direction);
    const [topDownEnabled, setTopDownEnabled] = React.useState(savedSettings.topDownEnabled);
    const [useRecommendedCount, setUseRecommendedCount] = React.useState(savedSettings.useRecommendedCount);
    const [allowMixedDirections, setAllowMixedDirections] = React.useState(savedSettings.allowMixedDirections);
    const [qualityTimeframeEnabled, setQualityTimeframeEnabled] = React.useState(savedSettings.qualityTimeframeEnabled);
    const [m1FilterEnabled, setM1FilterEnabled] = React.useState(savedSettings.m1FilterEnabled);
    const [continuousScanEnabled, setContinuousScanEnabled] = React.useState(savedSettings.continuousScanEnabled);
    const [fullTimeframeAlignmentEnabled, setFullTimeframeAlignmentEnabled] = React.useState(savedSettings.fullTimeframeAlignmentEnabled);
    const [availableMarkets, setAvailableMarkets] = React.useState<TMarketSymbol[]>([]);
    const [selectedGroupIds, setSelectedGroupIds] = React.useState<string[]>(savedSettings.selectedGroupIds);
    const [expandedGroupId, setExpandedGroupId] = React.useState(savedSettings.expandedGroupId);
    const [lockedCandidates, setLockedCandidates] = React.useState<TCandidate[]>([]);
    const [armedCandidates, setArmedCandidates] = React.useState<Set<string>>(new Set());
    const [phase, setPhase] = React.useState<TScannerPhase>('idle');
    const [status, setStatus] = React.useState('Ready to scan markets.');
    const [candidates, setCandidates] = React.useState<TCandidate[]>([]);
    const [logs, setLogs] = React.useState<string[]>([SCANNER_READY_LOG]);
    const stopRequestedRef = React.useRef(false);

    const marketGroups = React.useMemo(() => groupMarkets(availableMarkets), [availableMarkets]);
    const selectedMarkets = React.useMemo(
        () => getMarketsForGroups(availableMarkets, selectedGroupIds),
        [availableMarkets, selectedGroupIds]
    );

    const appendLog = React.useCallback((message: string) => {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        setLogs(prev => [`${time} - ${message}`, ...prev].slice(0, 40));
    }, []);

    React.useEffect(() => {
        writeSavedScannerSettings({
            stake,
            martingale,
            bbTime,
            bbTimeUnit,
            entryCandleTime,
            entryCandleUnit,
            purchaseDuration,
            purchaseDurationUnit,
            marketCount,
            profitCycles,
            minimumExecutionScore,
            direction,
            topDownEnabled,
            useRecommendedCount,
            allowMixedDirections,
            qualityTimeframeEnabled,
            m1FilterEnabled,
            continuousScanEnabled,
            fullTimeframeAlignmentEnabled,
            selectedGroupIds,
            expandedGroupId,
        });
    }, [
        allowMixedDirections,
        bbTime,
        bbTimeUnit,
        direction,
        entryCandleTime,
        entryCandleUnit,
        expandedGroupId,
        marketCount,
        martingale,
        minimumExecutionScore,
        profitCycles,
        purchaseDuration,
        purchaseDurationUnit,
        qualityTimeframeEnabled,
        m1FilterEnabled,
        continuousScanEnabled,
        fullTimeframeAlignmentEnabled,
        selectedGroupIds,
        stake,
        topDownEnabled,
        useRecommendedCount,
    ]);

    React.useEffect(() => {
        let isMounted = true;
        const loadMarkets = async () => {
            if (!api_base.api) {
                await api_base.init().catch(() => undefined);
            }
            const markets = await fetchAvailableMarkets().catch(() => []);
            if (!isMounted) return;
            setAvailableMarkets(markets);
            const groups = groupMarkets(markets);
            setSelectedGroupIds(current => {
                const availableGroupIds = new Set(groups.map(group => group.id));
                const currentValid = current.filter(groupId => availableGroupIds.has(groupId));
                if (currentValid.length) return currentValid;
                const preferred = groups
                    .map(group => group.id)
                    .filter(groupId => DEFAULT_ENABLED_GROUPS.has(groupId));
                return preferred.length ? preferred : groups.map(group => group.id);
            });
        };
        loadMarkets();
        return () => {
            isMounted = false;
        };
    }, []);

    const toggleGroup = React.useCallback((groupId: string) => {
        setSelectedGroupIds(current => {
            if (current.includes(groupId)) {
                const next = current.filter(id => id !== groupId);
                return next.length ? next : current;
            }
            return [...current, groupId];
        });
        setLockedCandidates([]);
        setCandidates([]);
        setPhase('idle');
        setStatus('Market groups updated. Run a fresh scan.');
    }, []);

    const getRequestedCount = React.useCallback(
        (availableCount = selectedMarkets.length) =>
            Math.round(clampNumber(Number(marketCount), 1, Math.max(1, Math.min(MAX_MARKET_COUNT, availableCount)))),
        [marketCount, selectedMarkets.length]
    );
    const getMinimumExecutionScore = React.useCallback(
        () => clampNumber(Number(minimumExecutionScore), 20, 10000),
        [minimumExecutionScore]
    );

    const getArmedKey = React.useCallback((candidate: TCandidate) => `${candidate.symbol}-${candidate.side}`, []);

    const toggleArmedCandidate = React.useCallback((candidateKey: string) => {
        const candidate = candidates.find(c => getArmedKey(c) === candidateKey);
        const willBeArmed = !armedCandidates.has(candidateKey);
        setArmedCandidates(prev => {
            const next = new Set(prev);
            if (next.has(candidateKey)) {
                next.delete(candidateKey);
            } else {
                next.add(candidateKey);
            }
            return next;
        });
        // Log outside the state updater to avoid side effects inside React's state reducer
        if (candidate) {
            appendLog(willBeArmed
                ? `🔒 ${candidate.display_name} ${getSideLabel(candidate.side)} — armed for execution`
                : `🔓 ${candidate.display_name} ${getSideLabel(candidate.side)} — unarmed from execution`);
        }
    }, [appendLog, armedCandidates, candidates, getArmedKey]);

    const fetchCandles = React.useCallback(async (symbol: string, granularity: number, count: number) => {
        if (!api_base.api) throw new Error('Deriv connection is not ready.');
        const response = await api_base.api.send({
            ticks_history: symbol,
            adjust_start_time: 1,
            count,
            end: 'latest',
            granularity,
            style: 'candles',
        });
        return normalizeCandles((response as { candles?: unknown }).candles);
    }, []);

    const scoreMarket = React.useCallback(
        async (market: TMarketSymbol): Promise<TCandidate[]> => {
            // Fetch all required candle data in parallel.
            // Monthly (2592000s) and Weekly (604800s) are always fetched — they anchor the
            // top-down hierarchy and contribute to scoring in every mode.
            const candleFetches: [string, number][] = [
                [market.symbol, 2592000], // Monthly
                [market.symbol, 604800],  // Weekly
                [market.symbol, 86400],   // Daily
                [market.symbol, 14400],   // 4-hour
                [market.symbol, 3600],    // 1-hour
                [market.symbol, getNearestCandleGranularity(bbTime, bbTimeUnit)], // Execution candle
            ];
            if (qualityTimeframeEnabled || fullTimeframeAlignmentEnabled) {
                candleFetches.push(
                    [market.symbol, 1800], // 30-minute
                    [market.symbol, 900],  // 15-minute
                    [market.symbol, 300],  // 5-minute
                );
                if (m1FilterEnabled) {
                    candleFetches.push([market.symbol, 60]); // 1-minute
                }
            }

            // Use tailored counts per timeframe:
            // MN needs 15 (10-period band + 5 buffer), W1 needs 25, all others 80.
            //
            // CRITICAL: Use Promise.allSettled (NOT Promise.all) so that if any individual
            // candle fetch fails (e.g. Deriv rejects MN/W1 for a particular symbol, or a
            // transient rate-limit error occurs), the entire scoreMarket call does NOT throw.
            // With Promise.all, a single failed fetch causes scoreMarket to reject, which
            // propagates up to the scan loop's Promise.allSettled as a rejected result —
            // meaning the market is silently dropped and never delivered to the ranking.
            // Promise.allSettled lets each fetch fail independently; failures become empty
            // arrays [], and the existing null-guards (monthlyCandle, weeklyCandle, etc.)
            // handle the absent data gracefully — exactly as intended.
            const settledResponses = await Promise.allSettled(candleFetches.map(([sym, gran], idx) => {
                const count = idx === 0 ? 15 : idx === 1 ? 25 : 80; // MN=15, W1=25, rest=80
                return fetchCandles(sym, gran, count);
            }));
            const allResponses = settledResponses.map(r => r.status === 'fulfilled' ? r.value : []);

            // Index mapping — Monthly and Weekly now occupy slots 0 and 1
            const monthly  = allResponses[0];
            const weekly   = allResponses[1];
            const daily    = allResponses[2];
            const fourHour = allResponses[3];
            const oneHour  = allResponses[4];
            const execution = allResponses[5];

            const monthlyCandle  = getLastClosedCandle(monthly);
            const weeklyCandle   = getLastClosedCandle(weekly);
            const dailyCandle    = getLastClosedCandle(daily);
            const fourHourCandle = getLastClosedCandle(fourHour);
            const oneHourCandle  = getLastClosedCandle(oneHour);
            const executionCandle = getLastClosedCandle(execution);

            // BB bands for the two new macro timeframes (always computed)
            const monthlyBands  = calculateBands(monthly, 10, 0.9);
            const weeklyBands   = calculateBands(weekly, 10, 0.9);
            const oneHourBands  = calculateBands(oneHour, 10, 0.9);
            const executionBands = calculateBands(execution, 10, 0.9);

            // Only the core execution-level data is strictly required.
            // Monthly and weekly candles are optional — markets are always ranked even when
            // macro-timeframe data is insufficient (they simply receive no macro bonus/penalty).
            if (!dailyCandle || !fourHourCandle || !oneHourCandle || !executionCandle || !oneHourBands || !executionBands) {
                return [];
            }

            // Lower / mid timeframe variables (populated when relevant filters are on)
            let thirtyMinCandle: TCandle | null = null;
            let fifteenMinCandle: TCandle | null = null;
            let fiveMinCandle: TCandle | null = null;
            let oneMinCandle: TCandle | null = null;
            let dailyBands: ReturnType<typeof calculateBands> | null = null;
            let fourHourBands: ReturnType<typeof calculateBands> | null = null;
            let thirtyMinBands: ReturnType<typeof calculateBands> | null = null;
            let fifteenMinBands: ReturnType<typeof calculateBands> | null = null;
            let fiveMinBands: ReturnType<typeof calculateBands> | null = null;
            let oneMinBands: ReturnType<typeof calculateBands> | null = null;

            if (qualityTimeframeEnabled || fullTimeframeAlignmentEnabled) {
                dailyBands    = calculateBands(daily, 10, 0.9);
                fourHourBands = calculateBands(fourHour, 10, 0.9);
                // Slots 6, 7, 8 are 30m, 15m, 5m (shifted by 2 due to MN + W1 insertion)
                const thirtyMinData  = allResponses[6];
                const fifteenMinData = allResponses[7];
                const fiveMinData    = allResponses[8];
                thirtyMinCandle  = getLastClosedCandle(thirtyMinData);
                fifteenMinCandle = getLastClosedCandle(fifteenMinData);
                fiveMinCandle    = getLastClosedCandle(fiveMinData);
                thirtyMinBands   = calculateBands(thirtyMinData, 10, 0.9);
                fifteenMinBands  = calculateBands(fifteenMinData, 10, 0.9);
                fiveMinBands     = calculateBands(fiveMinData, 10, 0.9);
                if (m1FilterEnabled && allResponses.length > 9) {
                    const oneMinData = allResponses[9];
                    oneMinCandle  = getLastClosedCandle(oneMinData);
                    oneMinBands   = calculateBands(oneMinData, 10, 0.9);
                }
            }

            const results: TCandidate[] = [];
            const allowedSides: TSide[] =
                direction === 'rise' ? ['rise'] : direction === 'fall' ? ['fall'] : ['rise', 'fall'];

            allowedSides.forEach(side => {
                const isRise = side === 'rise';

                // ── Macro timeframe directional bias (optional — graceful when data absent) ──
                // Monthly: candle close vs open gives macro trend direction (null = neutral)
                const mnBullish = monthlyCandle
                    ? monthlyCandle.close > monthlyCandle.open
                    : null; // null means no data — treated as neutral, not a failure
                // Weekly: open/close direction (same metric as D1/H4 in top-down chain); null when no candle
                const w1Bullish = weeklyCandle
                    ? weeklyCandle.close > weeklyCandle.open
                    : null; // null means no data — neutral
                // Weekly BB breakout — used for scoring bonus and full-alignment checks only
                const w1AboveBB = weeklyCandle
                    ? weeklyBands
                        ? (isRise ? weeklyCandle.close > weeklyBands.upper : weeklyCandle.close < weeklyBands.lower)
                        : (isRise ? w1Bullish === true : w1Bullish === false)
                    : null; // null means no data — neutral

                // ── Core higher timeframe checks (always evaluated) ──────────────────
                const d1Bullish = dailyCandle.close > dailyCandle.open;
                const h4Bullish = fourHourCandle.close > fourHourCandle.open;
                const h1AboveBB = isRise
                    ? oneHourCandle.close > oneHourBands.upper
                    : oneHourCandle.close < oneHourBands.lower;
                const executionOk = isRise
                    ? executionCandle.close > executionBands.upper
                    : executionCandle.close < executionBands.lower;

                // H1 must be a confirmed breakout — required for valid directional strength
                const h1Confirmed = h1AboveBB;

                // Top-down flows from Monthly → Weekly → D1 → H4 → H1.
                // MN uses open/close direction; W1 uses open/close direction (consistent with D1/H4).
                // When MN/W1 data is absent (null), they are treated as confirmed (neutral pass-through)
                // so the top-down filter still evaluates the core D1→H4→H1 chain correctly.
                const mnAligned  = mnBullish  === null ? true : (isRise ? mnBullish  : !mnBullish);
                const w1Aligned  = w1Bullish  === null ? true : (isRise ? w1Bullish  : !w1Bullish);
                const macroAligned = mnAligned && w1Aligned;
                const topDownOk    = macroAligned && d1Bullish && h4Bullish && h1Confirmed;

                // ── Distance measurements (always calculated; zero when data absent) ──
                const mnDistance = monthlyCandle && monthlyBands
                    ? (isRise
                        ? (monthlyCandle.close - monthlyBands.upper) / monthlyBands.middle
                        : (monthlyBands.lower - monthlyCandle.close) / monthlyBands.middle)
                    : 0;
                const w1Distance = weeklyCandle && weeklyBands
                    ? (isRise
                        ? (weeklyCandle.close - weeklyBands.upper) / weeklyBands.middle
                        : (weeklyBands.lower - weeklyCandle.close) / weeklyBands.middle)
                    : 0;
                const oneHourDistance = isRise
                    ? (oneHourCandle.close - oneHourBands.upper) / oneHourBands.middle
                    : (oneHourBands.lower - oneHourCandle.close) / oneHourBands.middle;
                const executionDistance = isRise
                    ? (executionCandle.close - executionBands.upper) / executionBands.middle
                    : (executionBands.lower - executionCandle.close) / executionBands.middle;
                const candleStrength = getBodyStrength(executionCandle);

                // ── Full timeframe alignment scoring ─────────────────────────────────
                let score: number;
                let reasons: string[] = [];

                if (fullTimeframeAlignmentEnabled && dailyBands && fourHourBands && thirtyMinBands && fifteenMinBands && fiveMinBands) {
                    // MN: BB breakout check — false (not confirmed) when no candle data
                    const mnOk = monthlyCandle
                        ? monthlyBands
                            ? (isRise ? monthlyCandle.close > monthlyBands.upper : monthlyCandle.close < monthlyBands.lower)
                            : (mnBullish !== null ? (isRise ? mnBullish : !mnBullish) : false)
                        : false;
                    // W1: BB breakout check — false when no candle data
                    const w1Ok = w1AboveBB !== null ? w1AboveBB : false;
                    const d1Ok = dailyBands    && (isRise ? dailyCandle.close > dailyBands.upper       : dailyCandle.close < dailyBands.lower);
                    const h4Ok = fourHourBands && (isRise ? fourHourCandle.close > fourHourBands.upper : fourHourCandle.close < fourHourBands.lower);
                    const h1Ok = oneHourBands  && (isRise ? oneHourCandle.close > oneHourBands.upper   : oneHourCandle.close < oneHourBands.lower);
                    const thirtyOk  = thirtyMinBands  && thirtyMinCandle  && (isRise ? thirtyMinCandle.close > thirtyMinBands.upper   : thirtyMinCandle.close < thirtyMinBands.lower);
                    const fifteenOk = fifteenMinBands && fifteenMinCandle && (isRise ? fifteenMinCandle.close > fifteenMinBands.upper : fifteenMinCandle.close < fifteenMinBands.lower);
                    const fiveOk    = fiveMinBands    && fiveMinCandle    && (isRise ? fiveMinCandle.close > fiveMinBands.upper       : fiveMinCandle.close < fiveMinBands.lower);
                    const oneOk     = !m1FilterEnabled || (oneMinBands && oneMinCandle && (isRise ? oneMinCandle.close > oneMinBands.upper : oneMinCandle.close < oneMinBands.lower));

                    // Distances for each confirming timeframe
                    const mnDist  = mnOk && monthlyCandle && monthlyBands  ? Math.max(0, isRise ? (monthlyCandle.close - monthlyBands.upper) / monthlyBands.middle   : (monthlyBands.lower - monthlyCandle.close) / monthlyBands.middle)   : 0;
                    const w1Dist  = w1Ok && weeklyCandle  && weeklyBands   ? Math.max(0, isRise ? (weeklyCandle.close  - weeklyBands.upper)  / weeklyBands.middle     : (weeklyBands.lower  - weeklyCandle.close)  / weeklyBands.middle)    : 0;
                    const d1Dist  = d1Ok && dailyBands    ? Math.max(0, isRise ? (dailyCandle.close    - dailyBands.upper)    / dailyBands.middle     : (dailyBands.lower    - dailyCandle.close)    / dailyBands.middle)    : 0;
                    const h4Dist  = h4Ok && fourHourBands ? Math.max(0, isRise ? (fourHourCandle.close - fourHourBands.upper) / fourHourBands.middle  : (fourHourBands.lower - fourHourCandle.close) / fourHourBands.middle) : 0;
                    const h1Dist  = h1Ok ? Math.max(0, oneHourDistance) : 0;
                    const thirtyDist  = thirtyOk  && thirtyMinBands  ? Math.max(0, isRise ? (thirtyMinCandle!.close  - thirtyMinBands.upper)  / thirtyMinBands.middle  : (thirtyMinBands.lower  - thirtyMinCandle!.close)  / thirtyMinBands.middle)  : 0;
                    const fifteenDist = fifteenOk && fifteenMinBands ? Math.max(0, isRise ? (fifteenMinCandle!.close - fifteenMinBands.upper) / fifteenMinBands.middle : (fifteenMinBands.lower - fifteenMinCandle!.close) / fifteenMinBands.middle) : 0;
                    const fiveDist    = fiveOk    && fiveMinBands    ? Math.max(0, isRise ? (fiveMinCandle!.close    - fiveMinBands.upper)    / fiveMinBands.middle    : (fiveMinBands.lower    - fiveMinCandle!.close)    / fiveMinBands.middle)    : 0;
                    const oneDist     = m1FilterEnabled && oneOk && oneMinBands ? Math.max(0, isRise ? (oneMinCandle!.close - oneMinBands.upper) / oneMinBands.middle : (oneMinBands.lower - oneMinCandle!.close) / oneMinBands.middle) : 0;

                    // Count confirming timeframes — MN and W1 are now part of the set
                    const tfCount = [mnOk, w1Ok, d1Ok, h4Ok, h1Ok, thirtyOk, fifteenOk, fiveOk, oneOk].filter(Boolean).length;
                    const tfTotal = m1FilterEnabled ? 9 : 8;

                    // Score: MN and W1 carry the highest weight as macro anchors
                    score = Math.round(
                        mnDist    * 2000 +  // Monthly — macro anchor, highest weight
                        w1Dist    * 1800 +  // Weekly  — macro anchor, very high weight
                        d1Dist    * 1500 +
                        h4Dist    * 1500 +
                        h1Dist    * 6000 +
                        thirtyDist  *  800 +
                        fifteenDist * 3000 +
                        fiveDist    * 3000 +
                        oneDist     * 1500 +
                        (executionOk ? Math.max(0, executionDistance * 3000) : 0) +
                        candleStrength * 10 +
                        tfCount * 40  // +40 per confirming timeframe
                    );

                    // Alignment label — identifies the highest unconfirmed timeframe.
                    // MN and W1 are confluence layers shown in the tfStatus string only (✓/✗).
                    // They never appear in the awaiting label — the label names only D1 and below
                    // so that monthly/weekly state never blocks or drives the status wording.
                    let alignmentLabel: string;
                    if (tfCount >= tfTotal) {
                        alignmentLabel = 'full timeframe strength confirmed';
                    } else {
                        // Skip indices 0 (MN) and 1 (W1) for the label — they are confluence only
                        const tfNames  = ['daily', '4-hour', 'hourly', '30-minute', '15-minute', '5-minute'];
                        if (m1FilterEnabled) tfNames.push('1-minute');
                        const checks = [d1Ok, h4Ok, h1Ok, thirtyOk, fifteenOk, fiveOk];
                        if (m1FilterEnabled) checks.push(oneOk);
                        const firstMissingIndex = checks.findIndex(ok => !ok);
                        const missingName = firstMissingIndex >= 0 && firstMissingIndex < tfNames.length
                            ? tfNames[firstMissingIndex]
                            : 'lower timeframe';
                        alignmentLabel = `awaiting ${missingName} confirmation`;
                    }

                    // Per-timeframe status string — MN and W1 now shown at the front
                    const tfShort     = ['MN', 'W1', 'D1', 'H4', 'H1', '30m', '15m', '5m'];
                    if (m1FilterEnabled) tfShort.push('1m');
                    const tfCheckVals = [mnOk, w1Ok, d1Ok, h4Ok, h1Ok, thirtyOk, fifteenOk, fiveOk];
                    if (m1FilterEnabled) tfCheckVals.push(oneOk);
                    const tfStatus = tfShort.map((name, i) => `${name}${tfCheckVals[i] ? '✓' : '✗'}`).join(' ');
                    reasons.push(alignmentLabel);
                    reasons.push(tfStatus);
                    reasons.push(
                        executionOk
                            ? `${getSideLabel(side)} momentum ready`
                            : `${getSideLabel(side)} watchlist`
                    );
                    reasons.push(`score ${score}`);
                } else {
                    // ── Normal scoring path ──────────────────────────────────────────
                    // MN and W1 contribute a macro bias bonus/penalty to higherScore.
                    // When macro data is unavailable (mnBullish/w1Bullish is null), the bonus
                    // is neutral (0) — markets without macro data are not penalised or rewarded.
                    const macroDataAvailable = mnBullish !== null && w1Bullish !== null;
                    const macroBonus = !macroDataAvailable ? 0 : macroAligned ? 80 : topDownEnabled ? -40 : 0;

                    const higherScore =
                        Math.max(0, mnDistance * 1200) +   // Monthly distance contribution
                        Math.max(0, w1Distance * 1200) +   // Weekly distance contribution
                        Math.max(0, oneHourDistance * 3000) +
                        macroBonus +
                        (topDownOk ? 100 : topDownEnabled ? -30 : 0);

                    let lowerScore = 0;
                    let lowerBonus = 0;
                    let lowerStatus = '';

                    if (qualityTimeframeEnabled) {
                        const d1AboveBB = dailyBands && (isRise
                            ? dailyCandle.close > dailyBands.upper
                            : dailyCandle.close < dailyBands.lower);
                        const d1Distance = dailyBands ? (isRise
                            ? (dailyCandle.close - dailyBands.upper) / dailyBands.middle
                            : (dailyBands.lower - dailyCandle.close) / dailyBands.middle) : 0;

                        const h4Distance = fourHourBands ? (isRise
                            ? (fourHourCandle.close - fourHourBands.upper) / fourHourBands.middle
                            : (fourHourBands.lower - fourHourCandle.close) / fourHourBands.middle) : 0;

                        const thirtyMinBullish = thirtyMinCandle && (isRise
                            ? thirtyMinCandle.close > thirtyMinCandle.open
                            : thirtyMinCandle.close < thirtyMinCandle.open);

                        const fifteenConfirmed = fifteenMinCandle && fifteenMinBands && (isRise
                            ? fifteenMinCandle.close > fifteenMinBands.upper
                            : fifteenMinCandle.close < fifteenMinBands.lower);
                        const fifteenDistance = fifteenMinCandle && fifteenMinBands ? (isRise
                            ? (fifteenMinCandle.close - fifteenMinBands.upper) / fifteenMinBands.middle
                            : (fifteenMinBands.lower - fifteenMinCandle.close) / fifteenMinBands.middle) : 0;

                        const fiveConfirmed = fiveMinCandle && fiveMinBands && (isRise
                            ? fiveMinCandle.close > fiveMinBands.upper
                            : fiveMinCandle.close < fiveMinBands.lower);
                        const fiveDistance = fiveMinCandle && fiveMinBands ? (isRise
                            ? (fiveMinCandle.close - fiveMinBands.upper) / fiveMinBands.middle
                            : (fiveMinBands.lower - fiveMinCandle.close) / fiveMinBands.middle) : 0;

                        const oneDistance = m1FilterEnabled && oneMinCandle && oneMinBands ? (isRise
                            ? (oneMinCandle.close - oneMinBands.upper) / oneMinBands.middle
                            : (oneMinBands.lower - oneMinCandle.close) / oneMinBands.middle) : 0;

                        const bothLowerConfirmed   = fifteenConfirmed && fiveConfirmed;
                        const eitherLowerConfirmed = fifteenConfirmed || fiveConfirmed;

                        lowerBonus = bothLowerConfirmed
                            ? 70
                            : eitherLowerConfirmed
                                ? 30
                                : -20;

                        lowerStatus = bothLowerConfirmed
                            ? 'lower timeframe quality strong'
                            : eitherLowerConfirmed
                                ? 'lower timeframe quality building'
                                : 'lower timeframe awaiting confirmation';

                        lowerScore =
                            Math.max(0, d1Distance * 1000) +
                            Math.max(0, h4Distance * 1000) +
                            (d1AboveBB ? 50 : -15) +
                            (thirtyMinBullish ? 20 : -10) +
                            Math.max(0, fifteenDistance * 2000) +
                            Math.max(0, fiveDistance * 2000) +
                            Math.max(0, oneDistance * 1000) +
                            lowerBonus;
                    }

                    const executionScore =
                        Math.max(0, executionDistance * 3000) +
                        candleStrength * 10 +
                        (executionOk ? 60 : -15);

                    score = Math.round(higherScore + lowerScore + executionScore);

                    // Build macro status prefix for ranking reasons
                    // null = data unavailable → show as neutral '–' rather than ✓/✗
                    // Both use open/close alignment consistent with the top-down chain
                    const mnStatus = mnBullish === null
                        ? 'MN–'
                        : isRise ? (mnBullish ? 'MN✓' : 'MN✗') : (!mnBullish ? 'MN✓' : 'MN✗');
                    const w1Status = w1Bullish === null
                        ? 'W1–'
                        : isRise ? (w1Bullish ? 'W1✓' : 'W1✗') : (!w1Bullish ? 'W1✓' : 'W1✗');

                    if (qualityTimeframeEnabled) {
                        reasons.push(
                            topDownOk
                                ? 'higher timeframe alignment confirmed'
                                : 'higher timeframe partial alignment',
                        );
                        reasons.push(`${mnStatus} ${w1Status}`);
                        reasons.push(lowerStatus);
                        reasons.push(
                            executionOk
                                ? `${getSideLabel(side)} momentum ready`
                                : `${getSideLabel(side)} watchlist`,
                        );
                        reasons.push(`score ${score}`);
                    } else {
                        reasons.push(
                            topDownEnabled
                                ? topDownOk
                                    ? 'higher timeframe alignment confirmed'
                                    : 'higher timeframe partial alignment'
                                : 'top-down filter skipped',
                            `${mnStatus} ${w1Status}`,
                            executionOk
                                ? `${getSideLabel(side)} momentum ready`
                                : `${getSideLabel(side)} watchlist`,
                            `score ${score}`,
                        );
                    }
                }

                results.push({
                    symbol: market.symbol,
                    display_name: market.display_name,
                    side,
                    score,
                    reasons,
                });
            });

            return results;
        },
        [bbTime, bbTimeUnit, direction, fetchCandles, m1FilterEnabled, qualityTimeframeEnabled, topDownEnabled, fullTimeframeAlignmentEnabled]
    );

    const scanMarkets = React.useCallback(async (marketsToScan = selectedMarkets) => {
        const markets = marketsToScan;
        const requestedCount = getRequestedCount(markets.length);
        const executionScore = getMinimumExecutionScore();
        const ranked: TCandidate[] = [];
        setCandidates([]);
        setArmedCandidates(new Set());
        setLockedCandidates([]);
        appendLog(
            `Scanning ${markets.length} market(s) from ${selectedGroupIds.length} selected group(s). Requested execution count: ${requestedCount}.`
        );

        // Batch size 2: each market now fires 6 concurrent Deriv WebSocket requests
        // (MN + W1 + D1 + H4 + H1 + execution). Batching 4 markets at once = 24 simultaneous
        // requests which exceeds the Deriv API rate limit and causes all fetches to fail/timeout,
        // resulting in empty results throughout the entire scan. Batch size 2 (12 requests max)
        // keeps us safely within limits while still delivering live results per batch.
        // deduplicateForDisplay (inline for mid-scan live updates): same logic as the post-scan
        // helper below — collapses Rise+Fall per symbol to the highest-scoring side only.
        const deduplicateLive = (source: TCandidate[]) => {
            const best = new Map<string, TCandidate>();
            source.forEach(candidate => {
                const existing = best.get(candidate.symbol);
                if (!existing || candidate.score > existing.score) best.set(candidate.symbol, candidate);
            });
            return Array.from(best.values()).sort((a, b) => b.score - a.score);
        };

        const BATCH_SIZE = 2;
        for (let index = 0; index < markets.length; index += BATCH_SIZE) {
            if (stopRequestedRef.current) break;
            const batch = markets.slice(index, index + BATCH_SIZE);
            const settled = await Promise.allSettled(batch.map(market => scoreMarket(market)));
            settled.forEach(result => {
                if (result.status === 'fulfilled') ranked.push(...result.value);
            });
            const liveOrdered = ranked.slice().sort((a, b) => b.score - a.score);
            setCandidates(deduplicateLive(liveOrdered));
            setStatus(`Scanning markets: ${Math.min(index + batch.length, markets.length)} / ${markets.length}`);
            await sleep(400);
        }

        const ordered = ranked.slice().sort((a, b) => b.score - a.score);
        const executionQualified = ordered.filter(candidate => candidate.score >= executionScore);

        // selectUniqueCandidates: deduplicate by symbol within a same-side list (used for per-side
        // selection slices where all entries already share the same side — symbol alone is the key).
        const selectUniqueCandidates = (source: TCandidate[]) => {
            const seen = new Set<string>();
            return source.filter(candidate => {
                if (seen.has(candidate.symbol)) return false;
                seen.add(candidate.symbol);
                return true;
            });
        };

        // deduplicateForDisplay: collapses the full ordered list (which contains both Rise and Fall
        // entries per symbol) into one entry per symbol, keeping the highest-scoring side.
        // This prevents the same market from appearing twice in the ranked list — which was invisible
        // before MN/W1 (symmetric scores kept pairs adjacent) but became a confusing UX issue after
        // asymmetric macro scoring placed Rise and Fall entries far apart in the ranking.
        // Internal selection logic (selectSideCandidates, scoreSide) operates on the full `ordered`
        // array and is unaffected by this display-only deduplication.
        const deduplicateForDisplay = (source: TCandidate[]) => {
            const best = new Map<string, TCandidate>();
            source.forEach(candidate => {
                const existing = best.get(candidate.symbol);
                if (!existing || candidate.score > existing.score) {
                    best.set(candidate.symbol, candidate);
                }
            });
            // Preserve descending score order
            return Array.from(best.values()).sort((a, b) => b.score - a.score);
        };
        const selectSideCandidates = (side: TSide) =>
            selectUniqueCandidates(executionQualified.filter(candidate => candidate.side === side)).slice(0, requestedCount);
        const scoreSide = (sideCandidates: TCandidate[]) =>
            sideCandidates.reduce((total, candidate) => total + candidate.score, 0);
        const riseSelection = selectSideCandidates('rise');
        const fallSelection = selectSideCandidates('fall');
        let selected: TCandidate[] = [];

        if (direction === 'rise') {
            selected = riseSelection;
        } else if (direction === 'fall') {
            selected = fallSelection;
        } else if (allowMixedDirections) {
            selected = selectUniqueCandidates(executionQualified).slice(0, requestedCount);
        } else {
            const riseHasCount = riseSelection.length >= requestedCount;
            const fallHasCount = fallSelection.length >= requestedCount;
            if (riseHasCount && !fallHasCount) {
                selected = riseSelection;
            } else if (fallHasCount && !riseHasCount) {
                selected = fallSelection;
            } else {
                selected = scoreSide(fallSelection) > scoreSide(riseSelection) ? fallSelection : riseSelection;
            }
        }

        // Build the display list: one entry per symbol (best-scoring side), descending by score.
        // This is the source of truth for what users see in the Ranked markets panel.
        // Selection logic (riseSelection, fallSelection, selected) uses the full `ordered` array
        // so ranking scores and side-based selection are never affected.
        const displayCandidates = deduplicateForDisplay(ordered);

        if (!useRecommendedCount && selected.length < requestedCount) {
            setPhase('idle');
            setStatus(
                `Scanner found ${selected.length}/${requestedCount} execution-ready market(s) above ranking ${executionScore}. Qualified markets are still listed for review.`
            );
            appendLog(
                `Execution gate waiting: ${selected.length}/${requestedCount} market(s) reached ranking ${executionScore}+.${
                    selected.length ? ` Best ready: ${selected.map(candidate => candidate.display_name).join(', ')}.` : ''
                }`
            );
            setCandidates(displayCandidates);
            return [];
        }

        if (selected.length) {
            setLockedCandidates(selected);
            setPhase('ready');
            setStatus(`Scan complete. ${selected.length}/${requestedCount} market(s) locked for XML engine execution.`);
            appendLog(
                `${useRecommendedCount && selected.length < requestedCount ? 'Recommended lock' : 'Locked'} ${
                    selected.length
                } market(s): ${selected
                    .map(candidate => `${candidate.display_name} ${getSideLabel(candidate.side)}`)
                    .join(', ')}.`
            );
        } else {
            setPhase('idle');
            setStatus(`No execution-ready market reached ranking ${executionScore}. Qualified markets remain listed for review.`);
            appendLog(`No market reached the execution ranking gate ${executionScore}. Scanner will wait for a cleaner setup.`);
        }
        setCandidates(displayCandidates);
        return selected;
    }, [
        allowMixedDirections,
        appendLog,
        getMinimumExecutionScore,
        getRequestedCount,
        scoreMarket,
        selectedGroupIds.length,
        selectedMarkets,
        useRecommendedCount,
    ]);

    const runScan = React.useCallback(async () => {
        if (phase === 'scanning' || phase === 'executing' || phase === 'tracking') return;
        stopRequestedRef.current = false;
        setPhase('scanning');
        setStatus('Starting market-quality scan.');
        appendLog('Candle Master scan started.');

        try {
            if (!api_base.api) {
                await api_base.init();
            }
            const freshMarkets = await fetchAvailableMarkets();
            setAvailableMarkets(freshMarkets);
            const markets = getMarketsForGroups(freshMarkets, selectedGroupIds);

            // Continuous scan loop: keep scanning until requirements are met or user stops
            let scanAttempt = 0;
            const maxContinuousAttempts = 60; // Safety limit (~5 minutes at 5s intervals)

            while (true) {
                if (stopRequestedRef.current) break;

                scanAttempt++;
                if (scanAttempt > 1) {
                    appendLog(`Continuous scan cycle ${scanAttempt} — scanning markets again.`);
                }

                // Capture the scan result directly — React state (lockedCandidates) is async
                // and would be stale in this closure, so we use the returned value instead.
                const scanResult: TCandidate[] = await scanMarkets(markets);

                // If continuous scan is disabled, exit after one scan
                if (!continuousScanEnabled) break;

                // Use scanResult (fresh from the scan) instead of lockedCandidates (stale closure)
                const requestedCount = Math.round(
                    clampNumber(Number(marketCount), 1, Math.max(1, Math.min(MAX_MARKET_COUNT, markets.length)))
                );
                const executionScore = clampNumber(Number(minimumExecutionScore), 20, 10000);
                const qualifiedCount = scanResult.filter(c => c.score >= executionScore).length;

                if (qualifiedCount >= requestedCount) {
                    appendLog(
                        `Continuous scan complete: ${qualifiedCount}/${requestedCount} qualified market(s) found. Markets locked.`
                    );
                    break;
                }

                if (scanAttempt >= maxContinuousAttempts) {
                    appendLog(
                        `Continuous scan reached maximum attempts (${maxContinuousAttempts}). ${qualifiedCount}/${requestedCount} markets qualified.`
                    );
                    break;
                }

                // Wait before next scan cycle
                await sleep(5000);
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Scanner failed.';
            setPhase('error');
            setStatus(message);
            appendLog(`Error: ${message}`);
        }
    }, [appendLog, continuousScanEnabled, marketCount, minimumExecutionScore, phase, scanMarkets, selectedGroupIds]);

    const buildConfiguredXml = React.useCallback(async () => {
        const response = await fetch(CANDLE_MASTER_ENGINE_BOT_URL, { cache: 'no-store' });
        if (!response.ok) throw new Error('Dedicated XML execution bot could not be loaded.');
        const xmlText = await response.text();
        const xmlDoc = new DOMParser().parseFromString(xmlText, 'application/xml');
        const parserError = xmlDoc.querySelector('parsererror');
        if (parserError) throw new Error('Dedicated XML execution bot is not valid XML.');

        const requestedCount = getRequestedCount(lockedCandidates.length || selectedMarkets.length || 1);
        const mixedDirectionsEnabled = allowMixedDirections && direction === 'auto';
        const selectedSide = lockedCandidates[0]?.side || (direction === 'fall' ? 'fall' : 'rise');

        // Use manually armed candidates if any are selected, otherwise fall back to top-ranked by market count
        let finalLockedCandidates: TCandidate[];
        if (armedCandidates.size > 0) {
            // Search the full candidates list — armed markets may not be in the top lockedCandidates subset
            const armedList = candidates.filter(c => armedCandidates.has(getArmedKey(c)));
            finalLockedCandidates = mixedDirectionsEnabled
                ? armedList
                : armedList.filter(candidate => candidate.side === selectedSide);
            if (finalLockedCandidates.length) {
                appendLog(`${finalLockedCandidates.length} armed market(s) locked for XML engine execution.`);
            } else {
                // Fall back to top-ranked if armed list is empty after side filtering
                finalLockedCandidates = mixedDirectionsEnabled
                    ? lockedCandidates.slice(0, requestedCount)
                    : lockedCandidates.filter(candidate => candidate.side === selectedSide).slice(0, requestedCount);
            }
        } else {
            finalLockedCandidates = mixedDirectionsEnabled
                ? lockedCandidates.slice(0, requestedCount)
                : lockedCandidates.filter(candidate => candidate.side === selectedSide).slice(0, requestedCount);
        }

        // CRITICAL: The XML engine's advanced_scanner_locked_execution block reads MARKET_COUNT
        // and waits until that many markets are ready in the session payload before executing.
        // When the user manually arms a subset of ranked markets (e.g. clicks 1 out of 2),
        // the XML must be told to expect exactly that many — not the user's configured count.
        // Otherwise the engine logs "Need 2 qualified market(s), but only 1 are ready" and stalls.
        // Rule: if user has armed markets → use armed count; otherwise use the configured count.
        const xmlMarketCount = finalLockedCandidates.length > 0 ? finalLockedCandidates.length : requestedCount;

        const defaultCandleSeconds = getNearestCandleGranularity(entryCandleTime, entryCandleUnit);
        const entrySeconds = getDurationSeconds(entryCandleTime, entryCandleUnit);
        const bbSeconds = getNearestCandleGranularity(bbTime, bbTimeUnit);
        const entryTimeframeMode = getCandleTimeframeMode(entryCandleTime, entryCandleUnit);

        setNumberShadow(xmlDoc, 'default_candle_master_base_stake', stake);
        setNumberShadow(xmlDoc, 'default_candle_master_current_stake', stake);
        setNumberShadow(xmlDoc, 'default_candle_master_martingale_factor', martingale);
        setNumberShadow(xmlDoc, 'default_candle_master_profit_cycle_target', profitCycles);
        setNumberShadow(xmlDoc, 'default_candle_master_market_count', `${xmlMarketCount}`);
        setNumberShadow(xmlDoc, 'duration_candle_master_basic', purchaseDuration);
        setNumberShadow(xmlDoc, 'custom_interval_candle_master_basic', `${entrySeconds}`);

        setField(xmlDoc, 'candle_interval_candle_master_basic', 'CANDLEINTERVAL_LIST', `${defaultCandleSeconds}`);
        setField(xmlDoc, 'trade_options_candle_master_basic', 'DURATIONTYPE_LIST', getXmlDurationUnit(purchaseDurationUnit));
        setField(
            xmlDoc,
            'purchase_persistent_candle_open_candle_master_basic',
            'DIRECTION',
            selectedSide === 'fall' ? 'PUT' : 'CALL'
        );
        setField(xmlDoc, 'purchase_persistent_candle_open_candle_master_basic', 'TIMEFRAME_MODE', entryTimeframeMode);

        safeStorage('sessionStorage')?.setItem(
            SCANNER_HANDOFF_STORAGE_KEY,
            JSON.stringify({
                created_at: new Date().toISOString(),
                direction,
                selected_side: selectedSide,
                allow_mixed_directions: mixedDirectionsEnabled,
                use_recommended_count: useRecommendedCount,
                quality_threshold: getMinimumExecutionScore(),
                bb_time: bbTime,
                bb_time_unit: bbTimeUnit,
                bb_seconds: bbSeconds,
                entry_candle_time: entryCandleTime,
                entry_candle_unit: entryCandleUnit,
                entry_seconds: entrySeconds,
                default_candle_seconds: defaultCandleSeconds,
                purchase_duration: purchaseDuration,
                purchase_duration_unit: purchaseDurationUnit,
                market_count: xmlMarketCount,
                selected_groups: selectedGroupIds,
                locked_candidates: finalLockedCandidates,
                top_down_enabled: topDownEnabled,
                quality_timeframe_enabled: qualityTimeframeEnabled,
                m1_filter_enabled: m1FilterEnabled,
                continuous_scan_enabled: continuousScanEnabled,
                full_timeframe_alignment_enabled: fullTimeframeAlignmentEnabled,
            })
        );

        const configuredXml = new XMLSerializer().serializeToString(xmlDoc);
        return configuredXml;
    }, [
        bbTime,
        bbTimeUnit,
        allowMixedDirections,
        direction,
        entryCandleTime,
        entryCandleUnit,
        getMinimumExecutionScore,
        getRequestedCount,
        lockedCandidates,
        martingale,
        profitCycles,
        purchaseDuration,
        purchaseDurationUnit,
        selectedGroupIds,
        selectedMarkets.length,
        stake,
        topDownEnabled,
        useRecommendedCount,
        armedCandidates,
        candidates,
        appendLog,
        getArmedKey,
    ]);

    const runXmlEngine = React.useCallback(async () => {
        if (phase === 'scanning' || phase === 'executing' || phase === 'tracking' || !lockedCandidates.length) return;
        setPhase('ready');
        setStatus('Opening dedicated XML execution bot in Bot Builder.');
        appendLog('Opening dedicated XML execution bot with the locked scanner settings.');
        try {
            const configuredXml = await buildConfiguredXml();
            await loadBotFromXmlString(configuredXml, CANDLE_MASTER_ENGINE_BOT_NAME, undefined, {
                protected_bot: true,
                bot_id: 'candle-master-scanner-engine',
            });
            setPhase('executing');
            setStatus('Dedicated XML bot loaded. Starting execution automatically.');
            appendLog('Dedicated XML bot loaded. Auto-starting execution now.');
            await autoStartLoadedBot();
            setPhase('complete');
            setStatus('Dedicated XML bot is running from Bot Builder.');
            appendLog('Dedicated XML bot started from the locked scanner settings.');
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Dedicated XML bot could not be opened.';
            setPhase('error');
            setStatus(message);
            appendLog(`Error: ${message}`);
        }
    }, [appendLog, buildConfiguredXml, lockedCandidates.length, phase]);

    const stopScanner = React.useCallback(() => {
        stopRequestedRef.current = true;
        setStatus('Stopping...');
    }, []);

    const clearScannerLogs = React.useCallback(() => {
        safeStorage('sessionStorage')?.removeItem(SCANNER_HANDOFF_STORAGE_KEY);
        setLogs(['Scanner logs cleared. Your scanner settings were kept for this session.']);
        setCandidates([]);
        setLockedCandidates([]);
        setArmedCandidates(new Set());
        setPhase('idle');
        setStatus('Scanner logs cleared. Settings were kept.');
    }, []);

    const resetScannerSettings = React.useCallback(() => {
        stopRequestedRef.current = true;
        setStake(DEFAULT_SCANNER_SETTINGS.stake);
        setMartingale(DEFAULT_SCANNER_SETTINGS.martingale);
        setBbTime(DEFAULT_SCANNER_SETTINGS.bbTime);
        setBbTimeUnit(DEFAULT_SCANNER_SETTINGS.bbTimeUnit);
        setEntryCandleTime(DEFAULT_SCANNER_SETTINGS.entryCandleTime);
        setEntryCandleUnit(DEFAULT_SCANNER_SETTINGS.entryCandleUnit);
        setPurchaseDuration(DEFAULT_SCANNER_SETTINGS.purchaseDuration);
        setPurchaseDurationUnit(DEFAULT_SCANNER_SETTINGS.purchaseDurationUnit);
        setMarketCount(DEFAULT_SCANNER_SETTINGS.marketCount);
        setProfitCycles(DEFAULT_SCANNER_SETTINGS.profitCycles);
        setMinimumExecutionScore(DEFAULT_SCANNER_SETTINGS.minimumExecutionScore);
        setDirection(DEFAULT_SCANNER_SETTINGS.direction);
        setTopDownEnabled(DEFAULT_SCANNER_SETTINGS.topDownEnabled);
        setUseRecommendedCount(DEFAULT_SCANNER_SETTINGS.useRecommendedCount);
        setAllowMixedDirections(DEFAULT_SCANNER_SETTINGS.allowMixedDirections);
        setQualityTimeframeEnabled(DEFAULT_SCANNER_SETTINGS.qualityTimeframeEnabled);
        setM1FilterEnabled(DEFAULT_SCANNER_SETTINGS.m1FilterEnabled);
        setContinuousScanEnabled(DEFAULT_SCANNER_SETTINGS.continuousScanEnabled);
        setFullTimeframeAlignmentEnabled(DEFAULT_SCANNER_SETTINGS.fullTimeframeAlignmentEnabled);
        setSelectedGroupIds(DEFAULT_SCANNER_SETTINGS.selectedGroupIds);
        setExpandedGroupId(DEFAULT_SCANNER_SETTINGS.expandedGroupId);
        setLockedCandidates([]);
        setArmedCandidates(new Set());
        setCandidates([]);
        setPhase('idle');
        setStatus('Default scanner settings restored.');
        setLogs(['Scanner settings reset to the original defaults.']);
        safeStorage('sessionStorage')?.removeItem(SCANNER_HANDOFF_STORAGE_KEY);
        writeSavedScannerSettings(DEFAULT_SCANNER_SETTINGS);
    }, []);

    const isRunning = phase === 'scanning' || phase === 'executing' || phase === 'tracking';
    const canRunEngine = lockedCandidates.length > 0 && !isRunning;
    const selectedGroupCount = selectedGroupIds.length;

    // Compute per-group candidate count from live candidates state so each group header
    // shows how many ranked candidates belong to it during and after scanning.
    const candidateCountByGroup = React.useMemo(() => {
        const counts = new Map<string, number>();
        candidates.forEach(candidate => {
            const market = availableMarkets.find(m => m.symbol === candidate.symbol);
            if (!market) return;
            const groupId = market.submarket || market.market || 'other';
            counts.set(groupId, (counts.get(groupId) ?? 0) + 1);
        });
        return counts;
    }, [candidates, availableMarkets]);

    return (
        <div className='candle-master-scanner'>
            <div className='candle-master-scanner__hero'>
                <div>
                    <Text size='xs' weight='bold' color='less-prominent'>
                        New bot runner
                    </Text>
                    <Text as='h2' size='m' weight='bold' color='prominent'>
                        Candle Master Pro Scanner Runner
                    </Text>
                    <Text size='xs' color='less-prominent'>
                        Scan first, review locked markets, then run the dedicated XML execution engine.
                    </Text>
                </div>
                <div className={`candle-master-scanner__phase candle-master-scanner__phase--${phase}`}>
                    {phase.toUpperCase()}
                </div>
            </div>

            <div className='candle-master-scanner__grid'>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>Stake</Text>
                    <Input type='text' value={stake} onChange={event => setStake(event.target.value)} inputMode='decimal' />
                </label>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>Martingale</Text>
                    <Input type='text' value={martingale} onChange={event => setMartingale(event.target.value)} inputMode='decimal' />
                </label>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>Market count</Text>
                    <Input
                        type='text'
                        value={marketCount}
                        onChange={event => setMarketCount(event.target.value)}
                        inputMode='numeric'
                    />
                </label>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>Profit cycles</Text>
                    <Input type='text' value={profitCycles} onChange={event => setProfitCycles(event.target.value)} inputMode='numeric' />
                </label>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>Execution ranking score</Text>
                    <Input
                        type='text'
                        value={minimumExecutionScore}
                        onChange={event => setMinimumExecutionScore(event.target.value)}
                        onBlur={() => setMinimumExecutionScore(`${getMinimumExecutionScore()}`)}
                        inputMode='numeric'
                    />
                </label>
                <label>
                    <Text size='xxs' weight='bold' color='less-prominent'>Direction</Text>
                    <select value={direction} onChange={event => setDirection(event.target.value as TDirection)}>
                        <option value='auto'>Auto-select</option>
                        <option value='rise'>Rise only</option>
                        <option value='fall'>Fall only</option>
                    </select>
                </label>
                <label className='candle-master-scanner__toggle'>
                    <input
                        type='checkbox'
                        checked={topDownEnabled}
                        onChange={event => setTopDownEnabled(event.target.checked)}
                    />
                    <span>Use top-down quality filter</span>
                </label>
                <label className='candle-master-scanner__toggle'>
                    <input
                        type='checkbox'
                        checked={qualityTimeframeEnabled}
                        onChange={event => setQualityTimeframeEnabled(event.target.checked)}
                    />
                    <span>Use lower timeframe quality filter</span>
                </label>
                {qualityTimeframeEnabled && (
                    <label className='candle-master-scanner__toggle candle-master-scanner__toggle--nested'>
                        <input
                            type='checkbox'
                            checked={m1FilterEnabled}
                            onChange={event => setM1FilterEnabled(event.target.checked)}
                        />
                        <span>Include M1 in filtering</span>
                    </label>
                )}
                <label className='candle-master-scanner__toggle'>
                    <input
                        type='checkbox'
                        checked={useRecommendedCount}
                        onChange={event => setUseRecommendedCount(event.target.checked)}
                    />
                    <span>Use recommended market count</span>
                </label>
                <label className='candle-master-scanner__toggle'>
                    <input
                        type='checkbox'
                        checked={allowMixedDirections}
                        onChange={event => setAllowMixedDirections(event.target.checked)}
                    />
                    <span>Allow mixed best directions</span>
                </label>
                <label className='candle-master-scanner__toggle'>
                    <input
                        type='checkbox'
                        checked={continuousScanEnabled}
                        onChange={event => setContinuousScanEnabled(event.target.checked)}
                    />
                    <span>Continuous scan until market requirements met</span>
                </label>
                <label className='candle-master-scanner__toggle'>
                    <input
                        type='checkbox'
                        checked={fullTimeframeAlignmentEnabled}
                        onChange={event => setFullTimeframeAlignmentEnabled(event.target.checked)}
                    />
                    <span>Full timeframe alignment</span>
                </label>
            </div>

            <details className='candle-master-scanner__timing' open>
                <summary>
                    <Text as='span' size='xs' weight='bold' color='prominent'>Timing settings</Text>
                    <Text as='span' size='xxs' color='less-prominent'>Separated for cleaner scanning and execution control.</Text>
                </summary>
                <div className='candle-master-scanner__grid candle-master-scanner__grid--compact'>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>BB Time</Text>
                        <Input type='text' value={bbTime} onChange={event => setBbTime(event.target.value)} inputMode='numeric' />
                    </label>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>BB Unit</Text>
                        <select value={bbTimeUnit} onChange={event => setBbTimeUnit(event.target.value as TDurationUnit)}>
                            {DURATION_UNITS.filter(unit => unit.value !== 't').map(unit => (
                                <option key={unit.value} value={unit.value}>{unit.label}</option>
                            ))}
                        </select>
                    </label>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>Entry Candle Time</Text>
                        <Input type='text' value={entryCandleTime} onChange={event => setEntryCandleTime(event.target.value)} inputMode='numeric' />
                    </label>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>Entry Unit</Text>
                        <select value={entryCandleUnit} onChange={event => setEntryCandleUnit(event.target.value as TDurationUnit)}>
                            {DURATION_UNITS.filter(unit => unit.value !== 't').map(unit => (
                                <option key={unit.value} value={unit.value}>{unit.label}</option>
                            ))}
                        </select>
                    </label>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>Purchase Duration</Text>
                        <Input type='text' value={purchaseDuration} onChange={event => setPurchaseDuration(event.target.value)} inputMode='numeric' />
                    </label>
                    <label>
                        <Text size='xxs' weight='bold' color='less-prominent'>Purchase Unit</Text>
                        <select
                            value={purchaseDurationUnit}
                            onChange={event => setPurchaseDurationUnit(event.target.value as TDurationUnit)}
                        >
                            {DURATION_UNITS.map(unit => (
                                <option key={unit.value} value={unit.value}>{unit.label}</option>
                            ))}
                        </select>
                    </label>
                </div>
                <details className='candle-master-scanner__hint'>
                    <summary>Timing guide</summary>
                    <p>BB Time controls the candle size used while ranking market quality.</p>
                    <p>Entry Candle Time controls when the execution engine waits for the next fresh candle.</p>
                    <p>Purchase Duration controls how long each Deriv contract remains active after entry.</p>
                </details>
            </details>

            <div className='candle-master-scanner__groups'>
                <div className='candle-master-scanner__groups-header'>
                    <div>
                        <Text as='h3' size='s' weight='bold' color='prominent'>Market groups</Text>
                        <Text size='xxs' color='less-prominent'>
                            {selectedGroupCount} group(s) selected. Expand any group to inspect its markets.
                        </Text>
                    </div>
                    <Text size='xxs' color='less-prominent'>
                        {selectedMarkets.length} market(s) available for scanning.
                    </Text>
                </div>
                <div className='candle-master-scanner__group-list'>
                    {marketGroups.map(group => {
                        const isChecked = selectedGroupIds.includes(group.id);
                        const isExpanded = expandedGroupId === group.id;
                        return (
                            <div key={group.id} className='candle-master-scanner__group'>
                                <div className='candle-master-scanner__group-row'>
                                    <label className='candle-master-scanner__toggle'>
                                        <input
                                            type='checkbox'
                                            checked={isChecked}
                                            onChange={() => toggleGroup(group.id)}
                                        />
                                        <span>{group.label}</span>
                                    </label>
                                    <button
                                        type='button'
                                        className='candle-master-scanner__link-button'
                                        onClick={() => setExpandedGroupId(isExpanded ? '' : group.id)}
                                    >
                                        {isExpanded ? 'Hide markets' : (() => {
                                            const found = candidateCountByGroup.get(group.id) ?? 0;
                                            return found > 0
                                                ? `${found} found / ${group.markets.length} markets`
                                                : `${group.markets.length} markets`;
                                        })()}
                                    </button>
                                </div>
                                {isExpanded && (
                                    <select className='candle-master-scanner__market-dropdown' value='' onChange={() => undefined}>
                                        <option value=''>
                                            {group.markets.length
                                                ? `Markets in ${group.label}`
                                                : `No active markets found in ${group.label}`}
                                        </option>
                                        {group.markets.map(market => (
                                            <option key={market.symbol} value={market.symbol}>
                                                {market.display_name}
                                            </option>
                                        ))}
                                    </select>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>

            <div className='candle-master-scanner__actions'>
                <Button primary onClick={runScan} is_disabled={isRunning}>
                    Scan
                </Button>
                <Button primary onClick={runXmlEngine} is_disabled={!canRunEngine}>
                    Run XML Engine
                </Button>
                <Button secondary onClick={stopScanner} is_disabled={!isRunning}>
                    Stop
                </Button>
                <Button secondary onClick={clearScannerLogs} is_disabled={isRunning}>
                    Clear logs
                </Button>
                <Button secondary onClick={resetScannerSettings} is_disabled={isRunning}>
                    Reset settings
                </Button>
                <Text size='xs' color='less-prominent'>
                    {status}
                </Text>
            </div>

            <div className='candle-master-scanner__columns'>
                <section>
                    <Text as='h3' size='s' weight='bold' color='prominent'>
                        Ranked markets
                        {armedCandidates.size > 0 && (
                            <Text as='span' size='xs' color='less-prominent'>
                                {' '}— {armedCandidates.size} armed
                            </Text>
                        )}
                    </Text>
                    <div className='candle-master-scanner__list'>
                        {candidates.length ? (
                            candidates.map(candidate => {
                                const candidateKey = getArmedKey(candidate);
                                const isArmed = armedCandidates.has(candidateKey);
                                return (
                                    <label
                                        key={candidateKey}
                                        className={`candle-master-scanner__candidate ${isArmed ? 'candle-master-scanner__candidate--armed' : ''}`}
                                    >
                                        <input
                                            type='checkbox'
                                            className='candle-master-scanner__candidate-check'
                                            checked={isArmed}
                                            onChange={() => toggleArmedCandidate(candidateKey)}
                                        />
                                        <div>
                                            <Text size='xs' weight='bold'>{candidate.display_name}</Text>
                                            <Text size='xxs' color='less-prominent'>{getSideLabel(candidate.side)} | {candidate.reasons.join(' | ')}</Text>
                                        </div>
                                        <span>{candidate.score}</span>
                                    </label>
                                );
                            })
                        ) : (
                            <Text size='xs' color='less-prominent'>No ranked markets yet.</Text>
                        )}
                    </div>
                </section>
                <section>
                    <Text as='h3' size='s' weight='bold' color='prominent'>Runner journal</Text>
                    <div className='candle-master-scanner__journal'>
                        {logs.map(log => (
                            <div key={log}>{log}</div>
                        ))}
                    </div>
                </section>
            </div>

        </div>
    );
};

export default CandleMasterScanner;
