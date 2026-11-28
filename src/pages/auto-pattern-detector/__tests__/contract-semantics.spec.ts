import { contractTypeForPrediction, evaluatePrediction } from '../configuration';
import type { APDPredictionKind, APDResolvedTarget } from '../types';

const contractTypes: Record<APDPredictionKind, string> = {
    over: 'DIGITOVER',
    under: 'DIGITUNDER',
    differs: 'DIGITDIFF',
    even: 'DIGITEVEN',
    odd: 'DIGITODD',
};

const targetFor = (kind: APDPredictionKind, barrier?: number): APDResolvedTarget => ({
    targetId: `${kind}:${barrier ?? 'family'}`,
    kind,
    barrier,
    label: kind,
});

describe('APD digit contract truth', () => {
    it.each(Object.entries(contractTypes) as Array<[APDPredictionKind, string]>)(
        'maps %s to the authoritative Deriv contract type %s',
        (kind, expectedContractType) => {
            expect(contractTypeForPrediction(targetFor(kind, kind === 'even' || kind === 'odd' ? undefined : 5))).toBe(
                expectedContractType
            );
        }
    );

    it('evaluates every settlement digit against every barrier without fallback semantics', () => {
        for (let barrier = 0; barrier <= 8; barrier += 1) {
            for (let digit = 0; digit <= 9; digit += 1) {
                expect(evaluatePrediction(targetFor('over', barrier), digit)).toBe(digit > barrier);
            }
        }
        for (let barrier = 1; barrier <= 9; barrier += 1) {
            for (let digit = 0; digit <= 9; digit += 1) {
                expect(evaluatePrediction(targetFor('under', barrier), digit)).toBe(digit < barrier);
            }
        }
        for (let barrier = 0; barrier <= 9; barrier += 1) {
            for (let digit = 0; digit <= 9; digit += 1) {
                expect(evaluatePrediction(targetFor('differs', barrier), digit)).toBe(digit !== barrier);
            }
        }

        for (let digit = 0; digit <= 9; digit += 1) {
            expect(evaluatePrediction(targetFor('even'), digit)).toBe(digit % 2 === 0);
            expect(evaluatePrediction(targetFor('odd'), digit)).toBe(digit % 2 === 1);
        }
    });
});
