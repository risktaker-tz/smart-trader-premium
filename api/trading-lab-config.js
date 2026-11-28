const { createClient } = require('@supabase/supabase-js');
const { consumeRateLimit, prepareCors, sendJson } = require('./_security');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

// Trading Lab histogram confidential defaults (audit-grade key list — must stay
// in sync with src/utils/trading-lab-histogram-defaults.ts). The values live in
// app_settings behind the admin-role RLS allowlist; this read-only endpoint is
// the single sanctioned path that resolves them for user clients. The numbers
// drive histogram tick windows only — the UI never displays them.
const TRADING_LAB_HISTOGRAM_SETTING_KEYS = [
    'trading_lab_histogram_ou_major_default_ticks',
    'trading_lab_histogram_ou_minor_default_ticks',
    'trading_lab_histogram_even_odd_confirmation_default_ticks',
    'trading_lab_histogram_rise_fall_confirmation_default_ticks',
];

// Same supported tick-history range as the Trading Lab "Ticks to Analyse"
// input (1 – 20,000) and the digit-stream buffer depth.
const HISTOGRAM_WINDOW_MIN = 1;
const HISTOGRAM_WINDOW_MAX = 20000;

const parseHistogramWindowValue = rawValue => {
    if (rawValue === null || rawValue === undefined) return null;
    const trimmed = String(rawValue).trim();
    if (trimmed === '') return null;
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < HISTOGRAM_WINDOW_MIN || parsed > HISTOGRAM_WINDOW_MAX) {
        return null;
    }
    return parsed;
};

module.exports = async (request, response) => {
    const cors = prepareCors(request, response, 'GET, OPTIONS');
    if (cors.handled) return;
    if (request.headers.origin && !cors.allowed) {
        sendJson(response, 403, { values: null, error: 'Unsupported request origin' });
        return;
    }

    if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET');
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
    }

    const rate = consumeRateLimit(request, 'trading-lab-config', 120, 60 * 1000);
    response.setHeader('RateLimit-Remaining', String(rate.remaining));
    if (!rate.allowed) {
        response.setHeader('Retry-After', String(rate.retryAfterSeconds));
        sendJson(response, 429, { values: null, error: 'Too many requests. Please wait and try again.' });
        return;
    }

    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        sendJson(response, 503, { values: null, error: 'Trading Lab configuration is temporarily unavailable.' });
        return;
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false },
    });

    try {
        const { data: settings, error: settingsError } = await supabase
            .from('app_settings')
            .select('key,value')
            .in('key', TRADING_LAB_HISTOGRAM_SETTING_KEYS);

        if (settingsError) throw settingsError;

        const storedByKey = new Map((settings || []).map(setting => [setting.key, setting.value]));

        sendJson(response, 200, {
            values: {
                ouMajor: parseHistogramWindowValue(storedByKey.get('trading_lab_histogram_ou_major_default_ticks')),
                ouMinor: parseHistogramWindowValue(storedByKey.get('trading_lab_histogram_ou_minor_default_ticks')),
                evenOddConfirmation: parseHistogramWindowValue(
                    storedByKey.get('trading_lab_histogram_even_odd_confirmation_default_ticks')
                ),
                riseFallConfirmation: parseHistogramWindowValue(
                    storedByKey.get('trading_lab_histogram_rise_fall_confirmation_default_ticks')
                ),
            },
        });
    } catch {
        sendJson(response, 500, { values: null, error: 'Trading Lab configuration request failed.' });
    }
};
