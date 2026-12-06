import { ComponentProps, useMemo } from 'react';
import { usePremiumAccess } from '@/components/premium/premium-context';
import PremiumInstallAction from './premium-install-action';
import { LANGUAGES } from '@/utils/languages';
import { useTranslations } from '@deriv-com/translations';
import { Text, useDevice } from '@deriv-com/ui';

type TMenuHeader = {
    hideLanguageSetting: boolean;
    openLanguageSetting: ComponentProps<'button'>['onClick'];
};

const MenuHeader = ({ hideLanguageSetting, openLanguageSetting }: TMenuHeader) => {
    const { currentLang, localize } = useTranslations();
    const { isDesktop } = useDevice();
    const { state } = usePremiumAccess();
    const countryIcon = useMemo(
        () => LANGUAGES.find(({ code }) => code === currentLang)?.placeholderIconInMobile,
        [currentLang]
    );

    return (
        <div className='mobile-menu__header'>
            <Text size={isDesktop ? 'md' : 'lg'} weight='bold'>
                {localize('Menu')}
            </Text>

            <div className='mobile-menu__header__actions'>
                {state === 'approved' && <PremiumInstallAction />}
                {!hideLanguageSetting && (
                    <button className='mobile-menu__header__language items-center' onClick={openLanguageSetting}>
                        {countryIcon}
                        <Text className='ml-[0.4rem]' size={isDesktop ? 'xs' : 'sm'} weight='bold'>
                            {currentLang}
                        </Text>
                    </button>
                )}
            </div>
        </div>
    );
};

export default MenuHeader;
