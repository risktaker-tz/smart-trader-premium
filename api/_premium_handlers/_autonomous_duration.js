const DEFAULT_MIN_AUTONOMOUS_SECONDS = 900;

const parseMinAutonomousSeconds = value => {
    const raw = String(value ?? '').trim();
    if (!/^\d+$/.test(raw)) return null;
    const seconds = Number(raw);
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
};

const resolveMinAutonomousSeconds = value => parseMinAutonomousSeconds(value) ?? DEFAULT_MIN_AUTONOMOUS_SECONDS;

module.exports = { DEFAULT_MIN_AUTONOMOUS_SECONDS, parseMinAutonomousSeconds, resolveMinAutonomousSeconds };
