// ═══════════════════════════════════════════════════════════════════
// New contract families — engine integration tests.
// Verifies: the engine routes new contract types through the verified
// catalog request builder, existing digit request shapes stay
// byte-identical, duration limits and config defaults are correct, and
// hot-proposal streams never collide across different barrier configs.
// ═══════════════════════════════════════════════════════════════════

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import {
    DEFAULT_CONFIG,
    DigitContractPurchaseParams,
    getDerivContractType,
    getDurationLimits,
    getHotProposalKey,
    loadAllConfigs,
    purchaseDigitContract,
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

describe('new contract families — purchase request routing', () => {
    it('routes MULTUP through the verified catalog builder (no duration, multiplier + limit_order)', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-1', ask_price: '10.00', payout: '0' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'c-1', buy_price: '10.00', payout: '0', balance_after: '100' } });
        installApi(send);

        const result = await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 10,
            contractType: 'MULTUP',
            duration: 1,
            durationUnit: 'm',
            newContractExtras: {
                multiplier: 300,
                limitOrder: { take_profit: 5 },
            },
        });

        expect(result?.error).toBeUndefined();
        expect(result?.contract_id).toBe('c-1');
        expect(send).toHaveBeenCalledTimes(2);
        const proposalRequest = send.mock.calls[0][0];
        expect(proposalRequest).toEqual({
            proposal: 1,
            amount: 10,
            basis: 'stake',
            contract_type: 'MULTUP',
            currency: 'USD',
            symbol: 'R_100',
            multiplier: 300,
            limit_order: { take_profit: 5 },
        });
        expect(proposalRequest.duration).toBeUndefined();
        expect(proposalRequest.duration_unit).toBeUndefined();
    });

    it('routes two-barrier contracts with barrier + barrier2 offsets', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-2', ask_price: '10.00' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'c-2', buy_price: '10.00', payout: '24.13' } });
        installApi(send);

        await purchaseDigitContract({
            symbol: 'R_10',
            currency: 'USD',
            stake: 10,
            contractType: 'EXPIRYRANGE',
            duration: 5,
            durationUnit: 'm',
            newContractExtras: { barrierOffsets: { barrier: '+1.00', barrier2: '-1.00' } },
        });

        expect(send.mock.calls[0][0]).toEqual({
            proposal: 1,
            amount: 10,
            basis: 'stake',
            contract_type: 'EXPIRYRANGE',
            currency: 'USD',
            symbol: 'R_10',
            duration: 5,
            duration_unit: 'm',
            barrier: '+1.00',
            barrier2: '-1.00',
        });
    });

    it('sends RESETCALL without any barrier field', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-3', ask_price: '10.00' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'c-3', buy_price: '10.00', payout: '15.72' } });
        installApi(send);

        await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 10,
            contractType: 'RESETCALL',
            duration: 10,
            durationUnit: 'm',
            newContractExtras: {},
        });

        const request = send.mock.calls[0][0];
        expect(request.contract_type).toBe('RESETCALL');
        expect(request.barrier).toBeUndefined();
        expect(request.duration).toBe(10);
        expect(request.duration_unit).toBe('m');
    });

    it('keeps the Rise/Fall (CALL) request byte-identical when new extras are absent', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-4', ask_price: '10.00' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'c-4', buy_price: '10.00', payout: '19' } });
        installApi(send);

        await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 10,
            contractType: 'CALL',
            duration: 5,
            durationUnit: 't',
        });

        expect(send.mock.calls[0][0]).toEqual({
            proposal: 1,
            amount: 10,
            basis: 'stake',
            contract_type: 'CALL',
            currency: 'USD',
            duration: 5,
            duration_unit: 't',
            symbol: 'R_100',
        });
    });

    it('keeps the digit-barrier (DIGITOVER) request byte-identical when new extras are absent', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-5', ask_price: '10.00' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'c-5', buy_price: '10.00', payout: '55' } });
        installApi(send);

        await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 10,
            contractType: 'DIGITOVER',
            barrier: 4,
            duration: 1,
            durationUnit: 't',
        });

        expect(send.mock.calls[0][0]).toEqual({
            proposal: 1,
            amount: 10,
            basis: 'stake',
            contract_type: 'DIGITOVER',
            currency: 'USD',
            duration: 1,
            duration_unit: 't',
            symbol: 'R_100',
            barrier: '4',
        });
    });

    it('surfaces proposal rejections as errors and never sends a buy', async () => {
        const send = jest.fn().mockResolvedValueOnce({
            error: { code: 'InvalidBarrierSingle', message: 'Invalid barrier (Single barrier input is expected).' },
        });
        installApi(send);

        const result = await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 10,
            contractType: 'ONETOUCH',
            duration: 5,
            durationUnit: 'm',
            newContractExtras: { barrierOffsets: {} }, // barrier missing
        });

        expect(result?.error).toContain('Invalid barrier');
        expect(send).toHaveBeenCalledTimes(1); // proposal only — no buy
    });
});

