import React from 'react';
import localForage from 'localforage';
import LZString from 'lz-string';
import { observer } from 'mobx-react-lite';
import { NOTIFICATION_TYPE } from '@/components/bot-notification/bot-notification-utils';
import Button from '@/components/shared_ui/button';
import Checkbox from '@/components/shared_ui/checkbox';
import Dialog from '@/components/shared_ui/dialog';
import Text from '@/components/shared_ui/text';
import { DBOT_TABS } from '@/constants/bot-contents';
import { getSavedWorkspaces } from '@/external/bot-skeleton';
import { getUsedWorkspaces } from '@/external/bot-skeleton/utils/workspace-selection';
import { useStore } from '@/hooks/useStore';
import { TStrategy } from '@/types';
import { Localize, localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import DeleteDialog from './delete-dialog';
import RecentWorkspace from './recent-workspace';
import './index.scss';

// The shared Dialog requires a `login` prop that is only invoked when the cancel button
// text is 'Log in'; this dialog never triggers it (type-level alias only).
const LocalDialog = Dialog as unknown as React.FC<Omit<React.ComponentProps<typeof Dialog>, 'login'>>;

type THeader = {
    label: string;
    className: string;
};

const HEADERS: THeader[] = [
    {
        label: localize('Bot name'),
        className: 'bot-list__header__label',
    },
    {
        label: localize('Last modified'),
        className: 'bot-list__header__time-stamp',
    },
    {
        label: localize('Status'),
        className: 'bot-list__header__load-type',
    },
];

export const getDashboardManageableStrategies = (strategies: TStrategy[] = []) =>
    getUsedWorkspaces(strategies).filter((strategy: TStrategy) => {
        const name = (strategy?.name || '').trim();
        const xml = (strategy?.xml || '').trim();
        const saveType = (strategy?.save_type || '').trim().toLowerCase();

        if (!xml) return false;
        if (!name) return false;
        if (!saveType || saveType === 'null' || saveType === 'undefined') return false;
        return true;
    });

const isDefaultUnsavedStrategy = (strategy?: TStrategy) =>
    strategy?.name === localize('Untitled Bot') && String(strategy?.save_type || '').toLowerCase() === 'unsaved';

const DashboardBotList = observer(() => {
    const { load_modal, dashboard } = useStore();
    const {
        dashboard_strategies,
        loadStrategyToBuilder,
        refreshStrategiesTheme,
        resetBotBuilderStrategy,
        selected_strategy_id,
        setDashboardStrategies,
        setSelectedStrategyId,
    } = load_modal;
    const { active_tab, setOpenSettings, setStrategySaveType, strategy_save_type } = dashboard;
    const { isDesktop } = useDevice();
    const get_first_strategy_info = React.useRef(false);
    const get_instacee = React.useRef(false);
    const [selected_strategy_ids, setSelectedStrategyIds] = React.useState<string[]>([]);
    const [is_bulk_delete_dialog_open, setIsBulkDeleteDialogOpen] = React.useState(false);

    // Load strategies on component mount
    React.useEffect(() => {
        const loadStrategiesOnMount = async () => {
            const recent_strategies = await getSavedWorkspaces();
            setDashboardStrategies(recent_strategies);
        };
        loadStrategiesOnMount();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Refresh strategies when navigating to dashboard tab.
    React.useEffect(() => {
        if (active_tab === DBOT_TABS.DASHBOARD) {
            const refreshStrategies = async () => {
                const recent_strategies = await getSavedWorkspaces();
                setDashboardStrategies(recent_strategies);
            };
            refreshStrategies();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active_tab]);

    // Refresh strategies when strategy_save_type changes (triggered by save modal popup)
    React.useEffect(() => {
        setStrategySaveType('');
        const getStrategies = async () => {
            const recent_strategies = await getSavedWorkspaces();
            setDashboardStrategies(recent_strategies);
            if (!get_instacee.current) {
                get_instacee.current = true;
            }
        };
        getStrategies();
        //this dependency is used when we use the save modal popup
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [strategy_save_type]);

    React.useEffect(() => {
        if (!dashboard_strategies?.length && !get_first_strategy_info.current) {
            get_first_strategy_info.current = true;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const manageableStrategies = getDashboardManageableStrategies(dashboard_strategies);
    const manageable_strategy_ids = manageableStrategies.map(strategy => strategy.id);
    const selected_manageable_strategy_ids = selected_strategy_ids.filter(id => manageable_strategy_ids.includes(id));
    const selected_count = selected_manageable_strategy_ids.length;
    const are_all_strategies_selected = selected_count > 0 && selected_count === manageableStrategies.length;

    React.useEffect(() => {
        setSelectedStrategyIds(current_ids => current_ids.filter(id => manageable_strategy_ids.includes(id)));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dashboard_strategies]);

    const toggleStrategySelection = (strategy_id: string) => {
        setSelectedStrategyIds(current_ids =>
            current_ids.includes(strategy_id)
                ? current_ids.filter(selected_id => selected_id !== strategy_id)
                : [...current_ids, strategy_id]
        );
    };

    const toggleAllStrategiesSelection = () => {
        setSelectedStrategyIds(are_all_strategies_selected ? [] : manageable_strategy_ids);
    };

    const deleteSelectedStrategies = async () => {
        if (!selected_count) return;

        const selected_ids = new Set(selected_manageable_strategy_ids);
        const workspaces = await getSavedWorkspaces();
        const deleted_selected_strategy = workspaces.find((strategy: TStrategy) => strategy.id === selected_strategy_id);
        const updated_workspaces = workspaces.filter((strategy: TStrategy) => !selected_ids.has(strategy.id));

        setDashboardStrategies(updated_workspaces);
        await localForage.setItem('saved_workspaces', LZString.compress(JSON.stringify(updated_workspaces)));

        if (selected_ids.has(selected_strategy_id)) {
            if (isDefaultUnsavedStrategy(deleted_selected_strategy)) {
                resetBotBuilderStrategy();
            } else if (updated_workspaces.length) {
                setSelectedStrategyId(updated_workspaces[0].id);
                await loadStrategyToBuilder(updated_workspaces[0]);
            } else {
                resetBotBuilderStrategy();
            }
        } else if (updated_workspaces.length) {
            await refreshStrategiesTheme();
        }

        setSelectedStrategyIds([]);
        setIsBulkDeleteDialogOpen(false);
        setOpenSettings(NOTIFICATION_TYPE.BOT_DELETE);
    };

    if (!manageableStrategies.length) return null;
    return (
        <div className='bot-list__container'>
            <div className='bot-list__wrapper'>
                <div className='bot-list__toolbar'>
                    <div className='bot-list__title'>
                        <Text size={isDesktop ? 's' : 'xs'} weight='bold'>
                            <Localize i18n_default_text='Your bots:' />
                        </Text>
                    </div>
                    <div className='bot-list__bulk-actions'>
                        <Checkbox
                            id='bot-list-select-all'
                            label={<Localize i18n_default_text='Select all' />}
                            value={are_all_strategies_selected}
                            onChange={toggleAllStrategiesSelection}
                        />
                        <Button
                            type='button'
                            text={
                                selected_count
                                    ? localize('Delete selected ({{count}})', { count: selected_count })
                                    : localize('Delete selected')
                            }
                            secondary
                            small
                            is_disabled={!selected_count}
                            onClick={() => setIsBulkDeleteDialogOpen(true)}
                        />
                    </div>
                </div>
                <div className='bot-list__header'>
                    <div className='bot-list__header__select' />
                    {HEADERS.map(({ label, className }) => {
                        return (
                            <div className={className} key={label}>
                                <Text size={isDesktop ? 'xs' : 'xxs'} weight='bold'>
                                    {label}
                                </Text>
                            </div>
                        );
                    })}
                </div>
                <div className='bot-list__table'>
                    {manageableStrategies.map((workspace, index) => (
                        <RecentWorkspace
                            key={workspace.id}
                            workspace={workspace}
                            index={index}
                            manageable_count={manageableStrategies.length}
                            is_selected={selected_manageable_strategy_ids.includes(workspace.id)}
                            onToggleSelection={toggleStrategySelection}
                        />
                    ))}
                </div>
            </div>
            <DeleteDialog />
            <LocalDialog
                title={localize('Delete selected bots')}
                is_visible={is_bulk_delete_dialog_open}
                confirm_button_text={localize('Yes, delete')}
                onConfirm={deleteSelectedStrategies}
                cancel_button_text={localize('No')}
                onCancel={() => setIsBulkDeleteDialogOpen(false)}
                is_mobile_full_width={false}
                className='dc-dialog__delete-strategy--delete'
                has_close_icon
            >
                <div>
                    <Text color='prominent' lineHeight='s' size='xs'>
                        {localize('You are about to permanently delete {{count}} selected bot(s).', {
                            count: selected_count,
                        })}
                    </Text>
                </div>
                <div>
                    <Text color='prominent' lineHeight='xl' size='xs'>
                        {localize('Are you sure you want to delete them?')}
                    </Text>
                </div>
            </LocalDialog>
        </div>
    );
});

export default DashboardBotList;
