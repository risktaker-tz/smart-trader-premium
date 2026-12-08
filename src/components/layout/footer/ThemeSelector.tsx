import { useState } from 'react';
import {
    applyScopedThemePreset,
    clearScopedThemePreset,
    getScopedThemePresetId,
    getThemePresetById,
    getThemePresetCategories,
    THEME_CATEGORY_ORDER,
    THEME_SCOPE_STORAGE_KEYS,
    TScopedThemeTarget,
    TThemeScope,
} from '@/utils/theme-presets';
import './theme-selector.scss';

type TThemeSelectorProps = {
    activePresetId: string;
    wholeAppOnly?: boolean;
    onClose: () => void;
    onSelect: (preset_id: string) => void;
};

type TSelectorScope = TThemeScope | 'all';

type TThemeScopeOption = {
    id: TSelectorScope;
    label: string;
    note: string;
};

// The Color Modes & Themes menu offers one dedicated theme selection per
// surface: the whole app (the existing behavior), the navigation bar and the
// Home tab — each surface keeps its own independent preset. The extra
// "All at Once" target applies a single preset to all three surfaces together
// while every surface stays individually customizable afterwards.
const THEME_SCOPES: TThemeScopeOption[] = [
    {
        id: 'app',
        label: 'Whole App',
        note: 'Choose a premium color style. This only changes CSS colors and keeps app performance intact.',
    },
    {
        id: 'navbar',
        label: 'Navigation Bar',
        note: 'Choose a dedicated theme for the navigation bar. The rest of the app keeps the Whole App theme.',
    },
    {
        id: 'home',
        label: 'Home Tab',
        note: 'Choose a dedicated theme for the Home tab. The rest of the app keeps the Whole App theme.',
    },
    {
        id: 'all',
        label: 'All at Once',
        note: 'Apply one theme to the Whole App, the Navigation Bar and the Home Tab together. Each surface can still be customized separately at any time.',
    },
];

