import { normalizeDefaultBotStrategyConfig } from '../default-bot-strategy';
import { normalizePredictionHedgeConfig } from '../prediction-hedge-runtime';
import {
    DEFAULT_AUTO_MARKET_GROUPS,
    getAutoMarketGroup,
    isAutoMarketGroupEnabled,
    normalizeAutoMarketGroups,
} from '../auto-market-groups';

describe('Default Bot Auto-Market group policy', () => {
    const symbol = (underlying_symbol, submarket, underlying_symbol_name = '') => ({
        underlying_symbol,
        underlying_symbol_name,
        submarket,
    });

    it('keeps every market group and 1s index enabled for legacy XML configurations', () => {
        expect(normalizeAutoMarketGroups()).toEqual(DEFAULT_AUTO_MARKET_GROUPS);
        expect(normalizeDefaultBotStrategyConfig({}).autoMarketGroups).toEqual(DEFAULT_AUTO_MARKET_GROUPS);
        expect(
            normalizePredictionHedgeConfig({
                enabled: true,
                mode: 'custom',
                contracts: ['DIGITOVER'],
            }).autoMarketGroups
        ).toEqual(DEFAULT_AUTO_MARKET_GROUPS);
    });

    it.each([
        ['R_50', 'random_index', 'continuous_indices'],
        ['1HZ50V', 'random_index', 'continuous_indices'],
        ['RDBULL', 'random_daily', 'daily_reset_indices'],
        ['BOOM500', 'crash_index', 'crash_boom'],
        ['JD50', 'jump_index', 'jump_indices'],
        ['RB100', 'range_index', 'range_break_indices'],
        ['stpRNG', 'step_index', 'step_indices'],
        ['WLDUSD', 'forex_basket', 'forex_basket'],
        ['WLDXAU', 'commodity_basket', 'commodity_basket'],
    ])('classifies %s from Deriv market metadata', (code, submarket, expectedGroup) => {
        expect(getAutoMarketGroup(symbol(code, submarket))).toBe(expectedGroup);
    });

    it('excludes disabled groups and independently excludes 1s continuous indices', () => {
        const selection = normalizeAutoMarketGroups({ crash_boom: false, include_1s_indices: false });

        expect(isAutoMarketGroupEnabled(symbol('R_50', 'random_index'), selection)).toBe(true);
        expect(isAutoMarketGroupEnabled(symbol('1HZ50V', 'random_index', 'Volatility 50 (1s) Index'), selection)).toBe(
            false
        );
        expect(isAutoMarketGroupEnabled(symbol('BOOM500', 'crash_index'), selection)).toBe(false);
    });

    it('classifies basket symbols when only the Deriv symbol code is available', () => {
        expect(getAutoMarketGroup({ symbol: 'WLDEUR' })).toBe('forex_basket');
        expect(getAutoMarketGroup({ symbol: 'WLDXAU' })).toBe('commodity_basket');
    });

    it('preserves explicit selections through strategy and hedging runtime normalization', () => {
        const selectedGroups = normalizeAutoMarketGroups({ jump_indices: false, forex_basket: false });
        const strategy = normalizeDefaultBotStrategyConfig({ autoMarketGroups: selectedGroups });
        const hedge = normalizePredictionHedgeConfig({
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITOVER'],
            autoMarketGroups: selectedGroups,
            entryTrigger: { autoMarketGroups: selectedGroups },
        });

        expect(strategy.autoMarketGroups.jump_indices).toBe(false);
        expect(strategy.autoMarketGroups.forex_basket).toBe(false);
        expect(hedge.entryTrigger.autoMarketGroups.jump_indices).toBe(false);
        expect(hedge.autoMarketGroups.forex_basket).toBe(false);
    });
});
