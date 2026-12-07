type TAdminTabIndex = {
    [key: string]: number;
};

// Smart Traders Premium admin IA. Excluded modules (Competitions, Mobile
// Payments/Deripay) are removed entirely — no tab, no route, no component.
// Premium console tabs come first (blueprint §9.1 order, condensed).
export const ADMIN_TABS: TAdminTabIndex = Object.freeze({
    PREMIUM_OVERVIEW: 0,
    PREMIUM_CLIENTS: 1,
    PREMIUM_BILLING: 2,
    PREMIUM_TRADING: 3,
    PREMIUM_AUDIT: 4,
    PREMIUM_SETTINGS: 5,
    BOTS_MANAGEMENT: 6,
    TRADING_LAB: 7,
    STATICS: 8,
    SETTINGS: 9,
    STRATEGIES: 10,
    // New in the landing follow-up: appended with a fresh id so existing
    // tab indices (and every spec that pins them) stay untouched. Sidebar
    // position is decided by the AdminLayout tabs array, not this id.
    PREMIUM_CONTACTS: 11,
    // Landing/cutover follow-up: Live Signals console.
    PREMIUM_SIGNALS: 12,
    PREMIUM_POSTS: 13,
    SIGNAL_LAB: 14,
    PREMIUM_LEARNING_MATERIALS: 15,
    PREMIUM_MEMBER_REQUESTS: 16,
});

export const ADMIN_TAB_IDS = [
    'id-admin-premium-overview',
    'id-admin-premium-clients',
    'id-admin-premium-billing',
    'id-admin-premium-trading',
    'id-admin-premium-audit',
    'id-admin-premium-settings',
    'id-admin-bots-management',
    'id-admin-trading-lab',
    'id-admin-statics',
    'id-admin-settings',
    'id-admin-strategies',
    'id-admin-premium-contacts',
    'id-admin-premium-signals',
    'id-admin-premium-posts',
    'id-admin-signal-lab',
    'id-admin-premium-learning-materials',
    'id-admin-premium-member-requests',
];

export const ADMIN_TAB_NAMES = [
    'premium_overview',
    'premium_clients',
    'premium_billing',
    'premium_trading',
    'premium_audit',
    'premium_settings',
    'bots_management',
    'trading_lab',
    'statics',
    'settings',
    'strategies',
    'premium_contacts',
    'premium_signals',
    'premium_posts',
    'signal_lab',
    'premium_learning_materials',
    'premium_member_requests',
] as const;

