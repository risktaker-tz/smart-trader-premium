// BIDIRECTIONAL CONFIGURATION SYNC (MASTER INTEGRATION §3) — the tagged
// patch primitives that carry edits between Trading Lab and Bubble Lab:
//
//   • patchBubbleLabConfig — a BUBBLE-side edit (tagged 'bubble'); the lab
//     mirrors it into its own per-family configuration.
//   • applyLabFamilyPatch — a LAB-side edit propagated into the store
//     (tagged 'lab'); the lab never mirrors it back.
//   • The loop guard: a value-equal patch (the echo of a just-applied
//     change) is a STRICT NO-OP — no revision bump, no editor flip, no
//     subscriber notification — so lab→bubble→lab propagation always
//     terminates in exactly one pass.
//   • Active-execution separation (§3.4): neither primitive ever touches
//     the selection (contract/market/barrier) — a running session's frozen
//     snapshot and the user's selection are untouchable by configuration
//     synchronization.
import { act } from '@testing-library/react';
import {
    applyLabFamilyPatch,
    getBubbleLabConfigState,
    patchBubbleLabConfig,
    resetBubbleLabConfigForTests,
    seedBubbleLabCatalog,
    subscribeBubbleLabConfig,
} from '../bubble-lab-config';

const seed = () => {
    act(() => {
        resetBubbleLabConfigForTests();
        seedBubbleLabCatalog(
            {
                rise_fall: { baseStake: 1, purchaseDuration: 5, durationUnit: 's', prediction: 'rise' },
                over_under: { baseStake: 0.5, purchaseDuration: 2, durationUnit: 't', prediction: 'over' },
            },
            { contractType: 'rise_fall', symbol: 'R_100', barrierDigit: 5 }
        );
    });
};

describe('Bubble Lab config sync — tagged patches (MASTER INTEGRATION §3)', () => {
    beforeEach(seed);

    it('tags a Bubble Lab edit as editor "bubble" and bumps the revision', () => {
        const before = getBubbleLabConfigState();
        act(() => {
            patchBubbleLabConfig('rise_fall', { baseStake: 2.5 });
        });
        const after = getBubbleLabConfigState();
        expect(after.configs.rise_fall?.baseStake).toBe(2.5);
        expect(after.lastEditor).toBe('bubble');
        expect(after.revision).toBeGreaterThan(before.revision);
        // Selection is never touched by a configuration patch (§3.4).
        expect(after.contractType).toBe(before.contractType);
        expect(after.symbol).toBe(before.symbol);
        expect(after.barrierDigit).toBe(before.barrierDigit);
    });

    it('tags a lab propagation as editor "lab" and keeps every other family intact', () => {
        act(() => {
            applyLabFamilyPatch('rise_fall', { purchaseDuration: 3, mmType: 'martingale' as never });
        });
        const state = getBubbleLabConfigState();
        expect(state.configs.rise_fall?.purchaseDuration).toBe(3);
        expect(state.lastEditor).toBe('lab');
        // The untouched family keeps its seeded values.
        expect(state.configs.over_under?.purchaseDuration).toBe(2);
    });

    it('a value-equal patch is a strict no-op (the echo cannot loop or flip the editor tag)', () => {
        act(() => {
            patchBubbleLabConfig('rise_fall', { baseStake: 2.5 });
        });
        const afterBubbleEdit = getBubbleLabConfigState();
        expect(afterBubbleEdit.lastEditor).toBe('bubble');

        const notifications: number[] = [];
        act(() => {
            const unsubscribe = subscribeBubbleLabConfig(() => notifications.push(getBubbleLabConfigState().revision));
            // The lab mirrors the change back (updateConfig echo): identical value.
            const echoed = applyLabFamilyPatch('rise_fall', { baseStake: 2.5 });
            expect(echoed).toBe(false);
            unsubscribe();
        });

        const state = getBubbleLabConfigState();
        // No revision bump, no editor flip, no notifications.
        expect(state.revision).toBe(afterBubbleEdit.revision);
        expect(state.lastEditor).toBe('bubble');
        expect(notifications).toHaveLength(0);
    });

    it('object-valued fields compare by value, not identity (nested config objects sync without false echoes)', () => {
        act(() => {
            applyLabFamilyPatch('rise_fall', {
                entryPoint: { ...getBubbleLabConfigState().configs.rise_fall?.entryPoint } as never,
            });
        });
        const state = getBubbleLabConfigState();
        // A deep-equal object patch changed nothing — no revision, no tag.
        expect(state.lastEditor).toBeNull();
        expect(state.revision).toBe(1); // only the seed
    });

    it('returns false for unknown families (the one-time seed owns first materialization)', () => {
        act(() => {
            const changed = applyLabFamilyPatch('signal_seeker', { baseStake: 9 });
            expect(changed).toBe(false);
        });
        expect(getBubbleLabConfigState().configs.signal_seeker).toBeUndefined();
    });

    it('a repeated identical Bubble Lab patch does not bump the revision either', () => {
        act(() => {
            patchBubbleLabConfig('rise_fall', { takeProfit: 20 });
        });
        const first = getBubbleLabConfigState();
        act(() => {
            patchBubbleLabConfig('rise_fall', { takeProfit: 20 });
        });
        const second = getBubbleLabConfigState();
        expect(second.revision).toBe(first.revision);
    });
});
