import {
    applyScopedThemePreset,
    applyThemePreset,
    clearScopedThemePreset,
    deriveNavbarThemeVariables,
    derivePremiumPresentationVariables,
    getActiveAppThemePresetId,
    deriveSmartHomeThemeVariables,
    getScopedThemePresetId,
    getThemePresetById,
    getThemePresetCategories,
    hexToRgba,
    mixHex,
    THEME_CATEGORY_ORDER,
    THEME_PRESETS,
    THEME_SCOPE_STORAGE_KEYS,
    THEME_SCOPE_TARGET_SELECTORS,
} from '../theme-presets';

// The Color Modes & Themes menu offers dedicated, independent theme selections
// for the navigation bar and the Home tab. These tests pin the scoped-theme
// contract: isolated storage keys, target selectors, the derived CSS-variable
// maps for both surfaces, live application/clearing on the DOM target, and the
// store-only fallback when the target is not mounted.
describe('scoped theme storage isolation', () => {
    beforeEach(() => window.localStorage.clear());

    it('gives each scope its own storage key, separate from the app-wide key', () => {
        expect(THEME_SCOPE_STORAGE_KEYS.app).toBe('theme_preset');
        expect(THEME_SCOPE_STORAGE_KEYS.navbar).toBe('theme_preset_navbar');
        expect(THEME_SCOPE_STORAGE_KEYS.home).toBe('theme_preset_home');
        expect(new Set(Object.values(THEME_SCOPE_STORAGE_KEYS)).size).toBe(3);
    });

    it('resolves the navigation bar and Home tab targets', () => {
        expect(THEME_SCOPE_TARGET_SELECTORS.navbar).toBe('.dc-tabs--main__tabs');
        expect(THEME_SCOPE_TARGET_SELECTORS.home).toBe('.smart-home');
    });

    it('returns null when no scoped preset is stored yet', () => {
        expect(getScopedThemePresetId('navbar')).toBeNull();
        expect(getScopedThemePresetId('home')).toBeNull();
    });
});

describe('scoped color helpers', () => {
    it('converts 6-digit and 3-digit hex colors to rgba', () => {
        expect(hexToRgba('#ff304f', 0.45)).toBe('rgba(255, 48, 79, 0.45)');
        expect(hexToRgba('#abc', 0.5)).toBe('rgba(170, 187, 204, 0.5)');
    });

    it('passes non-hex colors through unchanged instead of blanking surfaces', () => {
        expect(hexToRgba('rgba(1, 2, 3, 0.4)', 0.9)).toBe('rgba(1, 2, 3, 0.4)');
        expect(mixHex('not-a-color', '#ffffff', 0.5)).toBe('not-a-color');
    });

    it('mixes two hex colors by weight', () => {
        expect(mixHex('#ffffff', '#000000', 0)).toBe('#ffffff');
        expect(mixHex('#ffffff', '#000000', 1)).toBe('#000000');
        expect(mixHex('#ffffff', '#ff304f', 0.04)).toBe('#fff7f8');
    });
});

describe('deriveNavbarThemeVariables', () => {
    it('maps the preset onto the --primary-navigation-* surface variables', () => {
        const preset = getThemePresetById('royal-violet');
        const variables = deriveNavbarThemeVariables(preset);

        expect(variables['--primary-navigation-background']).toBe(preset.bg);
        expect(variables['--primary-navigation-active']).toBe(preset.panel);
        expect(variables['--primary-navigation-icon']).toBe(preset.accent);
        expect(variables['--primary-navigation-text']).toBe(preset.text);
        expect(variables['--primary-navigation-hover']).toBe(hexToRgba(preset.accent, 0.09));
        expect(variables['--primary-navigation-divider']).toBe(hexToRgba(preset.accent, 0.16));
    });
});

