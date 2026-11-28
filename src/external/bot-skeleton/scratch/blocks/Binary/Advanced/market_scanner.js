import { localize } from '@deriv-com/translations';
import ApiHelpers from '../../../../services/api/api-helpers';
import { modifyContextMenu } from '../../../utils';

const groupOptions = [
    [localize('Digit-Compatible Indices'), 'digit_supported_indices'],
    [localize('Continuous Indices'), 'continuous_indices'],
    [localize('Daily Reset Indices'), 'daily_reset_indices'],
    [localize('Crash/Boom'), 'crash_boom'],
    [localize('Jump Indices'), 'jump_indices'],
    [localize('Range Index'), 'range_index'],
    [localize('Step Indices'), 'step_indices'],
    [localize('Forex Basket'), 'forex_basket'],
    [localize('Commodity Basket'), 'commodity_basket'],
];

const qualityOptions = [
    [localize('strongest movement'), 'strongest_movement'],
    [localize('clean digit balance'), 'digit_balance'],
    [localize('Bollinger Rise breakout'), 'bollinger_rise_breakout'],
    [localize('Bollinger Fall breakout'), 'bollinger_fall_breakout'],
    [localize('Bollinger Rise breakout + pivot S/R'), 'bollinger_rise_breakout_sr'],
    [localize('Bollinger Fall breakout + pivot S/R'), 'bollinger_fall_breakout_sr'],
];

const numberCode = (block, inputName, fallback) =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        inputName,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

const valueCode = (block, inputName, fallback) =>
    window.Blockly.JavaScript.javascriptGenerator.valueToCode(
        block,
        inputName,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC
    ) || fallback;

const getSymbolCode = symbol => symbol?.underlying_symbol || symbol?.symbol || symbol?.symbol_code || '';

