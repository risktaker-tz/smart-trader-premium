import { ComponentProps, ReactNode, useEffect, useMemo, useState } from 'react';
import { useLocation,useNavigate } from 'react-router-dom';
import { useFirebaseCountriesConfig } from '@/hooks/firebase/useFirebaseCountriesConfig';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import RootStore from '@/stores/root-store';
import { handleTraderHubRedirect } from '@/utils/traders-hub-redirect';
import { LabelPairedBullhornMdRegularIcon } from '@deriv/quill-icons/LabelPaired';
import { LegacyGuide1pxIcon,LegacyHomeNewIcon, LegacyLogout1pxIcon, LegacyReportsIcon, LegacyTheme1pxIcon } from '@deriv/quill-icons/Legacy';
import { FloatingBookIcon, FloatingMaterialsSwitch, toggleFloatingMaterials, useFloatingMaterialsAccess } from '@/components/premium/materials/floating/controls';
import { BubbleLabMenuIcon, BubbleLabMenuSwitch, toggleBubbleLabFromMenu } from '@/components/bubble-lab/BubbleLabMenuRow';
import { useTranslations } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import { Users } from 'lucide-react';
import { setTradingViewFullViewOpen } from '@/components/trading-view-chart/full-view-bus';
import { PREMIUM_MEMBER_HOME, PREMIUM_MEMBER_HOME_EVENT } from '@/utils/premium/member-home';

const MembersAreaIcon = ({ className }: { className?: string }) => (
    <Users className={className} size={16} aria-hidden='true' />
);

export type TSubmenuSection = 'accountSettings' | 'cashier' | 'reports';

//IconTypes
type TMenuConfig = {
    LeftComponent: React.ElementType;
    RightComponent?: ReactNode;
    as: 'a' | 'button';
    href?: string;
    label: ReactNode;
    onClick?: () => void;
    removeBorderBottom?: boolean;
    submenu?: TSubmenuSection;
    target?: ComponentProps<'a'>['target'];
    isActive?: boolean;
}[];