describe('deriveSmartHomeThemeVariables', () => {
    it('derives the full --smart-home-* set from the preset', () => {
        const preset = getThemePresetById('carbon-ruby');
        const variables = deriveSmartHomeThemeVariables(preset);

        expect(variables['--smart-home-bg-2']).toBe(preset.bg);
        expect(variables['--smart-home-text']).toBe(preset.text);
        expect(variables['--smart-home-eyebrow']).toBe(preset.accent);
        expect(variables['--smart-home-balance']).toBe(preset.accent2);
        expect(variables['--smart-home-glow-1']).toBe(hexToRgba(preset.accent, 0.2));
        expect(variables['--smart-home-card-bg']).toBe(hexToRgba(preset.bg, 0.78));
        expect(variables['--smart-home-comp-active-bg']).toBe(
            `linear-gradient(135deg, ${hexToRgba(preset.text, 0.96)}, ${hexToRgba(preset.accent2, 0.9)})`
        );
    });

    it('uses a white and neutral-gray base for Default Light', () => {
        const variables = deriveSmartHomeThemeVariables(getThemePresetById('default-light'));

        expect(variables['--smart-home-bg-2']).toBe('#ffffff');
        expect(variables['--smart-home-eyebrow']).toBe('#344254');
    });
});

describe('applyScopedThemePreset', () => {
    beforeEach(() => {
        window.localStorage.clear();
        document.body.innerHTML = '';
    });

    it('applies the preset inline on the live navigation bar and stores the choice', () => {
        const navbar = document.createElement('div');
        navbar.className = 'dc-tabs--main__tabs';
        document.body.appendChild(navbar);

        const preset = applyScopedThemePreset('navbar', 'royal-violet');

        expect(preset?.id).toBe('royal-violet');
        expect(getScopedThemePresetId('navbar')).toBe('royal-violet');
        expect(navbar.dataset.themePreset).toBe('royal-violet');
        expect(navbar.classList.contains('theme--dark')).toBe(true);
        expect(navbar.style.getPropertyValue('--primary-navigation-background')).toBe(preset?.bg);
        expect(navbar.style.getPropertyValue('--primary-navigation-icon')).toBe(preset?.accent);
    });

    it('applies the --smart-home-* set on the live Home tab', () => {
        const home = document.createElement('section');
        home.className = 'smart-home';
        document.body.appendChild(home);

        const preset = applyScopedThemePreset('home', 'crystal-mint');

        expect(preset?.id).toBe('crystal-mint');
        expect(getScopedThemePresetId('home')).toBe('crystal-mint');
        expect(home.classList.contains('theme--light')).toBe(true);
        expect(home.style.getPropertyValue('--smart-home-bg-2')).toBe(preset?.bg);
        expect(home.style.getPropertyValue('--smart-home-card-bg')).toBe(preset?.panel);
    });

    it('still stores the choice when the target is not mounted (Home tab while on another tab)', () => {
        const preset = applyScopedThemePreset('home', 'deep-cyan');

        expect(preset?.id).toBe('deep-cyan');
        expect(getScopedThemePresetId('home')).toBe('deep-cyan');
        expect(document.querySelector('.smart-home')).toBeNull();
    });

    it('is a no-op for the Home tab when nothing is stored and no preset is passed', () => {
        const home = document.createElement('section');
        home.className = 'smart-home';
        document.body.appendChild(home);

        expect(applyScopedThemePreset('home')).toBeNull();
        expect(home.getAttribute('style')).toBeNull();
    });

    it('defaults the navigation bar to the Whole App theme (light by default) when nothing is stored', () => {
        const navbar = document.createElement('div');
        navbar.className = 'dc-tabs--main__tabs';
        document.body.appendChild(navbar);

        expect(applyScopedThemePreset('navbar')).toBeNull();

        const expected = deriveNavbarThemeVariables(getThemePresetById('default-light'));
        expect(navbar.style.getPropertyValue('--primary-navigation-background')).toBe(
            expected['--primary-navigation-background']
        );
        expect(navbar.style.getPropertyValue('--primary-navigation-icon')).toBe(expected['--primary-navigation-icon']);
        expect(navbar.classList.contains('theme--light')).toBe(true);
        // The follow look is never persisted as a navbar choice.
        expect(getScopedThemePresetId('navbar')).toBeNull();
    });

    it('defaults the navigation bar to dark when only the legacy dark-mode flag is stored', () => {
        const navbar = document.createElement('div');
        navbar.className = 'dc-tabs--main__tabs';
        document.body.appendChild(navbar);
        window.localStorage.setItem('theme', 'dark');

        applyScopedThemePreset('navbar');

        const expected = deriveNavbarThemeVariables(getThemePresetById('default-dark'));
        expect(navbar.style.getPropertyValue('--primary-navigation-background')).toBe(
            expected['--primary-navigation-background']
        );
        expect(navbar.classList.contains('theme--dark')).toBe(true);
    });

    it('keeps scopes independent: a navbar theme never writes the home or app keys', () => {
        applyScopedThemePreset('navbar', 'trader-blue');

        expect(getScopedThemePresetId('home')).toBeNull();
        expect(window.localStorage.getItem('theme_preset')).toBeNull();
    });
});

