import { createContext, useContext } from 'react';
import useDigitStream from '@/hooks/useDigitStream';

export type TDigitAnalysisContext = {
    symbol?: string;
    digits: number[];
    quotes: number[];
    latestDigit: number | null;
    isLoading: boolean;
    error: string | null;
    decimalPlaces: number | null;
};

const DigitAnalysisContext = createContext<TDigitAnalysisContext | null>(null);

export const DigitAnalysisProvider: React.FC<
    React.PropsWithChildren<{
        /** Pins the stream to an explicit market instead of chart_store.symbol
         *  (Bubble Lab's Histograms section streams ITS OWN selected market —
         *  never the Trading Lab page's market). Undefined keeps the
         *  established chart-store-driven behavior unchanged. */
        symbol?: string;
    }>
> = ({ children, symbol }) => {
    const stream = useDigitStream(true, symbol);

    return <DigitAnalysisContext.Provider value={stream}>{children}</DigitAnalysisContext.Provider>;
};

export const useDigitAnalysisContext = () => {
    const context = useContext(DigitAnalysisContext);
    if (!context) {
        throw new Error('useDigitAnalysisContext must be used within a DigitAnalysisProvider');
    }
    return context;
};

export const clampNumber = (value: number, min: number, max: number) => {
    if (Number.isNaN(value)) return min;
    if (value < min) return min;
    if (value > max) return max;
    return value;
};
