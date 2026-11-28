import React, { useCallback, useEffect, useState } from 'react';
import Button from '@/components/shared_ui/button';
import Text from '@/components/shared_ui/text';
import {
    clearAppSettingsCache,
    getAllAppSettings,
    upsertAppSetting,
} from '@/utils/supabase/appSettings';
import {
    HISTOGRAM_WINDOW_MAX,
    HISTOGRAM_WINDOW_MIN,
    TRADING_LAB_HISTOGRAM_SETTING_KEYS,
} from '@/utils/trading-lab-histogram-defaults';
import { useTranslations } from '@deriv-com/translations';
import './settings-page.scss';

// Settings Card Component (same presentation as the Settings page cards)
const SettingsCard: React.FC<{
    title: string;
    description?: string;
    children: React.ReactNode;
}> = ({ title, description, children }) => (
    <div className='settings-card'>
        <div className='settings-card__header'>
            <Text as='h3' size='s' weight='bold' className='settings-card__title'>
                {title}
            </Text>
            {description && (
                <Text as='p' size='xs' className='settings-card__description'>
                    {description}
                </Text>
            )}
        </div>
        <div className='settings-card__content'>{children}</div>
    </div>
);

// Save Status Indicator
const SaveStatus: React.FC<{ status: 'idle' | 'saving' | 'saved' | 'error'; message?: string }> = ({
    status,
    message,
}) => {
    if (status === 'idle') return null;

    const statusClass = `settings-save-status settings-save-status--${status}`;
    const statusText = {
        saving: 'Saving...',
        saved: 'Saved',
        error: message || 'Error saving',
    };

    return <span className={statusClass}>{statusText[status]}</span>;
};

// ───────────── Trading Lab — Histogram Configuration ─────────────
// Dedicated confidential defaults for the Trading Lab histogram tick
// windows. These values are ADMINISTRATIVE configuration: ordinary users
// only ever see the literal "DEFAULT" in the histogram controls — the
// numbers are never displayed, logged or persisted client-side.
//
// DELIBERATE EXCLUSION: the Even/Odd and Rise/Fall PRIMARY/MAJOR 1,000-tick
// defaults are NOT configured here — they follow the user-editable
// "Ticks to Analyse" Trading Lab configuration by design.
type TTradingLabHistogramField = {
    description: string;
    key: string;
    label: string;
};

const TRADING_LAB_HISTOGRAM_FIELDS: TTradingLabHistogramField[] = [
    {
        key: TRADING_LAB_HISTOGRAM_SETTING_KEYS.ouMajor,
        label: 'Over/Under — Major Histogram Default',
        description:
            'Confidential DEFAULT tick window for the Over/Under MAJOR histogram section. Users only ever see DEFAULT.',
    },
    {
        key: TRADING_LAB_HISTOGRAM_SETTING_KEYS.ouMinor,
        label: 'Over/Under — Minor (Mirror) Histogram Default',
        description:
            'Confidential DEFAULT tick window for the Over/Under MIRROR (minor) histogram section. Users only ever see DEFAULT.',
    },
    {
        key: TRADING_LAB_HISTOGRAM_SETTING_KEYS.evenOddConfirmation,
        label: 'Even/Odd — Confirmation Histogram Default',
        description:
            'Confidential DEFAULT tick window for the Even/Odd CONFIRMATION histogram section. Users only ever see DEFAULT.',
    },
    {
        key: TRADING_LAB_HISTOGRAM_SETTING_KEYS.riseFallConfirmation,
        label: 'Rise/Fall — Confirmation Histogram Default',
        description:
            'Confidential DEFAULT tick window for the Rise/Fall CONFIRMATION histogram section. Users only ever see DEFAULT.',
    },
];

