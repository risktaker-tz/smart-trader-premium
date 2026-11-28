import React, { useCallback, useState } from 'react';
import classnames from 'classnames';
import { observer } from 'mobx-react-lite';
import Download from '@/components/download';
import Button from '@/components/shared_ui/button';
import DataList from '@/components/shared_ui/data-list';
import Text from '@/components/shared_ui/text';
import { TContractInfo } from '@/components/summary/summary-card.types';
import { contract_stages } from '@/constants/contract-stage';
import { transaction_elements } from '@/constants/transactions';
import { useStore } from '@/hooks/useStore';
import type { TExternalMMMode } from '@/stores/run-panel-store';
import { getTransactionIdentity } from '@/stores/transaction-identity';
import { DerivLightEmptyCardboardBoxIcon } from '@deriv/quill-icons/Illustration';
import { Localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import ThemedScrollbars from '../shared_ui/themed-scrollbars';
import Transaction from './transaction';

const MM_MODE_LABELS: Record<TExternalMMMode, string> = {
    default: 'Default MM',
    martingale: 'Martingale X',
    add_stake: 'Add Stake X',
    percentage: 'Percentage X',
};

const ExternalMMControls = observer(() => {
    const { run_panel } = useStore();
    const {
        is_running,
        external_mm_mode,
        external_mm_value,
        external_mm_active,
        cycleExternalMM,
        setExternalMMValue,
        activateExternalMM,
        deactivateExternalMM,
    } = run_panel;
    const [draft, setDraft] = useState(String(external_mm_value));

    // Keep draft in sync when mode changes (auto-fills default value)
    React.useEffect(() => {
        setDraft(String(external_mm_value));
    }, [external_mm_value]);

    const handleLabelClick = useCallback(() => {
        if (is_running) {
            // When bot is running: completely locked, no mode switching
            if (external_mm_mode === 'default') {
                // Default MM during running → do nothing, bot uses original Blockly MM
                return;
            }
            // Non-default mode during running → only toggle arm/disarm
            if (external_mm_active) {
                deactivateExternalMM();
            } else {
                activateExternalMM();
            }
            return;
        }
        // Bot NOT running → cycle through modes freely
        if (external_mm_active) {
            deactivateExternalMM();
        }
        cycleExternalMM();
    }, [is_running, external_mm_mode, external_mm_active, cycleExternalMM, activateExternalMM, deactivateExternalMM]);

    const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        setDraft(e.target.value);
    }, []);

    const handleInputBlur = useCallback(() => {
        const num = parseFloat(draft);
        if (Number.isFinite(num) && num > 0) {
            // Enforce mode-specific limits
            let clamped = num;
            if (external_mm_mode === 'martingale') {
                clamped = Math.max(1.01, Math.min(1000, num));
            } else if (external_mm_mode === 'percentage') {
                clamped = Math.max(0.01, Math.min(100, num));
            }
            // add_stake: min 0.01, no max
            if (external_mm_mode === 'add_stake') {
                clamped = Math.max(0.01, num);
            }
            setExternalMMValue(clamped);
            setDraft(String(clamped));
        } else {
            setDraft(String(external_mm_value));
        }
    }, [draft, external_mm_value, external_mm_mode, setExternalMMValue]);

    const has_value = external_mm_mode !== 'default';
    const is_active = external_mm_active && has_value;

    return (
        <div className='external-mm'>
            <button
                className={classnames('external-mm__label', {
                    'external-mm__label--default': external_mm_mode === 'default',
                    'external-mm__label--standby': has_value && !external_mm_active,
                    'external-mm__label--armed': is_active,
                })}
                onClick={handleLabelClick}
            >
                {is_active ? `ACTIVE: ${MM_MODE_LABELS[external_mm_mode]}` : MM_MODE_LABELS[external_mm_mode]}
            </button>
            {has_value && (
                <input
                    className='external-mm__input'
                    type='number'
                    value={draft}
                    onChange={handleInputChange}
                    onBlur={handleInputBlur}
                    step='any'
                    min={external_mm_mode === 'martingale' ? '1.01' : '0.01'}
                    max={
                        external_mm_mode === 'martingale'
                            ? '1000'
                            : external_mm_mode === 'percentage'
                              ? '100'
                              : undefined
                    }
                    readOnly={external_mm_active}
                />
            )}
        </div>
    );
});

