const RISE_FALL_SERVER_SETTING = 'premium_rise_fall_server_enabled';

const RISE_FALL_SERVER_DEFAULT = Object.freeze({
    key: RISE_FALL_SERVER_SETTING,
    value: 'false',
    description: 'Allow new server-side Rise/Fall purchases for Demo and Real accounts. Turning this off still allows open contracts to settle.',
    updated_at: null,
});

// Buy decisions use this targeted read, never the public configuration cache.
// The saved revision invalidates sessions armed before a switch change.
async function readRiseFallPurchaseControl(supabase) {
    const { data, error } = await supabase
        .from('app_settings')
        .select('value,updated_at')
        .eq('key', RISE_FALL_SERVER_SETTING)
        .maybeSingle();
    if (error) throw new Error('Could not verify the Rise/Fall server switch');
    const revision = typeof data?.updated_at === 'string' ? data.updated_at : null;
    return { enabled: data?.value === 'true' && revision !== null, revision };
}

function permitsRiseFallPurchase(control, armedRevision) {
    return control.enabled === true && control.revision !== null && control.revision === armedRevision;
}

module.exports = {
    RISE_FALL_SERVER_SETTING,
    RISE_FALL_SERVER_DEFAULT,
    readRiseFallPurchaseControl,
    permitsRiseFallPurchase,
};
