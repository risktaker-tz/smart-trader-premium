import analysis_api from '@/external/bot-skeleton/services/api/analysis-api';
import { historyToTicks } from '@/external/bot-skeleton/utils/binary-utils';
import { StrategyType } from '../components/strategy-dropdown';

export type AnalysisResult = {
    strategy: string;
    market: string;
    prediction: string;
    entryPoint: string;
};

const EVEN_DIGITS = [0, 2, 4, 6, 8];
const ODD_DIGITS = [1, 3, 5, 7, 9];

const OVER_THRESHOLDS: Record<number, number> = {
    0: 91,
    1: 81,
    2: 71,
    3: 61,
    4: 51,
    5: 41,
    6: 31,
    7: 21,
    8: 11,
};

const UNDER_THRESHOLDS: Record<number, number> = {
    9: 91,
    8: 81,
    7: 71,
    6: 61,
    5: 51,
    4: 41,
    3: 31,
    2: 21,
    1: 11,
};

const getLastDigit = (quote: number, decimalPlaces: number): number => {
    const formatted = quote.toFixed(decimalPlaces);
    return Number(formatted.slice(-1));
};

const getMarketDisplayName = (symbol: string): string => {
    // Extract market name from symbol (e.g., "R_25" -> "R_25", "Volatility 25 Index" -> "R_25")
    if (symbol.startsWith('R_')) {
        return symbol;
    }
    // Try to extract from common patterns
    const match = symbol.match(/Volatility\s+(\d+)\s+Index/i);
    if (match) {
        return `R_${match[1]}`;
    }
    return symbol;
};

export const analyzeRiseFall = async (
    symbol: string,
    _decimalPlaces: number
): Promise<{ prediction: 'RISE' | 'FALL'; entryPoint: string }> => {
    await analysis_api.init();
    if (!analysis_api.api) {
        throw new Error('Analysis API unavailable');
    }

    const response = await analysis_api.api.send({
        ticks_history: symbol,
        end: 'latest',
        style: 'ticks',
        count: 1000,
        adjust_start_time: 1,
    });

    const history = (response as any)?.history;
    if (!history || !history.prices || history.prices.length < 2) {
        throw new Error('Insufficient historical data');
    }

    const ticks = historyToTicks(history);
    const quotes = ticks.map(tick => Number(tick.quote));

    let riseCount = 0;
    let fallCount = 0;

    for (let i = 1; i < quotes.length; i++) {
        const diff = quotes[i] - quotes[i - 1];
        if (diff > 0) riseCount++;
        else if (diff < 0) fallCount++;
    }

    const totalMoves = riseCount + fallCount;
    const risePercentage = totalMoves > 0 ? (riseCount / totalMoves) * 100 : 0;
    const fallPercentage = totalMoves > 0 ? (fallCount / totalMoves) * 100 : 0;

    if (risePercentage > fallPercentage) {
        return {
            prediction: 'RISE',
            entryPoint: 'Enter when last 3 ticks are Falling',
        };
    } else {
        return {
            prediction: 'FALL',
            entryPoint: 'Enter when last 3 ticks are rising',
        };
    }
};

export const analyzeOverUnder = async (
    symbol: string,
    decimalPlaces: number
): Promise<{ prediction: string; entryPoint: string }> => {
    await analysis_api.init();
    if (!analysis_api.api) {
        throw new Error('Analysis API unavailable');
    }

    const response = await analysis_api.api.send({
        ticks_history: symbol,
        end: 'latest',
        style: 'ticks',
        count: 1000,
        adjust_start_time: 1,
    });

    const history = (response as any)?.history;
    if (!history || !history.prices || history.prices.length === 0) {
        throw new Error('Insufficient historical data');
    }

    const ticks = historyToTicks(history);
    const digits = ticks.map(tick => getLastDigit(Number(tick.quote), decimalPlaces));

    // Calculate over percentages
    const overPercentages: Record<number, number> = {};
    for (let barrier = 0; barrier <= 8; barrier++) {
        const overCount = digits.filter(d => d > barrier).length;
        overPercentages[barrier] = (overCount / digits.length) * 100;
    }

    // Calculate under percentages
    const underPercentages: Record<number, number> = {};
    for (let barrier = 9; barrier >= 1; barrier--) {
        const underCount = digits.filter(d => d < barrier).length;
        underPercentages[barrier] = (underCount / digits.length) * 100;
    }

    // Find over options that exceed thresholds
    const overOptions: Array<{ barrier: number; percentage: number }> = [];
    for (let barrier = 0; barrier <= 8; barrier++) {
        const threshold = OVER_THRESHOLDS[barrier];
        const percentage = overPercentages[barrier];
        if (percentage >= threshold) {
            overOptions.push({ barrier, percentage });
        }
    }

    // Find under options that exceed thresholds
    const underOptions: Array<{ barrier: number; percentage: number }> = [];
    for (let barrier = 9; barrier >= 1; barrier--) {
        const threshold = UNDER_THRESHOLDS[barrier];
        const percentage = underPercentages[barrier];
        if (percentage >= threshold) {
            underOptions.push({ barrier, percentage });
        }
    }

    // Randomly pick over or under side
    const pickOver = Math.random() < 0.5;

    if (pickOver && overOptions.length > 0) {
        // Pick the highest percentage from over options
        const best = overOptions.reduce((prev, current) =>
            current.percentage > prev.percentage ? current : prev
        );
        return {
            prediction: `OVER ${best.barrier}`,
            entryPoint: `Enter when the last digit is ${best.barrier}`,
        };
    } else if (!pickOver && underOptions.length > 0) {
        // Pick the highest percentage from under options
        const best = underOptions.reduce((prev, current) =>
            current.percentage > prev.percentage ? current : prev
        );
        return {
            prediction: `UNDER ${best.barrier}`,
            entryPoint: `Enter when the last digit is ${best.barrier}`,
        };
    } else if (overOptions.length > 0) {
        // Fallback to over if under has no options
        const best = overOptions.reduce((prev, current) =>
            current.percentage > prev.percentage ? current : prev
        );
        return {
            prediction: `OVER ${best.barrier}`,
            entryPoint: `Enter when the last digit is ${best.barrier}`,
        };
    } else if (underOptions.length > 0) {
        // Fallback to under if over has no options
        const best = underOptions.reduce((prev, current) =>
            current.percentage > prev.percentage ? current : prev
        );
        return {
            prediction: `UNDER ${best.barrier}`,
            entryPoint: `Enter when the last digit is ${best.barrier}`,
        };
    } else {
        // Default fallback
        return {
            prediction: 'OVER 0',
            entryPoint: 'Enter when the last digit is 0',
        };
    }
};

