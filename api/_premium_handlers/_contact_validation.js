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

// Accept only the reduced, metadata-stripped PNG format produced by the Admin picker.
// Bound size, dimensions, chunk count and color format before storing or publishing it.
const MAX_ICON_LENGTH = 12000;
const MAX_ICON_DIMENSION = 96;
const PNG_PREFIX = 'data:image/png;base64,';
const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n';
const PNG_METADATA = new Set(['sRGB', 'pHYs', 'gAMA', 'cHRM', 'iCCP', 'cICP']);
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let count = 0; count < 8; count++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value;
});

const normalizeContactIconImage = value => {
    if (typeof value !== 'string' || value.length > MAX_ICON_LENGTH || !value.startsWith(PNG_PREFIX)) return null;
    const payload = value.slice(PNG_PREFIX.length);
    if (!payload || payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
    let raw;
    try {
        raw = atob(payload);
        if (btoa(raw) !== payload) return null;
    } catch {
        return null;
    }
    if (!raw.startsWith(PNG_SIGNATURE)) return null;

    const u32At = i => (((raw.charCodeAt(i) << 24) >>> 0) +
        (raw.charCodeAt(i + 1) << 16) + (raw.charCodeAt(i + 2) << 8) + raw.charCodeAt(i + 3));
    let sawHeader = false;
    let sawPixels = false;
    let metadataChunks = 0;
    for (let offset = 8; offset <= raw.length - 12;) {
        const length = u32At(offset);
        const end = offset + length + 12;
        if (end > raw.length) return null;
        let crc = 0xffffffff;
        for (let i = offset + 4; i < end - 4; i++) {
            crc = CRC_TABLE[(crc ^ raw.charCodeAt(i)) & 0xff] ^ (crc >>> 8);
        }
        if (((crc ^ 0xffffffff) >>> 0) !== u32At(end - 4)) return null;
        const type = raw.slice(offset + 4, offset + 8);
        if (type === 'IHDR') {
            if (offset !== 8 || length !== 13) return null;
            const width = u32At(offset + 8);
            const height = u32At(offset + 12);
            const mode = raw.charCodeAt(offset + 17);
            if (width < 1 || height < 1 || width > MAX_ICON_DIMENSION || height > MAX_ICON_DIMENSION ||
                raw.charCodeAt(offset + 16) !== 8 || (mode !== 2 && mode !== 6) ||
                raw.slice(offset + 18, offset + 21) !== '\x00\x00\x00') return null;
            sawHeader = true;
        } else if (!sawHeader) {
            return null;
        } else if (type === 'IDAT') {
            if (length > 0) sawPixels = true;
        } else if (type === 'IEND') {
            return length === 0 && sawPixels && end === raw.length ? value : null;
        } else if (!PNG_METADATA.has(type) || sawPixels || ++metadataChunks > 6) {
            return null;
        }
        offset = end;
    }
    return null;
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

    const iconImage = payload?.icon_image == null || payload.icon_image === ''
        ? null
        : normalizeContactIconImage(payload.icon_image);
    if (payload?.icon_image != null && payload.icon_image !== '' && !iconImage) {
        errors.push('Uploaded icon must be a supported PNG no larger than 96 × 96 pixels');
    }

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
            icon_image: iconImage,
            sort_order: sortOrder,
        },
    };
};

module.exports = {
    ALLOWED_TYPES,
    normalizeDestination,
    normalizeContactIconImage,
    validateChannelPayload,
};
