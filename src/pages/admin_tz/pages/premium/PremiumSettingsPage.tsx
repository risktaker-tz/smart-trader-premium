import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';

type TSetting = { key: string; value: string; description: string | null };

const GLOBAL_PURCHASES_SETTING = 'premium_global_new_buys_enabled';
const SETTING_GROUPS = [
    {
        id: 'execution',
        label: 'Trading switches',
        keys: [GLOBAL_PURCHASES_SETTING, 'premium_autonomous_enabled', 'premium_rise_fall_server_enabled'],
    },
    {
        id: 'risk',
        label: 'Duration and risk limits',
        keys: [
            'premium_min_autonomous_seconds',
            'premium_gold_min_autonomous_seconds',
            'premium_max_recovery_rounds',
            'premium_max_trades_per_session',
        ],
    },
] as const;

const BOOLEAN_SETTINGS = new Set<string>(SETTING_GROUPS[0].keys);
const GROUPED_SETTINGS = new Set<string>(SETTING_GROUPS.flatMap(group => [...group.keys]));
const getBooleanValue = ({ key, value }: TSetting) => {
    if (key === GLOBAL_PURCHASES_SETTING) return value === 'true' || value === 'false' ? value : '';
    if (key === 'premium_rise_fall_server_enabled') return value === 'true' ? 'true' : 'false';
    return value === 'false' ? 'false' : 'true';
};

const PREMIUM_SETTING_LABELS: Record<string, string> = {
    premium_rise_fall_server_enabled: 'Rise/Fall server-side trading (all users)',
    premium_autonomous_enabled: 'Autonomous (offline) trading master switch',
    premium_global_new_buys_enabled: 'Global new purchases enabled (release gate)',
    premium_max_recovery_rounds: 'Server ceiling: max recovery rounds',
    premium_max_trades_per_session: 'Server ceiling: max trades per session',
    premium_gold_min_autonomous_seconds: 'Rise/Fall Gold minimum autonomous seconds (default: 300 seconds / 5 min)',
    premium_min_autonomous_seconds: 'Minimum autonomous contract seconds (default: 900 seconds / 15 min)',
};

const PremiumSettingsPage = () => {
    const { localize } = useTranslations();
    const [settings, setSettings] = useState<TSetting[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [drafts, setDrafts] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await premiumAdminAction<{ settings: TSetting[] }>('get_settings');
            if (!response.ok) throw new Error(response.error || 'Failed to load settings');
            setSettings(response.data?.settings || []);
            setDrafts(Object.fromEntries((response.data?.settings || []).map(s => [s.key, s.value])));
        } catch (err) {
            setError((err as Error)?.message || 'Failed to load settings');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const saveSetting = async (key: string, value: string) => {
        setBusy(true);
        setNotice('');
        setError('');
        try {
            const response = await premiumAdminAction('admin_set_setting', {
                key,
                value,
                reason: 'premium settings edit',
            });
            if (!response.ok) throw new Error(response.error || 'Save failed');
            setSettings(current => current.map(setting => (setting.key === key ? { ...setting, value } : setting)));
            setDrafts(current => ({ ...current, [key]: value }));
            setNotice(localize('Setting saved.'));
        } catch (err) {
            setError((err as Error)?.message || 'Save failed');
        } finally {
            setBusy(false);
        }
    };

    const settingsByKey = new Map(settings.map(setting => [setting.key, setting]));
    const groupedSettings = [
        ...SETTING_GROUPS.map(group => ({
            id: group.id,
            label: group.label,
            rows: group.keys.flatMap(key => {
                const setting = settingsByKey.get(key);
                return setting ? [setting] : [];
            }),
        })),
        {
            id: 'other',
            label: 'Other Premium settings',
            rows: settings.filter(setting => !GROUPED_SETTINGS.has(setting.key)),
        },
    ];

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>{localize('Premium Settings')}</h2>
                    <p className='premium-page__hint'>{localize('Manage Premium trading switches and risk limits.')}</p>
                </div>
                <button className='premium-btn premium-btn--ghost' onClick={load} disabled={busy || loading}>
                    <RefreshCw size={14} /> {localize('Refresh')}
                </button>
            </div>
            {notice && (
                <div className='premium-alert premium-alert--info' role='status'>
                    {notice}
                </div>
            )}
            {error && (
                <div className='premium-alert premium-alert--error' role='alert'>
                    {error}
                </div>
            )}
            {groupedSettings
                .filter(group => group.rows.length > 0)
                .map(group => (
                    <section
                        className='admin-layout__settings-group'
                        key={group.id}
                        aria-labelledby={`premium-settings-${group.id}`}
                    >
                        <h3 id={`premium-settings-${group.id}`}>{localize(group.label)}</h3>
                        <div className='admin-layout__settings-grid'>
                            {group.rows.map(setting => {
                                const label = localize(PREMIUM_SETTING_LABELS[setting.key] || setting.key);
                                const isGlobalPurchases = setting.key === GLOBAL_PURCHASES_SETTING;
                                return (
                                    <section className='premium-section' key={setting.key}>
                                        <h4>{label}</h4>
                                        <p className='premium-page__hint'>{setting.description || setting.key}</p>
                                        <div className='premium-filters'>
                                            {BOOLEAN_SETTINGS.has(setting.key) ? (
                                                <select
                                                    aria-label={label}
                                                    value={getBooleanValue(setting)}
                                                    disabled={busy || loading}
                                                    onChange={event =>
                                                        void saveSetting(setting.key, event.target.value)
                                                    }
                                                >
                                                    {isGlobalPurchases && getBooleanValue(setting) === '' && (
                                                        <option value='' disabled>
                                                            {localize('Invalid setting (new purchases disabled)')}
                                                        </option>
                                                    )}
                                                    <option value='true'>
                                                        {localize(isGlobalPurchases ? 'Enabled' : 'On')}
                                                    </option>
                                                    <option value='false'>
                                                        {localize(isGlobalPurchases ? 'Disabled' : 'Off')}
                                                    </option>
                                                </select>
                                            ) : (
                                                <>
                                                    <input
                                                        aria-label={label}
                                                        type={
                                                            setting.key === 'premium_gold_min_autonomous_seconds'
                                                                ? 'number'
                                                                : undefined
                                                        }
                                                        min={
                                                            setting.key === 'premium_gold_min_autonomous_seconds'
                                                                ? 300
                                                                : undefined
                                                        }
                                                        max={
                                                            setting.key === 'premium_gold_min_autonomous_seconds'
                                                                ? 31536000
                                                                : undefined
                                                        }
                                                        step={
                                                            setting.key === 'premium_gold_min_autonomous_seconds'
                                                                ? 1
                                                                : undefined
                                                        }
                                                        value={drafts[setting.key] ?? ''}
                                                        onChange={event =>
                                                            setDrafts(current => ({
                                                                ...current,
                                                                [setting.key]: event.target.value,
                                                            }))
                                                        }
                                                    />
                                                    <button
                                                        className='premium-btn premium-btn--secondary'
                                                        disabled={busy || loading}
                                                        onClick={() =>
                                                            void saveSetting(setting.key, drafts[setting.key] ?? '')
                                                        }
                                                    >
                                                        {localize('Save')}
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    </section>
                                );
                            })}
                        </div>
                    </section>
                ))}
        </div>
    );
};

export default PremiumSettingsPage;
