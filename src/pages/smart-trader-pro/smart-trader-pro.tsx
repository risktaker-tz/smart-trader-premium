import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { botNotification } from '@/components/bot-notification/bot-notification';
import CustomLoader from '@/components/shared_ui/custom-loader';
import { Text } from '@/components/shared_ui';
import { DBOT_TABS } from '@/constants/bot-contents';
import { api_base } from '@/external/bot-skeleton';
import { V2GetActiveToken } from '@/external/bot-skeleton/services/api/appId';
import { makeCopySourceTransactionId } from '@/services/copy-trading-service';
import { observer as globalObserver } from '@/external/bot-skeleton/utils/observer';
import { useDigitStream } from '@/hooks/useDigitStream';
import { useStore } from '@/hooks/useStore';
import { TBotData } from '@/types/bot';
import { loadBotFromUrl } from '@/utils/bot-loader';
import { getFavoriteBotIds, subscribeToFavoriteBots } from '@/utils/bot-favorites';
import {
    fetchAdminGuides,
    getFeaturedStrategyRecommendations,
    queueRecommendedStrategy,
    TAdminGuide,
} from '@/utils/supabase/adminGuides';
import { fetchBots } from '@/utils/supabase/bots';
import { localize } from '@deriv-com/translations';
import './smart-trader-pro.scss';

type TTradeType = 'matches-differs' | 'over-under' | 'even-odd';
type TContractMode = 'DIGITMATCH' | 'DIGITDIFF' | 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD';

type TProposal = {
    askPrice: number;
    id: string;
    longcode: string;
    maxPayout: number;
    minStake: number;
    payout: number;
    /** Exact proposal-request shape (without the envelope keys) used to
     * mirror this contract to copy trading — attached where the payload is
     * built so the mirror is byte-identical to the accepted request. */
    copyParameters?: Record<string, unknown>;
};

/** Exact proposal-request shape (without the envelope keys) — the mirror
 * must replicate the accepted request byte-for-byte. */
const toCopyTradingParameters = (payload: Record<string, unknown>): Record<string, unknown> => {
    const { proposal: _proposal, subscribe: _subscribe, ...parameters } = payload;
    return parameters;
};

/** Fire-and-forget mirror dispatch — fired in the SAME instant as the buy
 * message so the copier bulk purchase and the trader's contract start
 * inside the same tick window. It can never delay, block, or fail the buy. */
const dispatchCopyTradeMirroring = (
    contractParameters: Record<string, unknown> | undefined,
    sourceTransactionId: string
): void => {
    try {
        if (!contractParameters || !Object.keys(contractParameters).length || !sourceTransactionId) return;
        void import('@/services/copy-trading-service')
            .then(({ notifyCopyTradingPurchase }) => notifyCopyTradingPurchase(contractParameters, sourceTransactionId))
            .catch(() => undefined);
    } catch {
        // Copy mirroring must never disturb trade execution.
    }
};

/** Fire-and-forget abort of a mirror dispatch whose own purchase did NOT
 * execute. Idempotent, never re-buys, never disturbs error handling. */
const abortCopyTradeMirroring = (sourceTransactionId: string): void => {
    try {
        if (!sourceTransactionId) return;
        void import('@/services/copy-trading-service')
            .then(({ abortCopyTradingExecution }) => abortCopyTradingExecution(sourceTransactionId))
            .catch(() => undefined);
    } catch {
        // The abort is best-effort only.
    }
};

/** Fire-and-forget journal settlement sync, fired the instant a contract
 * settles (copied contracts settle in the same tick window) so Won/Lost
 * lands on every copier journal within seconds. Best-effort only. */
const dispatchCopyTradeJournalSync = (): void => {
    try {
        void import('@/services/copy-trading-service')
            .then(({ notifyCopyTradingSettlement }) => notifyCopyTradingSettlement())
            .catch(() => undefined);
    } catch {
        // Journal sync must never disturb trade execution.
    }
};

type TTradeLog = {
    id: string;
    message: string;
    tone: 'danger' | 'info' | 'success';
    time: string;
};

type TBuyResult = {
    balanceAfter: number;
    buyPrice: number;
    contractId: number;
    payout: number;
};

type THedgeSignalState = 'idle' | 'watching_repeats' | 'armed_waiting_breakout' | 'executing' | 'cooldown';

type THedgeQuote = {
    error?: string;
    isLoading: boolean;
    over: TProposal | null;
    under: TProposal | null;
};

type THedgeSignal = {
    key: string;
    setupSignature: string;
    symbol: string;
};

type TOverUnderSettings = {
    allMarkets: boolean;
    balanceBasePercent: string;
    balanceRecoveryPercent: string;
    balanceStaking: boolean;
    compoundWins: boolean;
    enabled: boolean;
    martingale: string;
    repeatCount: string;
    skipLeast345: boolean;
    skipTop345: boolean;
    stopLoss: string;
    takeProfit: string;
};

type TEvenOddSettings = {
    bestMarket: boolean;
    enabled: boolean;
    lossBalancePercent: string;
    martingale: string;
    moreBreakouts: string;
    sameDirection: boolean;
    stopLoss: string;
    streakCount: string;
    takeProfit: string;
    watchExtraBreakouts: boolean;
};

type TSmartTraderProProps = {
    onNavigate?: (tabIndex: number) => void;
};

type TDigitMarket = {
    display_name?: string;
    original_display_name?: string;
    symbol: string;
    underlying_symbol?: string;
};

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const BUY_TIMEOUT_MS = 12000;
const PROPOSAL_TIMEOUT_MS = 8000;
const MAX_RECOMMENDED_SMART_TRADER_BOTS = 54;
const MAX_SAVED_SMART_TRADER_BOTS = 16;
const DEFAULT_DIGIT_MARKETS: TDigitMarket[] = [
    { display_name: 'Volatility 10 (1s) Index', symbol: '1HZ10V' },
    { display_name: 'Volatility 25 (1s) Index', symbol: '1HZ25V' },
    { display_name: 'Volatility 50 (1s) Index', symbol: '1HZ50V' },
    { display_name: 'Volatility 75 (1s) Index', symbol: '1HZ75V' },
    { display_name: 'Volatility 100 (1s) Index', symbol: '1HZ100V' },
];
const TRADE_TYPES: Array<{ label: string; value: TTradeType }> = [
    { label: 'Matches/Differs', value: 'matches-differs' },
    { label: 'Over/Under', value: 'over-under' },
    { label: 'Even/Odd', value: 'even-odd' },
];

const CONTRACT_MODES: Record<TTradeType, Array<{ label: string; value: TContractMode }>> = {
    'matches-differs': [
        { label: 'Matches', value: 'DIGITMATCH' },
        { label: 'Differs', value: 'DIGITDIFF' },
    ],
    'over-under': [
        { label: 'Over', value: 'DIGITOVER' },
        { label: 'Under', value: 'DIGITUNDER' },
    ],
    'even-odd': [
        { label: 'Even', value: 'DIGITEVEN' },
        { label: 'Odd', value: 'DIGITODD' },
    ],
};

const CONTRACT_LABELS: Record<TContractMode, string> = {
    DIGITMATCH: 'Matches',
    DIGITDIFF: 'Differs',
    DIGITOVER: 'Over',
    DIGITUNDER: 'Under',
    DIGITEVEN: 'Even',
    DIGITODD: 'Odd',
};

const getPredictionText = (contractMode: TContractMode) => {
    switch (contractMode) {
        case 'DIGITMATCH':
            return 'match';
        case 'DIGITDIFF':
            return 'differ from';
        case 'DIGITOVER':
            return 'be over';
        case 'DIGITUNDER':
            return 'be under';
        case 'DIGITEVEN':
            return 'be even';
        case 'DIGITODD':
            return 'be odd';
        default:
            return 'match';
    }
};

const needsBarrier = (contractMode: TContractMode) => contractMode !== 'DIGITEVEN' && contractMode !== 'DIGITODD';

const getMarketLabel = (market: TDigitMarket) => market.original_display_name || market.display_name || market.symbol;

const getDigitMarkets = (symbols: unknown): TDigitMarket[] => {
    if (!Array.isArray(symbols)) return DEFAULT_DIGIT_MARKETS;

    const digitMarkets = symbols
        .filter((market): market is TDigitMarket => Boolean(market?.symbol))
        .filter(market => /^(R_\d+|1HZ\d+V)$/i.test(market.symbol))
        .sort((left, right) => getMarketLabel(left).localeCompare(getMarketLabel(right)));

    return digitMarkets.length ? digitMarkets : DEFAULT_DIGIT_MARKETS;
};

const getDigitStats = (digits: number[]) => {
    const sample = digits.slice(-1000);
    const counts = DIGITS.map(() => 0);

    sample.forEach(digit => {
        if (digit >= 0 && digit <= 9) counts[digit] += 1;
    });

    const percentages = counts.map(count => (sample.length ? (count / sample.length) * 100 : 0));

    return {
        counts,
        percentages,
        totalTicks: sample.length,
    };
};

const clampInteger = (value: string | number, min: number, max: number, fallback: number) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.round(parsed)));
};

const formatMoney = (value: number, currency: string) => `${Number(value || 0).toFixed(2)} ${currency}`;

const getRankedDigits = (counts: number[], direction: 'highest' | 'lowest') =>
    DIGITS.map(digit => ({ count: counts[digit] || 0, digit }))
        .sort((left, right) =>
            direction === 'highest' ? right.count - left.count || left.digit - right.digit : left.count - right.count || left.digit - right.digit
        )
        .map(item => item.digit);

const getTopFourParity = (counts: number[]) => {
    const topFour = getRankedDigits(counts, 'highest').slice(0, 4);
    if (topFour.length < 4) return null;
    if (topFour.every(digit => digit % 2 === 0)) return 'even';
    if (topFour.every(digit => digit % 2 === 1)) return 'odd';
    return null;
};

const getParity = (digit: number) => (digit % 2 === 0 ? 'even' : 'odd');

const getOppositeParity = (parity: 'even' | 'odd') => (parity === 'even' ? 'odd' : 'even');

