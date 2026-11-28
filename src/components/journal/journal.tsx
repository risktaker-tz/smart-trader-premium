import classnames from 'classnames';
import { observer } from 'mobx-react-lite';
import Text from '@/components/shared_ui/text';
import { contract_stages } from '@/constants/contract-stage';
import { useStore } from '@/hooks/useStore';
import { DerivLightEmptyCardboardBoxIcon } from '@deriv/quill-icons/Illustration';
import { Localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import DataList from '../data-list';
import type { TRowRenderer } from '../data-list/data-list-row';
import type { TRow } from '../shared_ui/types/common.types';
import type { TJournalItemProps, TJournalToolsProps } from './journal.types';
import { TCheckedFilters, TFilterMessageValues, TJournalDataListArgs } from './journal.types';
import { JournalItem, JournalLoader, JournalTools } from './journal-components';

const Journal = observer(() => {
    const { journal, run_panel } = useStore();
    const {
        checked_filters,
        filterMessage,
        filters,
        filtered_messages,
        is_filter_dialog_visible,
        toggleFilterDialog,
        unfiltered_messages,
    } = journal;
    const { is_stop_button_visible, contract_stage } = run_panel;

    const live_rotation_message = unfiltered_messages.find(message =>
        message.unique_id === 'volatility-rotation:scan' ||
        (is_stop_button_visible && message.unique_id === 'qualified-digit:scan')
    );
    const history = live_rotation_message
        ? filtered_messages.filter(message => message.unique_id !== live_rotation_message.unique_id)
        : filtered_messages;
    const unfiltered_messages_length = Array.isArray(unfiltered_messages) && unfiltered_messages.length;
    const { isDesktop } = useDevice();

    return (
        <div
            className={classnames('journal run-panel-tab__content--no-stat', {
                'run-panel-tab__content': isDesktop,
                'journal--with-pinned-row': !!live_rotation_message,
            })}
            data-testid='dt_mock_journal'
        >
            <JournalTools
                checked_filters={checked_filters as unknown as TCheckedFilters}
                filters={filters as unknown as TJournalToolsProps['filters']}
                filterMessage={filterMessage as unknown as TJournalToolsProps['filterMessage']}
                is_filter_dialog_visible={is_filter_dialog_visible}
                toggleFilterDialog={toggleFilterDialog}
            />
            {live_rotation_message && (
                <div className='journal__pinned-row'>
                    <JournalItem row={live_rotation_message as TJournalItemProps['row']} is_new_row={false} measure={() => {}} />
                </div>
            )}
            <div className='journal__item-list'>
                {history.length ? (
                    <DataList
                        className='journal'
                        data_source={history}
                        rowRenderer={((args: TJournalDataListArgs) => <JournalItem {...args} />) as unknown as TRowRenderer}
                        keyMapper={((row: TFilterMessageValues) => row.unique_id) as unknown as (row: TRow) => string}
                    />
                ) : live_rotation_message ? null : (
                    <>
                        {contract_stage >= contract_stages.STARTING &&
                        !!Object.keys(checked_filters as unknown as TCheckedFilters).length &&
                        !unfiltered_messages_length &&
                        is_stop_button_visible ? (
                            <JournalLoader is_mobile={!isDesktop} />
                        ) : (
                            <div className='journal-empty'>
                                <DerivLightEmptyCardboardBoxIcon
                                    height='64px'
                                    width='64px'
                                    className='journal-empty__icon icon-general-fill-g-path'
                                    color='secondary'
                                    fill='var(--text-general)'
                                />
                                <Text
                                    as='h4'
                                    size='xs'
                                    weight='bold'
                                    align='center'
                                    color='less-prominent'
                                    lineHeight='s'
                                    className='journal-empty__header'
                                >
                                    <Localize i18n_default_text='There are no messages to display' />
                                </Text>
                                <div className='journal-empty__message'>
                                    <Text size='xxs' color='less-prominent'>
                                        <Localize i18n_default_text='Here are the possible reasons:' />
                                    </Text>
                                    <ul className='journal-empty__list'>
                                        <li>
                                            <Text size='xxs' color='less-prominent'>
                                                <Localize i18n_default_text='The bot is not running' />
                                            </Text>
                                        </li>
                                        <li>
                                            <Text size='xxs' color='less-prominent'>
                                                <Localize i18n_default_text='The stats are cleared' />
                                            </Text>
                                        </li>
                                        <li>
                                            <Text size='xxs' color='less-prominent'>
                                                <Localize i18n_default_text='All messages are filtered out' />
                                            </Text>
                                        </li>
                                    </ul>
                                </div>
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
});

export default Journal;
