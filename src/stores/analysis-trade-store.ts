import { action, computed, makeObservable, observable } from 'mobx';
import { botNotification } from '@/components/bot-notification/bot-notification';
import { DBOT_TABS } from '@/constants/bot-contents';
import { observer } from '@/external/bot-skeleton';
import { localize } from '@deriv-com/translations';
import RootStore from './root-store';
import { TFormData } from '@/pages/bot-builder/quick-strategy/types';

// Type-only ambient declaration: the strategy-load failure path below emits a
// stop event on the global observer. Declared here (not imported) so the
// emitted runtime code stays exactly as-is — this is a type-level fix only.
declare const globalObserver: { emit: (event: string, data?: unknown) => void };

export type TTradeSection = 'digits' | 'updown';

export type TDigitContractKey = 'matches' | 'differs' | 'even' | 'odd' | 'over' | 'under';
export type TUpDownContractKey = 'rise' | 'fall';

type TContractDefinition = {
    key: string;
    tradetype: string;
    contract_type: string;
    requiresBarrier?: boolean;
    labelKey: string;
    min_duration: number;
    max_duration: number;
};

export type TContractConfig = Omit<TContractDefinition, 'labelKey'> & {
    label: string;
};

type TDigitSettings = {
    contract_type: TDigitContractKey;
    stake: number;
    target_profit: number;
    stop_loss: number;
    martingale: number;
    barrier: number;
    duration: number;
    enabled: boolean;
    is_collapsed: boolean;
};

type TUpDownSettings = {
    contract_type: TUpDownContractKey;
    stake: number;
    target_profit: number;
    stop_loss: number;
    martingale: number;
    duration: number;
    enabled: boolean;
    is_collapsed: boolean;
};

type TActiveRunConfig = {
    section: TTradeSection;
    target_profit: number;
    stop_loss: number;
};

const DIGIT_CONTRACT_DEFINITIONS: Record<TDigitContractKey, TContractDefinition> = {
    matches: {
        key: 'matches',
        tradetype: 'matchesdiffers',
        contract_type: 'DIGITMATCH',
        requiresBarrier: true,
        labelKey: 'Matches',
        min_duration: 1,
        max_duration: 10,
    },
    differs: {
        key: 'differs',
        tradetype: 'matchesdiffers',
        contract_type: 'DIGITDIFF',
        requiresBarrier: true,
        labelKey: 'Differs',
        min_duration: 1,
        max_duration: 10,
    },
    even: {
        key: 'even',
        tradetype: 'evenodd',
        contract_type: 'DIGITEVEN',
        requiresBarrier: false,
        labelKey: 'Even',
        min_duration: 1,
        max_duration: 10,
    },
    odd: {
        key: 'odd',
        tradetype: 'evenodd',
        contract_type: 'DIGITODD',
        requiresBarrier: false,
        labelKey: 'Odd',
        min_duration: 1,
        max_duration: 10,
    },
    over: {
        key: 'over',
        tradetype: 'overunder',
        contract_type: 'DIGITOVER',
        requiresBarrier: true,
        labelKey: 'Over',
        min_duration: 1,
        max_duration: 10,
    },
    under: {
        key: 'under',
        tradetype: 'overunder',
        contract_type: 'DIGITUNDER',
        requiresBarrier: true,
        labelKey: 'Under',
        min_duration: 1,
        max_duration: 10,
    },
};

const UPDOWN_CONTRACT_DEFINITIONS: Record<TUpDownContractKey, TContractDefinition> = {
    rise: {
        key: 'rise',
        tradetype: 'callput',
        contract_type: 'CALL',
        requiresBarrier: false,
        labelKey: 'Rise',
        min_duration: 1,
        max_duration: 10,
    },
    fall: {
        key: 'fall',
        tradetype: 'callput',
        contract_type: 'PUT',
        requiresBarrier: false,
        labelKey: 'Fall',
        min_duration: 1,
        max_duration: 10,
    },
};

const DIGITS_STORAGE_KEY = 'analysis_trade_digits_settings';
const UPDOWN_STORAGE_KEY = 'analysis_trade_updown_settings';
const ENABLED_STORAGE_KEY = 'analysis_trade_enabled_section';

