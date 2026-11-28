import React from 'react';
import { observer } from 'mobx-react-lite';
import { DBOT_TABS } from '@/constants/bot-contents';
import { useStore } from '@/hooks/useStore';
import { getSetting } from '@/utils/settings';
import type { Step } from 'react-joyride';
import ReactJoyrideWrapper from '../common/react-joyride-wrapper';
import TourStartDialog from '../common/tour-start-dialog';
import { DBOT_ONBOARDING } from '../tour-content';
import { useTourHandler } from '../useTourHandler';

const OnboardingTourDesktop = observer(() => {
    const { dashboard } = useStore();
    const { active_tab, active_tour, setActiveTour, setTourDialogVisibility, is_tour_dialog_visible } = dashboard;
    const { is_close_tour, is_finished, handleJoyrideCallback, setIsCloseTour } = useTourHandler();
    React.useEffect(() => {
        if (is_close_tour || is_finished) {
            setIsCloseTour(false);
            setActiveTour('');
        }
    }, [is_close_tour, is_finished, setActiveTour, setIsCloseTour]);

    // Check if tour should be shown with setTimeout to prevent showing on every reload
    React.useEffect(() => {
        if (active_tab === DBOT_TABS.DASHBOARD) {
            const checkAndShowTour = () => {
                const token = getSetting('onboard_tour_token');
                const riskDisclaimerShown = getSetting('risk_disclaimer_shown');
                
                // Wait for risk disclaimer to be shown/closed before showing welcome dialog
                if (!token && !is_tour_dialog_visible && riskDisclaimerShown) {
                    setTourDialogVisibility(true);
                }
            };
            
            // Check if risk disclaimer needs to be shown first
            const riskDisclaimerToken = getSetting('risk_disclaimer_shown');
            if (!riskDisclaimerToken) {
                // Risk disclaimer hasn't been shown yet, wait for the close event
                const handleRiskDisclaimerClosed = () => {
                    // Small delay after risk disclaimer closes
                    setTimeout(checkAndShowTour, 300);
                };
                
                window.addEventListener('riskDisclaimerClosed', handleRiskDisclaimerClosed);
                
                return () => {
                    window.removeEventListener('riskDisclaimerClosed', handleRiskDisclaimerClosed);
                };
            } else {
                // Risk disclaimer already shown, proceed with welcome dialog
                const timeoutId = setTimeout(checkAndShowTour, 100);
                return () => clearTimeout(timeoutId);
            }
        }
    }, [active_tab, is_tour_dialog_visible, setTourDialogVisibility]);

    return (
        <>
            <TourStartDialog />
            {active_tour && (
                <ReactJoyrideWrapper
                    handleCallback={handleJoyrideCallback}
                    steps={DBOT_ONBOARDING as Step[]}
                    spotlightClicks
                    disableCloseOnEsc
                    disableOverlay={false}
                    disableOverlayClose={true}
                />
            )}
        </>
    );
});

export default OnboardingTourDesktop;