type TTransactions = {
    is_drawer_open: boolean;
};

type TTransactionItem = {
    row?: {
        type: string;
        data: TContractInfo;
    } | false;
    onClickTransaction?: (transaction_id: null | number) => void;
    active_transaction_id?: number | null;
};

const TransactionItem = ({ row = false, onClickTransaction, active_transaction_id }: TTransactionItem) => {
    switch ((row as { type: string }).type) {
        case transaction_elements.CONTRACT: {
            const { data: contract } = row as { type: string; data: TContractInfo };
            return (
                <Transaction
                    contract={contract}
                    onClickTransaction={onClickTransaction}
                    active_transaction_id={active_transaction_id}
                />
            );
        }
        case transaction_elements.DIVIDER: {
            return (
                <div className='transactions__divider'>
                    <div className='transactions__divider-line' />
                </div>
            );
        }
        default: {
            return null;
        }
    }
};

const Transactions = observer(({ is_drawer_open }: TTransactions) => {
    const [active_transaction_id, setActiveTransactionId] = React.useState<number | null>(null);
    const [isDirectionReversed, setIsDirectionReversed] = React.useState(false);
    const { run_panel, transactions } = useStore();
    const { contract_stage } = run_panel;
    const { transactions: transaction_list, toggleTransactionDetailsModal, recoverPendingContracts } = transactions;
    const { isDesktop } = useDevice();

    // Always ensure clean state: original direction when bot is not running.
    // The window flag is read synchronously by purchase() — zero lag.
    React.useEffect(() => {
        if (contract_stage < 1) {
            setIsDirectionReversed(false);
            window.BinaryBotDirectionReversed = false;
        }
    }, [contract_stage]);

    // Force-reset window flag on mount to guarantee original direction
    React.useEffect(() => {
        window.BinaryBotDirectionReversed = false;
    }, []);

    React.useEffect(() => {
        window.addEventListener('click', onClickOutsideTransaction);
        recoverPendingContracts();
        return () => {
            window.removeEventListener('click', onClickOutsideTransaction);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    React.useEffect(() => {
        if (active_transaction_id) {
            setActiveTransactionId(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [transaction_list?.length]);

    const onClickOutsideTransaction = (event: PointerEvent | MouseEvent | TouchEvent) => {
        const path: EventTarget[] = event?.composedPath() || [];
        const is_transaction_click = path.some(el =>
            (el as HTMLElement).classList?.contains('transactions__item-wrapper')
        );
        if (!is_transaction_click) {
            setActiveTransactionId(null);
        }
    };

    const onClickTransaction = (transaction_id: null | number) => {
        // Toggle transaction popover if passed transaction_id is the same.
        if (transaction_id && active_transaction_id === transaction_id) {
            setActiveTransactionId(null);
        } else {
            setActiveTransactionId(transaction_id);
        }
    };

    return (
        <div
            className={classnames('transactions', {
                'run-panel-tab__content': isDesktop,
                'run-panel-tab__content--mobile': !isDesktop && is_drawer_open,
            })}
        >
            <div className='download__container transaction-details__button-container'>
                <Download tab='transactions' />
                <Button
                    id='download__container__view-detail-button'
                    className='download__container__view-detail-button'
                    disabled={!transaction_list?.length}
                    onClick={() => {
                        toggleTransactionDetailsModal(true);
                    }}
                    secondary
                >
                    <Localize i18n_default_text='View Detail' />
                </Button>
                <Button
                    id='change-direction-button'
                    className={isDirectionReversed ? 'change-direction-button--reversed' : 'change-direction-button'}
                    onClick={() => {
                        const next = !isDirectionReversed;
                        window.BinaryBotDirectionReversed = next;
                        window.BinaryBotHedgeDirectionChangeRequest =
                            Number(window.BinaryBotHedgeDirectionChangeRequest || 0) + 1;
                        setIsDirectionReversed(next);
                    }}
                    secondary
                >
                    <Localize i18n_default_text={isDirectionReversed ? 'Reversing' : 'Change Direction'} />
                </Button>
            </div>
            <ExternalMMControls />
            <div className='transactions__header'>
                <span className='transactions__header-column transactions__header-type'>
                    <Localize i18n_default_text='Type' />
                </span>
                <span className='transactions__header-column transactions__header-spot'>
                    <Localize i18n_default_text='Entry/Exit spot' />
                </span>
                <span className='transactions__header-column transactions__header-profit'>
                    <Localize i18n_default_text='Buy price and P/L' />
                </span>
            </div>
            <div
                className={classnames({
                    transactions__content: isDesktop,
                    'transactions__content--mobile': !isDesktop,
                })}
            >
                <div className='transactions__scrollbar'>
                    {transaction_list?.length ? (
                        <DataList
                            className='transactions'
                            data_source={transaction_list}
                            rowRenderer={props => (
                                <TransactionItem
                                    onClickTransaction={onClickTransaction}
                                    active_transaction_id={active_transaction_id}
                                    {...(props as unknown as TTransactionItem)}
                                />
                            )}
                            keyMapper={row => {
                                switch (row.type) {
                                    case transaction_elements.CONTRACT: {
                                        return getTransactionIdentity(row.data) ?? row.data?.id;
                                    }
                                    case transaction_elements.DIVIDER: {
                                        return row.data;
                                    }
                                    default: {
                                        return null;
                                    }
                                }
                            }}
                            getRowSize={({ index }) => {
                                const row = transaction_list?.[index];
                                switch (row.type) {
                                    case transaction_elements.CONTRACT: {
                                        return 50;
                                    }
                                    case transaction_elements.DIVIDER: {
                                        return 21;
                                    }
                                    default: {
                                        return 0;
                                    }
                                }
                            }}
                        />
                    ) : (
                        <>
                            {contract_stage >= contract_stages.STARTING ? (
                                <Transaction contract={null} />
                            ) : (
                                <ThemedScrollbars>
                                    <div className='transactions-empty-box'>
                                        <div className='transactions-empty'>
                                            <div className='transactions-empty__icon-box'>
                                                <DerivLightEmptyCardboardBoxIcon
                                                    height='64px'
                                                    width='64px'
                                                    className='transactions-empty__icon icon-general-fill-g-path'
                                                    color='secondary'
                                                    fill='var(--text-general)'
                                                />
                                            </div>
                                            <Text
                                                as='h4'
                                                size='xs'
                                                weight='bold'
                                                align='center'
                                                color='less-prominent'
                                                lineHeight='xxs'
                                                className='transactions-empty__header'
                                            >
                                                <Localize i18n_default_text='There are no transactions to display' />
                                            </Text>
                                            <div className='transactions-empty__message'>
                                                <Text size='xxs' color='less-prominent'>
                                                    <Localize i18n_default_text='Here are the possible reasons:' />
                                                </Text>
                                                <ul className='transactions-empty__list'>
                                                    <li>
                                                        <Text size='xs' color='less-prominent'>
                                                            <Localize i18n_default_text='The bot is not running' />
                                                        </Text>
                                                    </li>
                                                    <li>
                                                        <Text size='xs' color='less-prominent'>
                                                            <Localize i18n_default_text='The stats are cleared' />
                                                        </Text>
                                                    </li>
                                                </ul>
                                            </div>
                                        </div>
                                    </div>
                                </ThemedScrollbars>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
});

export default Transactions;
