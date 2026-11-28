import { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import useThemeSwitcher from '@/hooks/useThemeSwitcher';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import { LegacyTheme1pxIcon } from '@deriv/quill-icons/Legacy';
import { useTranslations } from '@deriv-com/translations';
import { Tooltip } from '@deriv-com/ui';
import ThemeSelector, { getActiveThemePresetId } from './ThemeSelector';

const ChangeTheme = observer(() => {
    const { setThemePreset } = useThemeSwitcher();
    const { flags } = usePublicFeatureFlags();
    const { localize } = useTranslations();
    const [isSelectorOpen, setIsSelectorOpen] = useState(false);
    const [activePresetId, setActivePresetId] = useState(getActiveThemePresetId);

    const handleSelectPreset = (preset_id: string) => {
        setThemePreset(preset_id);
        setActivePresetId(preset_id);
    };

    useEffect(() => {
        const openSelector = () => {
            setActivePresetId(getActiveThemePresetId());
            setIsSelectorOpen(true);
        };

        window.addEventListener('open-color-themes', openSelector);
        return () => window.removeEventListener('open-color-themes', openSelector);
    }, []);

    if (!flags.theme_selector_enabled) return null;

    return (
        <>
            <Tooltip
                as='button'
                className='app-footer__icon'
                tooltipContent={localize('Color modes & themes')}
                onClick={() => setIsSelectorOpen(true)}
            >
                <LegacyTheme1pxIcon iconSize='xs' />
            </Tooltip>
            {isSelectorOpen && (
                <ThemeSelector
                    activePresetId={activePresetId}
                    onClose={() => setIsSelectorOpen(false)}
                    onSelect={handleSelectPreset}
                />
            )}
        </>
    );
});

export default ChangeTheme;
