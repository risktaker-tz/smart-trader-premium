import { DBOT_TABS } from '@/constants/bot-contents';

// Smart Traders Premium — owner-approved navigation whitelist (blueprint §3.1).
// Excluded modules are not rendered, not routed, and fail closed to Home via
// the EXCLUDED_DBOT_TABS guard in main.tsx.
export const PREMIUM_ALLOWED_TABS = [
    DBOT_TABS.HOME,
    DBOT_TABS.DASHBOARD,
    DBOT_TABS.BOT_BUILDER,
    DBOT_TABS.CHART,
    DBOT_TABS.DIGIT_TRADING_LAB,
    DBOT_TABS.RANGE_TRADER,
    DBOT_TABS.TRADING_VIEW,
    DBOT_TABS.TRADING_JOURNAL,
    DBOT_TABS.ACTIVE_TRADES,
    DBOT_TABS.LIVE_SIGNALS,
] as const;

export const RENDERED_TAB_ORDER = [...PREMIUM_ALLOWED_TABS];
