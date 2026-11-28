export const clamp = (value: number, minimum = 0, maximum = 1): number => Math.min(maximum, Math.max(minimum, value));

export const mean = (values: number[]): number =>
    values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;

export const betaPosteriorMean = (successes: number, total: number, alpha = 1, beta = 1): number =>
    (successes + alpha) / (total + alpha + beta);

export const wilsonInterval = (successes: number, total: number, z = 1.644854): { lower: number; upper: number } => {
    if (total <= 0) return { lower: 0, upper: 1 };
    const probability = successes / total;
    const denominator = 1 + (z * z) / total;
    const center = probability + (z * z) / (2 * total);
    const margin = z * Math.sqrt((probability * (1 - probability) + (z * z) / (4 * total)) / total);
    return {
        lower: clamp((center - margin) / denominator),
        upper: clamp((center + margin) / denominator),
    };
};

export const totalVariationDistance = (left: number[], right: number[]): number => {
    const length = Math.max(left.length, right.length);
    let distance = 0;
    for (let index = 0; index < length; index += 1) {
        distance += Math.abs((left[index] || 0) - (right[index] || 0));
    }
    return distance / 2;
};

export const exponentiallyWeightedMean = (values: number[], alpha = 0.2): number => {
    if (!values.length) return 0;
    let result = values[0];
    for (let index = 1; index < values.length; index += 1) {
        result = alpha * values[index] + (1 - alpha) * result;
    }
    return result;
};
