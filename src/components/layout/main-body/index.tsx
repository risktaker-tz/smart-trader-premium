import { useEffect, useState } from 'react';
import { useStore } from '@/hooks/useStore';
import useThemeSwitcher from '@/hooks/useThemeSwitcher';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import ThemeSelector, { getActiveThemePresetId } from '@/components/layout/footer/ThemeSelector';
import { applyThemePreset, THEME_PRESET_STORAGE_KEY } from '@/utils/theme-presets';
import type { TThemePreset } from '@/utils/theme-presets';
import { useDevice } from '@deriv-com/ui';
import './main-body.scss';

type TMainBodyProps = {
    children: React.ReactNode;
};

const MainBody: React.FC<TMainBodyProps> = ({ children }) => {
    const { ui } = useStore() ?? {
        ui: {
            setDevice: () => {},
            setDarkMode: () => {},
        },
    };
    const { setDarkMode, setDevice } = ui;
    const { isDesktop, isMobile, isTablet } = useDevice();
    const { setThemePreset } = useThemeSwitcher();
    const { flags } = usePublicFeatureFlags();
    const [isThemeSelectorOpen, setIsThemeSelectorOpen] = useState(false);
    const [activePresetId, setActivePresetId] = useState(getActiveThemePresetId);

    const handleSelectThemePreset = (preset_id: string) => {
        const preset = setThemePreset(preset_id) as unknown as TThemePreset;
        setDarkMode?.(preset.mode === 'dark');
        setActivePresetId(preset_id);
    };

    useEffect(() => {
        const body = document.querySelector('body');
        if (!body) return;
        const storedPreset = localStorage.getItem(THEME_PRESET_STORAGE_KEY);
        const storedMode = localStorage.getItem('theme') === 'dark' ? 'default-dark' : 'default-light';
        const preset = applyThemePreset(storedPreset || storedMode);
        setDarkMode?.(preset.mode === 'dark');
    }, [setDarkMode]);

    useEffect(() => {
        if (isMobile) {
            setDevice('mobile');
        } else if (isTablet) {
            setDevice('tablet');
        } else {
            setDevice('desktop');
        }
    }, [isDesktop, isMobile, isTablet, setDevice]);

    useEffect(() => {
        const openThemeSelector = () => {
            if (!flags.theme_selector_enabled) return;
            setActivePresetId(getActiveThemePresetId());
            setIsThemeSelectorOpen(true);
        };

        window.addEventListener('open-color-themes', openThemeSelector);
        return () => window.removeEventListener('open-color-themes', openThemeSelector);
    }, [flags.theme_selector_enabled]);

    return (
        <div className='main-body'>
            {children}
            {flags.theme_selector_enabled && isThemeSelectorOpen && (
                <ThemeSelector
                    activePresetId={activePresetId}
                    onClose={() => setIsThemeSelectorOpen(false)}
                    onSelect={handleSelectThemePreset}
                />
            )}
        </div>
    );
};

export default MainBody;