const getTrailingParityCount = (digits: number[], parity: 'even' | 'odd') => {
    let count = 0;
    for (let index = digits.length - 1; index >= 0; index -= 1) {
        if (getParity(digits[index]) !== parity) break;
        count += 1;
    }
    return count;
};

const getEvenOddBreakoutCount = (digits: number[], distributionParity: 'even' | 'odd', streakCount: number) => {
    const oppositeParity = getOppositeParity(distributionParity);
    let breakoutCount = 0;

    for (let index = digits.length - 1; index >= 0; index -= 1) {
        const parity = getParity(digits[index]);
        if (parity === distributionParity) {
            breakoutCount += 1;
            continue;
        }

        let oppositeRun = 0;
        while (index >= 0 && getParity(digits[index]) === oppositeParity) {
            oppositeRun += 1;
            index -= 1;
        }

        return oppositeRun >= streakCount ? breakoutCount : 0;
    }

    return 0;
};

const getOverUnderBreakoutSignal = (symbol: string, marketDigits: number[], repeatCount: number): THedgeSignal | null => {
    const latest = marketDigits[marketDigits.length - 1];
    const setupWindow = marketDigits.slice(-repeatCount - 1, -1);

    if (
        setupWindow.length !== repeatCount ||
        !setupWindow.every(digit => digit === 4 || digit === 5) ||
        !Number.isFinite(latest) ||
        latest === 4 ||
        latest === 5
    ) {
        return null;
    }

    const setupSignature = setupWindow.join('');

    return {
        key: `${symbol}-${marketDigits.length}-${latest}-${setupSignature}`,
        setupSignature,
        symbol,
    };
};

const isOverUnderRiskBlocked = (marketDigits: number[], skipTop345: boolean, skipLeast345: boolean) => {
    const stats = getDigitStats(marketDigits);
    const topThree = getRankedDigits(stats.counts, 'highest').slice(0, 3);
    const leastThree = getRankedDigits(stats.counts, 'lowest').slice(0, 3);

    if (skipTop345 && (topThree.includes(4) || topThree.includes(5))) return 'Trade ignored: 4/5 in top three';
    if (skipLeast345 && (leastThree.includes(4) || leastThree.includes(5))) return 'Trade ignored: 4/5 in least three';

    return '';
};

const getTime = () =>
    new Date().toLocaleTimeString('en-US', {
        hour: '2-digit',
        hour12: false,
        minute: '2-digit',
        second: '2-digit',
    });

const withTimeout = async <T,>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> => {
    let timeoutId: number | undefined;

    try {
        return await Promise.race([
            promise,
            new Promise<T>((_, reject) => {
                timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);
            }),
        ]);
    } finally {
        if (timeoutId) window.clearTimeout(timeoutId);
    }
};

