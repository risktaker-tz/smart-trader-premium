import React, { useMemo } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import Button from '@/components/shared_ui/button';
import Icon from '@/components/shared_ui/icon/icon';
import Input from '@/components/shared_ui/input';
import Autocomplete from '@/components/shared_ui/autocomplete';
import { TItem } from '@/components/shared_ui/dropdown-list';
import Text from '@/components/shared_ui/text';
import { useStore } from '@/hooks/useStore';
import {
    TContractConfig,
    TDigitContractKey,
    TTradeSection,
    TUpDownContractKey,
} from '@/stores/analysis-trade-store';
import './analysis-trade-card.scss';

type TAnalysisTradeCardProps = {
    section: TTradeSection;
};

// Local view of the store settings union: `barrier` only exists on digit settings at
// runtime, so it is modelled as optional here (type-level only).
type TSectionSettings = {
    contract_type: string;
    stake: number;
    target_profit: number;
    stop_loss: number;
    martingale: number;
    barrier?: number;
    duration: number;
    enabled: boolean;
    is_collapsed: boolean;
};

// The shared Autocomplete declares more required props than this call site provides;
// alias it with the props actually used (type-level only).
const AnalysisTradeAutocomplete = Autocomplete as unknown as React.FC<{
    autoComplete?: string;
    className?: string;
    inputMode?: string;
    readOnly?: boolean;
    value?: string;
    list_items?: { text: string; value: string }[];
    onItemSelection?: (item: TItem) => void;
    data_testid?: string;
}>;

const formatNumber = (value?: number | null) => {
    if (value === null || value === undefined) return '';
    if (!Number.isFinite(value)) return '';
    return `${value}`;
};

