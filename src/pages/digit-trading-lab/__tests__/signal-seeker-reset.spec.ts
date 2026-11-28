// ═══════════════════════════════════════════════════════════════════════
// Signal Seeker "Reset to Defaults" (master spec §3) — pure primitives.
// ═══════════════════════════════════════════════════════════════════════

import { CARD_ORDER_STORAGE_KEY } from '../card-reorder';
import { DEFAULT_CONFIG } from '../digit-trading-engine';
import {
    buildSignalSeekerDefaultConfig,
    resetSignalSeekerCardOrder,
    resetSignalSeekerFoldStates,
} from '../signal-seeker-reset';

afterEach(() => {
    localStorage.clear();
});

describe('buildSignalSeekerDefaultConfig', () => {
    it('returns the dual-series baseline — Series A Over 1/Under 6/Over 2/Under 6, Series B Under 8/Over 3/Under 7/Over 3 (§4/§12)', () => {
        const config = buildSignalSeekerDefaultConfig();
        expect(config.predictionBarriers).toEqual({
            stage_1_initial_over: 1,
            stage_2_first_under: 6,
            stage_3_recovery_over: 2,
            stage_4_final_under: 6,
        });
        expect(config.predictionSides).toEqual({
            stage_1_initial_over: 'over',
            stage_2_first_under: 'under',
            stage_3_recovery_over: 'over',
            stage_4_final_under: 'under',
        });
        expect(config.predictionBarriersB).toEqual({
            stage_1_initial_over: 8,
            stage_2_first_under: 3,
            stage_3_recovery_over: 7,
            stage_4_final_under: 3,
        });
        expect(config.predictionSidesB).toEqual({
            stage_1_initial_over: 'under',
            stage_2_first_under: 'over',
            stage_3_recovery_over: 'under',
            stage_4_final_under: 'over',
        });
        // Dynamic Stage-1 spec v2 (§2.2/§8/§12): the enhanced Stage-1
        // candidates and the per-series tier thresholds reset to their
        // defaults.
        expect(config.predictionSideEnhancedA).toBe('over');
        expect(config.predictionBarrierEnhancedA).toBe(2);
        expect(config.predictionSideEnhancedB).toBe('under');
        expect(config.predictionBarrierEnhancedB).toBe(7);
        expect(config.filterOffStandardAvgA).toBe(10.0);
        expect(config.filterOffEnhancedAvgA).toBe(9.8);
        expect(config.filterOffEnhancedCapA).toBe(10.0);
        expect(config.filterOffStandardAvgB).toBe(10.0);
        expect(config.filterOffEnhancedAvgB).toBe(9.8);
        expect(config.filterOffEnhancedCapB).toBe(10.0);
        // The Market Qualification Filter and its per-stage per-digit
        // thresholds were removed entirely — not even an obsolete key
        // survives in the tool's baseline config.
        expect('marketQualificationFilter' in config).toBe(false);
        expect('filterOnThresholdA1' in config).toBe(false);
        expect('filterOnThresholdB1' in config).toBe(false);
        expect('filterOnThresholdA3' in config).toBe(false);
        expect('filterOnThresholdB3' in config).toBe(false);
    });

    it('is a deep copy — mutating the result never touches DEFAULT_CONFIG', () => {
        const config = buildSignalSeekerDefaultConfig();
        config.predictionBarriers.stage_1_initial_over = 8;
        config.predictionSides.stage_2_first_under = 'over';
        config.predictionBarriersB.stage_1_initial_over = 2;
        config.predictionSidesB.stage_2_first_under = 'under';
        config.predictionBarrierEnhancedA = 9;
        config.filterOffEnhancedAvgA = 55;
        expect(DEFAULT_CONFIG.predictionBarriers.stage_1_initial_over).toBe(1);
        expect(DEFAULT_CONFIG.predictionSides.stage_2_first_under).toBe('under');
        expect(DEFAULT_CONFIG.predictionBarriersB.stage_1_initial_over).toBe(8);
        expect(DEFAULT_CONFIG.predictionSidesB.stage_2_first_under).toBe('over');
        expect(DEFAULT_CONFIG.predictionBarrierEnhancedA).toBe(2);
        expect(DEFAULT_CONFIG.filterOffEnhancedAvgA).toBe(9.8);
    });
});

