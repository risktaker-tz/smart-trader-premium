const durationSeconds = { s: 1, m: 60, h: 3600, d: 86400 };

const contractDurationRanges = (contract) => {
    const parts = [contract.min_contract_duration, contract.max_contract_duration].map(value => /^(\d+)([smhdt])$/.exec(value || ''));
    if (parts.some(part => !part)) return [];
    const [, lower, lowerUnit] = parts[0];
    const [, upper, upperUnit] = parts[1];
    if (lowerUnit === 't' || upperUnit === 't') return [];

    const minimum = Number(lower) * durationSeconds[lowerUnit];
    const maximum = Number(upper) * durationSeconds[upperUnit];
    return Object.entries(durationSeconds).flatMap(([duration_unit, factor]) => {
        const min = Math.max(1, Math.ceil(minimum / factor));
        const max = Math.floor(maximum / factor);
        return min <= max ? [{ duration_unit, min, max }] : [];
    });
};

function normalizeContractFamilies(available) {
    const families = new Map();
    for (const contract of Array.isArray(available) ? available : []) {
        const type = contract?.contract_type;
        if (!type) continue;
        const family = families.get(type) || { contract_type: type, duration_ranges: [] };
        for (const range of contractDurationRanges(contract)) {
            if (!family.duration_ranges.some(item =>
                item.duration_unit === range.duration_unit && item.min === range.min && item.max === range.max
            )) family.duration_ranges.push(range);
        }
        if (contract.passthrough?.sell_supported) family.sell_supported = true;
        families.set(type, family);
    }
    return [...families.values()];
}

module.exports = { normalizeContractFamilies };