export const analyzeEvenOdd = async (
    symbol: string,
    decimalPlaces: number
): Promise<{ prediction: 'EVEN' | 'ODD'; entryPoint: string }> => {
    await analysis_api.init();
    if (!analysis_api.api) {
        throw new Error('Analysis API unavailable');
    }

    const response = await analysis_api.api.send({
        ticks_history: symbol,
        end: 'latest',
        style: 'ticks',
        count: 1000,
        adjust_start_time: 1,
    });

    const history = (response as any)?.history;
    if (!history || !history.prices || history.prices.length === 0) {
        throw new Error('Insufficient historical data');
    }

    const ticks = historyToTicks(history);
    const digits = ticks.map(tick => getLastDigit(Number(tick.quote), decimalPlaces));

    let evenCount = 0;
    let oddCount = 0;

    digits.forEach(digit => {
        if (EVEN_DIGITS.includes(digit)) {
            evenCount++;
        } else if (ODD_DIGITS.includes(digit)) {
            oddCount++;
        }
    });

    const total = digits.length;
    const evenPercentage = (evenCount / total) * 100;
    const oddPercentage = (oddCount / total) * 100;

    if (evenPercentage > oddPercentage) {
        return {
            prediction: 'EVEN',
            entryPoint: 'Enter when last 3 digits are odd',
        };
    } else {
        return {
            prediction: 'ODD',
            entryPoint: 'Enter when last 3 digits are even',
        };
    }
};

export const analyzeMatchesDiffers = async (
    symbol: string,
    decimalPlaces: number
): Promise<{ prediction: string; entryPoint: string }> => {
    await analysis_api.init();
    if (!analysis_api.api) {
        throw new Error('Analysis API unavailable');
    }

    const response = await analysis_api.api.send({
        ticks_history: symbol,
        end: 'latest',
        style: 'ticks',
        count: 1000,
        adjust_start_time: 1,
    });

    const history = (response as any)?.history;
    if (!history || !history.prices || history.prices.length === 0) {
        throw new Error('Insufficient historical data');
    }

    const ticks = historyToTicks(history);
    const digits = ticks.map(tick => getLastDigit(Number(tick.quote), decimalPlaces));

    // Count frequency of each digit
    const digitCounts: Record<number, number> = {};
    digits.forEach(digit => {
        digitCounts[digit] = (digitCounts[digit] || 0) + 1;
    });

    // Convert to array and sort by frequency
    const digitFrequencies = Object.entries(digitCounts)
        .map(([digit, count]) => ({ digit: Number(digit), count }))
        .sort((a, b) => b.count - a.count);

    if (digitFrequencies.length < 2) {
        throw new Error('Insufficient digit variety for analysis');
    }

    // 2nd least appearing (differs digit)
    const secondLeast = digitFrequencies[digitFrequencies.length - 2];
    // 2nd most appearing (entry condition)
    const secondMost = digitFrequencies[1];

    return {
        prediction: `DIFFERS ${secondLeast.digit}`,
        entryPoint: `Enter when the last digit is ${secondMost.digit}`,
    };
};

export const runAnalysis = async (
    strategy: StrategyType,
    symbol: string,
    decimalPlaces: number
): Promise<AnalysisResult> => {
    const marketDisplay = getMarketDisplayName(symbol);
    let prediction: string;
    let entryPoint: string;

    switch (strategy) {
        case 'rise_fall':
            const rfResult = await analyzeRiseFall(symbol, decimalPlaces);
            prediction = rfResult.prediction;
            entryPoint = rfResult.entryPoint;
            break;
        case 'over_under':
            const ouResult = await analyzeOverUnder(symbol, decimalPlaces);
            prediction = ouResult.prediction;
            entryPoint = ouResult.entryPoint;
            break;
        case 'even_odd':
            const eoResult = await analyzeEvenOdd(symbol, decimalPlaces);
            prediction = eoResult.prediction;
            entryPoint = eoResult.entryPoint;
            break;
        case 'matches_differs':
            const mdResult = await analyzeMatchesDiffers(symbol, decimalPlaces);
            prediction = mdResult.prediction;
            entryPoint = mdResult.entryPoint;
            break;
        default:
            throw new Error(`Unknown strategy: ${strategy}`);
    }

    const strategyDisplay = {
        rise_fall: 'Rise & Fall',
        over_under: 'Over & Under',
        even_odd: 'Even & Odd',
        matches_differs: 'Matches & Differs',
    }[strategy];

    return {
        strategy: strategyDisplay,
        market: marketDisplay,
        prediction,
        entryPoint,
    };
};
