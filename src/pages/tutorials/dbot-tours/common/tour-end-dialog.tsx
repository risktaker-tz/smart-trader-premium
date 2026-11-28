import { observer } from 'mobx-react-lite';
import Dialog from '@/components/shared_ui/dialog';
import Text from '@/components/shared_ui/text';
import { useStore } from '@/hooks/useStore';
import { Localize, localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import type { ComponentProps, FC } from 'react';

// Dialog only calls `login` when its cancel button is the "Log in" action, which this dialog never uses.
const TourEndGuideDialog = Dialog as unknown as FC<Omit<ComponentProps<typeof Dialog>, 'login'>>;

const TourEndDialog = observer(() => {
    const { dashboard } = useStore();
    const { is_tour_dialog_visible, setTourDialogVisibility } = dashboard;
    const { isDesktop } = useDevice();

    const getTourContent = () => {
        return (
            <>
                <div className='dc-dialog__content__description__text' data-testid='tour-success-message'>
                    <Localize
                        key={0}
                        i18n_default_text={'You have successfully created your bot using a simple strategy.'}
                    />
                </div>
                <div className='dc-dialog__content__description__text'>
                    <Localize
                        key={0}
                        i18n_default_text={'Now, <0>run the bot</0> to test out the strategy.'}
                        components={[<strong key={0} />]}
                    />
                </div>
                <div className='dc-dialog__content__description__text'>
                    <Localize
                        key={0}
                        i18n_default_text={
                            'Note: If you wish to learn more about the Bot Builder, you can proceed to the <0>Tutorials</0> tab.'
                        }
                        components={[<strong key={0} />]}
                    />
                </div>
            </>
        );
    };

    const onHandleConfirm = () => {
        setTourDialogVisibility(false);
    };

    return (
        <div>
            <TourEndGuideDialog
                is_visible={is_tour_dialog_visible}
                confirm_button_text={localize('OK')}
                onConfirm={onHandleConfirm}
                is_mobile_full_width
                className='dc-dialog tour-dialog'
                has_close_icon={false}
            >
                <div className='dc-dialog__content__header'>
                    <Text weight='bold' color='prominent' size={isDesktop ? 's' : 'xs'}>
                        <Localize i18n_default_text='Congratulations' />
                    </Text>
                </div>
                <div className='dc-dialog__content__description'>
                    <Text size={isDesktop ? 'xs' : 'xxs'} color='prominent'>
                        {getTourContent()}
                    </Text>
                </div>
            </TourEndGuideDialog>
        </div>
    );
});

export default TourEndDialog;
