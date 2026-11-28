// Type surface for @deriv-com/smartcharts-champion — the standalone
// Accumulators app's own SmartCharts (the package ships no .d.ts).
// Declares exactly the exports and props the Trading Lab's accumulator
// chart uses, mirroring the app's own usage (its SmartChartWrapper).
declare module '@deriv-com/smartcharts-champion' {
    import { ComponentType, ReactNode } from 'react';

    /** One barrier rendered on the chart — the standalone app's
     * ChartBarrier interface, field for field. */
    export interface ChartBarrier {
        shade?: string;
        color?: string;
        shadeColor?: string;
        foregroundColor?: string;
        high?: number | string;
        low?: number | string;
        relative?: boolean;
        draggable?: boolean;
        hideBarrierLine?: boolean;
        hideOffscreenBarrier?: boolean;
        hideOffscreenLine?: boolean;
        hidePriceLabel?: boolean;
    }

    /** One contract marker (entry/exit spots) — passed through
     * untouched; the lab renders none on the accumulator chart. */
    export interface SmartChartContractMarker {
        [key: string]: unknown;
    }

    export interface SmartChartProps {
        id?: string;
        /** chartData payload — active_symbols + trading_times the chart
         * requires at mount (the standalone app's SmartChartChartData). */
        chartData?: {
            tradingTimes: Record<string, { isOpen: boolean; openTime: string; closeTime: string }>;
            activeSymbols: unknown[];
        };
        getQuotes?: (params: {
            symbol: string;
            granularity?: number;
            count?: number;
            start?: number;
            end?: number;
        }) => Promise<unknown>;
        subscribeQuotes?: (
            params: { symbol: string; granularity?: number; style?: string },
            callback: (quote: Record<string, unknown>) => void,
        ) => () => void;
        unsubscribeQuotes?: (
            request?: { symbol?: string; granularity?: number },
            callback?: (quote: Record<string, unknown>) => void,
        ) => void;
        barriers?: ChartBarrier[];
        contracts_array?: SmartChartContractMarker[];
        chartControlsWidgets?: any;
        chartStatusListener?: (status: boolean) => void;
        stateChangeListener?: (state: string, option?: any) => void;
        onSettingsChange?: (settings: Record<string, unknown>) => void;
        toolbarWidget?: () => ReactNode;
        topWidgets?: () => ReactNode;
        chartType?: string;
        granularity?: number;
        symbol?: string;
        isConnectionOpened?: boolean;
        isLive?: boolean;
        isMobile?: boolean;
        clearChart?: boolean;
        enabledChartFooter?: boolean;
        enabledNavigationWidget?: boolean;
        isVerticalScrollEnabled?: boolean;
        drawingToolFloatingMenuPosition?: { x: number; y: number };
        maxTick?: number;
        settings?: {
            language?: string;
            isHighestLowestMarkerEnabled?: boolean;
            theme?: string;
            [key: string]: unknown;
        };
    }

    export const SmartChart: ComponentType<SmartChartProps>;
    export const ChartTitle: ComponentType<{ onChange?: (symbol: string) => void }>;
    export const ChartMode: ComponentType<{
        onChartType?: (chartType: string) => void;
        onGranularity?: (granularity: number) => void;
    }>;
    export const DrawTools: ComponentType<any>;
    export const Share: ComponentType<any>;
    export const StudyLegend: ComponentType<any>;
    export const ToolbarWidget: ComponentType<{ children?: ReactNode }>;
    export const Views: ComponentType<{
        onChartType?: (chartType: string) => void;
        onGranularity?: (granularity: number) => void;
    }>;
    export const setSmartChartsPublicPath: (path: string) => void;
}
