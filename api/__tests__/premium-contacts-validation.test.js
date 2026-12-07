/**
 * Contact channel destination validation contract (ADM-04, ADM-06, UX-05).
 */

const {
    normalizeDestination,
    validateChannelPayload,
} = require('../_premium_handlers/_contact_validation');

describe('contact destination validation', () => {
    test('WhatsApp: E.164 phone and wa.me forms normalize to https://wa.me/<digits>', () => {
        expect(normalizeDestination('whatsapp', '+255712345678')).toEqual({
            ok: true,
            destination: 'https://wa.me/255712345678',
        });
        expect(normalizeDestination('whatsapp', 'https://wa.me/255712345678')).toEqual({
            ok: true,
            destination: 'https://wa.me/255712345678',
        });
        const withText = normalizeDestination('whatsapp', 'https://wa.me/255712345678?text=Hello%20there');
        expect(withText.ok).toBe(true);
    });

    test('WhatsApp: query strings beyond optional encoded ?text are rejected', () => {
        expect(normalizeDestination('whatsapp', 'https://wa.me/255712345678?token=secret').ok).toBe(false);
    });

    test('Telegram: handle and t.me link normalize; arbitrary hosts rejected', () => {
        expect(normalizeDestination('telegram', '@my_handle')).toEqual({
            ok: true,
            destination: 'https://t.me/my_handle',
        });
        expect(normalizeDestination('telegram', 'https://t.me/my_channel').ok).toBe(true);
        expect(normalizeDestination('telegram', 'https://evil.example.com/my_channel').ok).toBe(false);
    });

    test('Phone: E.164 normalization to tel: URI', () => {
        expect(normalizeDestination('phone', '+255 712 345 678')).toEqual({
            ok: true,
            destination: 'tel:+255712345678',
        });
        expect(normalizeDestination('phone', '12345').ok).toBe(false);
    });

    test('Email: mailto with encoded address', () => {
        const result = normalizeDestination('email', 'support@example.com');
        expect(result.ok).toBe(true);
        expect(result.destination).toBe('mailto:support@example.com');
        expect(normalizeDestination('email', 'not-an-email').ok).toBe(false);
    });

    test('Named socials: only official HTTPS hosts accepted', () => {
        expect(normalizeDestination('facebook', 'https://facebook.com/PageName').ok).toBe(true);
        expect(normalizeDestination('instagram', 'https://instagram.com/my.account').ok).toBe(true);
        expect(normalizeDestination('youtube', 'https://youtube.com/@channel').ok).toBe(true);
        expect(normalizeDestination('tiktok', 'https://tiktok.com/@creator').ok).toBe(true);
        expect(normalizeDestination('x', 'https://x.com/handle').ok).toBe(true);
        expect(normalizeDestination('x', 'https://x-clone.example.com/handle').ok).toBe(false);
        expect(normalizeDestination('facebook', 'http://facebook.com/Page').ok).toBe(false);
    });

    test('Dangerous schemes and injection are rejected everywhere', () => {
        for (const bad of ['javascript:alert(1)', 'data:text/html;base64,xxx', 'file:///etc/passwd', 'https://ok.com/\r\nSet-Cookie: 1']) {
            expect(normalizeDestination('website', bad).ok).toBe(false);
            expect(normalizeDestination('custom', bad).ok).toBe(false);
        }
        expect(normalizeDestination('website', 'https://user:pass@example.com/').ok).toBe(false);
        expect(normalizeDestination('website', 'http://example.com/').ok).toBe(false);
        expect(normalizeDestination('website', 'https://192.168.1.10/admin').ok).toBe(false);
        expect(normalizeDestination('custom', 'https://127.0.0.1:8080/').ok).toBe(false);
    });

    test('Payload validation: bounds, icon registry, sort order clamping, multiple same-type allowed by design', () => {
        const good = validateChannelPayload({
            channel_type: 'whatsapp',
            display_label: 'Sales desk',
            description: 'Message the desk for membership help.',
            destination: '+255712345678',
            icon_name: 'whatsapp',
            sort_order: 5,
        });
        expect(good.ok).toBe(true);
        expect(good.value.destination).toBe('https://wa.me/255712345678');
        expect(good.value.sort_order).toBe(5);

        const clamped = validateChannelPayload({
            channel_type: 'website',
            display_label: 'x'.repeat(120),
            destination: 'https://example.com/',
            sort_order: 99999,
        });
        expect(clamped.ok).toBe(false);
        expect(clamped.errors.join(' ')).toMatch(/1–80/);

        const badIcon = validateChannelPayload({
            channel_type: 'website',
            display_label: 'Site',
            destination: 'https://example.com/',
            icon_name: '<img src=x onerror=alert(1)>',
        });
        expect(badIcon.ok).toBe(false);
        expect(badIcon.errors.join(' ')).toMatch(/registered local icon/);
    });

    test('accepts valid uploaded PNG or no override and rejects active or malformed content', () => {
        const icon = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
        const base = { channel_type: 'custom', display_label: 'Desk', destination: 'https://example.com/' };
        expect(validateChannelPayload({ ...base, icon_image: icon }).value.icon_image).toBe(icon);
        expect(validateChannelPayload(base).value.icon_image).toBeNull();
        const corrupt = Buffer.from(icon.split(',')[1], 'base64');
        corrupt[37] ^= 1;
        const forged = `data:image/png;base64,${corrupt.toString('base64')}`;
        for (const icon_image of [
            'https://example.com/icon.png',
            'data:image/svg+xml;base64,PHN2Zz4=',
            'data:image/png;base64,PHN2Zz4=',
            'data:image/png;base64,' + 'A'.repeat(13000),

            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAGGlDQ1Bwcm9maWxlAAB4nCtJLS7JzEsHAAweAv/JLWGmAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
            forged,
        ]) {
            const result = validateChannelPayload({ ...base, icon_image });
            expect(result.ok).toBe(false);
            expect(result.value.icon_image).toBeNull();
        }
    });
});
