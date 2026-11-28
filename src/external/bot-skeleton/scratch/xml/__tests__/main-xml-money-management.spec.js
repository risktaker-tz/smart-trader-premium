import { DOMParser } from '@xmldom/xmldom';
import fs from 'fs';
import path from 'path';

describe('default XML bot compatibility', () => {
    const mainXml = fs.readFileSync(path.resolve(__dirname, '../main.xml'), 'utf8').replace(/^\uFEFF/, '');
    const document = new DOMParser().parseFromString(mainXml, 'text/xml');
    const blocks = Array.from(document.getElementsByTagName('block'));
    const findBlock = type => blocks.find(block => block.getAttribute('type') === type);

    it('keeps fixed stake and disabled money management as defaults', () => {
        const stakeModule = findBlock('trade_definition_stake');
        const moneyManagement = findBlock('money_management_config');
        const tradeDefinition = findBlock('trade_definition');
        const initialization = Array.from(tradeDefinition.getElementsByTagName('statement')).find(
            statement => statement.getAttribute('name') === 'INITIALIZATION'
        );
        const tradeOptions = Array.from(tradeDefinition.getElementsByTagName('statement')).find(
            statement => statement.getAttribute('name') === 'SUBMARKET'
        );

        expect(stakeModule).toBeTruthy();
        expect(stakeModule.getElementsByTagName('field')[0].textContent).toBe('fixed');
        expect(stakeModule.getElementsByTagName('field')[1].textContent).toBe('1');
        expect(initialization.getElementsByTagName('block')[0].getAttribute('type')).toBe('trade_definition_stake');
        expect(initialization.getElementsByTagName('block')[1].getAttribute('type')).toBe('money_management_config');
        expect(initialization.getElementsByTagName('block')[2].getAttribute('type')).toBe(
            'trade_definition_entry_trigger'
        );
        expect(
            Array.from(tradeOptions.getElementsByTagName('block')).some(
                block => block.getAttribute('type') === 'money_current_stake'
            )
        ).toBe(true);
        expect(moneyManagement).toBeTruthy();
        expect(moneyManagement.getElementsByTagName('field')[0].textContent).toBe('none');
        expect(moneyManagement.getAttribute('collapsed')).toBeNull();
        expect(findBlock('money_stake_module')).toBeFalsy();
    });

    it('keeps prediction modes adaptive and the normal entry trigger in run once at start', () => {
        const tradeDefinition = findBlock('trade_definition');
        const tradeOptions = findBlock('trade_definition_tradeoptions');
        const tradeParameters = Array.from(tradeDefinition.getElementsByTagName('statement')).find(
            statement => statement.getAttribute('name') === 'TRADE_OPTIONS'
        );
        const initialization = Array.from(tradeDefinition.getElementsByTagName('statement')).find(
            statement => statement.getAttribute('name') === 'INITIALIZATION'
        );
        const tradeParameterTypes = Array.from(tradeParameters.getElementsByTagName('block')).map(block =>
            block.getAttribute('type')
        );
        const initializationTypes = Array.from(initialization.getElementsByTagName('block')).map(block =>
            block.getAttribute('type')
        );

        expect(findBlock('trade_definition_prediction_mode')).toBeFalsy();
        const entryTrigger = findBlock('trade_definition_entry_trigger');
        expect(entryTrigger).toBeTruthy();
        expect(
            Array.from(entryTrigger.getElementsByTagName('field')).find(field => field.getAttribute('name') === 'MODE')
                ?.textContent
        ).toBe('none');
        expect(
            Array.from(entryTrigger.getElementsByTagName('field')).find(
                field => field.getAttribute('name') === 'CHECK_EACH_TRADE'
            )?.textContent
        ).toBe('TRUE');
        expect(tradeOptions.getElementsByTagName('mutation')[0].getAttribute('prediction_mode')).toBe('normal');
        expect(tradeOptions.getElementsByTagName('mutation')[0].getAttribute('hedge_mode')).toBe('standard');
        expect(
            Array.from(tradeOptions.getElementsByTagName('field')).some(
                field => field.getAttribute('name') === 'SYNCHRONIZED_ENTRY_TIMEFRAME'
            )
        ).toBe(false);
        expect(tradeParameterTypes).toEqual([
            'trade_definition_market',
            'trade_definition_tradetype',
            'trade_definition_contracttype',
            'trade_definition_candleinterval',
            'trade_definition_restartbuysell',
            'trade_definition_restartonerror',
        ]);
        expect(initializationTypes).toEqual([
            'trade_definition_stake',
            'money_management_config',
            'trade_definition_entry_trigger',
        ]);
    });

    it('declares the managed stake configuration variables globally', () => {
        const variableNames = Array.from(document.getElementsByTagName('variable')).map(
            variable => variable.textContent
        );

        expect(variableNames).toEqual(expect.arrayContaining([
            'Smart Traders: Stake Mode',
            'Smart Traders: Base Stake',
            'Smart Traders: Balance Percentage',
            'Smart Traders: Current Stake',
            'Smart Traders: Money Management',
            'Smart Traders: MM Trigger',
            'Smart Traders: MM Trigger Count',
            'Smart Traders: MM Parameter',
            'Smart Traders: Hedge Leg A Stake',
            'Smart Traders: Hedge Leg B Stake',
            'Smart Traders: Hedge Leg A Money Management',
            'Smart Traders: Hedge Leg B Money Management',
        ]));
    });
});
