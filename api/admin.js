const { createClient } = require('@supabase/supabase-js');
const { randomBytes } = require('crypto');
const {
    consumeRateLimit,
    getBearerToken,
    prepareCors,
    readJsonBody,
    sendJson,
} = require('./_security');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const BOT_STORAGE_PUBLIC_MARKER = '/storage/v1/object/public/bots/';

const ADMIN_ACTIONS = new Set([
    'admin_add_community_link',
    'admin_archive_bot',
    'admin_archive_bot_category',
    'admin_clear_competition_records',
    'admin_create_bot',
    'admin_create_bot_category',
    'admin_delete_bot_cascade',
    'admin_delete_bot_category',
    'admin_delete_community_link',
    'admin_export_competition_winners',
    'admin_finalize_competition_winners',
    'admin_get_app_settings',
    'admin_get_user_statistics',
    'admin_get_competition_config',
    'admin_list_competition_participants',
    'admin_reorder_community_links',
    'admin_save_competition_config',
    'admin_set_competition_participant_status',
    'admin_update_bot',
    'admin_update_community_link',
    'admin_upsert_app_setting',
    'fn_update_admin_password',
    'fn_update_admin_username',
]);

const cleanCredential = (value, maximumLength) => String(value || '').trim().slice(0, maximumLength);

const getBotStoragePath = value => {
    try {
        const pathname = new URL(String(value || '')).pathname;
        const markerIndex = pathname.indexOf(BOT_STORAGE_PUBLIC_MARKER);
        if (markerIndex < 0) return '';
        const path = decodeURIComponent(pathname.slice(markerIndex + BOT_STORAGE_PUBLIC_MARKER.length));
        return /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.xml$/i.test(path) ? path : '';
    } catch {
        return '';
    }
};

module.exports = async (request, response) => {
    const cors = prepareCors(request, response);
    if (cors.handled) return;
    if (request.headers.origin && !cors.allowed) {
        sendJson(response, 403, { error: 'Unsupported request origin' });
        return;
    }
    if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
    }
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        sendJson(response, 503, { error: 'Admin service is temporarily unavailable.' });
        return;
    }

    try {
        const body = await readJsonBody(request, 64 * 1024);
        const action = String(body.action || '');
        const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

        if (action === 'login') {
            const rate = consumeRateLimit(request, 'admin-login', 5, 15 * 60 * 1000);
            response.setHeader('RateLimit-Remaining', String(rate.remaining));
            if (!rate.allowed) {
                response.setHeader('Retry-After', String(rate.retryAfterSeconds));
                sendJson(response, 429, { success: false, rateLimited: true });
                return;
            }
            const username = cleanCredential(body.username, 80);
            const password = String(body.password || '').slice(0, 256);
            if (!username || !password) {
                sendJson(response, 400, { success: false, error: 'Username and password are required.' });
                return;
            }
            const { data, error } = await supabase.rpc('admin_login', {
                p_username: username,
                p_password: password,
            });
            if (error) throw error;
            sendJson(response, data?.success ? 200 : data?.rateLimited ? 429 : 401, data || { success: false });
            return;
        }

        const rate = consumeRateLimit(request, 'admin-api', 180, 60 * 1000);
        response.setHeader('RateLimit-Remaining', String(rate.remaining));
        if (!rate.allowed) {
            response.setHeader('Retry-After', String(rate.retryAfterSeconds));
            sendJson(response, 429, { error: 'Too many admin requests. Please wait and try again.' });
            return;
        }

        const sessionToken = getBearerToken(request);
        if (!sessionToken) {
            sendJson(response, 401, { error: 'Admin session is required.' });
            return;
        }

        if (action === 'validate') {
            const { data, error } = await supabase.rpc('is_admin_session_valid', { p_session_token: sessionToken });
            if (error) throw error;
            sendJson(response, data === true ? 200 : 401, { valid: data === true });
            return;
        }

        if (
            action === 'create_bot_upload' ||
            action === 'delete_bot_upload' ||
            action === 'admin_delete_bot_cascade'
        ) {
            const { data: sessionValid, error: validationError } = await supabase.rpc('is_admin_session_valid', {
                p_session_token: sessionToken,
            });
            if (validationError) throw validationError;
            if (sessionValid !== true) {
                sendJson(response, 401, { error: 'Admin session is invalid or expired.' });
                return;
            }

            const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? body.args : {};
            if (action === 'create_bot_upload') {
                const botId = String(args.bot_id || '').trim();
                const originalName = String(args.file_name || '').trim();
                const fileSize = Number(args.file_size);
                if (!/^[A-Za-z0-9_-]{1,80}$/.test(botId) || !/\.xml$/i.test(originalName)) {
                    sendJson(response, 400, { error: 'A valid bot ID and XML filename are required.' });
                    return;
                }
                if (!Number.isInteger(fileSize) || fileSize < 1 || fileSize > 5 * 1024 * 1024) {
                    sendJson(response, 400, { error: 'Bot XML files must be between 1 byte and 5 MB.' });
                    return;
                }

                const path = `${botId}_${Date.now()}_${randomBytes(8).toString('hex')}.xml`;
                const { data, error } = await supabase.storage.from('bots').createSignedUploadUrl(path, {
                    upsert: false,
                });
                if (error) throw error;
                const { data: publicUrlData } = supabase.storage.from('bots').getPublicUrl(path);
                sendJson(response, 200, {
                    data: {
                        path,
                        token: data.token,
                        publicUrl: publicUrlData.publicUrl,
                    },
                });
                return;
            }

            if (action === 'admin_delete_bot_cascade') {
                const botId = String(args.p_bot_id || '').trim();
                if (!/^[A-Za-z0-9_-]{1,80}$/.test(botId)) {
                    sendJson(response, 400, { error: 'A valid bot ID is required.' });
                    return;
                }

                const { data: bot, error: botLookupError } = await supabase
                    .from('bots_data')
                    .select('bot_file_url')
                    .eq('bot_id', botId)
                    .maybeSingle();
                if (botLookupError) throw botLookupError;

                const storagePath = getBotStoragePath(bot?.bot_file_url);
                const { data, error } = await supabase.rpc('admin_delete_bot_cascade', {
                    p_session_token: sessionToken,
                    p_bot_id: botId,
                });
                if (error) throw error;

                if (storagePath) {
                    const { error: storageError } = await supabase.storage.from('bots').remove([storagePath]);
                    if (storageError) {
                        console.error('Bot record deleted but XML cleanup failed:', storageError.message);
                    }
                }
                sendJson(response, 200, { data });
                return;
            }

            const path = String(args.path || '').trim();
            if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.xml$/i.test(path)) {
                sendJson(response, 400, { error: 'A valid bot XML path is required.' });
                return;
            }
            const { error } = await supabase.storage.from('bots').remove([path]);
            if (error) throw error;
            sendJson(response, 200, { data: true });
            return;
        }

        if (!ADMIN_ACTIONS.has(action)) {
            sendJson(response, 400, { error: 'Unsupported admin action.' });
            return;
        }

        const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? { ...body.args } : {};
        args.p_session_token = sessionToken;
        const { data, error } = await supabase.rpc(action, args);
        if (error) throw error;
        sendJson(response, 200, { data });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 500;
        sendJson(response, statusCode, {
            error: statusCode === 500 ? 'Admin request failed.' : error.message,
        });
    }
};
