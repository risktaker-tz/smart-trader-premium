type TTabsTitle = {
    [key: string]: string | number;
};

type TDashboardTabIndex = {
    [key: string]: number;
};

export const tabs_title: TTabsTitle = Object.freeze({
    WORKSPACE: 'Workspace',
    CHART: 'Chart',
});

export const DBOT_TABS: TDashboardTabIndex = Object.freeze({
    HOME: 0,
    DASHBOARD: 1,
    BOT_BUILDER: 2,
    SMART_TRADER_PRO: 3,
    CHART: 4,
    ANALYSIS_TOOL: 5,
    MORE: 6,
    TRADING_VIEW: 7,
    ANALYSIS: 8,
    FREE_BOTS: 9,
    COPY_TRADING: 10,
    COMPETITIONS: 11,
    PAYMENTS: 12,
    DIGIT_TRADING_LAB: 13,
    AUTO_PATTERN_DETECTOR: 14,
    TRADING_JOURNAL: 15,
    ACTIVE_TRADES: 16,
    LIVE_SIGNALS: 17,
    RANGE_TRADER: 18,
    SIGNAL_LAB: 19,
});

export const MAX_STRATEGIES = 10;

export const TAB_IDS = [
    'id-smart-home',
    'id-dbot-dashboard',
    'id-bot-builder',
    'id-smart-trader-pro',
    'id-charts',
    'id-analysis-tool',
    'id-more-dropdown',
    'id-trading-view',
    'id-analysis',
    'id-free-bots',
    'id-copy-trading',
    'id-competitions',
    'id-payments',
    'id-digit-trading-lab',
    'id-auto-pattern-detector',
    'id-trading-journal',
    'id-active-trades',
    'id-live-signals',
    'id-premium-range-trader',
    'id-premium-signal-lab',
];

export const DEBOUNCE_INTERVAL_TIME = 500;
