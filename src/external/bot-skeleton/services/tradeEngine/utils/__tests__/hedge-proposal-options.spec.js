import { tradeOptionToBuy, tradeOptionToProposal } from '../helpers';

describe('hedging prediction proposal options', () => {
    const baseOptions = {
        amount: 1,
        basis: 'stake',
        contractTypes: ['DIGITOVER', 'DIGITUNDER'],
        currency: 'USD',
        duration: 1,
        duration_unit: 't',
        symbol: 'R_10',
    };

    it('keeps custom prediction barriers independent per hedge leg', () => {
        const proposals = tradeOptionToProposal(
            { ...baseOptions, predictionsByContract: [5, 4] },
            'purchase-reference'
        );

        expect(proposals[0].barrier).toBe(5);
        expect(proposals[1].barrier).toBe(4);
        expect(proposals[0].selected_tick).toBeUndefined();
        expect(proposals[1].selected_tick).toBeUndefined();
    });

    it('does not send digit prediction fields to Rise and Fall proposals', () => {
        const proposals = tradeOptionToProposal(
            { ...baseOptions, contractTypes: ['CALL', 'PUT'], predictionsByContract: [5, 4] },
            'purchase-reference'
        );

        proposals.forEach(proposal => {
            expect(proposal.barrier).toBeUndefined();
            expect(proposal.selected_tick).toBeUndefined();
        });
    });

    it('uses selected tick only for High Tick and Low Tick contracts', () => {
        const proposals = tradeOptionToProposal(
            { ...baseOptions, contractTypes: ['TICKHIGH', 'TICKLOW'], predictionsByContract: [7, 2] },
            'purchase-reference'
        );

        expect(proposals[0].selected_tick).toBe(7);
        expect(proposals[1].selected_tick).toBe(2);
        expect(proposals[0].barrier).toBeUndefined();
        expect(proposals[1].barrier).toBeUndefined();
    });

    it('keeps mixed hedge buy fields specific to each contract family', () => {
        const rise = tradeOptionToBuy('CALL', { ...baseOptions, prediction: 7 });
        const over = tradeOptionToBuy('DIGITOVER', { ...baseOptions, prediction: 7 });
        const highTick = tradeOptionToBuy('TICKHIGH', { ...baseOptions, prediction: 7 });

        expect(rise.parameters.barrier).toBeUndefined();
        expect(rise.parameters.selected_tick).toBeUndefined();
        expect(over.parameters.barrier).toBe(7);
        expect(over.parameters.selected_tick).toBeUndefined();
        expect(highTick.parameters.selected_tick).toBe(7);
        expect(highTick.parameters.barrier).toBeUndefined();
    });
});
