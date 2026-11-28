const Blockly = window.Blockly;
const generator = Blockly.JavaScript.javascriptGenerator;

const rotationPredictions = [
    { name: 'over_entry', label: 'Over entry', barrier: 2, min: 1, max: 7 },
    { name: 'over_recovery', label: 'Over first recovery', barrier: 3, min: 1, max: 7 },
    { name: 'over_final', label: 'Over final recovery (Under contract)', barrier: 5, min: 1, max: 9 },
    { name: 'under_entry', label: 'Under entry', barrier: 7, min: 2, max: 8 },
    { name: 'under_recovery', label: 'Under first recovery', barrier: 6, min: 2, max: 8 },
    { name: 'under_final', label: 'Under final recovery (Over contract)', barrier: 4, min: 0, max: 8 },
];

rotationPredictions.forEach(({ name, label, barrier, min, max }) => {
    const type = 'volatility_rotation_' + name + '_prediction';
    Blockly.Blocks[type] = {
        init() {
            this.jsonInit({
                message0: label + ' prediction %1',
                args0: [{ type: 'field_number', name: 'BARRIER', value: barrier, min, max, precision: 1 }],
                previousStatement: null,
                nextStatement: null,
                category: Blockly.Categories.Trade_Definition,
                colour: Blockly.Colours.Base.colour,
            });
        },
        restricted_parents: ['trade_definition'],
    };

    generator.forBlock[type] = block => {
        const value = Number(block.getFieldValue('BARRIER'));
        if (!Number.isInteger(value) || value < min || value > max) {
            throw new Error('Invalid prediction for ' + label + '.');
        }
        return "window.BinaryBotVolatilityPredictions = window.BinaryBotVolatilityPredictions || {};\n" +
            "window.BinaryBotVolatilityPredictions." + name + " = " + value + ";\n";
    };
});

Blockly.Blocks.volatility_rotation_entry = {
    init() {
        this.jsonInit({
            message0: 'Trade Volatility breakout rotation',
            previousStatement: 'Purchase',
            category: Blockly.Categories.Hedging,
            colour: Blockly.Colours.Special1.colour,
        });
    },
};

Blockly.Blocks.volatility_rotation_settlement = {
    init() {
        this.jsonInit({
            message0: 'Advance Volatility rotation on settlement',
            previousStatement: null,
            category: Blockly.Categories.After_Purchase,
            colour: Blockly.Colours.Special1.colour,
        });
    },
};