describe('clearScopedThemePreset', () => {
    beforeEach(() => {
        window.localStorage.clear();
        document.body.innerHTML = '';
    });

    it('removes the stored preset and restores the navigation bar follow look', () => {
        const navbar = document.createElement('div');
        navbar.className = 'dc-tabs--main__tabs';
        document.body.appendChild(navbar);

        applyScopedThemePreset('navbar', 'royal-violet');
        expect(navbar.style.getPropertyValue('--primary-navigation-background')).not.toBe('');

        clearScopedThemePreset('navbar');

        expect(getScopedThemePresetId('navbar')).toBeNull();
        // "Reset to app theme" re-applies the Whole App look (light default).
        const expected = deriveNavbarThemeVariables(getThemePresetById('default-light'));
        expect(navbar.style.getPropertyValue('--primary-navigation-background')).toBe(
            expected['--primary-navigation-background']
        );
        expect(navbar.classList.contains('theme--dark')).toBe(false);
        expect(navbar.hasAttribute('data-theme-preset')).toBe(false);
    });

    it('strips the Home tab inline variables back to its original look', () => {
        const home = document.createElement('section');
        home.className = 'smart-home';
        document.body.appendChild(home);

        applyScopedThemePreset('home', 'midnight-mint');
        clearScopedThemePreset('home');

        expect(home.style.getPropertyValue('--smart-home-bg-2')).toBe('');
        expect(home.hasAttribute('data-theme-preset')).toBe(false);
    });

    it('leaves the other scope untouched', () => {
        window.localStorage.setItem('theme_preset_home', 'midnight-mint');

        clearScopedThemePreset('navbar');

        expect(getScopedThemePresetId('home')).toBe('midnight-mint');
    });
});

describe('app-wide preset keeps the navigation bar in sync', () => {
    beforeEach(() => {
        window.localStorage.clear();
        document.body.innerHTML = '';
    });

    it('repaints the navbar with the new app preset while no navbar preset is stored', () => {
        const navbar = document.createElement('div');
        navbar.className = 'dc-tabs--main__tabs';
        document.body.appendChild(navbar);

        applyThemePreset('fintech-blue');

        const expected = deriveNavbarThemeVariables(getThemePresetById('fintech-blue'));
        expect(navbar.style.getPropertyValue('--primary-navigation-background')).toBe(
            expected['--primary-navigation-background']
        );
    });

    it('repaints the navbar for default presets too (dark-mode toggle)', () => {
        const navbar = document.createElement('div');
        navbar.className = 'dc-tabs--main__tabs';
        document.body.appendChild(navbar);

        applyThemePreset('default-dark');

        const expected = deriveNavbarThemeVariables(getThemePresetById('default-dark'));
        expect(navbar.style.getPropertyValue('--primary-navigation-background')).toBe(
            expected['--primary-navigation-background']
        );
    });

    it('never overrides an explicitly chosen navigation-bar theme', () => {
        const navbar = document.createElement('div');
        navbar.className = 'dc-tabs--main__tabs';
        document.body.appendChild(navbar);
        applyScopedThemePreset('navbar', 'royal-violet');

        applyThemePreset('fintech-blue');

        const expected = deriveNavbarThemeVariables(getThemePresetById('royal-violet'));
        expect(navbar.style.getPropertyValue('--primary-navigation-background')).toBe(
            expected['--primary-navigation-background']
        );
        expect(getScopedThemePresetId('navbar')).toBe('royal-violet');
    });
});

