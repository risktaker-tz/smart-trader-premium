import React from 'react';
import { observer } from 'mobx-react-lite';
import Text from '@/components/shared_ui/text';
import { useStore } from '@/hooks/useStore';
import { generateUrlWithRedirect } from '@/utils/url-redirect-utils';
import { LegacyClose1pxIcon } from '@deriv/quill-icons/Legacy';
import { Localize, localize } from '@deriv-com/translations';
import Dialog from './shared_ui/dialog';
import { standalone_routes } from './shared';

// The shared Dialog requires a `login` prop that is only invoked when the cancel button
// text is 'Log in'; this dialog never triggers it (type-level alias only).
const LocalDialog = Dialog as unknown as React.FC<Omit<React.ComponentProps<typeof Dialog>, 'login'>>;

const BotStopped = observer(() => {
    const { dashboard } = useStore();
    const { is_web_socket_intialised } = dashboard;
    const onClickClose = () => {
        location.reload();
    };
    return (
        <LocalDialog
            is_visible={!is_web_socket_intialised}
            is_mobile_full_width
            className={'dc-dialog bot-stopped-dialog'}
            cancel_button_text={localize('Go to Reports')}
            confirm_button_text={localize('Back to Bot')}
            onCancel={() => (window.location.href = generateUrlWithRedirect(standalone_routes.positions))}
            onConfirm={() => location.reload()}
        >
            <div className='dc-dialog__content__header'>
                <Text data-testid='data-title' weight='bold' as='p' align='left' size='s' color='prominent'>
                    <Localize i18n_default_text="You're back online" />
                </Text>
                <div
                    data-testid='data-close-button'
                    onClick={onClickClose}
                    onKeyDown={(e: React.KeyboardEvent) => {
                        if (e.key === 'Enter') {
                            onClickClose();
                        }
                    }}
                    tabIndex={0}
                >
                    <LegacyClose1pxIcon height='20px' width='20px' fill='var(--text-general)' />
                </div>
            </div>
            <Text as='p' align='left' size='xs' color='prominent'>
                <Localize i18n_default_text='The bot has stopped, but your trade may still be running. You can check it on the Reports page.' />
            </Text>
        </LocalDialog>
    );
});

export default BotStopped;
