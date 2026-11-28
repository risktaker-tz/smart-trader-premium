import { DBOT_TABS } from '@/constants/bot-contents';
import { PRIMARY_NAVIGATION_TABS, RENDERED_TAB_ORDER } from '../navigation-tabs';

describe('primary navigation tabs', () => {
    it('keeps the requested direct-navigation order without More or duplicate destinations', () => {
        expect(PRIMARY_NAVIGATION_TABS).toEqual([
            DBOT_TABS.HOME,
            DBOT_TABS.DASHBOARD,
            DBOT_TABS.BOT_BUILDER,
            DBOT_TABS.SMART_TRADER_PRO,
            DBOT_TABS.CHART,
            DBOT_TABS.ANALYSIS_TOOL,
            DBOT_TABS.DIGIT_TRADING_LAB,
            DBOT_TABS.TRADING_VIEW,
            DBOT_TABS.COPY_TRADING,
            DBOT_TABS.FREE_BOTS,
            DBOT_TABS.AUTO_PATTERN_DETECTOR,
            DBOT_TABS.ANALYSIS,
        ]);
        expect(PRIMARY_NAVIGATION_TABS).not.toContain(DBOT_TABS.MORE);
        expect(new Set(PRIMARY_NAVIGATION_TABS).size).toBe(PRIMARY_NAVIGATION_TABS.length);
    });

    it('retains auxiliary destinations without exposing them in the primary navigation', () => {
        expect(PRIMARY_NAVIGATION_TABS).not.toContain(DBOT_TABS.COMPETITIONS);
        expect(PRIMARY_NAVIGATION_TABS).not.toContain(DBOT_TABS.PAYMENTS);
        expect(RENDERED_TAB_ORDER).toEqual([...PRIMARY_NAVIGATION_TABS, DBOT_TABS.COMPETITIONS, DBOT_TABS.PAYMENTS]);
    });
});
