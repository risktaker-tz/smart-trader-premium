import { getCommunityLinkHref } from '../supabase/communityLinks';

describe('community link navigation', () => {
    it('normalizes public web links to HTTPS', () => {
        expect(getCommunityLinkHref({ platform: 'telegram', url: 't.me/smarttraders' })).toBe(
            'https://t.me/smarttraders'
        );
    });

    it('preserves valid HTTPS links', () => {
        expect(getCommunityLinkHref({ platform: 'whatsapp', url: 'https://chat.whatsapp.com/example' })).toBe(
            'https://chat.whatsapp.com/example'
        );
    });

    it('normalizes contact links and rejects unsafe schemes', () => {
        expect(getCommunityLinkHref({ platform: 'email', url: 'support@example.com' })).toBe(
            'mailto:support@example.com'
        );
        expect(getCommunityLinkHref({ platform: 'phone', url: '+255 700 000 000' })).toBe('tel:+255 700 000 000');
        expect(getCommunityLinkHref({ platform: 'website', url: 'javascript:alert(1)' })).toBeNull();
    });
});
