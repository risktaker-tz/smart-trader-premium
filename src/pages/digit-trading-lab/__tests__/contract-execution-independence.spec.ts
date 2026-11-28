// ═══════════════════════════════════════════════════════════════════
// Bubble Lab contract-selection independence (MASTER EXECUTION PROMPT
// Phase 1 + Phase 7A).
//
// Regression coverage for the scheduling / card-switch decisions that
// used to key off the Trading Lab's ACTIVE CARD selection for every
// run, silently dropping every purchase of a Bubble Lab-origin run on
// a different contract (the run showed "running" but never fired) and
// letting a card switch kill the run mid-flight.
//
// Scenario matrix from the mission:
//   A. Lab: Rise/Fall   · Bubble Lab: Over/Under  → executes Over/Under
//   B. Lab: Over/Under  · Bubble Lab: Even/Odd    → executes Even/Odd
//   C. Lab: Match/Diff  · Bubble Lab: Rise/Fall   → executes Rise/Fall
//   D. Any lab contract · Any Bubble Lab contract → executes Bubble Lab's
// ═══════════════════════════════════════════════════════════════════

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

let sourceIdCounter = 0;
const mockNotifyPurchase = jest.fn().mockResolvedValue(undefined);
const mockAbortExecution = jest.fn().mockResolvedValue(undefined);

jest.mock('@/services/copy-trading-service', () => ({
    notifyCopyTradingPurchase: (...args: unknown[]) => mockNotifyPurchase(...args),
    abortCopyTradingExecution: (...args: unknown[]) => mockAbortExecution(...args),
    makeCopySourceTransactionId: () => `src-${(sourceIdCounter += 1)}`,
}));

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { DigitContractType } from '../digit-trading-engine';
import {
    purchaseDigitContract,
    shouldDispatchScheduledTrade,
    shouldStopRunOnCardSwitch,
} from '../digit-trading-engine';

const installApi = (send: jest.Mock) => {
    (api_base as unknown as { api: unknown }).api = {
        send,
        onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })) })),
    };
};

const resetApi = () => {
    (api_base as unknown as { api: unknown }).api = null;
};

beforeEach(resetApi);
afterEach(resetApi);

describe('scheduled-trade dispatch decision (scheduleTrade timer callback)', () => {
    const decision = (
        runActive: boolean,
        runOrigin: 'bubble_lab' | undefined,
        selectedContractType: DigitContractType,
        runContractType: DigitContractType
    ) =>
        shouldDispatchScheduledTrade({
            runActive,
            runOrigin,
            selectedContractType,
            runContractType,
        });

    it('dispatches a Bubble Lab-origin run whose contract differs from the lab card (Scenario A)', () => {
        expect(decision(true, 'bubble_lab', 'rise_fall', 'over_under')).toBe(true);
    });

    it('dispatches every Bubble Lab-origin selection regardless of the lab card (Scenarios B–D)', () => {
        expect(decision(true, 'bubble_lab', 'over_under', 'even_odd')).toBe(true);
        expect(decision(true, 'bubble_lab', 'matches_differs', 'rise_fall')).toBe(true);
        expect(decision(true, 'bubble_lab', 'strategy_builder', 'high_low_tick')).toBe(true);
    });

    it('dispatches a Bubble Lab-origin run even when the card matches', () => {
        expect(decision(true, 'bubble_lab', 'over_under', 'over_under')).toBe(true);
    });

    it('keeps the lab-origin card soft stop (unchanged lab behavior)', () => {
        expect(decision(true, undefined, 'rise_fall', 'over_under')).toBe(false);
        expect(decision(true, undefined, 'even_odd', 'even_odd')).toBe(true);
    });

    it('never dispatches an inactive run', () => {
        expect(decision(false, 'bubble_lab', 'rise_fall', 'over_under')).toBe(false);
        expect(decision(false, undefined, 'over_under', 'over_under')).toBe(false);
    });
});

describe('card-switch stop decision (lab card selection effect)', () => {
    const decision = (
        runActive: boolean,
        runOrigin: 'bubble_lab' | undefined,
        runContractType: DigitContractType,
        selectedContractType: DigitContractType
    ) =>
        shouldStopRunOnCardSwitch({
            runActive,
            runOrigin,
            runContractType,
            selectedContractType,
        });

    it('never stops a Bubble Lab-origin run when the lab card changes', () => {
        expect(decision(true, 'bubble_lab', 'over_under', 'rise_fall')).toBe(false);
        expect(decision(true, 'bubble_lab', 'even_odd', 'matches_differs')).toBe(false);
    });

    it('keeps the lab-origin soft stop on card switch (unchanged lab behavior)', () => {
        expect(decision(true, undefined, 'over_under', 'rise_fall')).toBe(true);
    });

    it('never stops a matching-card or inactive run', () => {
        expect(decision(true, undefined, 'rise_fall', 'rise_fall')).toBe(false);
        expect(decision(true, 'bubble_lab', 'rise_fall', 'rise_fall')).toBe(false);
        expect(decision(false, undefined, 'over_under', 'rise_fall')).toBe(false);
    });
});