describe('resetSignalSeekerFoldStates', () => {
    const BASE = 'dtl_ss_fold::VR123';

    it('restores the documented defaults for every known SS slot (both key shapes)', () => {
        localStorage.setItem(`${BASE}::trading_lab`, '0');
        localStorage.setItem(`${BASE}::signal_config`, '1');
        localStorage.setItem(`${BASE}::market_category`, '1');
        localStorage.setItem(`${BASE}::prediction_barriers`, '1');
        localStorage.setItem(`${BASE}.trade_settings`, '0');
        localStorage.setItem(`${BASE}.start_stop`, '0');

        resetSignalSeekerFoldStates(BASE);

        expect(localStorage.getItem(`${BASE}::trading_lab`)).toBe('1');
        expect(localStorage.getItem(`${BASE}::signal_config`)).toBe('0');
        expect(localStorage.getItem(`${BASE}::market_category`)).toBe('0');
        expect(localStorage.getItem(`${BASE}::prediction_barriers`)).toBe('0');
        expect(localStorage.getItem(`${BASE}.trade_settings`)).toBe('1');
        expect(localStorage.getItem(`${BASE}.start_stop`)).toBe('1');
    });

    it('the pinned Trading Lab card OPENS by default — every other card keeps its default and each stays user-foldable', () => {
        // Storage convention matches CollapsibleCard: '1' = open,
        // '0' = folded. The user decision: the Signal Seeker view's FIRST
        // card (the pinned "Trading Lab" ConfigSection) opens on first
        // use and after "Reset to Defaults"; a user who folds it keeps
        // their choice (the stored value always wins over the default).
        localStorage.setItem(`${BASE}::trading_lab`, '0');
        localStorage.setItem(`${BASE}::signal_config`, '1');
        localStorage.setItem(`${BASE}::market_category`, '0');
        localStorage.setItem(`${BASE}::prediction_barriers`, '1');
        localStorage.setItem(`${BASE}.trade_settings`, '0');
        localStorage.setItem(`${BASE}.start_stop`, '0');

        resetSignalSeekerFoldStates(BASE);

        expect(localStorage.getItem(`${BASE}::trading_lab`)).toBe('1'); // open by default
        expect(localStorage.getItem(`${BASE}::signal_config`)).toBe('0'); // folded by default
        expect(localStorage.getItem(`${BASE}::market_category`)).toBe('0');
        expect(localStorage.getItem(`${BASE}::prediction_barriers`)).toBe('0');
        expect(localStorage.getItem(`${BASE}.trade_settings`)).toBe('1');
        expect(localStorage.getItem(`${BASE}.start_stop`)).toBe('1');
    });

    it('scopes to the base only — other users and other tools untouched', () => {
        localStorage.setItem('dtl_ss_fold::OTHER::prediction_barriers', '1');
        localStorage.setItem('unrelated_tool_key', 'keep');
        localStorage.setItem(`${BASE}::unknown_slot`, '1');

        resetSignalSeekerFoldStates(BASE);

        expect(localStorage.getItem('dtl_ss_fold::OTHER::prediction_barriers')).toBe('1');
        expect(localStorage.getItem('unrelated_tool_key')).toBe('keep');
        // An unknown SS-only slot has no default to restore → removed so
        // the card's first-use default applies again.
        expect(localStorage.getItem(`${BASE}::unknown_slot`)).toBeNull();
    });
});

describe('resetSignalSeekerCardOrder', () => {
    it('removes only the Signal Seeker order views (per-user + legacy global)', () => {
        localStorage.setItem(
            CARD_ORDER_STORAGE_KEY,
            JSON.stringify({
                signal_seeker: ['start_stop', 'trade_settings'],
                'signal_seeker::VR123': ['trade_settings', 'start_stop'],
                over_under: ['analysis', 'trading'],
            })
        );

        resetSignalSeekerCardOrder('VR123');

        const stored = JSON.parse(localStorage.getItem(CARD_ORDER_STORAGE_KEY) ?? '{}');
        expect(stored.signal_seeker).toBeUndefined();
        expect(stored['signal_seeker::VR123']).toBeUndefined();
        expect(stored.over_under).toEqual(['analysis', 'trading']); // other tools untouched
    });

    it('tolerates a missing or corrupt order blob without throwing', () => {
        expect(() => resetSignalSeekerCardOrder('VR123')).not.toThrow();
        localStorage.setItem(CARD_ORDER_STORAGE_KEY, 'not-json');
        expect(() => resetSignalSeekerCardOrder('VR123')).not.toThrow();
    });
});
