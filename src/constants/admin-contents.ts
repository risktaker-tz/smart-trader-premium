type TAdminTabIndex = {
    [key: string]: number;
};

export const ADMIN_TABS: TAdminTabIndex = Object.freeze({
    BOTS_MANAGEMENT: 0,
    TRADING_LAB: 1,
    STATICS: 2,
    SETTINGS: 3,
    COMPETITIONS: 4,
    STRATEGIES: 5,
    MOBILE_PAYMENTS: 6,
});

export const ADMIN_TAB_IDS = [
    'id-admin-bots-management',
    'id-admin-trading-lab',
    'id-admin-statics',
    'id-admin-settings',
    'id-admin-competitions',
    'id-admin-strategies',
    'id-admin-mobile-payments',
];

export const ADMIN_TAB_NAMES = [
    'bots_management',
    'trading_lab',
    'statics',
    'settings',
    'competitions',
    'strategies',
    'mobile-payments',
] as const;