const getLocalStorageItem = <T>(key: string, fallback: T): T => {
    if (typeof window === 'undefined') return fallback;
    try {
        const stored = window.localStorage.getItem(key);
        return stored ? (JSON.parse(stored) as T) : fallback;
    } catch (error) {
        console.warn(`Failed to read analysis trade storage for ${key}`, error);
        return fallback;
    }
};

const setLocalStorageItem = (key: string, value: unknown) => {
    if (typeof window === 'undefined') return;
    try {
        window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
        console.warn(`Failed to persist analysis trade storage for ${key}`, error);
    }
};

class AnalysisTradeStore {
    root_store: RootStore;

    digits_settings: TDigitSettings = {
        contract_type: 'matches',
        stake: 1,
        target_profit: 5,
        stop_loss: -5,
        martingale: 1,
        barrier: 0,
        duration: 1,
        enabled: false,
        is_collapsed: false,
    };

    updown_settings: TUpDownSettings = {
        contract_type: 'rise',
        stake: 1,
        target_profit: 5,
        stop_loss: -5,
        martingale: 1,
        duration: 1,
        enabled: false,
        is_collapsed: false,
    };

    enabled_section: TTradeSection | null = null;

    private pending_run_config: TActiveRunConfig | null = null;
    private active_run_config: TActiveRunConfig | null = null;
    private session_profit = 0;
    private has_notified_take = false;
    private has_notified_stop = false;
    private is_registered = false;

    constructor(root_store: RootStore) {
        makeObservable(this, {
            digits_settings: observable,
            updown_settings: observable,
            enabled_section: observable,
            digit_contract_options: computed,
            updown_contract_options: computed,
            active_config: computed,
            setDigitField: action.bound,
            setUpDownField: action.bound,
            toggleSection: action.bound,
            toggleCollapse: action.bound,
        });

        this.root_store = root_store;

        this.hydrateSettings();
    }

    get digit_contract_options(): TContractConfig[] {
        return Object.values(DIGIT_CONTRACT_DEFINITIONS).map(this.withLocalizedLabel);
    }

    get updown_contract_options(): TContractConfig[] {
        return Object.values(UPDOWN_CONTRACT_DEFINITIONS).map(this.withLocalizedLabel);
    }

    get active_config() {
        if (this.enabled_section === 'digits') {
            return {
                section: 'digits' as TTradeSection,
                settings: this.digits_settings,
                contract: this.getDigitContractConfig(this.digits_settings.contract_type),
            };
        }

        if (this.enabled_section === 'updown') {
            return {
                section: 'updown' as TTradeSection,
                settings: this.updown_settings,
                contract: this.getUpDownContractConfig(this.updown_settings.contract_type),
            };
        }

        return null;
    }

    private withLocalizedLabel(definition: TContractDefinition): TContractConfig {
        return {
            ...definition,
            label: localize(definition.labelKey),
        };
    }

    private getDigitContractConfig(key: TDigitContractKey): TContractConfig {
        return this.withLocalizedLabel(DIGIT_CONTRACT_DEFINITIONS[key]);
    }

    private getUpDownContractConfig(key: TUpDownContractKey): TContractConfig {
        return this.withLocalizedLabel(UPDOWN_CONTRACT_DEFINITIONS[key]);
    }

    private getDurationBounds(
        section: TTradeSection,
        contract_key: TDigitContractKey | TUpDownContractKey
    ): { min: number; max: number } {
        const definition =
            section === 'digits'
                ? DIGIT_CONTRACT_DEFINITIONS[contract_key as TDigitContractKey]
                : UPDOWN_CONTRACT_DEFINITIONS[contract_key as TUpDownContractKey];
        return {
            min: definition?.min_duration ?? 1,
            max: definition?.max_duration ?? 10,
        };
    }

    private getClampedDuration(
        section: TTradeSection,
        contract_key: TDigitContractKey | TUpDownContractKey,
        value: number
    ): number {
        const { min, max } = this.getDurationBounds(section, contract_key);
        const numeric = Math.round(Number(value));
        if (!Number.isFinite(numeric)) return min;
        return Math.min(max, Math.max(min, numeric));
    }