generator.forBlock.volatility_rotation_entry = () => `
if (typeof window.BinaryBotVolatilityRotation === 'undefined' || !window.BinaryBotVolatilityRotation) {
    var rotationSymbols = JSON.parse(Bot.getVolatilityRotationSymbols());
    var rotationStart = rotationSymbols.indexOf(window.BinaryBotPrivateOriginalSymbol);
    if (rotationStart < 0) {
        Bot.notify({message: 'Select an available Volatility starting market.', sound: 'silent'});
        throw new Error('Volatility rotation needs an available starting market.');
    }
    window.BinaryBotVolatilityRotation = {
        symbols: window.BinaryBotPrivateMarketCyclingEnabled
            ? rotationSymbols.slice(rotationStart).concat(rotationSymbols.slice(0, rotationStart))
            : [rotationSymbols[rotationStart]],
        index: 0, under: false, phase: 1, streak: 0, epoch: 0, announced: '', bound: '', placed: false
    };
}
var rotation = window.BinaryBotVolatilityRotation;
var market = rotation.symbols[rotation.index];
var over = rotation.phase === 3 ? rotation.under : !rotation.under;
var predictionKey = (rotation.under ? 'under_' : 'over_') +
    (rotation.phase === 1 ? 'entry' : rotation.phase === 2 ? 'recovery' : 'final');
var predictions = window.BinaryBotVolatilityPredictions || {};
var barrier = Object.prototype.hasOwnProperty.call(predictions, predictionKey)
    ? predictions[predictionKey]
    : ${JSON.stringify(Object.fromEntries(rotationPredictions.map(({ name, barrier }) => [name, barrier])))}[predictionKey];
var label = market + ' | P' + rotation.phase + ' ' + (over ? 'Over ' : 'Under ') + barrier;
if (rotation.bound !== market) {
    if (!Bot.switchVolatilityRotationMarket(market)) throw new Error('Could not bind Volatility market.');
    rotation.bound = market;
    rotation.epoch = 0;
}
if (rotation.phase < 3) {
    var tick = JSON.parse(Bot.getVolatilityRotationTick());
    var pair = tick.symbol === market && tick.pair ? tick.pair.join(' · ') : '';
    var qualified = rotation.streak >= 2;
    if (rotation.announced !== label || (tick.symbol === market && tick.epoch > rotation.epoch)) {
        var inZone = over ? tick.digit < barrier : tick.digit > barrier;
        var pairQualified = tick.symbol === market && tick.epoch > rotation.epoch && rotation.streak >= 1 && inZone;
        Bot.notify({message: label + ' | Last two: ' + (pair || 'Waiting for ticks') +
            (pairQualified ? ' | Qualified' : ''),
            className: pairQualified ? 'journal__text--success journal__text--live-chain' : 'journal__text--live-chain',
            sound: 'silent', replace_key: 'volatility-rotation:scan'});
        rotation.announced = label;
    }
    if (tick.symbol !== market || tick.epoch <= rotation.epoch || typeof tick.digit !== 'number') {
        if (!Bot.waitForVolatilityRotationTick(rotation.epoch)) {
            throw new Error('Volatility rotation lost its live market feed.');
        }
        return;
    }
    rotation.epoch = tick.epoch;
    if (over ? tick.digit < barrier : tick.digit > barrier) {
        rotation.streak++;
        return;
    }
    var ready = qualified && (over ? tick.digit > barrier && tick.digit < 9 : tick.digit < barrier && tick.digit > 0);
    rotation.streak = 0;
    if (!ready) return;
}
Bot.notify({message: label + (rotation.phase === 3 ? ' | Final recovery' : ' | Breakout ' + tick.digit), sound: 'silent'});
Bot.purchaseDigitOverUnder({contractType: over ? 'DIGITOVER' : 'DIGITUNDER', barrier: barrier, stake: Bot.getManagedStake()});
rotation.placed = Bot.getHedgePairEventStatus() === 'success';
Bot.consumeHedgePairEvent();
if (!rotation.placed) throw new Error('Volatility rotation purchase was not confirmed. Check Transactions before restarting.');
`;

generator.forBlock.volatility_rotation_settlement = block => {
    const tp = generator.valueToCode(block, 'TP', generator.ORDER_NONE) || '0';
    const sl = generator.valueToCode(block, 'SL', generator.ORDER_NONE) || '0';
    return `
if (typeof window.BinaryBotVolatilityRotation === 'undefined' || !window.BinaryBotVolatilityRotation || !window.BinaryBotVolatilityRotation.placed) return false;
var rotation = window.BinaryBotVolatilityRotation;
rotation.placed = false;
var total = Number(Bot.getTotalProfit(false));
var takeProfit = typeof Bot.take_profit_threshold === 'number' ? Bot.take_profit_threshold : ${tp};
var stopLoss = typeof Bot.stop_loss_threshold === 'number' ? Bot.stop_loss_threshold : ${sl};
if ((takeProfit > 0 && total >= takeProfit) || (stopLoss > 0 && total <= -stopLoss)) {
    Bot.notify({message: 'Volatility rotation | ' + (total >= 0 ? 'Take profit' : 'Stop loss') + ' reached', sound: 'silent'});
    Bot.isTradeAgain(false);
    return false;
}
var lost = Bot.isResult('loss');
if (lost && rotation.phase === 2) {
    rotation.phase = 3;
} else {
    var next = (rotation.index + 1) % rotation.symbols.length;
    if (lost && rotation.phase === 1) {
        rotation.phase = 2;
        rotation.wrapPending = next === 0;
    } else {
        rotation.phase = 1;
        if (next === 0 || rotation.wrapPending) rotation.under = !rotation.under;
        rotation.wrapPending = false;
    }
    rotation.index = next;
}
rotation.streak = 0;
rotation.announced = '';
Bot.isTradeAgain(true);
return true;
`;
};