const normalizeSymbolText = symbol =>
    [
        symbol?.market,
        symbol?.market_display_name,
        symbol?.submarket,
        symbol?.submarket_display_name,
        symbol?.display_name,
        symbol?.symbol,
        symbol?.underlying_symbol,
    ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

const groupMatches = (symbol, group) => {
    const text = normalizeSymbolText(symbol);
    const code = getSymbolCode(symbol);

    switch (group) {
        case 'digit_supported_indices':
            return (
                groupMatches(symbol, 'continuous_indices') ||
                groupMatches(symbol, 'daily_reset_indices') ||
                groupMatches(symbol, 'jump_indices')
            );
        case 'continuous_indices':
            return (
                text.includes('continuous') ||
                text.includes('random_index') ||
                text.includes('volatility') ||
                /^r_\d+/i.test(code) ||
                /^1hz\d+v$/i.test(code)
            );
        case 'daily_reset_indices':
            return text.includes('daily') || text.includes('reset_index') || text.includes('daily_reset');
        case 'crash_boom':
            return text.includes('crash') || text.includes('boom');
        case 'jump_indices':
            return text.includes('jump');
        case 'range_index':
            return text.includes('range');
        case 'step_indices':
            return text.includes('step');
        case 'forex_basket':
            return text.includes('forex') && text.includes('basket');
        case 'commodity_basket':
            return text.includes('commodity') && text.includes('basket');
        default:
            return true;
    }
};

const getActiveSymbolRows = () => {
    const activeSymbols = ApiHelpers?.instance?.active_symbols?.active_symbols || [];

    return activeSymbols.length ? activeSymbols : [];
};

const getMarketOptionsForGroup = group => {
    const rows = getActiveSymbolRows();
    const options = rows
        .filter(symbol => groupMatches(symbol, group))
        .map(symbol => {
            const code = getSymbolCode(symbol);
            return [symbol.display_name || symbol.symbol_display_name || code, code];
        })
        .filter(option => option[1]);

    return options.length ? options : [[localize('No markets loaded yet'), '']];
};

const updateMarketDropdown = (block, event) => {
    const group = block.getFieldValue('GROUP');
    const marketDropdown = block.getField('SYMBOL');
    const currentSymbol = marketDropdown?.getValue();
    const options = getMarketOptionsForGroup(group);
    const hasCurrent = options.some(option => option[1] === currentSymbol);

    marketDropdown?.updateOptions(options, {
        default_value: hasCurrent ? currentSymbol : options[0]?.[1],
        should_pretend_empty: true,
        event_group: event?.group,
    });
};

const makeMeta =
    (displayName, description, keyWords = '') =>
    () => ({
        display_name: localize(displayName),
        description: localize(description),
        key_words: localize(keyWords),
    });

window.Blockly.Blocks.advanced_market_group = {
    init() {
        this.jsonInit({
            message0: localize('market group %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'GROUP',
                    options: groupOptions,
                },
            ],
            output: 'String',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Outputs the selected Deriv market group. Use it with scanner and filter blocks.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Market group',
        'Outputs a Deriv market group such as Continuous Indices, Jump Indices, Crash/Boom, Range, or Step.',
        'advanced, market, group'
    ),
};

window.Blockly.Blocks.advanced_market_from_group = {
    init() {
        this.jsonInit({
            message0: localize('market group %1 market %2'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'GROUP',
                    options: groupOptions,
                },
                {
                    type: 'field_dropdown',
                    name: 'SYMBOL',
                    options: getMarketOptionsForGroup('continuous_indices'),
                },
            ],
            output: 'String',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Pick a market from the selected group. The market list changes when the group changes.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    meta() {
        return {
            display_name: localize('Market from group'),
            description: localize('Selects a market from a Deriv group with a filtered market dropdown.'),
        };
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    onchange(event) {
        const allowedEvents = ['BLOCK_CREATE', 'BLOCK_CHANGE', 'BLOCK_DRAG'];
        const isAllowed = allowedEvents.some(eventName => event.type === window.Blockly.Events[eventName]);

        if (
            !this.workspace ||
            window.Blockly.derivWorkspace.isFlyoutVisible ||
            this.workspace.isDragging() ||
            !isAllowed
        ) {
            return;
        }

        if (
            (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids?.includes(this.id)) ||
            (event.type === window.Blockly.Events.BLOCK_CHANGE &&
                event.blockId === this.id &&
                event.name === 'GROUP') ||
            (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart && event.blockId === this.id)
        ) {
            updateMarketDropdown(this, event);
        }
    },
};

window.Blockly.Blocks.advanced_scan_market = {
    init() {
        this.jsonInit({
            message0: localize('scan market %1'),
            message1: localize('history %1 ticks'),
            args0: [
                {
                    type: 'input_value',
                    name: 'SYMBOL',
                    check: 'String',
                },
            ],
            args1: [
                {
                    type: 'input_value',
                    name: 'HISTORY_COUNT',
                    check: 'Number',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Scans one market and stores its independent tick, digit, and R/F movement data.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Scan market',
        'Scans one selected market and stores its latest tick, digit, and R/F data.',
        'advanced, scan, market'
    ),
};

window.Blockly.Blocks.advanced_scan_group_markets = {
    init() {
        this.jsonInit({
            message0: localize('scan markets in group %1'),
            message1: localize('limit %1 markets'),
            message2: localize('history %1 ticks each'),
            args0: [
                {
                    type: 'input_value',
                    name: 'GROUP',
                    check: 'String',
                },
            ],
            args1: [
                {
                    type: 'input_value',
                    name: 'MAX_MARKETS',
                    check: 'Number',
                },
            ],
            args2: [
                {
                    type: 'input_value',
                    name: 'HISTORY_COUNT',
                    check: 'Number',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Scans a group in controlled batches. Use small limits first for speed and rate safety.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Scan markets in group',
        'Scans several markets in a selected Deriv group with controlled limits for speed and rate safety.',
        'advanced, scan, group, markets'
    ),
};

// Backward-compatible alias for any workspace that already contains the first scanner block.
window.Blockly.Blocks.advanced_scan_markets = window.Blockly.Blocks.advanced_scan_group_markets;

window.Blockly.Blocks.advanced_scan_bollinger_rise_markets = {
    init() {
        this.jsonInit({
            message0: localize('scan Bollinger Rise breakout markets in group %1'),
            message1: localize('limit %1 markets'),
            message2: localize('Bollinger period %1 deviation %2 shift %3'),
            message3: localize('timeframe %1'),
            args0: [
                {
                    type: 'input_value',
                    name: 'GROUP',
                    check: 'String',
                },
            ],
            args1: [
                {
                    type: 'input_value',
                    name: 'MAX_MARKETS',
                    check: 'Number',
                },
            ],
            args2: [
                {
                    type: 'input_value',
                    name: 'PERIOD',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'DEVIATION',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'SHIFT',
                    check: 'Number',
                },
            ],
            args3: [
                {
                    type: 'field_dropdown',
                    name: 'TIMEFRAME',
                    options: [
                        [localize('default'), 'default'],
                        [localize('1 minute'), '60'],
                        [localize('2 minutes'), '120'],
                        [localize('3 minutes'), '180'],
                        [localize('5 minutes'), '300'],
                        [localize('10 minutes'), '600'],
                        [localize('15 minutes'), '900'],
                    ],
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Scans markets in a group and selects the best market that already has a confirmed candle close above the upper Bollinger Band.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Scan Bollinger Rise breakout markets',
        'Finds the best scanned market whose candle has already closed above the upper Bollinger Band.',
        'advanced, bollinger, rise, breakout, scan'
    ),
};

window.Blockly.Blocks.advanced_scan_bollinger_fall_markets = {
    init() {
        this.jsonInit({
            message0: localize('scan Bollinger Fall breakout markets in group %1'),
            message1: localize('limit %1 markets'),
            message2: localize('Bollinger period %1 deviation %2 shift %3'),
            message3: localize('timeframe %1'),
            args0: [
                {
                    type: 'input_value',
                    name: 'GROUP',
                    check: 'String',
                },
            ],
            args1: [
                {
                    type: 'input_value',
                    name: 'MAX_MARKETS',
                    check: 'Number',
                },
            ],
            args2: [
                {
                    type: 'input_value',
                    name: 'PERIOD',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'DEVIATION',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'SHIFT',
                    check: 'Number',
                },
            ],
            args3: [
                {
                    type: 'field_dropdown',
                    name: 'TIMEFRAME',
                    options: [
                        [localize('default'), 'default'],
                        [localize('1 minute'), '60'],
                        [localize('2 minutes'), '120'],
                        [localize('3 minutes'), '180'],
                        [localize('5 minutes'), '300'],
                        [localize('10 minutes'), '600'],
                        [localize('15 minutes'), '900'],
                    ],
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Scans markets in a group and selects the best market that already has a confirmed candle close below the lower Bollinger Band.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Scan Bollinger Fall breakout markets',
        'Finds the best scanned market whose candle has already closed below the lower Bollinger Band.',
        'advanced, bollinger, fall, breakout, scan'
    ),
};

window.Blockly.Blocks.advanced_scan_market_group_quality = {
    init() {
        this.jsonInit({
            message0: localize('scan market group quality %1'),
            message1: localize('group %1 limit %2 markets'),
            message2: localize('history %1 ticks each batch %2'),
            message3: localize('Bollinger period %1 deviation %2 shift %3'),
            message4: localize('timeframe %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'QUALITY',
                    options: qualityOptions,
                },
            ],
            args1: [
                {
                    type: 'input_value',
                    name: 'GROUP',
                    check: 'String',
                },
                {
                    type: 'input_value',
                    name: 'MAX_MARKETS',
                    check: 'Number',
                },
            ],
            args2: [
                {
                    type: 'input_value',
                    name: 'HISTORY_COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'BATCH_SIZE',
                    check: 'Number',
                },
            ],
            args3: [
                {
                    type: 'input_value',
                    name: 'PERIOD',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'DEVIATION',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'SHIFT',
                    check: 'Number',
                },
            ],
            args4: [
                {
                    type: 'field_dropdown',
                    name: 'TIMEFRAME',
                    options: [
                        [localize('default'), 'default'],
                        [localize('1 minute'), '60'],
                        [localize('2 minutes'), '120'],
                        [localize('3 minutes'), '180'],
                        [localize('5 minutes'), '300'],
                        [localize('10 minutes'), '600'],
                        [localize('15 minutes'), '900'],
                    ],
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Scans every selected-group market in controlled parallel batches, keeps each market data independent, scores each market, and stores the best market for locking or logic checks.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Scan market group quality',
        'Controlled parallel scanner that compares markets by user-selected quality and stores the best market.',
        'advanced, quality, scanner, all markets, parallel'
    ),
};

window.Blockly.Blocks.advanced_scan_digit_zone_hedge_markets = {
    init() {
        this.jsonInit({
            message0: localize('scan digit-zone hedge markets in group %1'),
            message1: localize('limit %1 markets history %2 ticks each batch %3'),
            message2: localize('after last %1 digit(s) inside %2 breakout %3 %4'),
            message3: localize('prefer watched digits between top/least %1 distribution'),
            message4: localize(
                'recovery scan exclude current market %1 require watched digits falling %2 require 4/5 alternating pair %3 scan all markets together %4'
            ),
            args0: [
                {
                    type: 'input_value',
                    name: 'GROUP',
                    check: 'String',
                },
            ],
            args1: [
                {
                    type: 'input_value',
                    name: 'MAX_MARKETS',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'HISTORY_COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'BATCH_SIZE',
                    check: 'Number',
                },
            ],
            args2: [
                {
                    type: 'input_value',
                    name: 'COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'WATCHED_DIGITS',
                },
                {
                    type: 'field_dropdown',
                    name: 'BREAKOUT_MODE',
                    options: [
                        [localize('any outside watched'), 'any'],
                        [localize('only if in list'), 'list'],
                    ],
                },
                {
                    type: 'input_value',
                    name: 'BREAKOUT_DIGITS',
                },
            ],
            args3: [
                {
                    type: 'input_value',
                    name: 'RANK_COUNT',
                    check: 'Number',
                },
            ],
            args4: [
                {
                    type: 'field_checkbox',
                    name: 'EXCLUDE_CURRENT',
                    checked: false,
                },
                {
                    type: 'field_checkbox',
                    name: 'REQUIRE_WATCHED_FALLING',
                    checked: false,
                },
                {
                    type: 'field_checkbox',
                    name: 'REQUIRE_ALTERNATING_WATCHED_PAIR',
                    checked: false,
                },
                {
                    type: 'field_checkbox',
                    name: 'PARALLEL_ALL_MARKETS',
                    checked: false,
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Scans markets in controlled parallel batches, finds fresh digit-zone breakouts, and ranks simultaneous signals by whether watched digits sit between top and least distribution.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Scan digit-zone hedge markets',
        'Finds the best fresh multi-market Over/Under digit-zone hedge signal while keeping each market history independent.',
        'advanced, hedge, digit, all markets, parallel, scanner'
    ),
};

window.Blockly.Blocks.advanced_scan_digit_over_under_distribution_markets = {
    init() {
        this.jsonInit({
            message0: localize('smart Over/Under distribution filter %1'),
            message1: localize('group %1 limit %2 markets'),
            message2: localize('analyse %1 seconds history %2 ticks each batch %3'),
            message3: localize('top %1 weak distance %2 re-analyse after %3 run(s)'),
            message4: localize('UNDER excluded digits %1 OVER excluded digits %2'),
            args0: [
                {
                    type: 'field_checkbox',
                    name: 'ENABLED',
                    checked: true,
                },
            ],
            args1: [
                {
                    type: 'input_value',
                    name: 'GROUP',
                    check: 'String',
                },
                {
                    type: 'input_value',
                    name: 'MAX_MARKETS',
                    check: 'Number',
                },
            ],
            args2: [
                {
                    type: 'input_value',
                    name: 'SCAN_SECONDS',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'HISTORY_COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'BATCH_SIZE',
                    check: 'Number',
                },
            ],
            args3: [
                {
                    type: 'input_value',
                    name: 'RANK_COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'WEAK_DISTANCE',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'RUNS_BEFORE_RESCAN',
                    check: 'Number',
                },
            ],
            args4: [
                {
                    type: 'input_value',
                    name: 'UNDER_EXCLUDED_DIGITS',
                },
                {
                    type: 'input_value',
                    name: 'OVER_EXCLUDED_DIGITS',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'When enabled, scans digit-compatible markets, chooses the strongest UNDER or OVER side from weak excluded-digit distribution, locks the market, then sleeps until the configured run count is completed.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Smart Over/Under distribution filter',
        'Scans all digit-compatible markets, selects the best market and side for Over/Under entries, and re-analyses after a user-defined number of runs.',
        'advanced, over under, distribution, scanner, digit'
    ),
};

window.Blockly.Blocks.advanced_scan_independent_dual_hedge_markets = {
    init() {
        this.jsonInit({
            message0: localize('scan independent Rise/Fall hedge markets in group %1'),
            message1: localize('limit %1 markets history %2 candles each batch %3'),
            message2: localize('Bollinger period %1 deviation %2 shift %3 timeframe %4'),
            message3: localize('moving averages fast %1 slow %2'),
            args0: [{ type: 'input_value', name: 'GROUP', check: 'String' }],
            args1: [
                { type: 'input_value', name: 'MAX_MARKETS', check: 'Number' },
                { type: 'input_value', name: 'HISTORY_COUNT', check: 'Number' },
                { type: 'input_value', name: 'BATCH_SIZE', check: 'Number' },
            ],
            args2: [
                { type: 'input_value', name: 'PERIOD', check: 'Number' },
                { type: 'input_value', name: 'DEVIATION', check: 'Number' },
                { type: 'input_value', name: 'SHIFT', check: 'Number' },
                {
                    type: 'field_dropdown',
                    name: 'TIMEFRAME',
                    options: [
                        [localize('default candle time'), 'default'],
                        [localize('1 minute'), '60'],
                        [localize('2 minutes'), '120'],
                        [localize('3 minutes'), '180'],
                        [localize('5 minutes'), '300'],
                        [localize('15 minutes'), '900'],
                    ],
                },
            ],
            args3: [
                { type: 'input_value', name: 'FAST_MA', check: 'Number' },
                { type: 'input_value', name: 'SLOW_MA', check: 'Number' },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize(
                'Scans all markets in controlled batches, locks the best market whose MA trend and Bollinger close qualify, then sleeps while the bot trades that market.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(false);
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Scan independent Rise/Fall hedge markets',
        'Finds the best market for the independent dual-hedge Rise/Fall recovery system.',
        'advanced, hedge, rise, fall, bollinger, ma, scanner'
    ),
};

window.Blockly.Blocks.advanced_lock_market = {
    init() {
        this.jsonInit({
            message0: localize('lock bot on market %1'),
            args0: [
                {
                    type: 'input_value',
                    name: 'SYMBOL',
                    check: 'String',
                },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Switches the bot to the selected market symbol.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Lock bot on market',
        'Switches the bot to a selected market symbol.',
        'advanced, lock, switch, market'
    ),
};

window.Blockly.Blocks.advanced_switch_to_best_market = {
    init() {
        this.jsonInit({
            message0: localize('lock bot on best scanned market'),
            previousStatement: null,
            nextStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Switches the bot to the best market from the latest scan.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Lock bot on best scanned market',
        'Switches the bot to the best market found by the latest advanced scan.',
        'advanced, best market, switch'
    ),
};

const stringOutputBlock = (type, message0, tooltip, code) => {
    window.Blockly.Blocks[type] = {
        init() {
            this.jsonInit({
                message0: localize(message0),
                output: 'String',
                outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
                colour: window.Blockly.Colours.Base.colour,
                colourSecondary: window.Blockly.Colours.Base.colourSecondary,
                colourTertiary: window.Blockly.Colours.Base.colourTertiary,
                tooltip: localize(tooltip),
                category: window.Blockly.Categories.Advanced_Market,
            });
        },
        customContextMenu(menu) {
            modifyContextMenu(menu);
        },
        meta: makeMeta(message0, tooltip, 'advanced, market data'),
    };

    window.Blockly.JavaScript.javascriptGenerator.forBlock[type] = () => [
        code,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
    ];
};

window.Blockly.Blocks.advanced_latest_rf_ticks = {
    init() {
        this.jsonInit({
            message0: localize('latest %1 R/F ticks of market %2'),
            args0: [
                {
                    type: 'input_value',
                    name: 'COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'SYMBOL',
                    check: 'String',
                },
            ],
            output: 'String',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize(
                'Returns the user-defined number of latest Rise/Fall tick movements for a scanned market.'
            ),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(true);
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Latest R/F ticks of market',
        'Returns a user-defined number of latest Rise/Fall tick movements for a scanned market.',
        'advanced, rf ticks, scanned market'
    ),
};

window.Blockly.Blocks.advanced_latest_digits = {
    init() {
        this.jsonInit({
            message0: localize('latest %1 digits of market %2'),
            args0: [
                {
                    type: 'input_value',
                    name: 'COUNT',
                    check: 'Number',
                },
                {
                    type: 'input_value',
                    name: 'SYMBOL',
                    check: 'String',
                },
            ],
            output: 'String',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the user-defined number of latest digits for a scanned market.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
        this.setInputsInline(true);
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Latest digits of market',
        'Returns a user-defined number of latest digits for a scanned market.',
        'advanced, digits, scanned market'
    ),
};

stringOutputBlock(
    'advanced_best_market_symbol',
    'best scanned market symbol',
    'Returns the symbol of the current best market from the latest group scan.',
    'Bot.getAdvancedBestMarketSymbol()'
);

stringOutputBlock(
    'advanced_best_market_name',
    'best scanned market name',
    'Returns the display name of the current best market from the latest group scan.',
    'Bot.getAdvancedBestMarketName()'
);

window.Blockly.Blocks.advanced_best_market_found = {
    init() {
        this.jsonInit({
            message0: localize('best scanned market found'),
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Returns true when the latest quality scan found a matching best market.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Best scanned market found',
        'Boolean output for if/logic blocks after a market quality scan.',
        'advanced, boolean, market found'
    ),
};

window.Blockly.Blocks.advanced_digit_over_under_side_is = {
    init() {
        this.jsonInit({
            message0: localize('smart Over/Under side is %1'),
            args0: [
                {
                    type: 'field_dropdown',
                    name: 'SIDE',
                    options: [
                        [localize('UNDER'), 'under'],
                        [localize('OVER'), 'over'],
                    ],
                },
            ],
            output: 'Boolean',
            outputShape: window.Blockly.OUTPUT_SHAPE_HEXAGONAL,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('Returns true when the smart Over/Under scanner selected this side.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Smart Over/Under side is',
        'Use inside if blocks to gate purchases by the side selected by the smart Over/Under distribution filter.',
        'advanced, over, under, side, boolean'
    ),
};

window.Blockly.Blocks.advanced_best_market_score = {
    init() {
        this.jsonInit({
            message0: localize('best scanned market score'),
            output: 'Number',
            outputShape: window.Blockly.OUTPUT_SHAPE_ROUND,
            colour: window.Blockly.Colours.Base.colour,
            colourSecondary: window.Blockly.Colours.Base.colourSecondary,
            colourTertiary: window.Blockly.Colours.Base.colourTertiary,
            tooltip: localize('Returns the latest best market quality score.'),
            category: window.Blockly.Categories.Advanced_Market,
        });
    },
    customContextMenu(menu) {
        modifyContextMenu(menu);
    },
    meta: makeMeta(
        'Best scanned market score',
        'Number output for comparing or saving the quality score from the latest scan.',
        'advanced, score, market'
    ),
};

stringOutputBlock(
    'advanced_best_market_reason',
    'best scanned market reason',
    'Returns the reason why the latest best market was selected or why no market qualified.',
    'Bot.getAdvancedBestMarketReason()'
);

stringOutputBlock(
    'advanced_best_market_trend',
    'best scanned market trend',
    'Returns uptrend or downtrend from the independent dual-hedge scan.',
    'Bot.getAdvancedBestMarketTrend()'
);

stringOutputBlock(
    'advanced_scan_summary',
    'advanced scan summary',
    'Returns a short readable summary of the latest advanced market scan.',
    'Bot.getAdvancedScanSummary()'
);

stringOutputBlock(
    'advanced_quality_scan_details',
    'advanced quality scan details',
    'Returns the latest scan summary plus the best-market reason.',
    'Bot.getAdvancedQualityScanDetails()'
);

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_market_group = block => [
    `'${block.getFieldValue('GROUP')}'`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_market_from_group = block => [
    `'${block.getFieldValue('SYMBOL')}'`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scan_market = block => {
    const symbol = valueCode(block, 'SYMBOL', 'Bot.getAdvancedBestMarketSymbol()');
    const historyCount = numberCode(block, 'HISTORY_COUNT', '80');

    return `Bot.highlightBlock('${block.id}');
Bot.advancedScanMarket({
    symbol: ${symbol},
    historyCount: ${historyCount}
});
`;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scan_group_markets = block => {
    const group = valueCode(block, 'GROUP', "'continuous_indices'");
    const maxMarkets = numberCode(block, 'MAX_MARKETS', '8');
    const historyCount = numberCode(block, 'HISTORY_COUNT', '80');

    return `Bot.highlightBlock('${block.id}');
Bot.advancedScanMarkets({
    group: ${group},
    maxMarkets: ${maxMarkets},
    historyCount: ${historyCount}
});
`;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scan_markets =
    window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scan_group_markets;

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scan_bollinger_rise_markets = block => {
    const group = valueCode(block, 'GROUP', "'continuous_indices'");
    const maxMarkets = numberCode(block, 'MAX_MARKETS', '8');
    const period = numberCode(block, 'PERIOD', '10');
    const deviation = numberCode(block, 'DEVIATION', '0.9');
    const shift = numberCode(block, 'SHIFT', '0');
    const timeframe = block.getFieldValue('TIMEFRAME') || 'default';

    return `Bot.highlightBlock('${block.id}');
Bot.advancedScanBollingerRiseMarkets({
    group: ${group},
    maxMarkets: ${maxMarkets},
    period: ${period},
    deviation: ${deviation},
    shift: ${shift},
    timeframe: '${timeframe}',
    applyTo: 'close'
});
`;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scan_bollinger_fall_markets = block => {
    const group = valueCode(block, 'GROUP', "'continuous_indices'");
    const maxMarkets = numberCode(block, 'MAX_MARKETS', '8');
    const period = numberCode(block, 'PERIOD', '10');
    const deviation = numberCode(block, 'DEVIATION', '0.9');
    const shift = numberCode(block, 'SHIFT', '0');
    const timeframe = block.getFieldValue('TIMEFRAME') || 'default';

    return `Bot.highlightBlock('${block.id}');
Bot.advancedScanBollingerFallMarkets({
    group: ${group},
    maxMarkets: ${maxMarkets},
    period: ${period},
    deviation: ${deviation},
    shift: ${shift},
    timeframe: '${timeframe}',
    applyTo: 'close'
});
`;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scan_market_group_quality = block => {
    const group = valueCode(block, 'GROUP', "'continuous_indices'");
    const maxMarkets = numberCode(block, 'MAX_MARKETS', '64');
    const historyCount = numberCode(block, 'HISTORY_COUNT', '1000');
    const batchSize = numberCode(block, 'BATCH_SIZE', '4');
    const period = numberCode(block, 'PERIOD', '10');
    const deviation = numberCode(block, 'DEVIATION', '0.9');
    const shift = numberCode(block, 'SHIFT', '0');
    const timeframe = block.getFieldValue('TIMEFRAME') || 'default';
    const quality = block.getFieldValue('QUALITY') || 'strongest_movement';

    return `Bot.highlightBlock('${block.id}');
Bot.advancedScanMarketGroupQuality({
    group: ${group},
    maxMarkets: ${maxMarkets},
    historyCount: ${historyCount},
    batchSize: ${batchSize},
    quality: '${quality}',
    period: ${period},
    deviation: ${deviation},
    shift: ${shift},
    timeframe: '${timeframe}',
    applyTo: 'close'
});
`;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scan_digit_zone_hedge_markets = block => {
    const group = valueCode(block, 'GROUP', "'continuous_indices'");
    const maxMarkets = numberCode(block, 'MAX_MARKETS', '64');
    const historyCount = numberCode(block, 'HISTORY_COUNT', '1000');
    const batchSize = numberCode(block, 'BATCH_SIZE', '4');
    const repeatCount = numberCode(block, 'COUNT', '2');
    const watchedDigits = valueCode(block, 'WATCHED_DIGITS', '[4, 5]');
    const breakoutMode = block.getFieldValue('BREAKOUT_MODE') || 'any';
    const breakoutDigits = breakoutMode === 'list' ? valueCode(block, 'BREAKOUT_DIGITS', '[3, 6]') : '[]';
    const rankCount = numberCode(block, 'RANK_COUNT', '3');
    const excludeCurrentSymbol = block.getFieldValue('EXCLUDE_CURRENT') === 'TRUE';
    const requireWatchedDigitsFalling = block.getFieldValue('REQUIRE_WATCHED_FALLING') === 'TRUE';
    const requireAlternatingWatchedPair = block.getFieldValue('REQUIRE_ALTERNATING_WATCHED_PAIR') === 'TRUE';
    const parallelAllMarkets = block.getFieldValue('PARALLEL_ALL_MARKETS') === 'TRUE';

    return `Bot.highlightBlock('${block.id}');
Bot.advancedScanDigitZoneHedgeMarkets({
    group: ${group},
    maxMarkets: ${maxMarkets},
    historyCount: ${historyCount},
    batchSize: ${batchSize},
    repeatCount: ${repeatCount},
    watchedDigits: ${watchedDigits},
    breakoutMode: '${breakoutMode}',
    breakoutDigits: ${breakoutDigits},
    rankCount: ${rankCount},
    excludeCurrentSymbol: ${excludeCurrentSymbol},
    requireWatchedDigitsFalling: ${requireWatchedDigitsFalling},
    requireAlternatingWatchedPair: ${requireAlternatingWatchedPair},
    parallelAllMarkets: ${parallelAllMarkets}
});
`;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scan_digit_over_under_distribution_markets = block => {
    const enabled = block.getFieldValue('ENABLED') === 'TRUE';
    const group = valueCode(block, 'GROUP', "'digit_supported_indices'");
    const maxMarkets = numberCode(block, 'MAX_MARKETS', '12');
    const scanSeconds = numberCode(block, 'SCAN_SECONDS', '12');
    const historyCount = numberCode(block, 'HISTORY_COUNT', '1000');
    const batchSize = numberCode(block, 'BATCH_SIZE', '3');
    const rankCount = numberCode(block, 'RANK_COUNT', '3');
    const weakDistance = numberCode(block, 'WEAK_DISTANCE', '3');
    const runsBeforeRescan = numberCode(block, 'RUNS_BEFORE_RESCAN', '3');
    const underExcludedDigits = valueCode(block, 'UNDER_EXCLUDED_DIGITS', '[7, 8, 9]');
    const overExcludedDigits = valueCode(block, 'OVER_EXCLUDED_DIGITS', '[0, 1, 2]');

    return `Bot.highlightBlock('${block.id}');
Bot.notify({
    className: 'journal__text--info',
    message: 'Smart Over/Under filter active | filtering markets in parallel | analysing up to ' + ${maxMarkets} + ' markets using ' + ${historyCount} + ' ticks each',
    sound: 'silent',
    block_id: '${block.id}',
    replace_key: 'digit-over-under-scan:${block.id}'
});
Bot.advancedScanDigitOverUnderDistributionMarkets({
    enabled: ${enabled},
    group: ${group},
    maxMarkets: ${maxMarkets},
    scanSeconds: ${scanSeconds},
    historyCount: ${historyCount},
    batchSize: ${batchSize},
    rankCount: ${rankCount},
    weakDistance: ${weakDistance},
    runsBeforeRescan: ${runsBeforeRescan},
    underExcludedDigits: ${underExcludedDigits},
    overExcludedDigits: ${overExcludedDigits},
    parallelAllMarkets: true
});
var __smartOverUnderMarketFound = Bot.getAdvancedBestMarketFound();
var __smartOverUnderLatestDigits = Bot.getAdvancedLatestDigits(10);
Bot.notify({
    className: __smartOverUnderMarketFound ? 'journal__text--info journal__text--live-chain' : 'journal__text--info',
    message: __smartOverUnderMarketFound
        ? 'Smart Over/Under filter active | Market: ' + Bot.getAdvancedBestMarketName() + (Bot.getAdvancedDigitOverUnderSide() ? ' | Side: ' + Bot.getAdvancedDigitOverUnderSide().toUpperCase() : '') + ' | Latest 10 digits: ' + (__smartOverUnderLatestDigits || 'waiting for live ticks')
        : 'Smart Over/Under filter active | analysing markets | ' + Bot.getAdvancedBestMarketReason(),
    sound: 'silent',
    block_id: '${block.id}',
    replace_key: 'digit-over-under-scan:${block.id}'
});
`;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_scan_independent_dual_hedge_markets = block => {
    const group = valueCode(block, 'GROUP', "'continuous_indices'");
    const maxMarkets = numberCode(block, 'MAX_MARKETS', '64');
    const historyCount = numberCode(block, 'HISTORY_COUNT', '1000');
    const batchSize = numberCode(block, 'BATCH_SIZE', '4');
    const period = numberCode(block, 'PERIOD', '10');
    const deviation = numberCode(block, 'DEVIATION', '0.9');
    const shift = numberCode(block, 'SHIFT', '0');
    const fastMa = numberCode(block, 'FAST_MA', '14');
    const slowMa = numberCode(block, 'SLOW_MA', '50');
    const timeframe = block.getFieldValue('TIMEFRAME') || 'default';

    return `Bot.highlightBlock('${block.id}');
Bot.advancedScanIndependentDualHedgeMarkets({
    group: ${group},
    maxMarkets: ${maxMarkets},
    historyCount: ${historyCount},
    batchSize: ${batchSize},
    period: ${period},
    deviation: ${deviation},
    shift: ${shift},
    timeframe: '${timeframe}',
    applyTo: 'close',
    fastMaPeriod: ${fastMa},
    slowMaPeriod: ${slowMa}
});
`;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_lock_market = block => {
    const symbol = valueCode(block, 'SYMBOL', 'Bot.getAdvancedBestMarketSymbol()');

    return `Bot.highlightBlock('${block.id}');
Bot.switchToAdvancedMarket(${symbol});
`;
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_switch_to_best_market =
    block => `Bot.highlightBlock('${block.id}');
Bot.switchToAdvancedBestMarket();
`;

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_latest_rf_ticks = block => {
    const count = numberCode(block, 'COUNT', '20');
    const symbol = valueCode(block, 'SYMBOL', 'Bot.getAdvancedBestMarketSymbol()');

    return [
        `Bot.getAdvancedLatestRfTicks(${count}, ${symbol})`,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
    ];
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_latest_digits = block => {
    const count = numberCode(block, 'COUNT', '20');
    const symbol = valueCode(block, 'SYMBOL', 'Bot.getAdvancedBestMarketSymbol()');

    return [
        `Bot.getAdvancedLatestDigits(${count}, ${symbol})`,
        window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
    ];
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_best_market_found = () => [
    'Bot.getAdvancedBestMarketFound()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_digit_over_under_side_is = block => [
    `Bot.isAdvancedDigitOverUnderSide('${block.getFieldValue('SIDE') || 'under'}')`,
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];

window.Blockly.JavaScript.javascriptGenerator.forBlock.advanced_best_market_score = () => [
    'Bot.getAdvancedBestMarketScore()',
    window.Blockly.JavaScript.javascriptGenerator.ORDER_ATOMIC,
];
