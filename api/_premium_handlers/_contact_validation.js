/**
 * Contact channel destination validation.
 *
 * Every admin-supplied destination is normalized and re-validated at write
 * time; the public Contact page renders the stored, validated value directly.
 * There is no open-redirect endpoint — the exact approved destination is the
 * only thing ever stored or served.
 *
 * Rejected classes: javascript:/data:/blob:/file:/vbscript: schemes, embedded
 * URL credentials (user:pass@), CR/LF injection, non-HTTPS external targets,
 * private/internal IP literals, unexpected query strings on WhatsApp.
 */
const ALLOWED_TYPES = [
    'whatsapp', 'telegram', 'phone', 'email',
    'facebook', 'instagram', 'youtube', 'tiktok', 'x', 'website', 'custom',
];

const HOST_SUFFIXES = {
    facebook: ['facebook.com', 'fb.com', 'fb.me', 'm.facebook.com'],
    instagram: ['instagram.com', 'instagr.am'],
    youtube: ['youtube.com', 'youtu.be', 'm.youtube.com'],
    tiktok: ['tiktok.com', 'vm.tiktok.com'],
    x: ['x.com', 'twitter.com'],
};

const clean = value => String(value ?? '').trim();

const rejectsWith = (value, forbidden) =>
    forbidden.some(token => value.toLowerCase().includes(token));

const isPrivateIpHost = hostname => {
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
        const parts = hostname.split('.').map(Number);
        if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
        if (parts[0] === 192 && parts[1] === 168) return true;
        if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
        if (parts[0] === 169 && parts[1] === 254) return true;
        return false; // public IP literal still rejected for website/custom below
    }
    return false;
};

const normalizeHttpsUrl = (raw, allowedSuffixes) => {
    const value = clean(raw);
    if (!value || rejectsWith(value, ['javascript:', 'data:', 'blob:', 'file:', 'vbscript:', '\r', '\n'])) {
        return { ok: false, error: 'Unsafe destination rejected' };
    }
    let parsed;
    try {
        parsed = new URL(value);
    } catch {
        return { ok: false, error: 'Destination is not a valid URL' };
    }
    if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Only HTTPS destinations are allowed' };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, error: 'Destinations with embedded credentials are rejected' };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (isPrivateIpHost(hostname) || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
        return { ok: false, error: 'IP-literal destinations are not allowed' };
    }
    if (allowedSuffixes && allowedSuffixes.length > 0) {
        const match = allowedSuffixes.some(suffix => hostname === suffix || hostname.endsWith(`.${suffix}`));
        if (!match) {
            return { ok: false, error: `Destination host must be one of: ${allowedSuffixes.join(', ')}` };
        }
    }
    return { ok: true, destination: parsed.toString() };
};

const normalizeE164 = raw => {
    let value = clean(raw).replace(/[\s()\-.]/g, '');
    if (value.startsWith('tel:')) value = value.slice(4);
    if (value.startsWith('+')) value = value.slice(1);
    if (!/^\d{7,15}$/.test(value)) return null;
    return value;
};

/**
 * Validate + normalize a destination for a channel type.
 * Returns { ok:true, destination } or { ok:false, error }.
 */
const normalizeDestination = (channelType, raw) => {
    const type = clean(channelType).toLowerCase();
    if (!ALLOWED_TYPES.includes(type)) return { ok: false, error: 'Unknown channel type' };
    const value = clean(raw);
    if (!value) return { ok: false, error: 'Destination is required' };
    if (rejectsWith(value, ['\r', '\n'])) return { ok: false, error: 'Destination contains invalid characters' };

    switch (type) {
        case 'whatsapp': {
            const digits = normalizeE164(value);
            if (digits) return { ok: true, destination: `https://wa.me/${digits}` };
            if (/^https:\/\/wa\.me\/\d{7,15}(\?text=[^&]*)?$/.test(value)) {
                // Allow the exact wa.me form with an optional encoded prefill text only.
                return { ok: true, destination: value };
            }
            return { ok: false, error: 'WhatsApp needs an international phone number (E.164)' };
        }
        case 'telegram': {
            if (/^https:\/\/t\.me\/[A-Za-z0-9_]{3,64}(\/[A-Za-z0-9_]+)?$/.test(value)) {
                return { ok: true, destination: value };
            }
            const handle = value.replace(/^@/, '');
            if (/^[A-Za-z0-9_]{3,64}$/.test(handle)) {
                return { ok: true, destination: `https://t.me/${handle}` };
            }
            return { ok: false, error: 'Telegram needs a public handle (@name) or t.me link' };
        }
        case 'phone': {
            const digits = normalizeE164(value);
            if (!digits) return { ok: false, error: 'Phone needs an international number (E.164)' };
            return { ok: true, destination: `tel:+${digits}` };
        }
        case 'email': {
            const address = value.replace(/^mailto:/i, '').trim();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address) || rejectsWith(address, ['\r', '\n'])) {
                return { ok: false, error: 'Enter a valid email address' };
            }
            return { ok: true, destination: `mailto:${encodeURI(address)}` };
        }
        case 'facebook':
        case 'instagram':
        case 'youtube':
        case 'tiktok':
        case 'x': {
            const result = normalizeHttpsUrl(value, HOST_SUFFIXES[type]);
            if (!result.ok) {
                return { ok: false, error: `${type} destinations must be official https ${HOST_SUFFIXES[type][0]} links` };
            }
            return result;
        }
        case 'website':
        case 'custom':
        default: {
            const result = normalizeHttpsUrl(value, null);
            if (!result.ok) return result;
            // Block public IP literals for free-form destinations too.
            try {
                const parsed = new URL(result.destination);
                if (/^\d{1,3}(\.\d{1,3}){3}$/.test(parsed.hostname)) {
                    return { ok: false, error: 'IP-literal destinations are not allowed' };
                }
            } catch {
                return { ok: false, error: 'Destination is not a valid URL' };
            }
            return result;
        }
    }
};

const validateChannelPayload = payload => {
    const errors = [];
    const type = clean(payload?.channel_type).toLowerCase();
    if (!ALLOWED_TYPES.includes(type)) errors.push('Unknown channel type');

    const label = clean(payload?.display_label);
    if (label.length < 1 || label.length > 80) errors.push('Display label must be 1–80 characters');

    const description = clean(payload?.description);
    if (description.length > 240) errors.push('Description must be at most 240 characters');

    const note = clean(payload?.private_admin_note);
    if (note.length > 1000) errors.push('Admin note must be at most 1000 characters');

    const icon = clean(payload?.icon_name);
    if (icon && !/^[a-z0-9_-]{1,40}$/.test(icon)) errors.push('Icon must be a registered local icon id');

    let destination = null;
    if (ALLOWED_TYPES.includes(type)) {
        const result = normalizeDestination(type, payload?.destination);
        if (result.ok) destination = result.destination;
        else errors.push(result.error);
    }

    const sort = Number(payload?.sort_order);
    const sortOrder = Number.isFinite(sort) ? Math.max(0, Math.min(Math.round(sort), 10000)) : 100;

    return {
        ok: errors.length === 0,
        errors,
        value: {
            channel_type: type,
            display_label: label,
            description: description || null,
            destination,
            icon_name: icon || null,
            sort_order: sortOrder,
        },
    };
};

module.exports = {
    ALLOWED_TYPES,
    normalizeDestination,
    validateChannelPayload,
};
