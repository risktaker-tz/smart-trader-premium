const run = code => new Function('window', 'Bot', code);

beforeAll(() => {
    window.Blockly = {
        Blocks: {},
        JavaScript: { javascriptGenerator: { forBlock: {}, valueToCode: () => '' } },
    };
    require('../../../../scratch/blocks/Binary/Before Purchase/volatility_rotation');
});

function setup(cycling, losses = []) {
    const state = {
        BinaryBotPrivateMarketCyclingEnabled: cycling,
        BinaryBotPrivateOriginalSymbol: '1HZ10V',
    };
    let bound;
    let tick = {};
    const bot = {
        getVolatilityRotationSymbols: () => JSON.stringify(['1HZ10V', 'R_10']),
        switchVolatilityRotationMarket: jest.fn(symbol => {
            bound = symbol;
            tick = {};
            return true;
        }),
        getVolatilityRotationTick: () => JSON.stringify(tick),
        waitForVolatilityRotationTick: () => true,
        notify: jest.fn(),
        purchaseDigitOverUnder: jest.fn(),
        getManagedStake: () => 1,
        getHedgePairEventStatus: () => 'success',
        consumeHedgePairEvent: () => {},
        getTotalProfit: () => 0,
        isResult: () => losses.shift() ?? false,
        isTradeAgain: () => {},
    };
    const blocks = window.Blockly.JavaScript.javascriptGenerator.forBlock;
    const enter = run(blocks.volatility_rotation_entry());
    const settle = run(blocks.volatility_rotation_settlement());
    let epoch = 100;
    return {
        bot,
        state,
        step: () => enter(state, bot),
        finish: () => settle(state, bot),
        push(...digits) {
            let previous;
            digits.forEach(digit => {
                tick = { symbol: bound, digit, epoch: ++epoch, pair: previous === undefined ? [digit] : [previous, digit] };
                previous = digit;
                enter(state, bot);
            });
        },
    };
}

it('uses the next market after purchase and flips to Under only after the selected list wraps', () => {
    const rotation = setup(true);
    rotation.step();
    rotation.push(0, 1, 3);
    expect(rotation.finish()).toBe(true);
    rotation.step();
    expect(rotation.bot.switchVolatilityRotationMarket.mock.calls).toEqual([['1HZ10V'], ['R_10']]);
    expect(rotation.bot.notify.mock.calls.at(-1)[0].message).toContain('R_10 | P1 Over 2 | Last two: Waiting for ticks');
    rotation.push(1, 0);
    expect(rotation.bot.notify.mock.calls.at(-1)[0].message).toContain('Last two: 1 · 0 | Qualified');
    rotation.push(3);
    rotation.finish();
    rotation.step();
    rotation.push(8, 9, 6);
    expect(rotation.bot.purchaseDigitOverUnder).toHaveBeenLastCalledWith({
        contractType: 'DIGITUNDER',
        barrier: 7,
        stake: 1,
    });
});

it('stays on the starting market when unchecked and preserves both loss recovery stages', () => {
    const rotation = setup(false, [true, true, false]);
    rotation.step();
    rotation.push(0, 1, 3);
    rotation.finish();
    rotation.step();
    rotation.push(1, 2, 4);
    rotation.finish();
    rotation.step();
    expect(rotation.bot.purchaseDigitOverUnder.mock.calls.map(([{ contractType, barrier }]) => [contractType, barrier]))
        .toEqual([['DIGITOVER', 2], ['DIGITOVER', 3], ['DIGITUNDER', 5]]);
    expect(rotation.bot.switchVolatilityRotationMarket.mock.calls).toEqual([['1HZ10V']]);
    rotation.finish();
    expect(rotation.state.BinaryBotVolatilityRotation.under).toBe(true);
});

it('uses Run Once predictions for the breakout and each Over recovery order', () => {
    const rotation = setup(false, [true, true]);
    const blocks = window.Blockly.JavaScript.javascriptGenerator.forBlock;
    for (const [phase, barrier] of [['entry', 4], ['recovery', 5], ['final', 7]]) {
        run(blocks['volatility_rotation_over_' + phase + '_prediction']({ getFieldValue: () => barrier }))(
            rotation.state, rotation.bot
        );
    }
    rotation.step();
    rotation.push(3, 3, 4);
    expect(rotation.bot.purchaseDigitOverUnder).not.toHaveBeenCalled();
    rotation.push(3, 3, 5);
    rotation.finish();
    rotation.push(4, 4, 6);
    rotation.finish();
    rotation.step();
    expect(rotation.bot.purchaseDigitOverUnder.mock.calls.map(([order]) => [order.contractType, order.barrier]))
        .toEqual([['DIGITOVER', 4], ['DIGITOVER', 5], ['DIGITUNDER', 7]]);
});
