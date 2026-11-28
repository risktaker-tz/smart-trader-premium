import React from 'react';
import { observer } from 'mobx-react-lite';
import Dialog from '@/components/shared_ui/dialog';
import Text from '@/components/shared_ui/text';
import { setTourSettings } from '@/pages/tutorials/dbot-tours/utils';
import { getSetting } from '@/utils/settings';
import { APP_SETTINGS_CHANGED_EVENT, DEFAULT_APP_SETTINGS, getAppSetting } from '@/utils/supabase/appSettings';
import { localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import './risk-disclaimer-dialog.scss';

// The shared Dialog requires a `login` prop that is only invoked when the cancel button
// text is 'Log in'; this dialog never triggers it (type-level alias only).
const LocalDialog = Dialog as unknown as React.FC<Omit<React.ComponentProps<typeof Dialog>, 'login'>>;

const RiskDisclaimerDialog = observer(() => {
    const { isDesktop } = useDevice();
    const [is_visible, setIsVisible] = React.useState(false);
    const [has_checked, setHasChecked] = React.useState(false);
    const [was_visible, setWasVisible] = React.useState(false);
    const [disclaimerText, setDisclaimerText] = React.useState(DEFAULT_APP_SETTINGS.risk_disclaimer);

    React.useEffect(() => {
        const loadDisclaimer = async () => {
            const configuredText = await getAppSetting('risk_disclaimer');
            setDisclaimerText(configuredText?.trim() || DEFAULT_APP_SETTINGS.risk_disclaimer);
        };
        void loadDisclaimer();
        window.addEventListener(APP_SETTINGS_CHANGED_EVENT, loadDisclaimer);
        return () => window.removeEventListener(APP_SETTINGS_CHANGED_EVENT, loadDisclaimer);
    }, []);

    // Show risk disclaimer on initial page load, before any other modals
    React.useEffect(() => {
        // Only check once on mount
        if (has_checked) return;

        const riskDisclaimerToken = getSetting('risk_disclaimer_shown');

        // Show risk disclaimer if it hasn't been shown before
        if (!riskDisclaimerToken) {
            // Small delay to ensure page is fully loaded
            const timeoutId = setTimeout(() => {
                setIsVisible(true);
                setHasChecked(true);
            }, 300);

            return () => clearTimeout(timeoutId);
        } else {
            setHasChecked(true);
        }
    }, [has_checked]);

    // Track when dialog closes (any method - button click, outside click, ESC, etc.)
    React.useEffect(() => {
        if (was_visible && !is_visible) {
            // Dialog just closed - store token and trigger welcome modals
            const riskDisclaimerToken = getSetting('risk_disclaimer_shown');
            if (!riskDisclaimerToken) {
                // Store the token so it doesn't show again
                setTourSettings(new Date().getTime(), 'risk_disclaimer_shown');
            }

            // Trigger welcome modal to show after risk disclaimer closes
            // Dispatch custom event that welcome modals can listen to
            window.dispatchEvent(new CustomEvent('riskDisclaimerClosed'));
        }
        setWasVisible(is_visible);
    }, [is_visible, was_visible]);

    const handleConfirm = () => {
        setIsVisible(false);
    };

    const header_text_size = isDesktop ? 's' : 'xs';
    const content_text_size = isDesktop ? 'xs' : 'xxs';

    return (
        <LocalDialog
            is_visible={is_visible}
            confirm_button_text={localize('Okay')}
            onConfirm={handleConfirm}
            is_mobile_full_width
            className='dc-dialog risk-disclaimer-dialog'
            has_close_icon={false}
            portal_element_id='modal_root'
        >
            <div className='dc-dialog__content__header'>
                <Text weight='bold' color='prominent' size={header_text_size}>
                    {localize('Risk disclaimer')}
                </Text>
            </div>
            <div className='dc-dialog__content__description'>
                <Text size={content_text_size} color='prominent'>
                    {disclaimerText}
                </Text>
            </div>
        </LocalDialog>
    );
});

export default RiskDisclaimerDialog;
