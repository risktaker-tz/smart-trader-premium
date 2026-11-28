import { migrateStrategyConfirmationModes } from '../strategy-confirmation-migration';

describe('strategy confirmation XML migration', () => {
    it.each([
        ['digit_breakout', 'breakout'],
        ['digit_breakout_reappearance', 'breakout_reappearance'],
    ])('migrates %s without changing the surrounding strategy', (legacyMode, expectedMode) => {
        const xml = new DOMParser().parseFromString(
            `<xml><block type="default_bot_strategy_condition"><field name="CONFIRMATION_MODE">${legacyMode}</field><field name="DIGIT_VALUE_NUMBER">4</field></block></xml>`,
            'application/xml'
        ).documentElement;

        migrateStrategyConfirmationModes(xml);

        expect(xml.querySelector('field[name="CONFIRMATION_MODE"]')?.textContent).toBe(expectedMode);
        expect(xml.querySelector('field[name="DIGIT_VALUE_NUMBER"]')?.textContent).toBe('4');
    });

    it('leaves current modes and unrelated blocks untouched', () => {
        const xml = new DOMParser().parseFromString(
            '<xml><block type="default_bot_strategy_condition"><field name="CONFIRMATION_MODE">reappearance</field></block><block type="text"><field name="CONFIRMATION_MODE">digit_breakout</field></block></xml>',
            'application/xml'
        ).documentElement;

        migrateStrategyConfirmationModes(xml);

        expect(
            Array.from(xml.querySelectorAll('field[name="CONFIRMATION_MODE"]')).map(field => field.textContent)
        ).toEqual(['reappearance', 'digit_breakout']);
    });
});