const AnalysisTradeCard: React.FC<TAnalysisTradeCardProps> = observer(({ section }) => {
    const { analysis_trade } = useStore();

    const settings = (section === 'digits'
        ? analysis_trade.digits_settings
        : analysis_trade.updown_settings) as TSectionSettings;
    const options = section === 'digits' ? analysis_trade.digit_contract_options : analysis_trade.updown_contract_options;
    const contract = useMemo<TContractConfig | undefined>(
        () => options.find(option => option.key === settings.contract_type),
        [options, settings.contract_type]
    );

    const optionItems = useMemo(
        () =>
            options.map(option => ({
                text: option.label,
                value: option.key,
            })),
        [options]
    );

    const selectedContractLabel = contract?.label ?? '';
    const durationConstraints = useMemo(
        () => ({
            min: contract?.min_duration ?? 1,
            max: contract?.max_duration ?? 10,
        }),
        [contract?.max_duration, contract?.min_duration]
    );

    const [formValues, setFormValues] = React.useState({
        stake: '',
        target_profit: '',
        stop_loss: '',
        martingale: '',
        barrier: '',
        duration: '',
    });

    const syncFromSettings = React.useCallback(() => {
        setFormValues({
            stake: formatNumber(settings.stake),
            target_profit: formatNumber(settings.target_profit),
            stop_loss: formatNumber(Math.abs(settings.stop_loss)),
            martingale: formatNumber(settings.martingale),
            barrier: formatNumber(settings.barrier),
            duration: formatNumber(settings.duration),
        });
    }, [
        settings.barrier,
        settings.duration,
        settings.martingale,
        settings.stake,
        settings.stop_loss,
        settings.target_profit,
    ]);

    React.useEffect(() => {
        syncFromSettings();
    }, [syncFromSettings]);

    const isCollapsed = settings.is_collapsed;
    const isEnabled = settings.enabled && analysis_trade.enabled_section === section;
    const showBarrier = section === 'digits' && contract?.requiresBarrier;

    const handleContractChange = (value: string) => {
        if (!options.some(option => option.key === value)) return;
        if (section === 'digits') {
            analysis_trade.setDigitField('contract_type', value as TDigitContractKey);
        } else {
            analysis_trade.setUpDownField('contract_type', value as TUpDownContractKey);
        }
        syncFromSettings();
    };

    const handleAutocompleteSelection = (item: TItem) => {
        if (!item || typeof item === 'string') return;
        const { value } = item;
        if (!value) return;
        handleContractChange(value);
    };

    const clampDuration = React.useCallback(
        (value: number) => {
            const numeric = Math.round(value);
            const min = durationConstraints.min;
            const max = durationConstraints.max;
            if (!Number.isFinite(numeric)) return min;
            return Math.min(max, Math.max(min, numeric));
        },
        [durationConstraints.max, durationConstraints.min]
    );

    const handleChange =
        (field: keyof typeof formValues): React.ChangeEventHandler<HTMLInputElement> =>
        event => {
            const { value } = event.target;
            setFormValues(prev => ({
                ...prev,
                [field]: value,
            }));
        };

    const persistNumericValue = (
        _field: keyof typeof formValues,
        setter: (value: number) => void,
        transform?: (value: number) => number
    ): React.FocusEventHandler<HTMLInputElement> => {
        return event => {
            const raw = event.target.value.trim();
            if (raw === '') {
                syncFromSettings();
                return;
            }
            const numeric = Number(raw);
            if (!Number.isFinite(numeric)) {
                syncFromSettings();
                return;
            }
            const finalValue = transform ? transform(numeric) : numeric;
            setter(finalValue);
            syncFromSettings();
        };
    };

    const handleDurationBlur = persistNumericValue(
        'duration',
        value => {
            const sanitized = clampDuration(value);
            if (section === 'digits') analysis_trade.setDigitField('duration', sanitized);
            else analysis_trade.setUpDownField('duration', sanitized);
        },
        clampDuration
    );

    const handleStakeBlur = persistNumericValue(
        'stake',
        value => {
            if (section === 'digits') analysis_trade.setDigitField('stake', value);
            else analysis_trade.setUpDownField('stake', value);
        }
    );

    const handleTargetProfitBlur = persistNumericValue(
        'target_profit',
        value => {
            if (section === 'digits') analysis_trade.setDigitField('target_profit', value);
            else analysis_trade.setUpDownField('target_profit', value);
        }
    );

    const handleStopLossBlur = persistNumericValue(
        'stop_loss',
        value => {
            if (section === 'digits') analysis_trade.setDigitField('stop_loss', value);
            else analysis_trade.setUpDownField('stop_loss', value);
        }
    );

    const handleMartingaleBlur = persistNumericValue(
        'martingale',
        value => {
            if (section === 'digits') analysis_trade.setDigitField('martingale', value);
            else analysis_trade.setUpDownField('martingale', value);
        }
    );

    const handleBarrierBlur = persistNumericValue(
        'barrier',
        value => {
            if (!Number.isFinite(value)) return;
            analysis_trade.setDigitField('barrier', Math.round(value));
        },
        value => Math.min(9, Math.max(0, Math.round(value)))
    );

    const toggleEnabled = () => {
        const shouldEnable = !isEnabled;
        analysis_trade.toggleSection(section, shouldEnable);
    };

    const toggleCollapse = () => {
        analysis_trade.toggleCollapse(section, !isCollapsed);
    };

    return (
        <div className='analysis__card'>
            <button
                type='button'
                className='analysis__card-header'
                onClick={toggleCollapse}
                aria-expanded={!isCollapsed}
            >
                <Text size='xs' weight='bold' color='prominent'>
                    Trade
                </Text>
                <Icon
                    icon='IcChevronDown'
                    size={14}
                    className={classNames('analysis__card-toggle-icon', {
                        'analysis__card-toggle-icon--open': !isCollapsed,
                    })}
                />
            </button>
            {!isCollapsed && (
                <div className='analysis-trade'>
                    <div className='analysis-trade__row analysis-trade__row--contract'>
                        <Text size='xxs' weight='bold' color='less-prominent' className='analysis-trade__label'>
                            Contract type
                        </Text>
                        <AnalysisTradeAutocomplete
                            autoComplete='off'
                            className='analysis-trade__autocomplete'
                            inputMode='none'
                            readOnly
                            value={selectedContractLabel}
                            list_items={optionItems}
                            onItemSelection={handleAutocompleteSelection}
                            data_testid={`dt_analysis_trade_contract_${section}`}
                        />
                    </div>
                    <div className='analysis-trade__row'>
                        <Text size='xxs' weight='bold' color='less-prominent' className='analysis-trade__label'>
                            Duration (ticks)
                        </Text>
                        <Input
                            type='number'
                            value={formValues.duration}
                            onChange={handleChange('duration')}
                            onBlur={handleDurationBlur}
                            inputMode='numeric'
                            min={durationConstraints.min}
                            max={durationConstraints.max}
                            data-testid={`dt_analysis_trade_duration_${section}`}
                        />
                    </div>

                    {showBarrier && (
                        <div className='analysis-trade__row'>
                            <Text size='xxs' weight='bold' color='less-prominent' className='analysis-trade__label'>
                                Input barrier
                            </Text>
                            <Input
                                type='number'
                                value={formValues.barrier}
                                onChange={handleChange('barrier')}
                                onBlur={handleBarrierBlur}
                                inputMode='numeric'
                                maxLength={1}
                                min={0}
                                max={9}
                                data-testid='dt_analysis_trade_barrier'
                            />
                        </div>
                    )}

                    <div className='analysis-trade__grid'>
                        <div className='analysis-trade__grid-item'>
                            <Text size='xxs' weight='bold' color='less-prominent' className='analysis-trade__label'>
                                Stake
                            </Text>
                            <Input
                                type='text'
                                value={formValues.stake}
                                onChange={handleChange('stake')}
                                onBlur={handleStakeBlur}
                                inputMode='decimal'
                                data-testid='dt_analysis_trade_stake'
                            />
                        </div>
                        <div className='analysis-trade__grid-item'>
                            <Text size='xxs' weight='bold' color='less-prominent' className='analysis-trade__label'>
                                Target profit
                            </Text>
                            <Input
                                type='text'
                                value={formValues.target_profit}
                                onChange={handleChange('target_profit')}
                                onBlur={handleTargetProfitBlur}
                                inputMode='decimal'
                                data-testid='dt_analysis_trade_target_profit'
                            />
                        </div>
                        <div className='analysis-trade__grid-item'>
                            <Text size='xxs' weight='bold' color='less-prominent' className='analysis-trade__label'>
                                Stop loss
                            </Text>
                            <Input
                                type='text'
                                value={formValues.stop_loss}
                                onChange={handleChange('stop_loss')}
                                onBlur={handleStopLossBlur}
                                inputMode='decimal'
                                data-testid='dt_analysis_trade_stop_loss'
                            />
                        </div>
                        <div className='analysis-trade__grid-item'>
                            <Text size='xxs' weight='bold' color='less-prominent' className='analysis-trade__label'>
                                Martingale
                            </Text>
                            <Input
                                type='text'
                                value={formValues.martingale}
                                onChange={handleChange('martingale')}
                                onBlur={handleMartingaleBlur}
                                inputMode='decimal'
                                data-testid='dt_analysis_trade_martingale'
                            />
                        </div>
                    </div>

                    <div className='analysis-trade__footer'>
                        <Button
                            onClick={toggleEnabled}
                            primary={isEnabled}
                            secondary={!isEnabled}
                            className='analysis-trade__enable-button'
                        >
                            {isEnabled ? 'Enabled' : 'Enable'}
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
});

export default AnalysisTradeCard;
