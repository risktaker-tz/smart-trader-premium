import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';

type TSetting = { key: string; value: string; description: string | null };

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
            const response = await premiumAdminAction('admin_set_setting', { key, value, reason: 'premium settings edit' });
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

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>{localize('Premium Settings')}</h2>
                    <p className='premium-page__hint'>
                        {localize('Manage Premium trading switches and risk limits.')}
                    </p>
                </div>
                <button className='premium-btn premium-btn--ghost' onClick={load} disabled={busy || loading}>
                    <RefreshCw size={14} /> {localize('Refresh')}
                </button>
            </div>
            {notice && <div className='premium-alert premium-alert--info'>{notice}</div>}
            {error && <div className='premium-alert premium-alert--error'>{error}</div>}
            {settings.map(setting => (
                <section className='premium-section' key={setting.key}>
                    <h3>{localize(PREMIUM_SETTING_LABELS[setting.key] || setting.key)}</h3>
                    <p className='premium-page__hint'>{setting.description || setting.key}</p>
                    <div className='premium-filters'>
                        {['premium_rise_fall_server_enabled', 'premium_autonomous_enabled'].includes(setting.key) ? (
                            <select
                                aria-label={localize(PREMIUM_SETTING_LABELS[setting.key])}
                                value={setting.key === 'premium_rise_fall_server_enabled'
                                    ? (setting.value === 'true' ? 'true' : 'false')
                                    : (setting.value === 'false' ? 'false' : 'true')}
                                disabled={busy || loading}
                                onChange={event => void saveSetting(setting.key, event.target.value)}
                            >
                                <option value='true'>{localize('On')}</option>
                                <option value='false'>{localize('Off')}</option>
                            </select>
                        ) : (
                            <>
                                <input
                                    aria-label={localize(PREMIUM_SETTING_LABELS[setting.key] || setting.key)}
                                    type={setting.key === 'premium_gold_min_autonomous_seconds' ? 'number' : undefined}
                                    min={setting.key === 'premium_gold_min_autonomous_seconds' ? 300 : undefined}
                                    max={setting.key === 'premium_gold_min_autonomous_seconds' ? 31536000 : undefined}
                                    step={setting.key === 'premium_gold_min_autonomous_seconds' ? 1 : undefined}
                                    value={drafts[setting.key] ?? ''}
                                    onChange={event => setDrafts(current => ({ ...current, [setting.key]: event.target.value }))}
                                />
                                <button
                                    className='premium-btn premium-btn--secondary'
                                    disabled={busy || loading}
                                    onClick={() => void saveSetting(setting.key, drafts[setting.key] ?? '')}
                                >
                                    {localize('Save')}
                                </button>
                            </>
                        )}
                    </div>
                </section>
            ))}
        </div>
    );
};

export default PremiumSettingsPage;