describe('theme preset catalogue', () => {
    it('keeps every preset id unique and every preset well-formed', () => {
        const ids = THEME_PRESETS.map(preset => preset.id);
        expect(new Set(ids).size).toBe(ids.length);

        THEME_PRESETS.forEach(preset => {
            expect(['light', 'dark']).toContain(preset.mode);
            expect(preset.name).toBeTruthy();
            expect(preset.category).toBeTruthy();
            expect(preset.bg).toBeTruthy();
            expect(preset.panel).toBeTruthy();
            expect(preset.accent).toBeTruthy();
            expect(preset.accent2).toBeTruthy();
            expect(preset.text).toBeTruthy();
            expect(preset.glow).toBeTruthy();
        });
    });

    it('keeps every original category intact and adds the water catalogue', () => {
        const categories = getThemePresetCategories();

        ['Default', 'Neon Glass Light', 'Neon Glass Dark', 'Premium Light', 'Premium Dark'].forEach(category => {
            expect(categories[category]?.length).toBeGreaterThan(0);
        });
        expect(categories['Water Light']?.length).toBeGreaterThan(0);
        expect(categories['Water Dark']?.length).toBeGreaterThan(0);

        // Defaults stay untouched for existing users.
        expect(getThemePresetById('default-light').id).toBe('default-light');
        expect(getThemePresetById('default-dark').id).toBe('default-dark');
    });

    it('adds every ultra-realistic family and renders it in the menu order', () => {
        const categories = getThemePresetCategories();

        [
            'Liquid Glass Light',
            'Liquid Glass Dark',
            'Crystal Water Light',
            'Crystal Water Dark',
            'Aurora Light',
            'Aurora Dark',
            'Cosmic Light',
            'Cosmic Dark',
            'City Lights Light',
            'City Lights Dark',
            'Arctic Light',
            'Arctic Dark',
            'Pastel Light',
            'Pastel Dark',
            'Golden Hour Light',
            'Golden Hour Dark',
            'Forest Light',
            'Forest Dark',
            'Sakura Light',
            'Sakura Dark',
            'Desert Light',
            'Desert Dark',
            'Royal Luxe Light',
            'Royal Luxe Dark',
        ].forEach(category => {
            expect(categories[category]?.length).toBe(6);
        });

        // A category missing from THEME_CATEGORY_ORDER would never render in
        // the Color Modes & Themes menu — every one must be listed, with the
        // original order stable for existing users.
        Object.keys(categories).forEach(category => expect(THEME_CATEGORY_ORDER).toContain(category));
        expect(THEME_CATEGORY_ORDER.slice(0, 7)).toEqual([
            'Default',
            'Neon Glass Light',
            'Neon Glass Dark',
            'Water Light',
            'Water Dark',
            'Premium Light',
            'Premium Dark',
        ]);
        expect(THEME_PRESETS.length).toBe(215);
        expect(new Set(THEME_PRESETS.map(preset => preset.name)).size).toBe(THEME_PRESETS.length);
    });

    it('keeps the 42 legacy presets byte-identical, washes and all (red line)', () => {
        // The pre-existing themes are frozen exactly as they shipped — even
        // where their light-mode accents are intentionally left as-is.
        expect(getThemePresetById('crystal-mint').accent).toBe('#00e5a8');
        expect(getThemePresetById('solar-cyan').accent).toBe('#00c8ff');
        expect(getThemePresetById('frost-lime').accent).toBe('#5acf00');
        expect(getThemePresetById('opal-green').accent).toBe('#00c878');
        expect(getThemePresetById('ice-ruby').accent2).toBe('#00d4ff');
        expect(getThemePresetById('diamond-blue').accent2).toBe('#00ffd1');
        expect(getThemePresetById('obsidian-gold').accent).toBe('#d4af37');
        expect(getThemePresetById('royal-sapphire').accent).toBe('#4f7cff');
    });

    it('pins the ultra-high-quality polish of the previously added themes', () => {
        // The accent polish pass: same hue identity, deeper tonal step.
        expect(getThemePresetById('quantum-lilac').accent2).toBe('#0891b2');
        expect(getThemePresetById('volt-tangerine').accent).toBe('#e35d00');
        expect(getThemePresetById('hyper-jade').accent).toBe('#00a86b');
        expect(getThemePresetById('citrus-pulse').accent).toBe('#629900');
        expect(getThemePresetById('citrus-pulse').accent2).toBe('#0087c8');
        expect(getThemePresetById('lagoon-breeze').accent).toBe('#0091b8');
        expect(getThemePresetById('coral-reef').accent).toBe('#e8503f');
        expect(getThemePresetById('glacier-mist').accent).toBe('#0e93b8');
        expect(getThemePresetById('aqua-pearl').accent).toBe('#00a378');
        expect(getThemePresetById('tide-pool').accent2).toBe('#d97a2a');
        expect(getThemePresetById('champagne-cream').accent).toBe('#a07f18');
    });

    it('keeps the ultra-realistic catalogue readable with WCAG contrast floors', () => {
        const luminance = (hex: string) => {
            const value = hex.replace('#', '');
            const channels = [0, 2, 4]
                .map(offset => parseInt(value.slice(offset, offset + 2), 16) / 255)
                .map(channel => (channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)));
            return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
        };
        const contrast = (a: string, b: string) => {
            const l1 = luminance(a);
            const l2 = luminance(b);
            return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };

        const ultraRealisticFamilies = new Set(THEME_CATEGORY_ORDER.slice(7));
        const ultraRealistic = THEME_PRESETS.filter(preset => ultraRealisticFamilies.has(preset.category));
        // 24 new families x 6 presets each = 144 brand-new opt-in themes.
        expect(ultraRealistic.length).toBe(144);

        ultraRealistic.forEach(preset => {
            expect(contrast(preset.text, preset.bg)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(preset.text, preset.panel)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(preset.accent, preset.bg)).toBeGreaterThanOrEqual(2.5);
            expect(contrast(preset.accent, preset.panel)).toBeGreaterThanOrEqual(2.5);
            expect(contrast(preset.accent2, preset.bg)).toBeGreaterThanOrEqual(2.0);
        });
    });
});

