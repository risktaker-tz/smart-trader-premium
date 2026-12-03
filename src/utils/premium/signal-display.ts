import { findSignalContract } from './signal-contracts';

export const PARTICIPATION_UNITS = { m: 1, h: 60, d: 1440 };
export type ParticipationUnit = keyof typeof PARTICIPATION_UNITS;

export const CANDLE_MINUTES = [5, 15, 30, 45, ...Array.from({ length: 24 }, (_, index) => (index + 1) * 60)];

const LABELS: Record<string, Record<string, string>> = {
    over_under: { over: 'Over', under: 'Under' },
    even_odd: { even: 'Even', odd: 'Odd' },
    matches_differs: { even: 'Matches', odd: 'Differs' },
    multiplier: { call: 'Up', put: 'Down' },
};

export const signalDirectionLabel = (category: string, direction: string) => {
    if (direction === 'call' || direction === 'put') {
        return findSignalContract(category)?.labels[direction] ?? LABELS[category]?.[direction] ?? '';
    }
    return LABELS[category]?.[direction] ?? '';
};