describe('outgoing proposal fidelity for Bubble Lab-origin runs', () => {
    // The frozen Bubble Lab run configuration hands these params to the
    // shared engine (buildFrozenBubbleLabRun → startTrading runConfig →
    // fireTrade → purchaseDigitContract). The engine must build the
    // request EXACTLY from the passed contract — never from any other
    // surface's selection, and never a substituted contract.
    const frozenBubbleParams = {
        symbol: '1HZ100V',
        currency: 'USD',
        stake: 2.5,
        contractType: 'DIGITOVER' as const,
        barrier: 5,
        duration: 3,
        durationUnit: 't' as const,
    };

    it('sends Over/Under exactly as selected even while the lab is on Rise/Fall', async () => {
        const send = jest.fn().mockResolvedValue({ proposal: { id: 'ou-quote', ask_price: 2.5 } });
        installApi(send);
        const direct = jest.fn().mockResolvedValue({
            buy: { contract_id: 41001, buy_price: '2.50', payout: '4.80', balance_after: '100' },
        });
        Object.assign(api_base.api, { sendLabPurchase: direct });

        const result = await purchaseDigitContract(frozenBubbleParams);

        expect(result?.error).toBeUndefined();
        expect(result?.contract_id).toBe(41001);
        // The proposal request must carry BUBBLE LAB's contract.
        expect(send).toHaveBeenCalledTimes(1);
        const proposalRequest = send.mock.calls[0][0] as Record<string, unknown>;
        expect(proposalRequest.proposal).toBe(1);
        expect(proposalRequest.contract_type).toBe('DIGITOVER');
        expect(proposalRequest.barrier).toBe('5');
        expect(proposalRequest.symbol).toBe('1HZ100V');
        expect(proposalRequest.amount).toBe(2.5);
        expect(proposalRequest.duration).toBe(3);
        expect(proposalRequest.duration_unit).toBe('t');
        // The buy must consume THAT proposal.
        expect(direct).toHaveBeenCalledTimes(1);
        expect(direct.mock.calls[0][0]).toEqual({ buy: 'ou-quote', price: 2.5 });
    });

    it('sends Even/Odd exactly as selected (Scenario B)', async () => {
        const send = jest.fn().mockResolvedValue({ proposal: { id: 'eo-quote', ask_price: 1 } });
        installApi(send);
        const direct = jest.fn().mockResolvedValue({
            buy: { contract_id: 41002, buy_price: '1', payout: '1.9', balance_after: '99' },
        });
        Object.assign(api_base.api, { sendLabPurchase: direct });

        await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 1,
            contractType: 'DIGITEVEN',
            duration: 2,
            durationUnit: 't',
        });

        const proposalRequest = send.mock.calls[0][0] as Record<string, unknown>;
        expect(proposalRequest.contract_type).toBe('DIGITEVEN');
        // Parity contracts never carry a barrier.
        expect(proposalRequest.barrier).toBeUndefined();
    });

    it('sends Rise/Fall exactly as selected (Scenario C)', async () => {
        const send = jest.fn().mockResolvedValue({ proposal: { id: 'rf-quote', ask_price: 5 } });
        installApi(send);
        const direct = jest.fn().mockResolvedValue({
            buy: { contract_id: 41003, buy_price: '5', payout: '9.5', balance_after: '95' },
        });
        Object.assign(api_base.api, { sendLabPurchase: direct });

        await purchaseDigitContract({
            symbol: 'R_50',
            currency: 'USD',
            stake: 5,
            contractType: 'PUT',
            duration: 5,
            durationUnit: 's',
        });

        const proposalRequest = send.mock.calls[0][0] as Record<string, unknown>;
        expect(proposalRequest.contract_type).toBe('PUT');
        expect(proposalRequest.duration_unit).toBe('s');
    });

    it('never buys a substituted contract when the selected proposal is rejected', async () => {
        const send = jest.fn().mockResolvedValue({
            error: { code: 'InvalidContractProposal', message: 'trading is not offered for this duration' },
        });
        installApi(send);
        const direct = jest.fn();
        Object.assign(api_base.api, { sendLabPurchase: direct });

        const result = await purchaseDigitContract(frozenBubbleParams);

        expect(result?.error).toContain('trading is not offered for this duration');
        expect(result?.contract_id).toBe('');
        // Exactly ONE proposal attempt — no buy, no alternative contract.
        expect(send).toHaveBeenCalledTimes(1);
        expect((send.mock.calls[0][0] as Record<string, unknown>).contract_type).toBe('DIGITOVER');
        expect(direct).not.toHaveBeenCalled();
    });
});
