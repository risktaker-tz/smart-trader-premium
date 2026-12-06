import { DBOT_TABS } from '@/constants/bot-contents';
import { EXCLUDED_TRADING_LAB_TOOLS, TRADING_LAB_CONTRACT_TYPE_OPTIONS } from '@/pages/digit-trading-lab/matches-tool-engine';
import { PREMIUM_ALLOWED_TABS, RENDERED_TAB_ORDER } from '../navigation-tabs';

// Smart Traders Premium — navigation whitelist contract (blueprint §3.1).
describe('premium navigation tabs', () => {
    it('exposes exactly the owner-approved tabs, in approved order', () => {
        expect(PREMIUM_ALLOWED_TABS).toEqual([
            DBOT_TABS.HOME,
            DBOT_TABS.DASHBOARD,
            DBOT_TABS.BOT_BUILDER,
            DBOT_TABS.CHART,
            DBOT_TABS.DIGIT_TRADING_LAB,
            DBOT_TABS.SIGNAL_LAB,
            DBOT_TABS.TRADING_VIEW,
        ]);
        expect(RENDERED_TAB_ORDER).toEqual([...PREMIUM_ALLOWED_TABS]);
        expect(new Set(PREMIUM_ALLOWED_TABS).size).toBe(PREMIUM_ALLOWED_TABS.length);
    });

    it('never exposes excluded modules in navigation', () => {
        const excluded = [
            DBOT_TABS.SMART_TRADER_PRO,
            DBOT_TABS.ANALYSIS_TOOL,
            DBOT_TABS.COPY_TRADING,
            DBOT_TABS.FREE_BOTS,
            DBOT_TABS.AUTO_PATTERN_DETECTOR,
            DBOT_TABS.ANALYSIS,
            DBOT_TABS.COMPETITIONS,
            DBOT_TABS.PAYMENTS,
            DBOT_TABS.MORE,
            DBOT_TABS.RANGE_TRADER,
            DBOT_TABS.TRADING_JOURNAL,
            DBOT_TABS.ACTIVE_TRADES,
            DBOT_TABS.LIVE_SIGNALS,
        ];
        for (const tab of excluded) {
            expect(RENDERED_TAB_ORDER).not.toContain(tab);
        }
    });

    it('exposes the Trading Lab registry with the fifteen approved tools', () => {
        const values = TRADING_LAB_CONTRACT_TYPE_OPTIONS.map((option: { value: string }) => option.value);
        expect(values).toEqual([
            'over_under',
            'even_odd',
            'rise_fall',
            'rise_fall_boom_crash',
            'only_ups_downs',
            'high_low_tick',
            'in_out_contracts',
            'between_contracts',
            'touch_no_touch',
            'reset_call_put',
            'multipliers',
            'turbo_options',
            'asian_options',
            'vanilla_options',
            'digit_trading_automation_v2',
        ]);
        expect(EXCLUDED_TRADING_LAB_TOOLS).toHaveLength(11);
        for (const excluded of EXCLUDED_TRADING_LAB_TOOLS) {
            expect(values).not.toContain(excluded);
        }
    });
});

