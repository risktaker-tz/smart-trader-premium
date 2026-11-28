import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import ProgressBarTracker from '@/components/shared_ui/progress-bar-tracker';
import Text from '@/components/shared_ui/text';
import { DBOT_TABS } from '@/constants/bot-contents';
import { useStore } from '@/hooks/useStore';
import { getSetting } from '@/utils/settings';
import { LegacyClose1pxIcon } from '@deriv/quill-icons/Legacy';
import { localize } from '@deriv-com/translations';
import TourButton from '../common/tour-button';
import { DBOT_ONBOARDING_MOBILE, TMobileTourConfig } from '../tour-content';

const default_tour_data = {
    content: [],
    header: '',
    img: '',
    tour_step_key: 1,
};

type TTourData = Omit<TMobileTourConfig, 'header' | 'img'> & {
    header: string | React.ReactElement;
    img?: string;
    tour_step_key: number;
};

const OnboardingTourMobile = observer(() => {
    const { dashboard } = useStore();
    const { onCloseTour, onTourEnd, setTourActiveStep, active_tour, active_tab, setActiveTour } = dashboard;
    const [tour_step, setStep] = React.useState<number>(1);
    const [tour_data, setTourData] = React.useState<TTourData>(default_tour_data);
    const { content, header, img, media, tour_step_key } = tour_data;
    const start_button = tour_step === 1 ? localize('Start') : localize('Next');
    const tour_button_text = tour_step === 8 ? localize('Got it, thanks!') : start_button;
    const test_id = tour_step_key === 8 ? 'finish-onboard-tour' : 'next-onboard-tour';
    const hide_prev_button = [1, 2, 8];
    const is_tour_active = active_tour === 'onboarding';

    React.useEffect(() => {
        DBOT_ONBOARDING_MOBILE.forEach(data => {
            if (data.tour_step_key === tour_step) {
                setTourData(data);
            }
            setTourActiveStep(tour_step);
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tour_step]);

    React.useEffect(() => {
        const checkTokenForTour = () => {
            const token = getSetting('onboard_tour_token');
            const riskDisclaimerShown = getSetting('risk_disclaimer_shown');
            
            // Wait for risk disclaimer to be shown/closed before starting mobile tour
            if (!token && active_tab === DBOT_TABS.DASHBOARD && riskDisclaimerShown) {
                setActiveTour('onboarding');
            }
        };
        
        // Check if risk disclaimer needs to be shown first
        const riskDisclaimerToken = getSetting('risk_disclaimer_shown');
        if (!riskDisclaimerToken) {
            // Risk disclaimer hasn't been shown yet, wait for the close event
            const handleRiskDisclaimerClosed = () => {
                // Small delay after risk disclaimer closes
                setTimeout(checkTokenForTour, 300);
            };
            
            window.addEventListener('riskDisclaimerClosed', handleRiskDisclaimerClosed);
            
            return () => {
                window.removeEventListener('riskDisclaimerClosed', handleRiskDisclaimerClosed);
            };
        } else {
            // Risk disclaimer already shown, proceed with tour
            checkTokenForTour();
        }
    }, [active_tab, active_tour, setActiveTour]);

    if (!active_tour) {
        return null;
    }

    return (
        <div
            className={classNames('dbot-slider', {
                'dbot-slider--active': tour_step === 1,
                'dbot-slider--tour-position': tour_step !== 1,
            })}
            data-testid='onboarding-tour-mobile'
        >
            {tour_step_key !== 1 && (
                <div className='dbot-slider__navbar'>
                    <Text
                        color='less-prominent'
                        weight='less-prominent'
                        lineHeight='s'
                        size='xxs'
                        data-testid='dbot-onboard-slider__navbar'
                    >{`${tour_step_key - 1}/7`}</Text>
                    <span onClick={onCloseTour}>
                        <LegacyClose1pxIcon
                            height='20px'
                            width='20px'
                            data-testid='exit-onboard-tour'
                            className='db-contract-card__result-icon'
                            color='secondary'
                        />
                    </span>
                </div>
            )}
            {header && (
                <Text
                    color='prominent'
                    weight='bold'
                    align='center'
                    className='dbot-slider__title'
                    as='span'
                    lineHeight='s'
                    size='xs'
                >
                    {localize(header as string)}
                </Text>
            )}
            {media && (
                <div className='dbot-slider__media'>
                    <video
                        autoPlay={true}
                        loop
                        controls
                        preload='auto'
                        playsInline
                        disablePictureInPicture
                        controlsList='nodownload'
                        src={media}
                    />
                </div>
            )}
            {img && (
                <div className='dbot-slider__image'>
                    <img src={img} />
                </div>
            )}

            {content && (
                <>
                    {content.map(data => {
                        return (
                            <Text
                                key={data as unknown as React.Key}
                                align='center'
                                color='prominent'
                                className='dbot-slider__content'
                                as='div'
                                lineHeight='s'
                                size='xxs'
                            >
                                {data}
                            </Text>
                        );
                    })}
                </>
            )}
            <div className='dbot-slider__status'>
                <div className='dbot-slider__progress-bar'>
                    <ProgressBarTracker
                        step={tour_step}
                        steps_list={DBOT_ONBOARDING_MOBILE.map(v => v.tour_step_key.toString())}
                        onStepChange={setStep}
                    />
                </div>
                <div className='dbot-slider__button-group'>
                    {tour_step === 1 && (
                        <TourButton
                            onClick={() => {
                                onCloseTour();
                            }}
                            label={localize('Skip')}
                            data-testid='skip-onboard-tour'
                        />
                    )}
                    {!hide_prev_button.includes(tour_step) && (
                        <TourButton
                            onClick={() => {
                                setStep(tour_step - 1);
                            }}
                            label={localize('Previous')}
                            data-testid='prev-onboard-tour'
                        />
                    )}
                    <TourButton
                        type='danger'
                        onClick={() => {
                            setStep(tour_step + 1);
                            onTourEnd(tour_step, is_tour_active);
                        }}
                        label={tour_button_text}
                        data-testid={test_id}
                    />
                </div>
            </div>
        </div>
    );
});

export default OnboardingTourMobile;