    private hydrateSettings() {
        const digits = getLocalStorageItem<TDigitSettings | null>(DIGITS_STORAGE_KEY, null);
        if (digits) {
            this.digits_settings = {
                ...this.digits_settings,
                ...digits,
                stop_loss: digits.stop_loss > 0 ? -Math.abs(digits.stop_loss) : digits.stop_loss,
                duration: this.getClampedDuration('digits', digits.contract_type ?? this.digits_settings.contract_type, digits.duration ?? this.digits_settings.duration),
            };
        }
        const updown = getLocalStorageItem<TUpDownSettings | null>(UPDOWN_STORAGE_KEY, null);
        if (updown) {
            this.updown_settings = {
                ...this.updown_settings,
                ...updown,
                stop_loss: updown.stop_loss > 0 ? -Math.abs(updown.stop_loss) : updown.stop_loss,
                duration: this.getClampedDuration('updown', updown.contract_type ?? this.updown_settings.contract_type, updown.duration ?? this.updown_settings.duration),
            };
        }
        const enabled = getLocalStorageItem<TTradeSection | null>(ENABLED_STORAGE_KEY, null);
        this.enabled_section = enabled;
        if (enabled === 'digits') {
            this.digits_settings.enabled = true;
            this.updown_settings.enabled = false;
        } else if (enabled === 'updown') {
            this.updown_settings.enabled = true;
            this.digits_settings.enabled = false;
        } else {
            this.digits_settings.enabled = false;
            this.updown_settings.enabled = false;
        }
    }

    private persistSettings(section: TTradeSection) {
        if (section === 'digits') {
            setLocalStorageItem(DIGITS_STORAGE_KEY, this.digits_settings);
        } else {
            setLocalStorageItem(UPDOWN_STORAGE_KEY, this.updown_settings);
        }
    }

    private persistEnabledSection() {
        setLocalStorageItem(ENABLED_STORAGE_KEY, this.enabled_section);
    }

    setDigitField = (field: keyof TDigitSettings, value: number | boolean | TDigitContractKey) => {
        if (field === 'stop_loss' && typeof value === 'number') {
            this.digits_settings.stop_loss = value === 0 ? 0 : -Math.abs(Number(value));
        } else if (field === 'martingale' && typeof value === 'number') {
            const numeric = Number(value);
            if (Number.isFinite(numeric) && numeric >= 0) this.digits_settings.martingale = numeric;
        } else if (field === 'stake' && typeof value === 'number') {
            if (Number.isFinite(value) && value >= 0) this.digits_settings.stake = Number(value);
        } else if (field === 'duration' && typeof value === 'number') {
            this.digits_settings.duration = this.getClampedDuration(
                'digits',
                this.digits_settings.contract_type,
                value
            );
        } else if (field === 'target_profit' && typeof value === 'number') {
            if (Number.isFinite(value) && value >= 0) this.digits_settings.target_profit = Number(value);
        } else if (field === 'barrier' && typeof value === 'number') {
            this.digits_settings.barrier = Math.min(9, Math.max(0, Math.floor(Number(value))));
        } else if (field === 'contract_type') {
            this.digits_settings.contract_type = value as TDigitContractKey;
            this.digits_settings.duration = this.getClampedDuration(
                'digits',
                this.digits_settings.contract_type,
                this.digits_settings.duration
            );
        } else if (field === 'is_collapsed' && typeof value === 'boolean') {
            this.digits_settings.is_collapsed = value;
        } else if (field === 'enabled' && typeof value === 'boolean') {
            this.digits_settings.enabled = value;
        }
        this.persistSettings('digits');
    };

    setUpDownField = (field: keyof TUpDownSettings, value: number | boolean | TUpDownContractKey) => {
        if (field === 'stop_loss' && typeof value === 'number') {
            this.updown_settings.stop_loss = value === 0 ? 0 : -Math.abs(Number(value));
        } else if (field === 'martingale' && typeof value === 'number') {
            const numeric = Number(value);
            if (Number.isFinite(numeric) && numeric >= 0) this.updown_settings.martingale = numeric;
        } else if (field === 'stake' && typeof value === 'number') {
            if (Number.isFinite(value) && value >= 0) this.updown_settings.stake = Number(value);
        } else if (field === 'duration' && typeof value === 'number') {
            this.updown_settings.duration = this.getClampedDuration(
                'updown',
                this.updown_settings.contract_type,
                value
            );
        } else if (field === 'target_profit' && typeof value === 'number') {
            if (Number.isFinite(value) && value >= 0) this.updown_settings.target_profit = Number(value);
        } else if (field === 'contract_type') {
            this.updown_settings.contract_type = value as TUpDownContractKey;
            this.updown_settings.duration = this.getClampedDuration(
                'updown',
                this.updown_settings.contract_type,
                this.updown_settings.duration
            );
        } else if (field === 'is_collapsed' && typeof value === 'boolean') {
            this.updown_settings.is_collapsed = value;
        } else if (field === 'enabled' && typeof value === 'boolean') {
            this.updown_settings.enabled = value;
        }
        this.persistSettings('updown');
    };

