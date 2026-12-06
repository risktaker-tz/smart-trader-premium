import clsx from 'clsx';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { LegacyChevronRight1pxIcon } from '@deriv/quill-icons/Legacy';
import { MenuItem, Text, useDevice } from '@deriv-com/ui';
import useMobileMenuConfig from './use-mobile-menu-config';
import { usePremiumAccess } from '@/components/premium/premium-context';
import PremiumInstallAction from './premium-install-action';

type TMenuContentProps = {
    onOpenSubmenu?: (submenu: string) => void;
    onCloseDrawer?: () => void;
    onOpenCommunityModal?: () => void;
    onLogout?: () => void;
};

const MenuContent = observer(({ onOpenSubmenu, onCloseDrawer, onOpenCommunityModal, onLogout }: TMenuContentProps) => {
    const { isDesktop } = useDevice();
    const { client } = useStore();
    const { state } = usePremiumAccess();
    const textSize = isDesktop ? 'sm' : 'md';
    const { config, footerConfig } = useMobileMenuConfig(client, onLogout, onCloseDrawer, onOpenCommunityModal);

    const renderMenuItem = (
        {
            LeftComponent,
            RightComponent,
            as,
            href,
            label,
            onClick,
            submenu,
            target,
            isActive,
        }: ReturnType<typeof useMobileMenuConfig>['config'][number][number],
        key: string
    ) => {
        const is_deriv_logo = label === 'Deriv.com';
        if (as === 'a') {
            return (
                <MenuItem
                    as='a'
                    className={clsx('mobile-menu__content__items__item', {
                        'mobile-menu__content__items__icons': !is_deriv_logo,
                        'mobile-menu__content__items__item--active': isActive,
                    })}
                    disableHover
                    href={href}
                    key={key}
                    leftComponent={
                        <LeftComponent
                            className='mobile-menu__content__items--right-margin'
                            height={16}
                            width={16}
                        />
                    }
                    target={target}
                >
                    <Text size={textSize}>{label}</Text>
                </MenuItem>
            );
        }

        return (
            <MenuItem
                as='button'
                className={clsx('mobile-menu__content__items__item', {
                    'mobile-menu__content__items__icons': !is_deriv_logo,
                    'mobile-menu__content__items__item--active': isActive,
                })}
                disableHover
                key={key}
                leftComponent={<LeftComponent className='mobile-menu__content__items--right-margin' iconSize='xs' />}
                onClick={() => {
                    if (submenu && onOpenSubmenu) {
                        onOpenSubmenu(submenu);
                    } else if (onClick) {
                        onClick();
                    }
                }}
                rightComponent={
                    submenu ? (
                        <LegacyChevronRight1pxIcon className='mobile-menu__content__items--chevron' iconSize='xs' />
                    ) : (
                        RightComponent
                    )
                }
            >
                <Text size={textSize}>{label}</Text>
            </MenuItem>
        );
    };

    return (
        <div className='mobile-menu__content'>
            <div className='mobile-menu__content__items'>
                {config.map((item, index) => {
                    const removeBorderBottom = item.find(({ removeBorderBottom }) => removeBorderBottom);
                    const isLastSection = index === config.length - 1;

                    return (
                        <div
                            className={clsx('mobile-menu__content__items--padding', {
                                'mobile-menu__content__items--bottom-border': !removeBorderBottom && !isLastSection,
                            })}
                            data-testid='dt_menu_item'
                            key={index}
                        >
                            {item.map((menuItem, itemIndex) => renderMenuItem(menuItem, `${index}-${itemIndex}`))}
                        </div>
                    );
                })}
                {state === 'approved' && (
                    <div className='mobile-menu__content__items--padding'>
                        <PremiumInstallAction />
                    </div>
                )}
            </div>
            {footerConfig.length > 0 && (
                <div className='mobile-menu__content__logout'>
                    {footerConfig.map((menuItem, itemIndex) => renderMenuItem(menuItem, `logout-${itemIndex}`))}
                </div>
            )}
        </div>
    );
});

export default MenuContent;
