const LEGACY_CONFIRMATION_MODES = {
    digit_breakout: 'breakout',
    digit_breakout_reappearance: 'breakout_reappearance',
};

export const migrateStrategyConfirmationModes = xml => {
    if (!xml?.querySelectorAll) return xml;
    xml.querySelectorAll('block[type="default_bot_strategy_condition"] field[name="CONFIRMATION_MODE"]').forEach(
        field => {
            const migrated = LEGACY_CONFIRMATION_MODES[String(field.textContent || '').trim()];
            if (migrated) field.textContent = migrated;
        }
    );
    return xml;
};
