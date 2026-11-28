import React from 'react';
import localForage from 'localforage';
import LZString from 'lz-string';
import { observer } from 'mobx-react-lite';
import { NOTIFICATION_TYPE } from '@/components/bot-notification/bot-notification-utils';
import Dialog from '@/components/shared_ui/dialog';
import Text from '@/components/shared_ui/text';
import { getSavedWorkspaces } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import { TStrategy } from '@/types';
import { localize } from '@deriv-com/translations';
import './delete-dialog.scss';

// The shared Dialog requires a `login` prop that is only invoked when the cancel button
// text is 'Log in'; this dialog never triggers it (type-level alias only).
const LocalDialog = Dialog as unknown as React.FC<Omit<React.ComponentProps<typeof Dialog>, 'login'>>;

const isDefaultUnsavedStrategy = (strategy?: TStrategy) =>
    strategy?.name === localize('Untitled Bot') && String(strategy?.save_type || '').toLowerCase() === 'unsaved';

const DeleteDialog = observer(() => {
    const { load_modal, dashboard } = useStore();
    const {
        is_delete_modal_open,
        onToggleDeleteDialog,
        selected_strategy_id,
        setDashboardStrategies,
        loadStrategyToBuilder,
        refreshStrategiesTheme,
        resetBotBuilderStrategy,
    } = load_modal;
    const { setOpenSettings } = dashboard;

    const resetStrategiesAfterDelete = async (
        deleted_strategy_id: string,
        deleted_strategy: TStrategy | undefined,
        updated_workspaces: Array<TStrategy>
    ) => {
        if (selected_strategy_id === deleted_strategy_id && isDefaultUnsavedStrategy(deleted_strategy)) {
            resetBotBuilderStrategy();
            return;
        }

        if (updated_workspaces.length) {
            if (selected_strategy_id === deleted_strategy_id) {
                await loadStrategyToBuilder(updated_workspaces?.[0]);
            }
            // Change preview strategy to the one that was previously previewed
            await refreshStrategiesTheme();
        } else {
            resetBotBuilderStrategy();
        }
    };

    const removeBotStrategy = async (strategy_id: string) => {
        const workspaces = await getSavedWorkspaces();
        const deleted_strategy = workspaces.find(
            (strategy_from_workspace: TStrategy) => strategy_from_workspace.id === strategy_id
        );
        const updated_workspaces = workspaces.filter(
            (strategy_from_workspace: TStrategy) => strategy_from_workspace.id !== strategy_id
        );
        setDashboardStrategies(updated_workspaces);
        // TODO: Need to move this to skeleton
        localForage.setItem('saved_workspaces', LZString.compress(JSON.stringify(updated_workspaces)));
        await resetStrategiesAfterDelete(strategy_id, deleted_strategy, updated_workspaces);
        onToggleDeleteDialog(false);
    };
    return (
        <div>
            <LocalDialog
                title={localize('Delete bot')}
                is_visible={is_delete_modal_open}
                confirm_button_text={localize('Yes, delete')}
                onConfirm={() => {
                    removeBotStrategy(selected_strategy_id);
                    onToggleDeleteDialog(false);
                    setOpenSettings(NOTIFICATION_TYPE.BOT_DELETE);
                }}
                cancel_button_text={localize('No')}
                onCancel={() => {
                    onToggleDeleteDialog(false);
                }}
                is_mobile_full_width={false}
                className={'dc-dialog__delete-strategy--delete'}
                has_close_icon
            >
                <div>
                    <Text color='prominent' lineHeight='s' size='xs'>
                        {localize('Your bot will be permanently deleted when you hit ')}
                        <strong>{localize('Yes, delete.')}</strong>
                    </Text>
                </div>
                <div>
                    <Text color='prominent' lineHeight='xl' size='xs'>
                        {localize('Are you sure you want to delete it?')}
                    </Text>
                </div>
            </LocalDialog>
        </div>
    );
});

export default DeleteDialog;