const TradingLabHistogramSection: React.FC = () => {
    const { localize } = useTranslations();
    const [settings, setSettings] = useState<Record<string, string>>({});
    const [statuses, setStatuses] = useState<Record<string, 'idle' | 'saving' | 'saved' | 'error'>>({});
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);

    const loadSettings = useCallback(async () => {
        setLoading(true);
        setLoadError(false);
        try {
            const storedSettings = await getAllAppSettings();
            const storedByKey = new Map(storedSettings.map(setting => [setting.key, setting.value]));
            const entries = TRADING_LAB_HISTOGRAM_FIELDS.map(field => [field.key, storedByKey.get(field.key) ?? '']);
            setSettings(Object.fromEntries(entries));
        } catch (error) {
            console.error('Error loading Trading Lab settings:', error);
            setLoadError(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadSettings();
    }, [loadSettings]);

    const setFieldStatus = (key: string, status: 'idle' | 'saving' | 'saved' | 'error') => {
        setStatuses(current => ({ ...current, [key]: status }));
    };

    const saveSetting = async (field: TTradingLabHistogramField, rawValue?: string) => {
        const trimmed = String(rawValue ?? settings[field.key] ?? '').trim();
        const parsed = Number(trimmed);
        if (trimmed === '' || !Number.isInteger(parsed) || parsed < HISTOGRAM_WINDOW_MIN || parsed > HISTOGRAM_WINDOW_MAX) {
            setFieldStatus(field.key, 'error');
            return;
        }

        setSettings(current => ({ ...current, [field.key]: String(parsed) }));
        setFieldStatus(field.key, 'saving');
        try {
            // Saving through the admin-gated RPC also broadcasts the
            // app-settings change event, so open Trading Labs pick up the
            // new default immediately.
            const success = await upsertAppSetting(field.key, String(parsed), field.description);
            if (success) {
                clearAppSettingsCache();
                setFieldStatus(field.key, 'saved');
                setTimeout(() => setFieldStatus(field.key, 'idle'), 2000);
            } else {
                setFieldStatus(field.key, 'error');
            }
        } catch {
            setFieldStatus(field.key, 'error');
        }
    };

    if (loading) {
        return <div className='settings-loading'>{localize('Loading Trading Lab settings...')}</div>;
    }

    if (loadError) {
        return (
            <div className='settings-loading'>
                <Text as='p' size='xs'>
                    {localize('Trading Lab settings could not be loaded securely. Please retry before making changes.')}
                </Text>
                <Button onClick={loadSettings} text={localize('Retry')} primary small />
            </div>
        );
    }

    return (
        <SettingsCard
            title={localize('Trading Lab — Histogram Configuration')}
            description={localize(
                'Confidential default tick windows for the Trading Lab histogram sections (Over/Under Major + Minor, Even/Odd Confirmation, Rise/Fall Confirmation). Ordinary users only ever see DEFAULT — these numbers are never displayed to them. The Even/Odd and Rise/Fall Primary 1,000-tick windows stay user-editable through Ticks to Analyse and are intentionally not configured here.'
            )}
        >
            <div className='platform-settings'>
                {TRADING_LAB_HISTOGRAM_FIELDS.map(field => {
                    const value = settings[field.key] ?? '';
                    const status = statuses[field.key] || 'idle';
                    return (
                        <div className='platform-setting-field' key={field.key}>
                            <label
                                className='platform-setting-field__label'
                                htmlFor={`trading-lab-setting-${field.key}`}
                            >
                                {localize(field.label)}
                            </label>
                            <Text as='p' size='xxs' className='platform-setting-field__description'>
                                {localize(field.description)}
                            </Text>
                            <div className='platform-setting-field__control'>
                                <input
                                    id={`trading-lab-setting-${field.key}`}
                                    type='number'
                                    className='settings-field__input'
                                    value={value}
                                    min={HISTOGRAM_WINDOW_MIN}
                                    max={HISTOGRAM_WINDOW_MAX}
                                    step={1}
                                    onChange={event => {
                                        setSettings(current => ({ ...current, [field.key]: event.target.value }));
                                        setFieldStatus(field.key, 'idle');
                                    }}
                                    onBlur={event => saveSetting(field, event.target.value)}
                                />
                                <SaveStatus status={status} message={localize('Enter a whole number from 1 to 20,000')} />
                            </div>
                        </div>
                    );
                })}
            </div>
        </SettingsCard>
    );
};

// Dedicated Trading Lab Histogram Configuration panel — positioned in the
// admin navigation directly after Bots Management, keeping the Settings
// page clean. Owns ONLY the four confidential histogram defaults.
const TradingLabConfigPage: React.FC = () => {
    const { localize } = useTranslations();

    return (
        <div className='settings-page'>
            <Text as='h2' size='m' weight='bold' className='settings-page__title'>
                {localize('Trading Lab Histogram Configuration')}
            </Text>
            <Text as='p' size='xs' className='settings-page__subtitle'>
                {localize(
                    'Dedicated control over the confidential default tick windows of the Trading Lab histogram sections. Changes apply to every user the next time they enter the Trading Lab.'
                )}
            </Text>

            <div className='settings-page__sections'>
                <TradingLabHistogramSection />
            </div>
        </div>
    );
};

export default TradingLabConfigPage;