    toggleSection(section: TTradeSection, enabled: boolean) {
        if (section === 'digits') {
            this.setDigitField('enabled', enabled);
            if (enabled) {
                this.setUpDownField('enabled', false);
                this.enabled_section = 'digits';
            } else if (this.enabled_section === 'digits') {
                this.enabled_section = null;
            }
        } else {
            this.setUpDownField('enabled', enabled);
            if (enabled) {
                this.setDigitField('enabled', false);
                this.enabled_section = 'updown';
            } else if (this.enabled_section === 'updown') {
                this.enabled_section = null;
            }
        }
        this.persistEnabledSection();
    }

    toggleCollapse(section: TTradeSection, is_collapsed: boolean) {
        if (section === 'digits') {
            this.setDigitField('is_collapsed', is_collapsed);
        } else {
            this.setUpDownField('is_collapsed', is_collapsed);
        }
    }

    private validateConfig(): { valid: boolean; message?: string } {
        const config = this.active_config;
        if (!config) return { valid: true };

        const {
            settings: { stake, target_profit, stop_loss, martingale },
            contract,
        } = config;
        let barrier: number | undefined;
        if (contract.requiresBarrier && 'barrier' in config.settings) {
            barrier = config.settings.barrier;
        }

        if (stake <= 0) {
            return { valid: false, message: localize('Stake must be greater than 0.') };
        }
        if (target_profit <= 0) {
            return { valid: false, message: localize('Target profit must be greater than 0.') };
        }
        if (stop_loss >= 0) {
            return { valid: false, message: localize('Stop loss must be a negative value.') };
        }
        if (martingale < 1) {
            return { valid: false, message: localize('Martingale multiplier must be at least 1.') };
        }
        if (contract.requiresBarrier && (barrier === undefined || isNaN(barrier) || barrier < 0 || barrier > 9)) {
            return { valid: false, message: localize('Barrier must be a digit between 0 and 9.') };
        }
        const duration = config.section === 'digits' ? this.digits_settings.duration : this.updown_settings.duration;
        const { min, max } = this.getDurationBounds(config.section, contract.key as TDigitContractKey | TUpDownContractKey);
        if (duration < min || duration > max) {
            return {
                valid: false,
                message: localize('Duration must be between {{min}} and {{max}} ticks.', { min, max }),
            };
        }
        return { valid: true };
    }

    /**
     * Synchronous validation only — returns immediately.
     * Strategy loading is decoupled into prepareStrategyAsync() so it can run
     * concurrently with dbot.runBot() instead of blocking it.
     */
    handleRunRequest = (): boolean => {
        const { dashboard, chart_store } = this.root_store;

        if (dashboard.active_tab !== DBOT_TABS.ANALYSIS) {
            this.cancelPendingRun();
            return true;
        }

        const config = this.active_config;
        if (!config || !config.settings.enabled) {
            this.cancelPendingRun();
            botNotification(localize('Enable a trade configuration before running.'));
            return false;
        }

        const { valid, message } = this.validateConfig();
        if (!valid) {
            if (message) botNotification(message);
            return false;
        }

        const symbol = chart_store.symbol;
        if (!symbol) {
            botNotification(localize('Please select a market before running the analysis.'));
            return false;
        }

        // Fire-and-forget: load strategy in background while bot initializes
        this.prepareStrategyAsync();
        return true;
    };