const ThemeSelector = ({ activePresetId, onClose, onSelect, wholeAppOnly = false }: TThemeSelectorProps) => {
    const categories = getThemePresetCategories();
    const [scope, setScope] = useState<TSelectorScope>('app');
    const [scopedPresetIds, setScopedPresetIds] = useState<Record<TScopedThemeTarget, string | null>>({
        navbar: getScopedThemePresetId('navbar'),
        home: getScopedThemePresetId('home'),
    });

    const isScopedSelection = scope !== 'app';
    const scopedPresetId = isScopedSelection && scope !== 'all' ? scopedPresetIds[scope] : null;
    // "All at Once" tracks the Whole App preset; the other scopes track their
    // own stored preset.
    const activePresetIdForScope = scope === 'all' ? activePresetId : isScopedSelection ? scopedPresetId : activePresetId;
    const scopeOption = THEME_SCOPES.find(option => option.id === scope) || THEME_SCOPES[0];

    const handleSelectPreset = (preset_id: string) => {
        if (scope === 'all') {
            // One choice, three surfaces: persist the dedicated navbar/Home
            // themes first so the app-wide update below cannot repaint them.
            applyScopedThemePreset('navbar', preset_id);
            applyScopedThemePreset('home', preset_id);
            setScopedPresetIds(previous => ({ ...previous, navbar: preset_id, home: preset_id }));
            onSelect(preset_id);
            return;
        }
        if (!isScopedSelection) {
            onSelect(preset_id);
            return;
        }
        applyScopedThemePreset(scope, preset_id);
        setScopedPresetIds(previous => ({ ...previous, [scope]: preset_id }));
    };

    const handleResetScope = () => {
        if (!isScopedSelection || scope === 'all') return;
        clearScopedThemePreset(scope);
        setScopedPresetIds(previous => ({ ...previous, [scope]: null }));
    };

    const handleResetAllScopes = () => {
        clearScopedThemePreset('navbar');
        clearScopedThemePreset('home');
        setScopedPresetIds({ navbar: null, home: null });
    };

    return (
        <div className='theme-selector' role='dialog' aria-modal='true' aria-label='Color Modes & Themes'>
            <button className='theme-selector__backdrop' type='button' aria-label='Close themes' onClick={onClose} />
            <div className='theme-selector__panel'>
                <div className='theme-selector__header'>
                    <div>
                        <h2>Color Modes &amp; Themes</h2>
                        <p>{scopeOption.note}</p>
                    </div>
                    <button type='button' className='theme-selector__close' onClick={onClose} aria-label='Close'>
                        ×
                    </button>
                </div>

                {!wholeAppOnly && <div className='theme-selector__scope-tabs' role='tablist' aria-label='Theme target'>
                    {THEME_SCOPES.map(option => (
                        <button
                            type='button'
                            role='tab'
                            key={option.id}
                            aria-selected={scope === option.id}
                            className={`theme-selector__scope-tab ${scope === option.id ? 'theme-selector__scope-tab--active' : ''}`}
                            onClick={() => setScope(option.id)}
                        >
                            {option.label}
                        </button>
                    ))}
                </div>}

                {scope === 'all' && (
                    <div className='theme-selector__scope-status'>
                        <span className='theme-selector__scope-pill'>
                            One theme across Whole App, Navigation Bar and Home Tab
                        </span>
                        {(scopedPresetIds.navbar || scopedPresetIds.home) && (
                            <button type='button' className='theme-selector__reset' onClick={handleResetAllScopes}>
                                Reset Navigation Bar &amp; Home Tab
                            </button>
                        )}
                    </div>
                )}

                {isScopedSelection && scope !== 'all' && (
                    <div className='theme-selector__scope-status'>
                        <span className='theme-selector__scope-pill'>
                            {scopedPresetId
                                ? `Using ${getThemePresetById(scopedPresetId).name}`
                                : 'Following the Whole App theme'}
                        </span>
                        {scopedPresetId && (
                            <button type='button' className='theme-selector__reset' onClick={handleResetScope}>
                                Reset to app theme
                            </button>
                        )}
                    </div>
                )}

                <div className='theme-selector__content'>
                    {THEME_CATEGORY_ORDER.map(category => (
                        <section className='theme-selector__group' key={category}>
                            <h3>{category}</h3>
                            <div className='theme-selector__grid'>
                                {categories[category]?.map(preset => {
                                    const isActive = preset.id === activePresetIdForScope;

                                    return (
                                        <button
                                            type='button'
                                            className={`theme-selector__card ${isActive ? 'theme-selector__card--active' : ''}`}
                                            key={preset.id}
                                            onClick={() => handleSelectPreset(preset.id)}
                                            style={{
                                                ['--theme-bg' as string]: preset.bg,
                                                ['--theme-panel' as string]: preset.panel,
                                                ['--theme-accent' as string]: preset.accent,
                                                ['--theme-accent-2' as string]: preset.accent2,
                                                ['--theme-text' as string]: preset.text,
                                                ['--theme-glow' as string]: preset.glow,
                                            }}
                                        >
                                            <span className='theme-selector__preview'>
                                                <span className='theme-selector__chart' />
                                                <span className='theme-selector__profit'>+24%</span>
                                            </span>
                                            <span className='theme-selector__meta'>
                                                <strong>{preset.name}</strong>
                                                <span>{preset.mode === 'dark' ? 'Dark mode' : 'Light mode'}</span>
                                            </span>
                                            <span className='theme-selector__swatches'>
                                                {[preset.bg, preset.panel, preset.accent, preset.accent2].map(color => (
                                                    <span key={color} style={{ background: color }} />
                                                ))}
                                            </span>
                                            {isActive && <span className='theme-selector__selected'>Selected</span>}
                                        </button>
                                    );
                                })}
                            </div>
                        </section>
                    ))}
                </div>
            </div>
        </div>
    );
};

export const getActiveThemePresetId = () => {
    if (typeof window === 'undefined') return 'default-light';
    return localStorage.getItem(THEME_SCOPE_STORAGE_KEYS.app) || (localStorage.getItem('theme') === 'dark' ? 'default-dark' : 'default-light');
};

export default ThemeSelector;
