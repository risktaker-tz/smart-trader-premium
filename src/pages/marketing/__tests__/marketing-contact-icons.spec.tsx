import { fireEvent, render, screen } from '@testing-library/react';
import { stripContactIconMetadata } from '@/utils/premium/contact-icon-upload';
import MarketingContact from '../MarketingContact';
import { PremiumContactIcon } from '@/components/premium/PremiumContactIcon';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

it('renders actual platform glyphs for the featured and standard published channels', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
            channels: [
                { id: 'w', type: 'whatsapp', label: 'WhatsApp desk', href: 'https://wa.me/12345678', featured: true, icon: 'message' },
                { id: 't', type: 'telegram', label: 'Telegram desk', href: 'https://t.me/example', featured: false },
                { id: 'e', type: 'email', label: 'Email desk', href: 'mailto:hello@example.com', featured: false },
                { id: 'c', type: 'custom', label: 'Custom portal', href: 'https://example.com', icon_image: PNG },
            ],
        }),
    } as Response);

    try {
        render(<MarketingContact />);
        const whatsapp = await screen.findByRole('link', { name: /WhatsApp desk/ });
        expect(whatsapp.querySelector('svg[data-contact-icon="whatsapp"] path')).not.toBeNull();
        expect(screen.getByRole('link', { name: /Telegram desk/ }).querySelector('[data-contact-icon="telegram"]')).not.toBeNull();
        expect(screen.getByRole('link', { name: /Email desk/ }).querySelector('[data-contact-icon="email"]')).not.toBeNull();
        expect(screen.getByRole('link', { name: /Custom portal/ }).querySelector('img')).toHaveAttribute('src', PNG);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

it('uses a chosen icon for any platform, ignores active uploads, and falls back if the upload fails', () => {
    const { container, rerender } = render(<PremiumContactIcon type='whatsapp' icon='youtube' image={PNG} />);
    const upload = container.querySelector('img');
    expect(upload).not.toBeNull();
    fireEvent.error(upload!);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-contact-icon="youtube"]')).not.toBeNull();

    rerender(<PremiumContactIcon type='instagram' image='data:image/svg+xml;base64,PHN2Zz4=' />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-contact-icon="instagram"]')).not.toBeNull();
});

it('drops encoder metadata before saving the lossless raster', () => {
    const withProfile = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAGGlDQ1Bwcm9maWxlAAB4nCtJLS7JzEsHAAweAv/JLWGmAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
    expect(stripContactIconMetadata(withProfile)).toBe(PNG);
    expect(stripContactIconMetadata(PNG)).toBe(PNG);
    expect(stripContactIconMetadata('data:image/png;base64,PHN2Zz4=')).toBeNull();
});
