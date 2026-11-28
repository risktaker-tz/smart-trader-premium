export const getActiveTabUrl = () => {
    const current_tab_number = localStorage.getItem('active_tab');
    const TAB_NAMES = [
        'home',
        'dashboard',
        'bot_builder',
        'smart_trader_pro',
        'chart',
        'analysis_tool',
        'more',
        'trading_view',
        'analysis',
        'free_bots',
        'copy_trading',
        'competitions',
        'payments',
        'digit_trading_lab',
        'auto_pattern_detector',
    ] as const;
    const getTabName = (index: number) => TAB_NAMES[index] || 'home';
    const current_tab_name = getTabName(Number(current_tab_number));

    const current_url = window.location.href.split('#')[0];
    const active_tab_url = `${current_url}#${current_tab_name}`;
    return active_tab_url;
};
