beforeEach(() => {
    window.Blockly = { Blocks: {}, JavaScript: { javascriptGenerator: { forBlock: {} } } };
    jest.isolateModules(() => require('../../../../scratch/blocks/Binary/Before Purchase/qualified_digit_bot'));
});

it('runs the generated blocks using the same symbol through terminal recovery', () => {
    const blocks = window.Blockly.JavaScript.javascriptGenerator.forBlock;
    const state = { BinaryBotPrivateMarketList: ['A', 'B'] };
    const run = (name, bot) => new Function('window', 'Bot', blocks[name]())(state, bot);
    new Function('window', blocks.qualified_digit_settings({ getFieldValue: name =>
        ({ THRESHOLD: 9.8, TICKS: 1000, MAX_TRADES: 2 })[name] }))(state);
    let lost = false;
    const bot = {
        startQualifiedDigitMonitor: jest.fn(() => true),
        isQualifiedDigitMonitorCurrent: () => true,
        nextQualifiedDigitSignal: jest.fn(() => JSON.stringify({ symbol: 'A', side: 'under' })),
        notify: jest.fn(),
        reportQualifiedDigitEvent: jest.fn(),
        purchaseQualifiedDigit: jest.fn(() => true),
        getHedgePairEventStatus: () => 'success',
        consumeHedgePairEvent: jest.fn(),
        isResult: result => result === 'loss' && lost,
        getTotalProfit: () => 0,
        completeQualifiedDigitCycle: jest.fn(),
        isTradeAgain: jest.fn(),
    };
    run('qualified_digit_purchase', bot);
    run('qualified_digit_settlement', bot);
    run('qualified_digit_purchase', bot);
    lost = true;
    run('qualified_digit_settlement', bot);
    run('qualified_digit_purchase', bot);
    expect(run('qualified_digit_settlement', bot)).toBe(true);
    expect(bot.nextQualifiedDigitSignal).toHaveBeenCalledTimes(1);
    expect(bot.purchaseQualifiedDigit).toHaveBeenCalledTimes(3);
    expect(bot.purchaseQualifiedDigit.mock.calls[2][1]).toBeNull();
    expect(bot.completeQualifiedDigitCycle).toHaveBeenCalledWith('A');
    expect(state.qualifiedDigitCycle).toBeNull();
});

it.each([
    ['second win', 0, true],
    ['take profit', 10, false],
    ['stop loss', -100, false],
])('sequencing after first settlement handles a temporary order pause and %s', (_label, totalProfit, continues) => {
    const blocks = window.Blockly.JavaScript.javascriptGenerator.forBlock;
    const state = {
        qualifiedDigitSettings: { maxNormalTrades: 2 },
        BinaryBotPrivateMarketList: ['A', 'B'],
    };
    const run = (name, bot) => new Function('window', 'Bot', blocks[name]())(state, bot);
    let profit = 0;
    const bot = {
        startQualifiedDigitMonitor: jest.fn(() => true),
        isQualifiedDigitMonitorCurrent: () => true,
        nextQualifiedDigitSignal: jest.fn(() => JSON.stringify({ symbol: 'A', side: 'over' })),
        notify: jest.fn(),
        reportQualifiedDigitEvent: jest.fn(),
        purchaseQualifiedDigit: jest.fn()
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false)
            .mockReturnValueOnce(true),
        getHedgePairEventStatus: () => 'success',
        consumeHedgePairEvent: jest.fn(),
        isResult: () => false,
        getTotalProfit: () => profit,
        take_profit_threshold: 10,
        stop_loss_threshold: 100,
        completeQualifiedDigitCycle: jest.fn(),
        isTradeAgain: jest.fn(),
    };

    run('qualified_digit_purchase', bot);
    expect(run('qualified_digit_settlement', bot)).toBe(true);
    run('qualified_digit_purchase', bot);
    expect(state.qualifiedDigitCycle).toMatchObject({ symbol: 'A', normalTrades: 1, placed: false });
    run('qualified_digit_purchase', bot);
    expect(state.qualifiedDigitCycle).toMatchObject({ symbol: 'A', normalTrades: 2, placed: true });
    expect(bot.nextQualifiedDigitSignal).toHaveBeenCalledTimes(1);
    expect(bot.purchaseQualifiedDigit.mock.calls.slice(1).every(([, signal]) => signal === null)).toBe(true);

    profit = totalProfit;
    expect(run('qualified_digit_settlement', bot)).toBe(continues);
    expect(bot.isTradeAgain).toHaveBeenLastCalledWith(continues);
    if (continues) {
        expect(bot.completeQualifiedDigitCycle).toHaveBeenCalledWith('A');
        expect(state.qualifiedDigitCycle).toBeNull();
    }
});