describe('new contract families — prediction mapping', () => {
    it('maps every new side to its verified Deriv contract_type', () => {
        expect(getDerivContractType('multup')).toBe('MULTUP');
        expect(getDerivContractType('multdown')).toBe('MULTDOWN');
        expect(getDerivContractType('touch')).toBe('ONETOUCH');
        expect(getDerivContractType('notouch')).toBe('NOTOUCH');
        expect(getDerivContractType('vanilla_call')).toBe('VANILLALONGCALL');
        expect(getDerivContractType('vanilla_put')).toBe('VANILLALONGPUT');
        expect(getDerivContractType('turbo_long')).toBe('TURBOSLONG');
        expect(getDerivContractType('turbo_short')).toBe('TURBOSSHORT');
        expect(getDerivContractType('ends_between')).toBe('EXPIRYRANGE');
        expect(getDerivContractType('stays_between')).toBe('RANGE');
        expect(getDerivContractType('ends_out')).toBe('EXPIRYMISS');
        expect(getDerivContractType('goes_out')).toBe('UPORDOWN');
        expect(getDerivContractType('asian_up')).toBe('ASIANU');
        expect(getDerivContractType('asian_down')).toBe('ASIAND');
        expect(getDerivContractType('reset_call')).toBe('RESETCALL');
        expect(getDerivContractType('reset_put')).toBe('RESETPUT');
    });
});

describe('new contract families — duration limits', () => {
    it('exposes the verified ranges per family and unit', () => {
        expect(getDurationLimits('asian_options', 't')).toEqual({ min: 5, max: 10 });
        expect(getDurationLimits('turbo_options', 's')).toEqual({ min: 15, max: 59 });
        expect(getDurationLimits('touch_no_touch', 'h')).toEqual({ min: 1, max: 23 });
        expect(getDurationLimits('between_contracts', 'm')).toEqual({ min: 1, max: 59 });
        expect(getDurationLimits('reset_call_put', 'm')).toEqual({ min: 1, max: 59 });
    });

    it('does not change the existing families\u2019 limits', () => {
        expect(getDurationLimits('over_under')).toEqual({ min: 1, max: 10 });
        expect(getDurationLimits('rise_fall_tool', 's')).toEqual({ min: 5, max: 59 });
        expect(getDurationLimits('only_ups_downs')).toEqual({ min: 2, max: 5 });
    });
});

describe('new contract families — config defaults and persistence', () => {
    it('loads configs for every new family with verified defaults', () => {
        const configs = loadAllConfigs();
        for (const family of [
            'multipliers', 'touch_no_touch', 'vanilla_options', 'turbo_options',
            'between_contracts', 'in_out_contracts', 'asian_options', 'reset_call_put',
        ] as const) {
            expect(configs[family]).toBeDefined();
            expect(typeof configs[family].baseStake).toBe('number');
        }
        expect(configs.multipliers.multiplier).toBe(100);
        expect(configs.asian_options.durationUnit).toBe('t');
        expect(configs.asian_options.purchaseDuration).toBe(5);
        expect(configs.turbo_options.durationUnit).toBe('s');
        expect(configs.turbo_options.purchaseDuration).toBe(15);
        expect(configs.between_contracts.barrierUpper).toBe('+1.00');
        expect(configs.between_contracts.barrierLower).toBe('-1.00');
        expect(configs.touch_no_touch.barrierTouch).toBe('+0.50');
        expect(configs.vanilla_options.vanillaStrike).toBe('+0.00');
        expect(configs.turbo_options.turboBarrier).toBe('-1.90');
    });

    it('keeps the shared DEFAULT_CONFIG stake and money-management defaults', () => {
        expect(DEFAULT_CONFIG.baseStake).toBe(0.35);
        expect(DEFAULT_CONFIG.mmType).toBe('none');
        expect(DEFAULT_CONFIG.multiplierCancellation).toBe('none');
    });
});

describe('new contract families — hot proposal stream keys', () => {
    const baseParams: DigitContractPurchaseParams = {
        symbol: 'R_100',
        currency: 'USD',
        stake: 10,
        contractType: 'EXPIRYRANGE',
        duration: 5,
        durationUnit: 'm',
    };

    it('separates streams for different barrier offsets', () => {
        const keyA = getHotProposalKey({
            ...baseParams,
            newContractExtras: { barrierOffsets: { barrier: '+1.00', barrier2: '-1.00' } },
        });
        const keyB = getHotProposalKey({
            ...baseParams,
            newContractExtras: { barrierOffsets: { barrier: '+2.00', barrier2: '-1.00' } },
        });
        expect(keyA).not.toBe(keyB);
    });

    it('separates streams for different multipliers / limit orders / cancellation', () => {
        const multA = getHotProposalKey({
            ...baseParams, contractType: 'MULTUP',
            newContractExtras: { multiplier: 100 },
        });
        const multB = getHotProposalKey({
            ...baseParams, contractType: 'MULTUP',
            newContractExtras: { multiplier: 400 },
        });
        expect(multA).not.toBe(multB);

        const withLimits = getHotProposalKey({
            ...baseParams, contractType: 'MULTUP',
            newContractExtras: { multiplier: 100, limitOrder: { take_profit: 5, stop_loss: 5 } },
        });
        expect(withLimits).not.toBe(multA);

        const withCancel = getHotProposalKey({
            ...baseParams, contractType: 'MULTUP',
            newContractExtras: { multiplier: 100, cancellation: '10m' },
        });
        expect(withCancel).not.toBe(multA);
    });

    it('produces identical keys for identical params (stream reuse)', () => {
        const params: DigitContractPurchaseParams = {
            ...baseParams,
            newContractExtras: { barrierOffsets: { barrier: '+1.00', barrier2: '-1.00' } },
        };
        expect(getHotProposalKey(params)).toBe(getHotProposalKey({ ...params }));
    });
});
