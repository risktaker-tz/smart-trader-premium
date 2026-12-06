import { applyScopedThemePreset, applyThemePreset, clearScopedThemePreset, getThemePresetById } from '@/utils/theme-presets';

describe('Premium Home subscription card theme', () => {
    beforeEach(() => {
        localStorage.clear();
        document.body.removeAttribute('style');
        document.body.className = '';
        document.body.innerHTML = '<section class="smart-home"><div class="premium-status-card"></div></section><nav class="dc-tabs--main__tabs"></nav>';
    });

    afterEach(() => {
        localStorage.clear();
        document.body.removeAttribute('style');
        document.body.removeAttribute('data-theme-preset');
        document.body.className = '';
        document.body.innerHTML = '';
    });

    it('uses the app palette when Home has no override', () => {
        const app = getThemePresetById('royal-sapphire');
        applyThemePreset(app.id);
        applyScopedThemePreset('home');
        const home = document.querySelector<HTMLElement>('.smart-home')!;
        expect(document.body.style.getPropertyValue('--general-main-3')).toBe(app.panel);
        expect(home.style.getPropertyValue('--smart-home-status-card-bg')).toBe('');
        expect(document.body.classList.contains('theme--dark')).toBe(true);
    });

    it('sets the Home-specific card surface and resets it without changing the app or navigation', () => {
        const app = getThemePresetById('royal-sapphire');
        const homePreset = getThemePresetById('ivory-royale');
        const nav = getThemePresetById('wealth-green');
        applyThemePreset(app.id);
        applyScopedThemePreset('navbar', nav.id);
        applyScopedThemePreset('home', homePreset.id);
        const home = document.querySelector<HTMLElement>('.smart-home')!;
        const navbar = document.querySelector<HTMLElement>('.dc-tabs--main__tabs')!;
        expect(home.style.getPropertyValue('--smart-home-status-card-bg')).toBe(homePreset.panel);
        expect(home.classList.contains('theme--light')).toBe(true);
        expect(navbar.style.getPropertyValue('--primary-navigation-background')).toBe(nav.bg);
        clearScopedThemePreset('home');
        expect(home.style.getPropertyValue('--smart-home-status-card-bg')).toBe('');
        expect(home.classList.contains('theme--light')).toBe(false);
        expect(document.body.style.getPropertyValue('--general-main-3')).toBe(app.panel);
        expect(navbar.style.getPropertyValue('--primary-navigation-background')).toBe(nav.bg);
    });
});
