export const CANDLE_MINUTES = [5, 15, 30, 45, ...Array.from({ length: 24 }, (_, index) => (index + 1) * 60)];

const LABELS: Record<string, Record<string, string>> = {
    rise_fall: { call: 'Rise', put: 'Fall' },
    higher_lower: { call: 'Higher', put: 'Lower' },
    over_under: { over: 'Over', under: 'Under' },
    even_odd: { even: 'Even', odd: 'Odd' },
    matches_differs: { even: 'Matches', odd: 'Differs' },
    multiplier: { call: 'Up', put: 'Down' },
};

export const signalDirectionLabel = (category: string, direction: string) => LABELS[category]?.[direction] ?? '';
