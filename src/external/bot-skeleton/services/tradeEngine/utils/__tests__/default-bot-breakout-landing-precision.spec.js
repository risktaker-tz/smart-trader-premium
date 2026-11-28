/**
 * End-to-end regression for the reported live defect: a strategy configured as
 * "last two digits are even, then breakout lands on digit 7 or 9" must never
 * confirm a trade while the breakout tick lands on any other digit (the user
 * repeatedly saw the bot trade when the breakout landed on 5).
 *
 * The trade path here mirrors production: the raw Blockly-serialized config is
 * normalized once (as configureDefaultBotExecution does) and then re-evaluated
 * on every ingested tick (evaluateDefaultBotStrategy re-normalizes internally).
 */
import {
    createDefaultBotStrategyMarketState,
    evaluateDefaultBotStrategy,
    ingestDefaultBotStrategyTick,
    markDefaultBotStrategyActionDispatched,
    normalizeDefaultBotStrategyConfig,
    seedDefaultBotStrategyTicks,
} from '../default-bot-strategy';

const lastDigit = quote => {
    const text = Number(quote)
        .toFixed(2)
        .replace(/0+$/, '')
        .replace(/\.$/, '');
    return Number(text[text.length - 1]);
};

const buildConfig = raw =>
    normalizeDefaultBotStrategyConfig({
        enabled: true,
        mode: 'strategy_builder',
        paths: [
            {
                id: 'path-1',
                chainMode: 'sequential',
                conditions: [
                    {
                        id: 'condition-1',
                        source: 'digits',
                        digitLookback: 2,
                        digitCountMode: 'exact',
                        digitOperator: 'even',
                        confirmation: {
                            mode: 'breakout',
                            breakoutTimeout: 5,
                            breakoutLanding: 'within_group',
                            breakoutLandingGroup: '7,9',
                        },
                    },
                ],
                actions: [{ id: 'action-1', contract: 'CALL' }],
            },
        ],
    });

const createState = (quotes, epochs) => {
    const state = createDefaultBotStrategyMarketState({ symbol: 'R_100', decimalPlaces: 2 });
    seedDefaultBotStrategyTicks(state, quotes, epochs);
    return state;
};

describe('strategy builder breakout landing precision', () => {
    it('does not confirm when the breakout lands on an unconfigured odd digit (5)', () => {
        const config = buildConfig();
        // 1.05, 1.06 → last two digits 5,6 ... build two trailing even digits
        // (4,6) then let the breakout attempt land on 5, 3, 1 repeatedly.
        const quotes = [1.21, 1.24, 1.26, 1.25, 1.23, 1.31, 1.24, 1.26, 1.25, 1.23, 1.31];
        const epochs = quotes.map((_, index) => 1000 + index);
        const state = createState(quotes, epochs);

        // Sanity: the stream really ends on the digits used below.
        expect(lastDigit(quotes[quotes.length - 1])).toBe(1);
        expect(lastDigit(quotes[quotes.length - 2])).toBe(3);

        let confirmed = false;
        quotes.forEach((_, index) => {
            const live = createState(quotes.slice(0, index + 1), epochs.slice(0, index + 1));
            const result = evaluateDefaultBotStrategy(config, live);
            if (result.matched) {
                confirmed = true;
                markDefaultBotStrategyActionDispatched(live, result.pathId, result.actionIndex);
            }
        });
        expect(confirmed).toBe(false);
    });

    const runStream = (config, quotes, startEpoch = 2000) => {
        const state = createDefaultBotStrategyMarketState({ symbol: 'R_100', decimalPlaces: 2 });
        let confirmed = null;
        quotes.forEach((quote, index) => {
            ingestDefaultBotStrategyTick(state, { quote, epoch: startEpoch + index });
            const result = evaluateDefaultBotStrategy(config, state);
            if (result.matched && !confirmed) confirmed = result;
        });
        return confirmed;
    };

    it('confirms only when the breakout lands on digit 7 or 9', () => {
        const config = buildConfig();
        const quotes = [1.21, 1.24, 1.26, 1.27];
        const confirmed = runStream(config, quotes);
        expect(confirmed?.pathId).toBe('path-1');
        expect(confirmed?.actionIndex).toBe(0);
    });

    it('confirms on 9 after several non-matching odd landings inside the breakout window', () => {
        const config = buildConfig();
        // Armed on ...2,4; then 5, 3 land (no trade), then 9 → confirm.
        const quotes = [1.12, 1.14, 1.15, 1.13, 1.19];
        expect(lastDigit(quotes[0])).toBe(2);
        expect(lastDigit(quotes[1])).toBe(4);
        const confirmed = runStream(config, quotes, 3000);
        expect(confirmed?.pathId).toBe('path-1');
    });

    it('keeps rejecting foreign landings on an ingested live tick stream (ingest path)', () => {
        const config = buildConfig();
        const state = createDefaultBotStrategyMarketState({ symbol: 'R_100', decimalPlaces: 2 });
        const stream = [2.81, 2.84, 2.86, 2.85, 2.83, 2.81, 2.84, 2.86, 2.85, 2.83];
        stream.forEach((quote, index) => {
            ingestDefaultBotStrategyTick(state, { quote, epoch: 4000 + index });
            const result = evaluateDefaultBotStrategy(config, state);
            expect(result.matched).toBe(false);
        });
    });

    it('still lands precisely when only the flat legacy fields are provided', () => {
        // Raw Blockly output carries the flat fields; ensure the first
        // normalization (before any re-normalization) preserves them.
        const raw = {
            enabled: true,
            mode: 'strategy_builder',
            paths: [
                {
                    id: 'path-1',
                    chainMode: 'sequential',
                    conditions: [
                        {
                            id: 'condition-1',
                            source: 'digits',
                            digitLookback: 2,
                            digitCountMode: 'exact',
                            digitOperator: 'even',
                            confirmation: {
                                mode: 'breakout',
                                breakoutTimeout: 5,
                                breakoutLanding: 'equal',
                                breakoutLandingValue: 9,
                            },
                        },
                    ],
                    actions: [{ id: 'action-1', contract: 'CALL' }],
                },
            ],
        };
        const config = normalizeDefaultBotStrategyConfig(raw);
        expect(runStream(config, [3.42, 3.44, 3.45, 3.49], 5000)?.pathId).toBe('path-1');
        expect(runStream(config, [3.42, 3.44, 3.45, 3.43], 6000)).toBeNull();
    });
});
