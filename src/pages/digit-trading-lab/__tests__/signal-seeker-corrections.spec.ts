// ═══════════════════════════════════════════════════════════════════════
// Signal Seeker correction + enhancement — layout & presentation contracts
// (correction spec §1/§3; enhancement spec §1 six-card order + migration).
// ═══════════════════════════════════════════════════════════════════════

import { CARD_REGISTRY, sanitizeCardOrder, TRADING_PANEL_SLOT_IDS } from '../card-reorder';
import { buildSignalSeekerQueue } from '../signal-seeker-monitor';

describe('Signal Seeker six-card layout (enhancement spec §1)', () => {
    it('UI-01/02: orders the movable cards Trade Settings → Start/Stop Control → Market and Contract Configuration → Market Category → Prediction Barrier Settings', () => {
        // Card 1 ("Trading Lab") is the pinned ConfigSection — rendered
        // above every movable card by the lab, outside this registry.
        expect(CARD_REGISTRY.signal_seeker.defaults).toEqual([
            'trade_settings',
            'start_stop',
            'signal_config',
            'auto_market_monitor',
            'prediction_barrier_settings',
        ]);
    });

    it('UI-02: carries exactly the five movable cards with the mandated titles — the new card LAST', () => {
        expect(CARD_REGISTRY.signal_seeker.titles).toEqual({
            trade_settings: 'Trade Settings',
            start_stop: 'Start/Stop Control',
            signal_config: 'Market and Contract Configuration',
            auto_market_monitor: 'Market Category',
            prediction_barrier_settings: 'Prediction Barrier Settings',
        });
        expect(Object.keys(CARD_REGISTRY.signal_seeker.titles)).toHaveLength(5);
        // The new card is the LAST default entry — never between Market
        // and Contract Configuration and Market Category.
        expect(CARD_REGISTRY.signal_seeker.defaults.at(-1)).toBe('prediction_barrier_settings');
        expect(CARD_REGISTRY.signal_seeker.defaults.indexOf('prediction_barrier_settings')).toBeGreaterThan(
            CARD_REGISTRY.signal_seeker.defaults.indexOf('auto_market_monitor')
        );
    });

    it('UI-06: a legacy four-card saved order migrates by appending the new card exactly once', () => {
        const legacy = ['start_stop', 'trade_settings', 'auto_market_monitor', 'signal_config'];
        const migrated = sanitizeCardOrder(legacy, CARD_REGISTRY.signal_seeker.defaults);
        // Existing custom positions preserved verbatim...
        expect(migrated.slice(0, legacy.length)).toEqual(legacy);
        // ...and the new card appended exactly once at the end.
        expect(migrated.filter(id => id === 'prediction_barrier_settings')).toHaveLength(1);
        expect(migrated.at(-1)).toBe('prediction_barrier_settings');
    });

    it('UI-06: a saved order that already contains the new card is not duplicated', () => {
        const saved = [
            'prediction_barrier_settings',
            'trade_settings',
            'start_stop',
            'signal_config',
            'auto_market_monitor',
        ];
        expect(sanitizeCardOrder(saved, CARD_REGISTRY.signal_seeker.defaults)).toEqual(saved);
    });

    it('maps the TradingPanel slots onto the registry ids used by the order', () => {
        expect(TRADING_PANEL_SLOT_IDS.start_control).toBe('start_stop');
        expect(TRADING_PANEL_SLOT_IDS.trade_settings).toBe('trade_settings');
    });

    it('leaves every other tool card registry untouched', () => {
        expect(CARD_REGISTRY.over_under_automation.defaults).toEqual([
            'main',
            'digit_distribution',
            'histogram',
            'automation',
            'start_stop',
            'trade_settings',
            'auto_market_monitor',
        ]);
        expect(CARD_REGISTRY.over_under_automation.titles.auto_market_monitor).toBe('Auto Market Monitor');
    });
});

describe('rotation queue (Card 4 rotation display source)', () => {
    it('ranks the active market first and preserves the cycle order', () => {
        const queue = buildSignalSeekerQueue(
            ['A', 'B', 'C'],
            1,
            symbol => `Market ${symbol}`,
            symbol => (symbol === 'B' ? 'active_subscribed' : 'queued')
        );
        expect(queue.map(entry => entry.symbol)).toEqual(['B', 'C', 'A']);
        expect(queue[0]).toMatchObject({ symbol: 'B', displayName: 'Market B', status: 'active_subscribed' });
        expect(queue[1].status).toBe('queued');
    });

    it('handles a single-market rotation', () => {
        const queue = buildSignalSeekerQueue(
            ['R_10'],
            0,
            symbol => symbol,
            () => 'active_trading'
        );
        expect(queue).toEqual([{ symbol: 'R_10', displayName: 'R_10', status: 'active_trading' }]);
    });
});
