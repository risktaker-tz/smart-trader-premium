import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';

type TSetting = { key: string; value: string; description: string | null };

const PREMIUM_SETTING_LABELS: Record<string, string> = {
    premium_autonomous_enabled: 'Autonomous (offline) trading master switch',
    premium_global_new_buys_enabled: 'Global new purchases enabled (release gate)',
    premium_max_recovery_rounds: 'Server ceiling: max recovery rounds',
    premium_max_trades_per_session: 'Server ceiling: max trades per session',
    premium_min_autonomous_seconds: 'Minimum autonomous contract seconds (>=900 = 15 min)',
};

const PremiumSettingsPage = () => {
    const { localize } = useTranslations();
    const [settings, setSettings] = useState<TSetting[]>([]);
    const [, setLoading] = useState(true);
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

    const saveSetting = async (key: string) => {
        setBusy(true);
        setNotice('');
        setError('');
        try {
            const response = await premiumAdminAction('admin_set_setting', { key, value: drafts[key] ?? '', reason: 'premium settings edit' });
            if (!response.ok) throw new Error(response.error || 'Save failed');
            setNotice(`${key} saved.`);
            await load();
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
                        {localize('Risk ceilings and release gates for retained Premium features only. Excluded-tool settings do not exist in this build.')}
                    </p>
                </div>
                <button className='premium-btn premium-btn--ghost' onClick={load} disabled={busy}>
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
                        <input value={drafts[setting.key] ?? ''} onChange={e => setDrafts({ ...drafts, [setting.key]: e.target.value })} />
                        <button className='premium-btn premium-btn--secondary' disabled={busy} onClick={() => saveSetting(setting.key)}>
                            {localize('Save')}
                        </button>
                    </div>
                </section>
            ))}
        </div>
    );
};

export default PremiumSettingsPage;
