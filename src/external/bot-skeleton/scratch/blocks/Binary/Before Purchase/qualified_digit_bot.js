const Blockly = window.Blockly;
const generator = Blockly.JavaScript.javascriptGenerator;

Blockly.Blocks.qualified_digit_settings = {
    init() {
        this.jsonInit({
            message0: 'Digit threshold %1 %% · ticks %2 · max normal trades %3',
            args0: [
                { type: 'field_number', name: 'THRESHOLD', value: 9.8, min: 0.1, max: 100 },
                { type: 'field_number', name: 'TICKS', value: 1000, min: 1, max: 1000, precision: 1 },
                { type: 'field_number', name: 'MAX_TRADES', value: 2, min: 1, precision: 1 },
            ],
            previousStatement: null,
            nextStatement: null,
            colour: Blockly.Colours.Base.colour,
        });
    },
    restricted_parents: ['trade_definition'],
};

Blockly.Blocks.qualified_digit_purchase = {
    init() {
        this.jsonInit({ message0: 'Trade qualified Over 3 or Under 6', previousStatement: 'Purchase', colour: Blockly.Colours.Base.colour });
    },
};
Blockly.Blocks.qualified_digit_settlement = {
    init() {
        this.jsonInit({ message0: 'Settle qualified Over/Under cycle', previousStatement: null, colour: Blockly.Colours.Base.colour });
    },
};

generator.forBlock.qualified_digit_settings = block => {
    const config = {
        threshold: Number(block.getFieldValue('THRESHOLD')),
        ticksToAnalyze: Number(block.getFieldValue('TICKS')),
        maxNormalTrades: Number(block.getFieldValue('MAX_TRADES')),
    };
    return 'window.qualifiedDigitSettings = ' + JSON.stringify(config) + ';\n';
};
generator.forBlock.qualified_digit_purchase = () => `
var cycle = window.qualifiedDigitCycle;
var candidate = null;
if (!cycle) {
    if (!window.qualifiedDigitMonitorStarted) {
        Bot.notify({message: 'Scanning markets for Over 3 and Under 6', sound: 'silent'});
        if (!Bot.startQualifiedDigitMonitor(window.qualifiedDigitSettings, window.BinaryBotPrivateMarketList)) {
            throw new Error('Select a market group with at least two available digit markets.');
        }
        window.qualifiedDigitMonitorStarted = true;
    }
    candidate = JSON.parse(Bot.nextQualifiedDigitSignal());
    if (!Bot.isQualifiedDigitMonitorCurrent()) throw new Error('The Over/Under market connection changed.');
    if (!candidate) return;
    cycle = { symbol: candidate.symbol, side: candidate.side, normalTrades: 0, recovery: false, placed: false };
}
if (!Bot.purchaseQualifiedDigit(cycle, candidate)) return;
window.qualifiedDigitCycle = cycle;
Bot.reportQualifiedDigitEvent(cycle.symbol + ' | ' + (cycle.recovery ? 'Recovery ordered' : 'Trade ' + (cycle.normalTrades + 1) + ' ordered'));
cycle.placed = Bot.getHedgePairEventStatus() === 'success';
Bot.consumeHedgePairEvent();
if (!cycle.placed) throw new Error('Purchase was not confirmed. Check Transactions before restarting.');
if (!cycle.recovery) cycle.normalTrades++;
`;
generator.forBlock.qualified_digit_settlement = () => `
var cycle = window.qualifiedDigitCycle;
if (!cycle || !cycle.placed) return false;
cycle.placed = false;
var profit = Number(Bot.getTotalProfit(false));
if ((Bot.take_profit_threshold > 0 && profit >= Bot.take_profit_threshold) ||
    (Bot.stop_loss_threshold > 0 && profit <= -Bot.stop_loss_threshold)) {
    Bot.isTradeAgain(false);
    return false;
}
var lost = Bot.isResult('loss');
if (cycle.recovery || (!lost && cycle.normalTrades >= window.qualifiedDigitSettings.maxNormalTrades)) {
    Bot.completeQualifiedDigitCycle(cycle.symbol);
    window.qualifiedDigitCycle = null;
} else if (lost) {
    cycle.recovery = true;
}
Bot.isTradeAgain(true);
return true;
`;