const useMobileMenuConfig = (client?: RootStore['client'], onLogout?: () => void, onCloseDrawer?: () => void, onOpenCommunityModal?: () => void) => {
    const { localize } = useTranslations();
    const { isDesktop } = useDevice();
    const navigate = useNavigate();
    const location = useLocation();
    const canUseFloatingMaterials = useFloatingMaterialsAccess();
    const { hubEnabledCountryList } = useFirebaseCountriesConfig();
    const { flags } = usePublicFeatureFlags();

    const [redirect_url_str, setRedirectUrlStr] = useState<null | string>(null);

    // Get current account information for dependency tracking
    const is_virtual = client?.is_virtual;
    const currency = client?.getCurrency?.();
    const is_logged_in = client?.is_logged_in;
    const client_residence = client?.residence;

    useEffect(() => {
        if (client?.is_logged_in) {
            const redirectParams = {
                product_type: 'tradershub' as const,
                has_wallet: false,
                is_virtual: client?.is_virtual,
                residence: client?.residence,
                hubEnabledCountryList,
            };
            setRedirectUrlStr(handleTraderHubRedirect(redirectParams));
        }
    }, [client?.is_virtual, client?.residence, hubEnabledCountryList, client?.is_logged_in]);

    const menuConfig = useMemo((): { config: TMenuConfig[]; footerConfig: TMenuConfig } => {
        const isMemberWorkspace = location.pathname.replace(/\/+$/, '') === '/home';

        // Navigation section (used by both desktop and mobile)
        const navigationSection: TMenuConfig = [
            {
                as: 'button',
                label: localize('Home'),
                LeftComponent: LegacyHomeNewIcon,
                onClick: () => {
                    onCloseDrawer?.();
                    setTradingViewFullViewOpen(false);
                    if (isMemberWorkspace) {
                        // Same mounted workspace: use its tab action, preserving the
                        // selected account, safe query fields and running state.
                        window.dispatchEvent(new Event(PREMIUM_MEMBER_HOME_EVENT));
                    } else {
                        navigate(PREMIUM_MEMBER_HOME);
                    }
                },
                isActive: isMemberWorkspace && (!location.hash || location.hash === '#home'),
            },
            {
                as: 'button',
                label: localize('Members Area'),
                LeftComponent: MembersAreaIcon,
                onClick: () => {
                    onCloseDrawer?.();
                    setTradingViewFullViewOpen(false);
                    navigate('/apply');
                },
                isActive: location.pathname.replace(/\/+$/, '') === '/apply',
            },
            flags.community_modal_enabled && {
                as: 'button',
                label: localize('Community'),
                LeftComponent: LabelPairedBullhornMdRegularIcon,
                onClick: () => {
                    // Close the drawer first
                    onCloseDrawer?.();
                    // Then open community modal
                    onOpenCommunityModal?.();
                },
            },
            {
                as: 'button',
                label: localize('Tutorials'),
                LeftComponent: LegacyGuide1pxIcon,
                onClick: () => {
                    // Close the drawer first
                    onCloseDrawer?.();
                    // Then navigate to tutorials
                    navigate('/tutorials');
                },
                isActive: location.pathname === '/tutorials',
            },
            flags.theme_selector_enabled && {
                as: 'button',
                label: localize('Color modes & themes'),
                LeftComponent: LegacyTheme1pxIcon,
                onClick: () => {
                    onCloseDrawer?.();
                    window.dispatchEvent(new Event('open-color-themes'));
                },
            },
            // Bubble Lab — additive row directly below Color Modes & Themes.
            // The row toggles the feature; the menu stays open so the switch
            // state remains visible (the menu is reachable while OFF).
            {
                as: 'button',
                label: localize('Bubble Lab'),
                LeftComponent: BubbleLabMenuIcon,
                RightComponent: <BubbleLabMenuSwitch />,
                removeBorderBottom: !canUseFloatingMaterials,
                onClick: () => {
                    toggleBubbleLabFromMenu();
                },
            },
            canUseFloatingMaterials && {
                as: 'button',
                label: localize('Floating Materials'),
                LeftComponent: FloatingBookIcon,
                RightComponent: <FloatingMaterialsSwitch />,
                removeBorderBottom: true,
                onClick: toggleFloatingMaterials,
            },
        ].filter(Boolean) as TMenuConfig;

        // Desktop menu uses the same public navigation section, including user-facing theme control.
        if (isDesktop) {
            return { config: [navigationSection].filter(section => section.length > 0), footerConfig: [] };
        }

        const reportsSection = [
            client?.is_logged_in && {
                as: 'button',
                label: localize('Reports'),
                LeftComponent: LegacyReportsIcon,
                submenu: 'reports',
                onClick: () => {},
            },
        ].filter(Boolean) as TMenuConfig;

        const logoutSection = [
            client?.is_logged_in &&
                onLogout && {
                    as: 'button',
                    label: localize('Log out'),
                    LeftComponent: LegacyLogout1pxIcon,
                    onClick: onLogout,
                },
        ].filter(Boolean) as TMenuConfig;

        // Keep logout outside the main list so it stays below all menu items as the menu grows.
        return {
            config: [navigationSection, reportsSection].filter(section => section.length > 0),
            footerConfig: logoutSection,
        };
    }, [
        canUseFloatingMaterials,
        is_virtual,
        currency,
        is_logged_in,
        client_residence,
        flags.community_modal_enabled,
        flags.theme_selector_enabled,
        client,
        onLogout,
        onCloseDrawer,
        onOpenCommunityModal,
        localize,
        redirect_url_str,
        hubEnabledCountryList,
        isDesktop,
        navigate,
        location.pathname,
        location.hash,
    ]);

    return {
        config: menuConfig.config,
        footerConfig: menuConfig.footerConfig,
    };
};

export default useMobileMenuConfig;