describe('shared Premium themes', () => {
    beforeEach(() => {
        localStorage.clear();
        document.body.removeAttribute('style');
        document.body.removeAttribute('data-theme-preset');
    });

    it('offers Premium Gold beside Light and Dark without selecting it by default', () => {
        expect(getThemePresetCategories().Default.map(preset => preset.name))
            .toEqual(['Default Light', 'Default Dark', 'Premium Gold']);
        expect(getActiveAppThemePresetId()).toBe('default-light');
        const gold = applyThemePreset('premium-gold');
        expect(getActiveAppThemePresetId()).toBe(gold.id);
        expect(document.body.dataset.themePreset).toBe(gold.id);
        expect(document.body.style.getPropertyValue('--premium-ui-canvas')).toBe('#f6f4f0');
        expect(document.body.style.getPropertyValue('--text-profit-success')).toBe('');
        applyThemePreset('default-light');
        expect(document.body.style.getPropertyValue('--premium-ui-canvas')).toBe('#f2f5f8');
        expect(document.body.style.getPropertyValue('--premium-ui-surface')).toBe('#ffffff');
        expect(document.body.style.getPropertyValue('--premium-ui-accent')).toBe('#344254');
    });

    it('restores the same shared palette on another surface and preserves a dedicated override', () => {
        document.body.innerHTML = '<div class="mkt"></div><main class="admin-layout"></main><section class="smart-home"></section>';
        applyThemePreset('premium-gold');
        const goldCanvas = document.body.style.getPropertyValue('--premium-ui-canvas');
        document.body.innerHTML = '<div class="mkt"></div><main class="admin-layout"></main><section class="smart-home"></section>';
        applyThemePreset(getActiveAppThemePresetId());
        expect(document.body.style.getPropertyValue('--premium-ui-canvas')).toBe(goldCanvas);
        const home = document.querySelector<HTMLElement>('.smart-home')!;
        applyScopedThemePreset('home', 'default-light');
        expect(home.style.getPropertyValue('--premium-ui-canvas')).toBe('#f2f5f8');
        expect(document.body.dataset.themePreset).toBe('premium-gold');
        clearScopedThemePreset('home');
        expect(home.style.getPropertyValue('--premium-ui-canvas')).toBe('');
    });

    it('derives surface, text and action colors for every existing preset', () => {
        for (const preset of THEME_PRESETS) {
            const tokens = derivePremiumPresentationVariables(preset);
            expect(tokens['--premium-ui-canvas']).toMatch(/^#[\da-f]{6}$/i);
            expect(tokens['--premium-ui-action-text']).toMatch(/^#(?:ffffff|000000)$/);
            expect(tokens['--premium-ui-line']).not.toBe(tokens['--premium-ui-surface']);
        }
    });
});
