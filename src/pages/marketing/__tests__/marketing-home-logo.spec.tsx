import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MarketingLayout from '../MarketingLayout';

jest.mock('lucide-react', () => ({ Menu: () => null, Palette: () => null, X: () => null }), { virtual: true });
jest.mock('@/hooks/usePublicFeatureFlags', () => ({ __esModule: true, default: () => ({ flags: { theme_selector_enabled: true } }) }));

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

test('a public visitor can select Premium Gold from the shared list and close by keyboard', () => {
    localStorage.clear();
    renderPublicPage('/premium/services');
    const themeButton = screen.getByRole('button', { name: 'Colors & Themes' });
    fireEvent.click(themeButton);
    const dialog = screen.getByRole('dialog', { name: 'Color Modes & Themes' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Premium Gold/ }));
    expect(document.body.dataset.themePreset).toBe('premium-gold');
    expect(localStorage.getItem('theme_preset')).toBe('premium-gold');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(themeButton).toHaveFocus();
    localStorage.clear();
    document.body.removeAttribute('data-theme-preset');
    document.body.removeAttribute('style');
});
