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
    PREMIUM_CONTACTS: 5,
    PREMIUM_SETTINGS: 6,
    BOTS_MANAGEMENT: 7,
    TRADING_LAB: 7,
    STATICS: 9,
    SETTINGS: 10,
    STRATEGIES: 11,
});

export const ADMIN_TAB_IDS = [
    'id-admin-premium-overview',
    'id-admin-premium-clients',
    'id-admin-premium-billing',
    'id-admin-premium-trading',
    'id-admin-premium-audit',
    'id-admin-premium-contacts',
    'id-admin-premium-settings',
    'id-admin-bots-management',
    'id-admin-trading-lab',
    'id-admin-statics',
    'id-admin-settings',
    'id-admin-strategies',
];

export const ADMIN_TAB_NAMES = [
    'premium_overview',
    'premium_clients',
    'premium_billing',
    'premium_trading',
    'premium_audit',
    'premium_contacts',
    'premium_settings',
    'bots_management',
    'trading_lab',
    'statics',
    'settings',
    'strategies',
] as const;
