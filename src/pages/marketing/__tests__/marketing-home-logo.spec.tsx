import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MarketingLayout from '../MarketingLayout';

jest.mock('lucide-react', () => ({ Menu: () => null, X: () => null }), { virtual: true });
jest.mock('../marketing.scss', () => ({}), { virtual: true });

const renderPublicPage = (path: string) => render(
    <MemoryRouter basename='/premium' initialEntries={[path]}>
        <MarketingLayout />
    </MemoryRouter>
);

test('the public logo opens the main Smart Traders app, not Premium marketing or member Home', () => {
    renderPublicPage('/premium/services');
    expect(screen.getByRole('link', { name: 'Smart Traders app home' }).getAttribute('href')).toBe('/home');
    expect(screen.getByRole('link', { name: /^Home$/ }).getAttribute('href')).toBe('/premium');
});

test.each([
    ['/premium/', 'Home'],
    ['/premium/services', 'Premium Services'],
    ['/premium/how-it-works', 'How It Works'],
    ['/premium/contact/', 'Contact'],
])('identifies the current public tab inside the Premium basename on %s', (path, label) => {
    renderPublicPage(path);
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe(label);
});

test('the public first layer never offers the signed-in theme picker', () => {
    document.body.dataset.themePreset = 'premium-gold';
    try {
        renderPublicPage('/premium/');
        expect(screen.queryByRole('button', { name: /colors & themes|^theme$/i })).toBeNull();
        expect(screen.getAllByRole('link', { name: 'Member Login' }).map(link => link.getAttribute('href')))
            .toEqual(['/premium/apply', '/premium/apply']);
        expect(document.body.dataset.themePreset).toBe('premium-gold');
    } finally {
        delete document.body.dataset.themePreset;
    }
});

test('public navigation promotes the Premium install and hides it after installation', async () => {
    const prompt = jest.fn().mockResolvedValue(undefined);
    window.deferredPrompt = { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) };
    try {
        renderPublicPage('/premium/');
        const nav = screen.getByRole('navigation', { name: 'Primary' });
        await act(async () => { fireEvent.click(within(nav).getByRole('button', { name: 'Install App' })); });
        expect(prompt).toHaveBeenCalledTimes(1);
        expect(within(nav).queryByRole('button', { name: 'Install App' })).toBeNull();
    } finally {
        window.deferredPrompt = null;
    }
});
