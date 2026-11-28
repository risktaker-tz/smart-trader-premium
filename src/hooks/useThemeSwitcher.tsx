import { useCallback } from 'react';
import { useStore } from './useStore';
import { applyThemePreset } from '@/utils/theme-presets';

const useThemeSwitcher = () => {
    const { ui } = useStore() ?? {
        ui: {
            setDarkMode: () => {},
            is_dark_mode_on: false,
        },
    };
    const { setDarkMode, is_dark_mode_on } = ui;

    const toggleTheme = useCallback(() => {
        const nextPreset = is_dark_mode_on ? 'default-light' : 'default-dark';
        const preset = applyThemePreset(nextPreset);
        setDarkMode(preset.mode === 'dark');
    }, [is_dark_mode_on, setDarkMode]);

    const setThemePreset = useCallback(
        (preset_id: string) => {
            const preset = applyThemePreset(preset_id);
            setDarkMode(preset.mode === 'dark');
        },
        [setDarkMode]
    );

    const setThemeMode = useCallback(
        (mode: 'light' | 'dark') => {
            if (mode === 'light') {
                setThemePreset('default-light');
        } else {
                setThemePreset('default-dark');
        }
        },
        [setThemePreset]
    );

    return {
        toggleTheme,
        setThemePreset,
        setThemeMode,
        is_dark_mode_on,
        setDarkMode,
    };
};

export default useThemeSwitcher;