    /**
     * Loads the Martingale strategy workspace asynchronously.
     * Runs concurrently with dbot.runBot() — the bot starts tick subscription
     * and WebSocket init while the Blockly workspace is being rebuilt.
     * If this fails after the bot has already started, the bot is stopped.
     */
    prepareStrategyAsync = () => {
        const { chart_store, quick_strategy } = this.root_store;
        const config = this.active_config;
        if (!config) return;

        const {
            section,
            settings: { stake, target_profit, stop_loss, martingale },
            contract,
        } = config;
        let barrier: number | undefined;
        if (contract.requiresBarrier && 'barrier' in config.settings) {
            barrier = config.settings.barrier;
        }
        const duration =
            section === 'digits'
                ? this.getClampedDuration('digits', this.digits_settings.contract_type, this.digits_settings.duration)
                : this.getClampedDuration('updown', this.updown_settings.contract_type, this.updown_settings.duration);

        const form_data: TFormData = {
            symbol: chart_store.symbol!,
            tradetype: contract.tradetype,
            type: contract.contract_type,
            stake: Number(stake),
            profit: Number(target_profit),
            loss: Math.abs(Number(stop_loss)),
            size: Number(martingale),
            durationtype: 't',
            duration,
        };

        if (contract.requiresBarrier && barrier !== undefined) {
            form_data.last_digit_prediction = Number(barrier);
        }

        quick_strategy.setSelectedStrategy('MARTINGALE');
        quick_strategy.setValue('symbol', chart_store.symbol!);
        quick_strategy.setValue('tradetype', contract.tradetype);
        quick_strategy.setValue('type', contract.contract_type);
        quick_strategy.setValue('durationtype', 't');
        quick_strategy.setValue('duration', duration);
        quick_strategy.setValue('stake', Number(stake));
        quick_strategy.setValue('profit', Number(target_profit));
        quick_strategy.setValue('loss', Math.abs(Number(stop_loss)));
        quick_strategy.setValue('size', Number(martingale));
        if (contract.requiresBarrier && barrier !== undefined) {
            quick_strategy.setValue('last_digit_prediction', Number(barrier));
        }

        this.pending_run_config = {
            section,
            target_profit: Number(target_profit),
            stop_loss: Number(stop_loss),
        };
        this.session_profit = 0;
        this.has_notified_stop = false;
        this.has_notified_take = false;

        // Run strategy load in background — do NOT block the caller
        quick_strategy.loadStrategy(form_data, { autoRun: false, closeForm: false, silent: true }).catch((e) => {
            console.error('Failed to prepare analysis strategy', e);
            botNotification(localize('Failed to prepare the trade configuration. Please try again.'));
            this.cancelPendingRun();
            // Stop the bot if it's already running and strategy prep failed
            globalObserver.emit('bot.click_stop');
        });
    };

    cancelPendingRun() {
        this.pending_run_config = null;
    }

    onRunStart() {
        if (!this.pending_run_config) return;

        this.active_run_config = { ...this.pending_run_config };
        this.pending_run_config = null;
        this.session_profit = 0;
        this.has_notified_stop = false;
        this.has_notified_take = false;

        if (!this.is_registered) {
            observer.register('bot.contract', this.handleContractEvent);
            this.is_registered = true;
        }
    }

    onRunStop() {
        this.pending_run_config = null;
        this.active_run_config = null;
        this.session_profit = 0;
        this.has_notified_stop = false;
        this.has_notified_take = false;
        if (this.is_registered) {
            observer.unregister('bot.contract', this.handleContractEvent);
            this.is_registered = false;
        }
    }

    private handleContractEvent = (contract: { is_sold?: boolean; profit?: number }) => {
        if (!this.active_run_config) return;
        if (!contract?.is_sold) return;
        const profit = Number(contract?.profit ?? 0);
        if (!Number.isFinite(profit)) return;

        this.session_profit += profit;

        if (!this.has_notified_stop && this.session_profit <= this.active_run_config.stop_loss) {
            this.has_notified_stop = true;
            const total_loss = Math.abs(this.session_profit).toFixed(2);
            const message = localize('Stoploss hit. Total loss: {{total}}', { total: total_loss });
            if (typeof window !== 'undefined' && window.alert) {
                window.alert(message);
            } else {
                botNotification(message);
            }
            this.root_store.run_panel.stopBot();
        } else if (!this.has_notified_take && this.session_profit >= this.active_run_config.target_profit) {
            this.has_notified_take = true;
            const total_profit = this.session_profit.toFixed(2);
            const message = localize('Take profit hit. Total profit: {{total}}', { total: total_profit });
            if (typeof window !== 'undefined' && window.alert) {
                window.alert(message);
            } else {
                botNotification(message);
            }
            this.root_store.run_panel.stopBot();
        }
    };
}

export default AnalysisTradeStore;