const SmartTraderPro = observer(({ onNavigate }: TSmartTraderProProps) => {
    const { chart_store } = useStore();
    const { digits: streamDigits = [], quotes: streamQuotes = [], decimalPlaces, isLoading, error } = useDigitStream();
    const [markets, setMarkets] = useState<TDigitMarket[]>(() => getDigitMarkets(api_base.active_symbols));
    const [tradeType, setTradeType] = useState<TTradeType>('matches-differs');
    const [isMarketListOpen, setIsMarketListOpen] = useState(false);
    const [contractMode, setContractMode] = useState<TContractMode>('DIGITMATCH');
    const [selectedDigit, setSelectedDigit] = useState(5);
    const [stake, setStake] = useState('10');
    const [duration, setDuration] = useState(1);
    const [proposal, setProposal] = useState<TProposal | null>(null);
    const [isProposalLoading, setIsProposalLoading] = useState(false);
    const [isBuying, setIsBuying] = useState(false);
    const [buyResult, setBuyResult] = useState<TBuyResult | null>(null);
    const [buyError, setBuyError] = useState<string | null>(null);
    const [logs, setLogs] = useState<TTradeLog[]>([]);
    const [hedgeQuote, setHedgeQuote] = useState<THedgeQuote>({ isLoading: false, over: null, under: null });
    const [hedgeSignalState, setHedgeSignalState] = useState<THedgeSignalState>('idle');
    const [allMarketsSignal, setAllMarketsSignal] = useState<THedgeSignal | null>(null);
    const [allMarketsStatus, setAllMarketsStatus] = useState('All-market monitor idle.');
    const [sessionProfit, setSessionProfit] = useState(0);
    const [lastHedgeLost, setLastHedgeLost] = useState(false);
    const [smartTraderBots, setSmartTraderBots] = useState<TBotData[]>([]);
    const [featuredStrategies, setFeaturedStrategies] = useState<TAdminGuide[]>([]);
    const [favoriteBotIds, setFavoriteBotIds] = useState<string[]>(() => getFavoriteBotIds());
    const [isSmartTraderBotsLoading, setIsSmartTraderBotsLoading] = useState(true);
    const [loadingSmartTraderBotId, setLoadingSmartTraderBotId] = useState<string | null>(null);
    const [expandedSmartTraderDescriptions, setExpandedSmartTraderDescriptions] = useState<string[]>([]);
    const [overUnderSettings, setOverUnderSettings] = useState<TOverUnderSettings>({
        allMarkets: false,
        balanceBasePercent: '',
        balanceRecoveryPercent: '',
        balanceStaking: false,
        compoundWins: false,
        enabled: false,
        martingale: '',
        repeatCount: '2',
        skipLeast345: false,
        skipTop345: false,
        stopLoss: '',
        takeProfit: '',
    });
    const [evenOddSettings, setEvenOddSettings] = useState<TEvenOddSettings>({
        bestMarket: false,
        enabled: false,
        lossBalancePercent: '',
        martingale: '',
        moreBreakouts: '1',
        sameDirection: false,
        stopLoss: '',
        streakCount: '4',
        takeProfit: '',
        watchExtraBreakouts: false,
    });
    const [strategyArmed, setStrategyArmed] = useState(false);
    const [strategyStatus, setStrategyStatus] = useState('Manual trading ready.');
    const activeContractIdsRef = useRef<Set<number>>(new Set());
    const hedgeContractIdsRef = useRef<Set<number>>(new Set());
    const hedgeCycleProfitRef = useRef(0);
    const lastWinProfitRef = useRef(0);
    const strategyRunningRef = useRef(false);
    const strategyTriggerRef = useRef<string>('');
    const marketDigitHistoryRef = useRef<Record<string, number[]>>({});

    const symbol = chart_store?.symbol || 'R_100';
    const accountInfo = api_base?.account_info as { currency?: string; loginid?: string } | undefined;
    const currency = accountInfo?.currency || localStorage.getItem(premiumDerivKey('currency')) || 'USD';
    const isAuthenticated = Boolean(V2GetActiveToken());
    const digits = Array.isArray(streamDigits) ? streamDigits : [];
    const quotes = Array.isArray(streamQuotes) ? streamQuotes : [];
    const latestQuote = quotes[quotes.length - 1];
    const formattedPrice = Number.isFinite(latestQuote)
        ? Number(latestQuote).toFixed(decimalPlaces ?? 2)
        : '---';
    const priceWithoutLast = formattedPrice === '---' ? '---' : formattedPrice.slice(0, -1);
    const priceLastDigit = formattedPrice === '---' ? '-' : formattedPrice.slice(-1);
    const lastDigit = digits.length ? digits[digits.length - 1] : null;
    const digitStats = useMemo(() => getDigitStats(digits), [digits]);
    const maxPct = Math.max(...digitStats.percentages);
    const minPct = Math.min(...digitStats.percentages);
    const stakeNumber = Number(stake);
    const durationNumber = Math.max(1, Math.min(10, Number(duration) || 1));
    const selectedContractModes = CONTRACT_MODES[tradeType];
    const currentSymbol = markets.some(market => market.symbol === symbol) ? symbol : markets[0]?.symbol || symbol;
    const selectedMarketLabel = markets.find(market => market.symbol === currentSymbol);
    const isOverUnderStrategy = tradeType === 'over-under' && overUnderSettings.enabled;
    const isEvenOddStrategy = tradeType === 'even-odd' && evenOddSettings.enabled;
    const isStrategyEnabled = isOverUnderStrategy || isEvenOddStrategy;
    const overUnderRepeatCount = clampInteger(overUnderSettings.repeatCount, 1, 20, 2);
    const evenOddStreakCount = clampInteger(evenOddSettings.streakCount, 2, 20, 4);
    const evenOddTargetBreakouts = 1 + (evenOddSettings.watchExtraBreakouts ? clampInteger(evenOddSettings.moreBreakouts, 1, 20, 1) : 0);
    useMemo(() => getRankedDigits(digitStats.counts, 'highest').slice(0, 3), [digitStats.counts]);
    useMemo(() => getRankedDigits(digitStats.counts, 'lowest').slice(0, 3), [digitStats.counts]);
    const topFourParity = useMemo(() => getTopFourParity(digitStats.counts), [digitStats.counts]);
    const lastSixDigits = digits.slice(-6);
    const latestDigit = digits[digits.length - 1];
    const setupDigits = useMemo(() => digits.slice(-overUnderRepeatCount), [digits, overUnderRepeatCount]);
    const previousSetupDigits = useMemo(() => digits.slice(-overUnderRepeatCount - 1, -1), [digits, overUnderRepeatCount]);
    const hasOverUnderSetup = setupDigits.length === overUnderRepeatCount && setupDigits.every(digit => digit === 4 || digit === 5);
    const hasOverUnderBreakout =
        previousSetupDigits.length === overUnderRepeatCount &&
        previousSetupDigits.every(digit => digit === 4 || digit === 5) &&
        Number.isFinite(latestDigit) &&
        latestDigit !== 4 &&
        latestDigit !== 5;
    const selectedMarketSignal = useMemo(
        () => getOverUnderBreakoutSignal(symbol, digits, overUnderRepeatCount),
        [digits, overUnderRepeatCount, symbol]
    );
    const activeOverUnderSignal = overUnderSettings.allMarkets ? allMarketsSignal : selectedMarketSignal;
    const overUnderSignalKey = activeOverUnderSignal?.key || `${symbol}-${quotes.length}-${latestDigit}-${previousSetupDigits.join('')}`;
    const overUnderRiskBlockedReason = overUnderSettings.allMarkets
        ? ''
        : isOverUnderRiskBlocked(digits, overUnderSettings.skipTop345, overUnderSettings.skipLeast345);
    const canRunOverUnderSignal =
        Boolean(activeOverUnderSignal) &&
        (!overUnderSettings.allMarkets || activeOverUnderSignal?.key !== strategyTriggerRef.current) &&
        (overUnderSettings.allMarkets || hasOverUnderBreakout) &&
        !overUnderRiskBlockedReason &&
        hedgeContractIdsRef.current.size === 0 &&
        hedgeSignalState !== 'executing';
    const evenOddOppositeParity = topFourParity ? getOppositeParity(topFourParity) : null;
    const evenOddOppositeStreak = evenOddOppositeParity ? getTrailingParityCount(digits, evenOddOppositeParity) : 0;
    const evenOddBreakoutCount = topFourParity ? getEvenOddBreakoutCount(digits, topFourParity, evenOddStreakCount) : 0;
    const evenOddSignalReady = Boolean(topFourParity && evenOddBreakoutCount >= evenOddTargetBreakouts);
    const evenOddSignalContract: TContractMode | null = topFourParity
        ? evenOddSettings.sameDirection
            ? topFourParity === 'even'
                ? 'DIGITODD'
                : 'DIGITEVEN'
            : topFourParity === 'even'
              ? 'DIGITEVEN'
              : 'DIGITODD'
        : null;
    const activeStrategyStatus = isOverUnderStrategy
        ? strategyArmed
            ? hedgeSignalState === 'executing'
                ? 'Executing hedge pair: UNDER 4 and OVER 5.'
                : canRunOverUnderSignal
                  ? 'Breakout detected. Preparing paired hedge entry.'
                  : hasOverUnderSetup
                    ? 'Pattern detected. Waiting for the next digit away from 4/5.'
                    : `Watching repeats: waiting for ${overUnderRepeatCount} live digit(s) from 4/5.`
            : 'Hedge configured. Press Start/Run to begin watching.'
        : isEvenOddStrategy
          ? evenOddSignalReady
              ? `Breakout target reached. Ready to buy ${evenOddSignalContract === 'DIGITEVEN' ? 'Even' : 'Odd'}.`
              : topFourParity
                ? `Qualified ${topFourParity} market. Opposite streak: ${evenOddOppositeStreak}/${evenOddStreakCount}. Breakouts: ${evenOddBreakoutCount}/${evenOddTargetBreakouts}.`
                : 'Waiting for top-four digit distribution to qualify as all even or all odd.'
          : 'Manual trading ready.';

    useEffect(() => {
        let isMounted = true;

        const updateMarkets = () => {
            if (!isMounted) return;
            const nextMarkets = getDigitMarkets(api_base.active_symbols);
            setMarkets(nextMarkets);

            if (!chart_store?.symbol && nextMarkets[0]?.symbol) {
                chart_store?.onSymbolChange(nextMarkets[0].symbol);
            }
        };

        updateMarkets();
        api_base.active_symbols_promise?.then(updateMarkets).catch(updateMarkets);

        return () => {
            isMounted = false;
        };
    }, [chart_store]);

    const addLog = useCallback((message: string, tone: TTradeLog['tone'] = 'info') => {
        setLogs(prev => [{ id: `${Date.now()}-${Math.random()}`, message, tone, time: getTime() }, ...prev].slice(0, 50));
    }, []);

    const updateOverUnderSetting = useCallback(<K extends keyof TOverUnderSettings>(key: K, value: TOverUnderSettings[K]) => {
        setOverUnderSettings(prev => ({ ...prev, [key]: value }));
    }, []);

    const updateEvenOddSetting = useCallback(<K extends keyof TEvenOddSettings>(key: K, value: TEvenOddSettings[K]) => {
        setEvenOddSettings(prev => ({ ...prev, [key]: value }));
    }, []);

    const setOverUnderEnabled = useCallback(
        (enabled: boolean) => {
            if (!enabled) {
                strategyRunningRef.current = false;
                setStrategyArmed(false);
                setHedgeSignalState('idle');
                strategyTriggerRef.current = '';
            }

            updateOverUnderSetting('enabled', enabled);
            addLog(enabled ? 'Over/Under hedge settings enabled. Bot is stopped until Start/Run is pressed.' : 'Over/Under hedge settings disabled. Bot stopped.', 'info');
        },
        [addLog, updateOverUnderSetting]
    );

    const setEvenOddEnabled = useCallback(
        (enabled: boolean) => {
            if (!enabled) {
                strategyRunningRef.current = false;
                setStrategyArmed(false);
                setHedgeSignalState('idle');
                strategyTriggerRef.current = '';
            }

            updateEvenOddSetting('enabled', enabled);
            addLog(enabled ? 'Even/Odd settings enabled. Bot is stopped until Start/Run is pressed.' : 'Even/Odd settings disabled. Bot stopped.', 'info');
        },
        [addLog, updateEvenOddSetting]
    );

    const calculateHedgeStakes = useCallback(() => {
        const balance = Number((api_base?.account_info as { balance?: number | string } | undefined)?.balance || 0);
        const baseStake = Number(stake);
        const recoveryStake = Number(overUnderSettings.martingale);
        const basePercent = Number(overUnderSettings.balanceBasePercent);
        const recoveryPercent = Number(overUnderSettings.balanceRecoveryPercent);
        let pairBudget = Number.isFinite(baseStake) && baseStake > 0 ? baseStake : 0;
        let source = 'Base stake';

        if (overUnderSettings.balanceStaking) {
            const percent = lastHedgeLost && Number.isFinite(recoveryPercent) && recoveryPercent > 0 ? recoveryPercent : basePercent;
            pairBudget = Number.isFinite(percent) && percent > 0 && balance > 0 ? balance * (percent / 100) : 0.7;
            source = Number.isFinite(percent) && percent > 0 ? 'Percentage stake applied' : 'Percentage fallback stake applied';
        } else if (lastHedgeLost && Number.isFinite(recoveryStake) && recoveryStake > 0) {
            pairBudget = recoveryStake;
            source = 'Martingale/recovery stake applied';
        } else if (!lastHedgeLost && overUnderSettings.compoundWins && lastWinProfitRef.current > 0 && pairBudget > 0) {
            pairBudget += lastWinProfitRef.current;
            source = 'Compound win stake applied';
        }

        if (overUnderSettings.balanceStaking && balance < 0.7) {
            return { error: 'Trade blocked: insufficient balance', overStake: 0, pairBudget, source, underStake: 0 };
        }

        if (pairBudget < 0.7) {
            if (overUnderSettings.balanceStaking && balance >= 0.7) {
                pairBudget = 0.7;
            } else {
                return { error: 'Trade blocked: minimum hedge stake not met', overStake: 0, pairBudget, source, underStake: 0 };
            }
        }

        return {
            error: '',
            overStake: Number((pairBudget / 2).toFixed(2)),
            pairBudget,
            source,
            underStake: Number((pairBudget / 2).toFixed(2)),
        };
    }, [
        lastHedgeLost,
        overUnderSettings.balanceBasePercent,
        overUnderSettings.balanceRecoveryPercent,
        overUnderSettings.balanceStaking,
        overUnderSettings.compoundWins,
        overUnderSettings.martingale,
        stake,
    ]);

    const ensureApiReady = useCallback(async () => {
        if (!isAuthenticated) {
            throw new Error('Trading connection is not ready yet.');
        }

        await api_base.init();

        if (!api_base.api) {
            throw new Error('Deriv connection is not ready yet.');
        }

        if (!api_base.is_authorized) {
            await api_base.authorizeAndSubscribe();
        }

        return api_base.api;
    }, [isAuthenticated]);

    const requestProposal = useCallback(async (): Promise<TProposal | null> => {
        if (!Number.isFinite(stakeNumber) || stakeNumber <= 0 || !symbol) return null;

        const api = await ensureApiReady();
        const payload: Record<string, unknown> = {
            proposal: 1,
            amount: stakeNumber,
            basis: 'stake',
            contract_type: contractMode,
            currency,
            duration: durationNumber,
            duration_unit: 't',
            symbol,
        };

        if (needsBarrier(contractMode)) {
            payload.barrier = selectedDigit;
        }

        const response = await api.send(payload);
        if ((response as any)?.error) {
            throw new Error((response as any).error.message || 'Proposal failed.');
        }

        const rawProposal = (response as any)?.proposal;
        if (!rawProposal?.id) return null;

        return {
            askPrice: Number(rawProposal.ask_price || stakeNumber),
            id: rawProposal.id,
            longcode: rawProposal.longcode || '',
            maxPayout: Number(rawProposal.validation_params?.payout?.max || 0),
            minStake: Number(rawProposal.validation_params?.stake?.min || 0),
            payout: Number(rawProposal.payout || 0),
            copyParameters: toCopyTradingParameters(payload),
        };
    }, [contractMode, currency, durationNumber, ensureApiReady, selectedDigit, stakeNumber, symbol]);

    const requestProposalFor = useCallback(
        async (params: { amount: number; barrier?: number; contractType: TContractMode; symbolOverride?: string }) => {
            if (!Number.isFinite(params.amount) || params.amount <= 0 || !symbol) return null;

            const api = await ensureApiReady();
            const payload: Record<string, unknown> = {
                proposal: 1,
                amount: params.amount,
                basis: 'stake',
                contract_type: params.contractType,
                currency,
                duration: durationNumber,
                duration_unit: 't',
                symbol: params.symbolOverride || symbol,
            };

            if (needsBarrier(params.contractType)) {
                payload.barrier = params.barrier ?? selectedDigit;
            }

            const response = await api.send(payload);
            if ((response as any)?.error) {
                throw new Error((response as any).error.message || 'Proposal failed.');
            }

            const rawProposal = (response as any)?.proposal;
            if (!rawProposal?.id) return null;

            return {
                askPrice: Number(rawProposal.ask_price || params.amount),
                id: rawProposal.id,
                longcode: rawProposal.longcode || '',
                maxPayout: Number(rawProposal.validation_params?.payout?.max || 0),
                minStake: Number(rawProposal.validation_params?.stake?.min || 0),
                payout: Number(rawProposal.payout || 0),
                copyParameters: toCopyTradingParameters(payload),
            };
        },
        [currency, durationNumber, ensureApiReady, selectedDigit, stakeNumber, symbol]
    );

    const requestMarketDigits = useCallback(
        async (marketSymbol: string) => {
            const api = await ensureApiReady();
            const response = await api.send({
                adjust_start_time: 1,
                count: 1000,
                end: 'latest',
                start: 1,
                style: 'ticks',
                ticks_history: marketSymbol,
            });

            if ((response as any)?.error) {
                throw new Error((response as any).error.message || `Could not read ${marketSymbol} ticks.`);
            }

            const prices = (response as any)?.history?.prices || [];

            return prices
                .map((price: unknown) => {
                    const text = String(price);
                    const last = text.replace(/\D/g, '').slice(-1);
                    return last === '' ? null : Number(last);
                })
                .filter((digit: number | null): digit is number => Number.isFinite(digit));
        },
        [ensureApiReady]
    );

    useEffect(() => {
        setContractMode(CONTRACT_MODES[tradeType][0].value);
        setStrategyArmed(false);
        strategyRunningRef.current = false;
        strategyTriggerRef.current = '';
    }, [tradeType]);

    useEffect(() => {
        if (!isStrategyEnabled) {
            setStrategyArmed(false);
            strategyRunningRef.current = false;
            strategyTriggerRef.current = '';
            setHedgeSignalState('idle');
        }
    }, [isStrategyEnabled]);

    useEffect(() => {
        if (strategyArmed && isOverUnderStrategy && hedgeSignalState === 'cooldown' && !isBuying) {
            setHedgeSignalState('watching_repeats');
        }
    }, [hedgeSignalState, isBuying, isOverUnderStrategy, strategyArmed]);

    useEffect(() => {
        setStrategyStatus(activeStrategyStatus);
    }, [activeStrategyStatus]);

    useEffect(() => {
        if (!symbol || !digits.length) return;
        marketDigitHistoryRef.current[symbol] = digits.slice(-1000);
    }, [digits, symbol]);

    useEffect(() => {
        if (!strategyArmed || !strategyRunningRef.current || !isOverUnderStrategy || !overUnderSettings.allMarkets || isBuying) {
            if (!overUnderSettings.allMarkets) setAllMarketsSignal(null);
            return undefined;
        }

        let isCancelled = false;
        const scanMarkets = async () => {
            const scanList = markets.slice(0, 8);
            setAllMarketsStatus(`Scanning ${scanList.length} markets without queuing stale signals.`);

            for (const market of scanList) {
                if (isCancelled || isBuying || !strategyRunningRef.current) return;

                try {
                    const marketDigits = await requestMarketDigits(market.symbol);
                    marketDigitHistoryRef.current[market.symbol] = marketDigits.slice(-1000);
                    const signal = getOverUnderBreakoutSignal(market.symbol, marketDigits, overUnderRepeatCount);
                    if (!signal) continue;

                    const riskBlocked = isOverUnderRiskBlocked(
                        marketDigits,
                        overUnderSettings.skipTop345,
                        overUnderSettings.skipLeast345
                    );

                    if (riskBlocked) {
                        addLog(`${riskBlocked}: ${getMarketLabel(market)}.`, 'danger');
                        continue;
                    }

                    if (!isCancelled) {
                        setAllMarketsSignal(signal);
                        setAllMarketsStatus(`Best live qualifying market: ${getMarketLabel(market)}.`);
                    }
                    return;
                } catch (scanError: any) {
                    if (!isCancelled) setAllMarketsStatus(scanError?.message || 'All-market scan paused.');
                }
            }

            if (!isCancelled) {
                setAllMarketsSignal(null);
                setAllMarketsStatus('No live all-market breakout is currently qualified.');
            }
        };

        scanMarkets();
        const intervalId = window.setInterval(scanMarkets, 6000);

        return () => {
            isCancelled = true;
            window.clearInterval(intervalId);
        };
    }, [
        addLog,
        isBuying,
        isOverUnderStrategy,
        markets,
        overUnderRepeatCount,
        overUnderSettings.allMarkets,
        overUnderSettings.skipLeast345,
        overUnderSettings.skipTop345,
        requestMarketDigits,
        strategyArmed,
    ]);

    useEffect(() => {
        if (!isOverUnderStrategy) {
            setHedgeQuote({ isLoading: false, over: null, under: null });
            return undefined;
        }

        const stakes = calculateHedgeStakes();
        if (stakes.error || !isAuthenticated) {
            setHedgeQuote({ error: stakes.error, isLoading: false, over: null, under: null });
            return undefined;
        }

        let isCancelled = false;
        const timer = window.setTimeout(async () => {
            setHedgeQuote(prev => ({ ...prev, error: '', isLoading: true }));
            try {
                const [under, over] = await Promise.all([
                    withTimeout(
                        requestProposalFor({ amount: stakes.underStake, barrier: 4, contractType: 'DIGITUNDER' }),
                        PROPOSAL_TIMEOUT_MS,
                        'Could not prepare Under 4 hedge quote in time.'
                    ),
                    withTimeout(
                        requestProposalFor({ amount: stakes.overStake, barrier: 5, contractType: 'DIGITOVER' }),
                        PROPOSAL_TIMEOUT_MS,
                        'Could not prepare Over 5 hedge quote in time.'
                    ),
                ]);

                if (!isCancelled) setHedgeQuote({ isLoading: false, over, under });
            } catch (quoteError: any) {
                if (!isCancelled) {
                    setHedgeQuote({
                        error: quoteError?.message || 'Could not prepare hedge payouts.',
                        isLoading: false,
                        over: null,
                        under: null,
                    });
                }
            }
        }, 500);

        return () => {
            isCancelled = true;
            window.clearTimeout(timer);
        };
    }, [calculateHedgeStakes, currency, isAuthenticated, isOverUnderStrategy, requestProposalFor, symbol]);

    useEffect(() => {
        let isCancelled = false;
        const timer = window.setTimeout(async () => {
            if (isStrategyEnabled || !isAuthenticated || !Number.isFinite(stakeNumber) || stakeNumber <= 0) {
                setProposal(null);
                return;
            }

            setIsProposalLoading(true);
            try {
                const nextProposal = await withTimeout(
                    requestProposal(),
                    PROPOSAL_TIMEOUT_MS,
                    'Could not load a fresh proposal in time.'
                );
                if (!isCancelled) setProposal(nextProposal);
            } catch (proposalError: any) {
                if (!isCancelled) {
                    setProposal(null);
                    addLog(proposalError?.message || 'Could not load a fresh proposal.', 'danger');
                }
            } finally {
                if (!isCancelled) setIsProposalLoading(false);
            }
        }, 250);

        return () => {
            isCancelled = true;
            window.clearTimeout(timer);
        };
    }, [addLog, contractMode, durationNumber, isAuthenticated, isStrategyEnabled, requestProposal, selectedDigit, stakeNumber, symbol]);

    useEffect(() => {
        if (!api_base.api) return undefined;

        const subscription = api_base.api.onMessage().subscribe(({ data }: { data: any }) => {
            const contract = data?.proposal_open_contract;
            const contractId = Number(contract?.contract_id);

            if (!contractId || !activeContractIdsRef.current.has(contractId)) return;
            if (!contract?.is_sold && !contract?.is_expired && contract?.status === 'open') return;

            activeContractIdsRef.current.delete(contractId);
            const profit = Number(contract?.profit || 0);
            setSessionProfit(prev => prev + profit);

            // Journal settlement push — copied contracts settle in the same
            // tick window; fire-and-forget, never disturbs this handling.
            dispatchCopyTradeJournalSync();

            if (hedgeContractIdsRef.current.has(contractId)) {
                hedgeContractIdsRef.current.delete(contractId);
                hedgeCycleProfitRef.current += profit;

                if (hedgeContractIdsRef.current.size === 0) {
                    const cycleProfit = hedgeCycleProfitRef.current;
                    hedgeCycleProfitRef.current = 0;
                    setLastHedgeLost(cycleProfit < 0);
                    lastWinProfitRef.current = cycleProfit > 0 ? cycleProfit : 0;
                    setHedgeSignalState('cooldown');
                    addLog(
                        `Hedge cycle closed ${cycleProfit >= 0 ? 'positive' : 'negative'} ${formatMoney(cycleProfit, currency)}.`,
                        cycleProfit >= 0 ? 'success' : 'danger'
                    );
                }
            }

            addLog(
                `${contract?.contract_type || 'Digit contract'} ${profit >= 0 ? 'closed positive' : 'lost'} ${profit.toFixed(2)} ${currency}.`,
                profit >= 0 ? 'success' : 'danger'
            );
        });

        return () => subscription?.unsubscribe?.();
    }, [addLog, currency]);

    const buyContract = useCallback(async () => {
        if (!proposal || isBuying) return;

        setIsBuying(true);
        setBuyResult(null);
        setBuyError(null);
        setIsProposalLoading(true);

        let copySourceId = '';
        try {
            const api = await ensureApiReady();
            const freshProposal = await withTimeout(
                requestProposal(),
                PROPOSAL_TIMEOUT_MS,
                'Could not prepare a fresh contract quote in time.'
            );

            if (!freshProposal) {
                throw new Error('Could not prepare a fresh contract quote.');
            }

            setProposal(freshProposal);
            setIsProposalLoading(false);

            // Mirror dispatch fired in the SAME instant as the buy message —
            // never ahead of it, never awaited, never able to delay the buy.
            copySourceId = makeCopySourceTransactionId();
            dispatchCopyTradeMirroring(freshProposal.copyParameters, copySourceId);

            const response = await withTimeout(
                api.send({ buy: freshProposal.id, price: String(freshProposal.askPrice) }),
                BUY_TIMEOUT_MS,
                'Purchase confirmation took too long. Please check your Deriv account history before retrying.'
            );

            if ((response as any)?.error) {
                throw new Error((response as any).error.message || 'Purchase failed.');
            }

            const buy = (response as any)?.buy;
            const contractId = Number(buy?.contract_id);
            const buyPrice = Number(buy?.buy_price || freshProposal.askPrice);
            const payout = Number(buy?.payout || freshProposal.payout);
            const balanceAfter = Number(buy?.balance_after || 0);

            if (contractId) {
                activeContractIdsRef.current.add(contractId);
                globalObserver.emit('bot.contract', {
                    accountID: accountInfo?.loginid || '',
                    buy_price: buyPrice,
                    contract_id: contractId,
                    longcode: buy?.longcode || freshProposal.longcode || '',
                });

                api_base.api
                    ?.send({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1 })
                    .catch(() => undefined);
            }

            setBuyResult({ balanceAfter, buyPrice, contractId, payout });
            setProposal(null);
            addLog(
                `${CONTRACT_LABELS[contractMode]} purchased at ${buyPrice.toFixed(2)} ${currency}. Payout ${payout.toFixed(2)} ${currency}.`,
                'success'
            );
        } catch (buyException: any) {
            const message = buyException?.message || 'Purchase failed.';
            // The trader's own purchase did not execute — stop any mirror
            // page that has not been dispatched yet (idempotent, at-most-once).
            if (copySourceId) abortCopyTradeMirroring(copySourceId);
            setProposal(null);
            setBuyError(message);
            addLog(message, 'danger');
        } finally {
            setIsBuying(false);
            setIsProposalLoading(true);
            withTimeout(requestProposal(), PROPOSAL_TIMEOUT_MS, 'Could not prepare the next proposal in time.')
                .then(nextProposal => setProposal(nextProposal))
                .catch((proposalError: any) => {
                    setProposal(null);
                    addLog(proposalError?.message || 'Could not prepare the next proposal.', 'danger');
                })
                .finally(() => setIsProposalLoading(false));
        }
    }, [accountInfo?.loginid, addLog, contractMode, currency, ensureApiReady, isBuying, proposal, requestProposal]);

    const buyPreparedProposal = useCallback(
        async (proposalToBuy: TProposal, label: string) => {
            const api = await ensureApiReady();
            // Mirror dispatch fired in the SAME instant as the buy message —
            // never ahead of it, never awaited, never able to delay the buy.
            const copySourceId = makeCopySourceTransactionId();
            dispatchCopyTradeMirroring(proposalToBuy.copyParameters, copySourceId);
            let accepted = false;
            try {
                const response = await withTimeout(
                    api.send({ buy: proposalToBuy.id, price: String(proposalToBuy.askPrice) }),
                    BUY_TIMEOUT_MS,
                    'Purchase confirmation took too long. Please check your Deriv account history before retrying.'
                );

                if ((response as any)?.error) {
                    throw new Error((response as any).error.message || `${label} purchase failed.`);
                }
                accepted = true;

                const buy = (response as any)?.buy;
                const contractId = Number(buy?.contract_id);
                const buyPrice = Number(buy?.buy_price || proposalToBuy.askPrice);
                const payout = Number(buy?.payout || proposalToBuy.payout);
                const balanceAfter = Number(buy?.balance_after || 0);

                if (contractId) {
                    activeContractIdsRef.current.add(contractId);
                    globalObserver.emit('bot.contract', {
                        accountID: accountInfo?.loginid || '',
                        buy_price: buyPrice,
                        contract_id: contractId,
                        longcode: buy?.longcode || proposalToBuy.longcode || '',
                    });

                    api_base.api
                        ?.send({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1 })
                        .catch(() => undefined);
                }

                addLog(`${label} purchased at ${buyPrice.toFixed(2)} ${currency}. Payout ${payout.toFixed(2)} ${currency}.`, 'success');
                return { balanceAfter, buyPrice, contractId, payout };
            } catch (purchaseError: unknown) {
                // The leg's own purchase did not execute — stop any mirror
                // page that has not been dispatched yet (idempotent, at-most-once).
                if (!accepted) abortCopyTradeMirroring(copySourceId);
                throw purchaseError;
            }
        },
        [accountInfo?.loginid, addLog, currency, ensureApiReady]
    );

    const runOverUnderHedge = useCallback(async (signalSymbol = symbol) => {
        if (!strategyRunningRef.current) {
            throw new Error('Strategy is stopped. Press Start/Run before any automated hedge can trade.');
        }

        if (hedgeContractIdsRef.current.size > 0) {
            throw new Error('A hedge pair is still unresolved.');
        }

        const takeProfit = Number(overUnderSettings.takeProfit);
        const stopLoss = Number(overUnderSettings.stopLoss);

        if (Number.isFinite(takeProfit) && takeProfit > 0 && sessionProfit >= takeProfit) {
            setStrategyArmed(false);
            throw new Error('Take profit reached');
        }

        if (Number.isFinite(stopLoss) && stopLoss > 0 && sessionProfit <= -stopLoss) {
            setStrategyArmed(false);
            throw new Error('Stop loss reached');
        }

        const stakes = calculateHedgeStakes();
        if (stakes.error) {
            throw new Error(stakes.error);
        }

        const [underProposal, overProposal] = await Promise.all([
            withTimeout(
                requestProposalFor({ amount: stakes.underStake, barrier: 4, contractType: 'DIGITUNDER', symbolOverride: signalSymbol }),
                PROPOSAL_TIMEOUT_MS,
                'Could not prepare Under 4 hedge quote in time.'
            ),
            withTimeout(
                requestProposalFor({ amount: stakes.overStake, barrier: 5, contractType: 'DIGITOVER', symbolOverride: signalSymbol }),
                PROPOSAL_TIMEOUT_MS,
                'Could not prepare Over 5 hedge quote in time.'
            ),
        ]);

        if (!underProposal || !overProposal) throw new Error('Could not prepare both hedge quotes.');
        if (!strategyRunningRef.current) {
            throw new Error('Strategy stopped before purchase. Hedge entry cancelled.');
        }

        addLog(`${stakes.source}. Hedge budget ${formatMoney(stakes.pairBudget, currency)} split into two legs on ${signalSymbol}.`, 'info');
        const [underBuy, overBuy] = await Promise.all([
            buyPreparedProposal(underProposal, 'UNDER 4 hedge'),
            buyPreparedProposal(overProposal, 'OVER 5 hedge'),
        ]);

        [underBuy.contractId, overBuy.contractId].filter(Boolean).forEach(contractId => hedgeContractIdsRef.current.add(contractId));
        hedgeCycleProfitRef.current = 0;
        setBuyResult({
            balanceAfter: overBuy.balanceAfter || underBuy.balanceAfter,
            buyPrice: underBuy.buyPrice + overBuy.buyPrice,
            contractId: overBuy.contractId || underBuy.contractId,
            payout: underBuy.payout + overBuy.payout,
        });
        addLog('Hedge entry placed: UNDER 4 + OVER 5.', 'success');
    }, [
        addLog,
        buyPreparedProposal,
        calculateHedgeStakes,
        currency,
        overUnderSettings.stopLoss,
        overUnderSettings.takeProfit,
        requestProposalFor,
        sessionProfit,
        symbol,
    ]);

    const runEvenOddBreakout = useCallback(async () => {
        if (!evenOddSignalContract) throw new Error('Even/Odd signal is not ready.');

        const baseStake = Number(stake);
        let nextStake = Number.isFinite(baseStake) && baseStake > 0 ? baseStake : 0;
        const lossPercent = Number(evenOddSettings.lossBalancePercent);
        const balance = Number((api_base?.account_info as { balance?: number | string } | undefined)?.balance || 0);

        if (Number.isFinite(lossPercent) && lossPercent > 0 && balance > 0) {
            nextStake = balance * (lossPercent / 100);
        }

        if (nextStake <= 0) throw new Error('Stake must be greater than 0.');

        const breakoutProposal = await withTimeout(
            requestProposalFor({ amount: nextStake, contractType: evenOddSignalContract }),
            PROPOSAL_TIMEOUT_MS,
            'Could not prepare Even/Odd breakout quote in time.'
        );

        if (!breakoutProposal) throw new Error('Could not prepare Even/Odd breakout quote.');

        await buyPreparedProposal(
            breakoutProposal,
            `${evenOddSignalContract === 'DIGITEVEN' ? 'Even' : 'Odd'} breakout`
        );
    }, [buyPreparedProposal, evenOddSettings.lossBalancePercent, evenOddSignalContract, requestProposalFor, stake]);

    const startStrategy = useCallback(() => {
        if (!isAuthenticated) {
            addLog('Trading connection is not ready yet.', 'danger');
            return;
        }

        if (strategyArmed) return;

        strategyRunningRef.current = true;
        setStrategyArmed(true);
        setHedgeSignalState(tradeType === 'over-under' ? 'watching_repeats' : 'idle');
        strategyTriggerRef.current = tradeType === 'over-under' ? overUnderSignalKey : `${tradeType}-${symbol}-${digits.length}-${latestDigit}`;
        addLog(`${tradeType === 'over-under' ? 'Over/Under hedge' : 'Even/Odd breakout'} strategy started.`, 'info');
    }, [addLog, digits.length, isAuthenticated, latestDigit, overUnderSignalKey, strategyArmed, symbol, tradeType]);

    const stopStrategy = useCallback(() => {
        strategyRunningRef.current = false;
        setStrategyArmed(false);
        setHedgeSignalState('idle');
        strategyTriggerRef.current = '';
        addLog('Strategy stopped. New entries blocked.', 'info');
    }, [addLog]);

    const handlePrimaryAction = useCallback(() => {
        if (isStrategyEnabled) {
            startStrategy();
            return;
        }

        buyContract();
    }, [buyContract, isStrategyEnabled, startStrategy]);

    useEffect(() => {
        if (!strategyArmed || !strategyRunningRef.current || isBuying || !isStrategyEnabled || !digits.length) return;

        const triggerKey = isOverUnderStrategy ? overUnderSignalKey : `${tradeType}-${symbol}-${digits.length}-${latestDigit}`;
        if (strategyTriggerRef.current === triggerKey) return;

        const runStrategy = async () => {
            if (isOverUnderStrategy) {
                if (hasOverUnderSetup && hedgeSignalState !== 'armed_waiting_breakout') {
                    setHedgeSignalState('armed_waiting_breakout');
                    addLog('Pattern detected. Waiting for breakout away from 4/5.', 'info');
                }

                if (hasOverUnderBreakout && overUnderRiskBlockedReason) {
                    strategyTriggerRef.current = triggerKey;
                    setHedgeSignalState('watching_repeats');
                    addLog(overUnderRiskBlockedReason, 'danger');
                    return;
                }
            }

            if (isOverUnderStrategy && canRunOverUnderSignal) {
                if (!strategyRunningRef.current) return;
                strategyTriggerRef.current = triggerKey;
                setHedgeSignalState('executing');
                setIsBuying(true);
                setBuyError(null);
                try {
                    addLog('Breakout detected. Placing paired hedge entry.', 'info');
                    await runOverUnderHedge(activeOverUnderSignal?.symbol || symbol);
                } catch (strategyError: any) {
                    const message = strategyError?.message || 'Over/Under strategy purchase failed.';
                    setBuyError(message);
                    addLog(message, 'danger');
                } finally {
                    setHedgeSignalState('cooldown');
                    setIsBuying(false);
                }
            }

            if (isEvenOddStrategy && evenOddSignalReady) {
                if (!strategyRunningRef.current) return;
                strategyTriggerRef.current = triggerKey;
                setIsBuying(true);
                setBuyError(null);
                try {
                    await runEvenOddBreakout();
                } catch (strategyError: any) {
                    const message = strategyError?.message || 'Even/Odd strategy purchase failed.';
                    setBuyError(message);
                    addLog(message, 'danger');
                } finally {
                    setIsBuying(false);
                }
            }
        };

        runStrategy();
    }, [
        addLog,
        activeOverUnderSignal?.symbol,
        canRunOverUnderSignal,
        digits.length,
        evenOddSignalReady,
        hasOverUnderBreakout,
        hasOverUnderSetup,
        hedgeSignalState,
        isBuying,
        isEvenOddStrategy,
        isOverUnderStrategy,
        isStrategyEnabled,
        latestDigit,
        overUnderRiskBlockedReason,
        overUnderSignalKey,
        runEvenOddBreakout,
        runOverUnderHedge,
        strategyArmed,
        symbol,
        tradeType,
    ]);

    useEffect(() => {
        const loadSmartTraderBots = async () => {
            setIsSmartTraderBotsLoading(true);
            try {
                const [bots, guides] = await Promise.all([fetchBots(), fetchAdminGuides()]);
                setSmartTraderBots(bots);
                setFeaturedStrategies(getFeaturedStrategyRecommendations(guides));
            } catch (loadError) {
                console.error('Failed to load Smart Trader Pro recommendations:', loadError);
            } finally {
                setIsSmartTraderBotsLoading(false);
            }
        };

        loadSmartTraderBots();
    }, []);

    useEffect(() => {
        const refreshFavoriteBotIds = () => setFavoriteBotIds(getFavoriteBotIds());
        const unsubscribe = subscribeToFavoriteBots(refreshFavoriteBotIds);

        window.addEventListener('hashchange', refreshFavoriteBotIds);
        window.addEventListener('focus', refreshFavoriteBotIds);
        document.addEventListener('visibilitychange', refreshFavoriteBotIds);
        refreshFavoriteBotIds();

        return () => {
            unsubscribe();
            window.removeEventListener('hashchange', refreshFavoriteBotIds);
            window.removeEventListener('focus', refreshFavoriteBotIds);
            document.removeEventListener('visibilitychange', refreshFavoriteBotIds);
        };
    }, []);

    const recommendedSmartTraderBots = useMemo(() => {
        const featuredBots = smartTraderBots
            .filter(bot => bot.is_featured)
            .slice(0, MAX_RECOMMENDED_SMART_TRADER_BOTS);
        const botById = new Map(smartTraderBots.map(bot => [bot.bot_id, bot]));
        const userFavoriteBots = favoriteBotIds
            .map(botId => botById.get(botId))
            .filter((bot): bot is TBotData => Boolean(bot) && !bot?.is_featured)
            .slice(0, MAX_SAVED_SMART_TRADER_BOTS);

        return [...featuredBots, ...userFavoriteBots];
    }, [favoriteBotIds, smartTraderBots]);

    const toggleSmartTraderDescription = (botId: string) => {
        setExpandedSmartTraderDescriptions(currentExpanded =>
            currentExpanded.includes(botId)
                ? currentExpanded.filter(expandedBotId => expandedBotId !== botId)
                : [...currentExpanded, botId]
        );
    };

    const handleLoadSmartTraderBot = async (bot: TBotData) => {
        if (!bot.bot_file_url) {
            botNotification(localize('Bot file is not available.'), undefined, {
                className: 'error-toast',
            });
            return;
        }

        setLoadingSmartTraderBotId(bot.bot_id);
        try {
            await loadBotFromUrl(bot.bot_file_url, bot.bot_name, onNavigate, {
                protected_bot: true,
                bot_id: bot.bot_id,
            });
            botNotification(localize('Bot loaded successfully!'), undefined, {
                className: 'success-toast',
            });
        } catch (loadError) {
            console.error('Failed to load Smart Trader Pro bot:', loadError);
            botNotification(localize('Failed to load bot. Please try again.'), undefined, {
                className: 'error-toast',
            });
        } finally {
            setLoadingSmartTraderBotId(null);
        }
    };

    const handleLoadRecommendedStrategy = (recommendation: TAdminGuide) => {
        if (!queueRecommendedStrategy(recommendation)) {
            botNotification(localize('This strategy configuration is not available.'), undefined, { className: 'error-toast' });
            return;
        }
        window.location.hash = 'digit_trading_lab';
        onNavigate?.(DBOT_TABS.DIGIT_TRADING_LAB);
    };

    return (
        <main className='smart-trader-pro smart-trader-pro--digits-app smart-trader-pro--clean smart-trader-pro--tab-canvas'>
            <section className='smart-trader-pro__clean-workspace' aria-label='Smart Trader Pro workspace'>
                <div className='smart-trader-pro__recommendations'>
                    <div className='smart-trader-pro__recommendations-header'>
                        <div>
                            <Text as='h2' size='s' weight='bold'>
                                {localize('Smart Trader Pro')}
                            </Text>
                            <Text as='p' size='xs' color='less-prominent'>
                                {localize("Today’s recommended bots and your saved favorites are shown here for faster access.")}
                            </Text>
                        </div>
                    </div>

                    {isSmartTraderBotsLoading ? (
                        <div className='smart-trader-pro__recommendations-state'>
                            <CustomLoader size='medium' />
                            <Text as='p' size='xs'>
                                {localize('Loading recommendations...')}
                            </Text>
                        </div>
                    ) : recommendedSmartTraderBots.length === 0 ? (
                        <div className='smart-trader-pro__recommendations-state'>
                            <Text as='p' size='s' weight='bold'>
                                {localize('No recommended bots yet.')}
                            </Text>
                            <Text as='p' size='xs' color='less-prominent'>
                                {localize('Save bots from Free Bots or check back for fresh recommendations.')}
                            </Text>
                        </div>
                    ) : (
                        <div className='smart-trader-pro__recommendation-grid'>
                            {recommendedSmartTraderBots.map(bot => {
                                const isRecommended = Boolean(bot.is_featured);
                                return (
                                    <article className='smart-trader-pro__recommendation-card' key={bot.uuid}>
                                        <div className='smart-trader-pro__recommendation-card-header'>
                                            <div className='smart-trader-pro__recommendation-title-group'>
                                                <Text as='h3' size='s' weight='bold'>
                                                    {bot.bot_name}
                                                </Text>
                                                {bot.category_name && (
                                                    <Text as='p' size='xxs' color='less-prominent'>
                                                        {bot.category_name}
                                                    </Text>
                                                )}
                                            </div>
                                            <span
                                                className={classNames('smart-trader-pro__recommendation-badge', {
                                                    'smart-trader-pro__recommendation-badge--favorite': !isRecommended,
                                                })}
                                            >
                                                {isRecommended ? localize('Recommended') : localize('Saved')}
                                            </span>
                                        </div>
                                        {bot.bot_description && (() => {
                                            const isDescriptionExpanded = expandedSmartTraderDescriptions.includes(bot.bot_id);
                                            return (
                                                <button
                                                    aria-expanded={isDescriptionExpanded}
                                                    className={classNames('smart-trader-pro__recommendation-description', {
                                                        'is-expanded': isDescriptionExpanded,
                                                    })}
                                                    type='button'
                                                    onClick={() => toggleSmartTraderDescription(bot.bot_id)}
                                                    title={localize('Tap to read full description')}
                                                >
                                                    <span className='smart-trader-pro__recommendation-description-text'>
                                                        {bot.bot_description}
                                                    </span>
                                                    <span className='smart-trader-pro__recommendation-description-toggle'>
                                                        {isDescriptionExpanded ? localize('Show less') : localize('Read more')}
                                                    </span>
                                                </button>
                                            );
                                        })()}
                                        <button
                                            className='smart-trader-pro__recommendation-action'
                                            type='button'
                                            disabled={loadingSmartTraderBotId === bot.bot_id}
                                            onClick={() => handleLoadSmartTraderBot(bot)}
                                        >
                                            {loadingSmartTraderBotId === bot.bot_id
                                                ? localize('Loading...')
                                                : localize('Load Bot')}
                                        </button>
                                    </article>
                                );
                            })}
                        </div>
                    )}

                    {featuredStrategies.length > 0 && (
                        <div className='smart-trader-pro__featured-strategies'>
                            <div className='smart-trader-pro__featured-strategies-heading'>
                                <Text as='h3' size='s' weight='bold'>{localize('Recommended Trading Lab Strategies')}</Text>
                                <Text as='p' size='xs' color='less-prominent'>{localize('Load a ready strategy, then choose your own stake and risk settings in Trading Lab.')}</Text>
                            </div>
                            <div className='smart-trader-pro__recommendation-grid'>
                                {featuredStrategies.map(recommendation => (
                                    <article className='smart-trader-pro__recommendation-card' key={`strategy-${recommendation.id}`}>
                                        <div className='smart-trader-pro__recommendation-card-header'>
                                            <div className='smart-trader-pro__recommendation-title-group'>
                                                <Text as='h3' size='s' weight='bold'>{recommendation.title}</Text>
                                                <Text as='p' size='xxs' color='less-prominent'>{localize('Trading Lab Strategy')}</Text>
                                            </div>
                                            <span className='smart-trader-pro__recommendation-badge'>{localize('Recommended')}</span>
                                        </div>
                                        <Text as='p' size='xs' color='less-prominent'>{recommendation.content}</Text>
                                        <button className='smart-trader-pro__recommendation-action' type='button' onClick={() => handleLoadRecommendedStrategy(recommendation)}>
                                            {localize('Load Strategy')}
                                        </button>
                                    </article>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            </section>

            <div className='smart-trader-pro__trade-types' aria-label='Digit trade types'>
                {TRADE_TYPES.map(option => (
                    <button
                        key={option.value}
                        className={tradeType === option.value ? 'is-active' : ''}
                        type='button'
                        onClick={() => setTradeType(option.value)}
                    >
                        {option.label}
                    </button>
                ))}
            </div>

            <section className={`smart-trader-pro__card ${tradeType === 'even-odd' ? 'is-even-odd' : ''}`}>
                <div className='smart-trader-pro__market-column'>
                    <div className='smart-trader-pro__market-select'>
                        <span>Market</span>
                        <button
                            className='smart-trader-pro__market-current'
                            type='button'
                            aria-expanded={isMarketListOpen}
                            onClick={() => setIsMarketListOpen(isOpen => !isOpen)}
                        >
                            <strong>{selectedMarketLabel ? getMarketLabel(selectedMarketLabel) : currentSymbol}</strong>
                            <em>{isMarketListOpen ? 'Hide' : 'Change'}</em>
                        </button>
                        {isMarketListOpen && (
                            <div className='smart-trader-pro__market-list' role='listbox' aria-label='Market'>
                                {markets.map(market => (
                                    <button
                                        key={market.symbol}
                                        className={currentSymbol === market.symbol ? 'is-active' : ''}
                                        role='option'
                                        aria-selected={currentSymbol === market.symbol}
                                        type='button'
                                        onClick={() => {
                                            chart_store?.onSymbolChange(market.symbol);
                                            setIsMarketListOpen(false);
                                        }}
                                    >
                                        {getMarketLabel(market)}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                    <div className='smart-trader-pro__tick'>
                        <div className='smart-trader-pro__price'>
                            <span>{priceWithoutLast}</span>
                            <strong>{priceLastDigit}</strong>
                        </div>
                        <div className='smart-trader-pro__last-digit'>
                            <span>Last Digit:</span>
                            <strong>{lastDigit ?? '-'}</strong>
                        </div>
                        <Text size='xxs' color='less-prominent'>
                            {symbol} | {digitStats.totalTicks} ticks
                        </Text>
                        {isLoading && <Text size='xxs'>Loading live ticks...</Text>}
                        {error && (
                            <Text size='xxs' color='loss-danger'>
                                {error}
                            </Text>
                        )}
                    </div>
                </div>

                {tradeType !== 'even-odd' && (
                    <div className='smart-trader-pro__digits-column'>
                        <Text size='xs' color='less-prominent'>
                            Last digit prediction
                        </Text>
                        <div className='smart-trader-pro__digits-grid'>
                            {DIGITS.map(digit => {
                                const pct = digitStats.percentages[digit] || 0;
                                const isHighest = digitStats.totalTicks > 0 && pct === maxPct;
                                const isLowest = digitStats.totalTicks > 0 && pct === minPct;

                                return (
                                    <button
                                        key={digit}
                                        className={[
                                            selectedDigit === digit ? 'is-selected' : '',
                                            lastDigit === digit ? 'is-current' : '',
                                            isHighest ? 'is-highest' : '',
                                            isLowest ? 'is-lowest' : '',
                                        ].join(' ')}
                                        type='button'
                                        onClick={() => setSelectedDigit(digit)}
                                    >
                                        <strong>{digit}</strong>
                                        <span>{pct.toFixed(1)}%</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                <div className='smart-trader-pro__controls-column'>
                    <div className='smart-trader-pro__contract-toggle'>
                        {selectedContractModes.map(option => (
                            <button
                                key={option.value}
                                className={contractMode === option.value ? 'is-active' : ''}
                                type='button'
                                onClick={() => setContractMode(option.value)}
                            >
                                {option.label}
                            </button>
                        ))}
                    </div>

                    <div className='smart-trader-pro__inputs'>
                        <label>
                            <span>{isOverUnderStrategy ? 'Base stake budget' : 'Stake'}</span>
                            <input
                                min='0'
                                step='0.01'
                                type='number'
                                value={stake}
                                onChange={event => setStake(event.target.value)}
                                onKeyDown={event => {
                                    if (['e', 'E', '+', '-'].includes(event.key)) event.preventDefault();
                                }}
                            />
                            <em>{currency}</em>
                        </label>
                        <label>
                            <span>Duration</span>
                            <input
                                max='10'
                                min='1'
                                step='1'
                                type='number'
                                value={duration}
                                onChange={event => setDuration(Number(event.target.value) || 1)}
                            />
                            <em>Ticks</em>
                        </label>
                    </div>

                    {tradeType === 'over-under' && (
                        <div className='smart-trader-pro__strategy-panel'>
                            <label className='smart-trader-pro__switch'>
                                <input
                                    checked={overUnderSettings.enabled}
                                    type='checkbox'
                                    onChange={event => setOverUnderEnabled(event.target.checked)}
                                />
                                <span>Over/Under 4/5 hedge strategy</span>
                            </label>
                            {overUnderSettings.enabled && (
                                <>
                                    <div className={`smart-trader-pro__run-state ${strategyArmed ? 'is-running' : 'is-stopped'}`}>
                                        <strong>{strategyArmed ? 'Bot running' : 'Bot stopped'}</strong>
                                        <span>
                                            {strategyArmed
                                                ? 'Watching live ticks. Stop blocks every new automated entry.'
                                                : 'No automated trade can run until Start/Run is pressed.'}
                                        </span>
                                    </div>
                                    <div className='smart-trader-pro__strategy-grid'>
                                        <label>
                                            <span>Repeat count</span>
                                            <input
                                                max='20'
                                                min='1'
                                                step='1'
                                                type='number'
                                                value={overUnderSettings.repeatCount}
                                                onChange={event => updateOverUnderSetting('repeatCount', event.target.value)}
                                                onBlur={() => updateOverUnderSetting('repeatCount', String(overUnderRepeatCount))}
                                            />
                                        </label>
                                        <label>
                                            <span>Martingale</span>
                                            <input
                                                disabled={overUnderSettings.balanceStaking}
                                                min='0'
                                                step='0.01'
                                                type='number'
                                                value={overUnderSettings.martingale}
                                                onChange={event => updateOverUnderSetting('martingale', event.target.value)}
                                                placeholder='Blank'
                                            />
                                        </label>
                                        <label>
                                            <span>Take profit</span>
                                            <input
                                                min='0'
                                                step='0.01'
                                                type='number'
                                                value={overUnderSettings.takeProfit}
                                                onChange={event => updateOverUnderSetting('takeProfit', event.target.value)}
                                                placeholder='Blank'
                                            />
                                        </label>
                                        <label>
                                            <span>Stop loss</span>
                                            <input
                                                min='0'
                                                step='0.01'
                                                type='number'
                                                value={overUnderSettings.stopLoss}
                                                onChange={event => updateOverUnderSetting('stopLoss', event.target.value)}
                                                placeholder='Blank'
                                            />
                                        </label>
                                    </div>
                                    <div className='smart-trader-pro__hedge-payouts'>
                                        <div>
                                            <span>UNDER 4 payout</span>
                                            <strong>
                                                {hedgeQuote.isLoading
                                                    ? '...'
                                                    : hedgeQuote.under
                                                      ? formatMoney(hedgeQuote.under.payout, currency)
                                                      : 'Waiting'}
                                            </strong>
                                            <small>
                                                Ask:{' '}
                                                {hedgeQuote.under ? formatMoney(hedgeQuote.under.askPrice, currency) : formatMoney(calculateHedgeStakes().underStake, currency)}
                                            </small>
                                        </div>
                                        <div>
                                            <span>OVER 5 payout</span>
                                            <strong>
                                                {hedgeQuote.isLoading
                                                    ? '...'
                                                    : hedgeQuote.over
                                                      ? formatMoney(hedgeQuote.over.payout, currency)
                                                      : 'Waiting'}
                                            </strong>
                                            <small>
                                                Ask:{' '}
                                                {hedgeQuote.over ? formatMoney(hedgeQuote.over.askPrice, currency) : formatMoney(calculateHedgeStakes().overStake, currency)}
                                            </small>
                                        </div>
                                    </div>
                                    <div className='smart-trader-pro__checks'>
                                        <label>
                                            <input
                                                checked={overUnderSettings.allMarkets}
                                                type='checkbox'
                                                onChange={event => updateOverUnderSetting('allMarkets', event.target.checked)}
                                            />
                                            All markets monitor
                                        </label>
                                        <label>
                                            <input
                                                checked={overUnderSettings.skipTop345}
                                                type='checkbox'
                                                onChange={event => updateOverUnderSetting('skipTop345', event.target.checked)}
                                            />
                                            Skip top-3 4/5
                                        </label>
                                        <label>
                                            <input
                                                checked={overUnderSettings.skipLeast345}
                                                type='checkbox'
                                                onChange={event => updateOverUnderSetting('skipLeast345', event.target.checked)}
                                            />
                                            Skip least-3 4/5
                                        </label>
                                        <label>
                                            <input
                                                checked={overUnderSettings.compoundWins}
                                                type='checkbox'
                                                onChange={event => updateOverUnderSetting('compoundWins', event.target.checked)}
                                            />
                                            Compound wins
                                        </label>
                                        <label>
                                            <input
                                                checked={overUnderSettings.balanceStaking}
                                                type='checkbox'
                                                onChange={event => updateOverUnderSetting('balanceStaking', event.target.checked)}
                                            />
                                            Balance % staking
                                        </label>
                                    </div>
                                    {overUnderSettings.balanceStaking && (
                                        <div className='smart-trader-pro__strategy-grid'>
                                            <label>
                                                <span>Base % balance</span>
                                                <input
                                                    min='0'
                                                    step='0.01'
                                                    type='number'
                                                    value={overUnderSettings.balanceBasePercent}
                                                    onChange={event => updateOverUnderSetting('balanceBasePercent', event.target.value)}
                                                    placeholder='Blank'
                                                />
                                            </label>
                                            <label>
                                                <span>Recovery %</span>
                                                <input
                                                    disabled={!overUnderSettings.balanceStaking}
                                                    min='0'
                                                    step='0.01'
                                                    type='number'
                                                    value={overUnderSettings.balanceRecoveryPercent}
                                                    onChange={event => updateOverUnderSetting('balanceRecoveryPercent', event.target.value)}
                                                    placeholder='Blank'
                                                />
                                            </label>
                                        </div>
                                    )}
                                    <div className='smart-trader-pro__strategy-status'>
                                        <span>{overUnderSettings.allMarkets ? 'Market monitor' : 'Last 6 digits'}</span>
                                        <strong>
                                            {overUnderSettings.allMarkets
                                                ? allMarketsSignal?.symbol || currentSymbol
                                                : lastSixDigits.length
                                                  ? lastSixDigits.join(' ')
                                                  : 'Waiting...'}
                                        </strong>
                                        <p>{hedgeQuote.error || strategyStatus}</p>
                                        {overUnderSettings.allMarkets && <p>{allMarketsStatus}</p>}
                                        <p>
                                            State: {hedgeSignalState.replace(/_/g, ' ')} | Session P/L:{' '}
                                            {formatMoney(sessionProfit, currency)}
                                        </p>
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    {tradeType === 'even-odd' && (
                        <div className='smart-trader-pro__strategy-panel is-even-odd'>
                            <label className='smart-trader-pro__switch'>
                                <input
                                    checked={evenOddSettings.enabled}
                                    type='checkbox'
                                    onChange={event => setEvenOddEnabled(event.target.checked)}
                                />
                                <span>Even/Odd parity breakout strategy</span>
                            </label>
                            {evenOddSettings.enabled && (
                                <>
                                    <div className={`smart-trader-pro__run-state ${strategyArmed ? 'is-running' : 'is-stopped'}`}>
                                        <strong>{strategyArmed ? 'Bot running' : 'Bot stopped'}</strong>
                                        <span>
                                            {strategyArmed
                                                ? 'Even/Odd automation is active. Press Stop before changing risk settings.'
                                                : 'Even/Odd settings are visible, but no automated trade can run until Start/Run is pressed.'}
                                        </span>
                                    </div>
                                    <div className='smart-trader-pro__strategy-grid'>
                                        <label>
                                            <span>X streak</span>
                                            <input
                                                max='20'
                                                min='2'
                                                step='1'
                                                type='number'
                                                value={evenOddSettings.streakCount}
                                                onChange={event => updateEvenOddSetting('streakCount', event.target.value)}
                                                onBlur={() => updateEvenOddSetting('streakCount', String(evenOddStreakCount))}
                                            />
                                        </label>
                                        <label>
                                            <span>More breakouts</span>
                                            <input
                                                disabled={!evenOddSettings.watchExtraBreakouts}
                                                max='20'
                                                min='1'
                                                step='1'
                                                type='number'
                                                value={evenOddSettings.moreBreakouts}
                                                onChange={event => updateEvenOddSetting('moreBreakouts', event.target.value)}
                                                onBlur={() => updateEvenOddSetting('moreBreakouts', String(clampInteger(evenOddSettings.moreBreakouts, 1, 20, 1)))}
                                            />
                                        </label>
                                        <label>
                                            <span>Martingale</span>
                                            <input
                                                min='0'
                                                step='0.01'
                                                type='number'
                                                value={evenOddSettings.martingale}
                                                onChange={event => updateEvenOddSetting('martingale', event.target.value)}
                                                placeholder='Blank'
                                            />
                                        </label>
                                        <label>
                                            <span>Loss % balance</span>
                                            <input
                                                min='0'
                                                step='0.01'
                                                type='number'
                                                value={evenOddSettings.lossBalancePercent}
                                                onChange={event => updateEvenOddSetting('lossBalancePercent', event.target.value)}
                                                placeholder='Blank'
                                            />
                                        </label>
                                        <label>
                                            <span>Take profit</span>
                                            <input
                                                min='0'
                                                step='0.01'
                                                type='number'
                                                value={evenOddSettings.takeProfit}
                                                onChange={event => updateEvenOddSetting('takeProfit', event.target.value)}
                                                placeholder='Blank'
                                            />
                                        </label>
                                        <label>
                                            <span>Stop loss</span>
                                            <input
                                                min='0'
                                                step='0.01'
                                                type='number'
                                                value={evenOddSettings.stopLoss}
                                                onChange={event => updateEvenOddSetting('stopLoss', event.target.value)}
                                                placeholder='Blank'
                                            />
                                        </label>
                                    </div>
                                    <div className='smart-trader-pro__checks'>
                                        <label>
                                            <input
                                                checked={evenOddSettings.watchExtraBreakouts}
                                                type='checkbox'
                                                onChange={event => updateEvenOddSetting('watchExtraBreakouts', event.target.checked)}
                                            />
                                            Watch extra breakouts
                                        </label>
                                        <label>
                                            <input
                                                checked={evenOddSettings.bestMarket}
                                                type='checkbox'
                                                onChange={event => updateEvenOddSetting('bestMarket', event.target.checked)}
                                            />
                                            Best market auto switch
                                        </label>
                                        <label>
                                            <input
                                                checked={evenOddSettings.sameDirection}
                                                type='checkbox'
                                                onChange={event => updateEvenOddSetting('sameDirection', event.target.checked)}
                                            />
                                            Same direction
                                        </label>
                                    </div>
                                    <div className='smart-trader-pro__strategy-status'>
                                        <span>E/O live display</span>
                                        <strong>
                                            Top four: {getRankedDigits(digitStats.counts, 'highest').slice(0, 4).join(' ')} |{' '}
                                            {topFourParity || 'mixed'}
                                        </strong>
                                        <p>{strategyStatus}</p>
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    <div className='smart-trader-pro__prediction'>
                        <Text size='xxs' color='less-prominent'>
                            {isStrategyEnabled ? 'Strategy status' : 'Prediction'}
                        </Text>
                        {isStrategyEnabled ? (
                            <p>
                                {strategyArmed
                                    ? strategyStatus
                                    : 'Bot stopped. Settings are visible, but no automated trade can run until Start/Run is pressed.'}
                            </p>
                        ) : (
                            <p>
                                Last digit of the price will <strong>{getPredictionText(contractMode)}</strong>
                                {needsBarrier(contractMode) && <span>{selectedDigit}</span>}
                            </p>
                        )}
                        {!isStrategyEnabled && (proposal || isProposalLoading) && (
                            <div>
                                <span>Payout</span>
                                <strong>{isProposalLoading ? '...' : `${proposal?.payout.toFixed(2)} ${currency}`}</strong>
                            </div>
                        )}
                    </div>

                    <button
                        className='smart-trader-pro__buy'
                        disabled={!isAuthenticated || isBuying || (isStrategyEnabled && strategyArmed) || (!isStrategyEnabled && !proposal)}
                        type='button'
                        onClick={handlePrimaryAction}
                    >
                        {isBuying
                            ? isStrategyEnabled
                                ? 'Running...'
                                : 'Purchasing...'
                            : isStrategyEnabled
                              ? strategyArmed
                                  ? 'Bot Running...'
                                  : 'Start/Run Bot'
                              : proposal
                              ? `Buy @ ${proposal.askPrice.toFixed(2)} ${currency}`
                              : 'Buy Contract'}
                    </button>
                    {isStrategyEnabled && strategyArmed && (
                        <button className='smart-trader-pro__stop' type='button' onClick={stopStrategy}>
                            Stop
                        </button>
                    )}

                </div>
            </section>

            {(buyResult || buyError || logs.length > 0) && (
                <section className='smart-trader-pro__activity'>
                    {buyResult && (
                        <div className='smart-trader-pro__result is-success'>
                            <strong>Contract Purchased</strong>
                            <span>
                                Buy price: {buyResult.buyPrice.toFixed(2)} {currency} | Payout:{' '}
                                {buyResult.payout.toFixed(2)} {currency} | Balance:{' '}
                                {buyResult.balanceAfter.toFixed(2)} {currency}
                            </span>
                        </div>
                    )}
                    {buyError && (
                        <div className='smart-trader-pro__result is-danger'>
                            <strong>Purchase Failed</strong>
                            <span>{buyError}</span>
                        </div>
                    )}
                    <div className='smart-trader-pro__logs'>
                        {logs.map(log => (
                            <p key={log.id} className={`is-${log.tone}`}>
                                <span>{log.time}</span>
                                {log.message}
                            </p>
                        ))}
                    </div>
                </section>
            )}
        </main>
    );
});

export default SmartTraderPro;
