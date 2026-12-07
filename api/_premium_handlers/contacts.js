/**
 * Public contact channels endpoint — anonymous read.
 *
 * Returns ONLY published + enabled + approved channels projected to safe
 * public fields, in administrator sort order. Private admin notes, creator
 * ids, validation internals and unpublished/draft rows never leave the
 * server. WhatsApp is surfaced as `featured` only when the administrator
 * explicitly marked it featured — nothing is invented.
 */
const { consumeRateLimit, prepareCors, sendJson, serviceClient } = require('./_prem');

const { normalizeContactIconImage } = require('./_contact_validation');

const PUBLIC_COLUMNS =
    'id,channel_type,display_label,description,destination,icon_name,icon_image,is_featured,sort_order';

module.exports = async (req, res) => {
    prepareCors(req, res, 'GET, OPTIONS');
    if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
    }
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });

    const { allowed } = consumeRateLimit(req, 'premium:contacts-public', 120, 60000);
    if (!allowed) {
        res.setHeader('Retry-After', '60');
        return sendJson(res, 429, { error: 'Too many requests' });
    }

    try {
        const supabase = serviceClient();
        const { data, error } = await supabase
            .from('premium_public_contact_methods')
            .select(PUBLIC_COLUMNS)
            .eq('is_published', true)
            .eq('is_enabled', true)
            .eq('validation_status', 'approved')
            .order('sort_order', { ascending: true })
            .order('id', { ascending: true })
            .limit(50);
        if (error) throw error;

        // Explicit public DTO — no passthrough of the full row.
        const channels = (data || []).map(row => ({
            id: row.id,
            type: row.channel_type,
            label: row.display_label,
            description: row.description || null,
            href: row.destination, // validated at write time; rendered as-is
            icon: row.icon_name || null,
            icon_image: normalizeContactIconImage(row.icon_image),
            featured: Boolean(row.is_featured),
        }));

        const featured = channels.find(c => c.featured && c.type === 'whatsapp') || null;
        return sendJson(res, 200, {
            channels,
            featured,
            has_whatsapp: channels.some(c => c.type === 'whatsapp'),
            server_time: new Date().toISOString(),
        });
    } catch (error) {
        return sendJson(res, 500, { error: error.message || 'Internal error' });
    }
};
