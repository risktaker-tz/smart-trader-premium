import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';

type TOverview = {
    generated_at: string;
    clients: { total: number; by_status: Record<string, number> };
    active_subscriptions: number;
    pending_claims: number;
    active_codes: number;
    trading_enabled_clients: number;
    active_sessions: number;
    open_contracts: number;
    expiring_in_7_days: number;
    incidents: Array<{ id: string; type: string; severity: string; status: string; message: string; created_at: string }>;
    switches: { globalNewBuysEnabled: boolean; autonomousEnabled: boolean };
};

type TIncident = { id: string; type: string; severity: string; status: string; message: string; created_at: string };

const PremiumOverviewPage = () => {
    const { localize } = useTranslations();
    const [overview, setOverview] = useState<TOverview | null>(null);
    const [incidents, setIncidents] = useState<TIncident[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const [overviewResponse, incidentsResponse] = await Promise.all([
                premiumAdminAction<TOverview>('overview'),
                premiumAdminAction<{ incidents: TIncident[] }>('incidents'),
            ]);
            if (!overviewResponse.ok) throw new Error(overviewResponse.error || 'Failed to load overview');
            setOverview(overviewResponse.data);
            if (incidentsResponse.ok) setIncidents(incidentsResponse.data?.incidents || []);
        } catch (err) {
            setError((err as Error)?.message || 'Failed to load overview');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const toggleGlobalSwitch = async (key: string, value: string) => {
        setBusy(true);
        try {
            await premiumAdminAction('admin_set_setting', { key, value, reason: 'command center switch' });
            await load();
        } finally {
            setBusy(false);
        }
    };

    const resolveIncident = async (incidentId: string) => {
        setBusy(true);
        try {
            await premiumAdminAction('set_incident_status', { incident_id: incidentId, status: 'resolved' });
            await load();
        } finally {
            setBusy(false);
        }
    };

    if (loading && !overview) return <div className='premium-page'>{localize('Loading overview…')}</div>;

    const kpis = overview
        ? [
              ['Clients', overview.clients.total],
              ['Active subscriptions', overview.active_subscriptions],
              ['Pending payment reviews', overview.pending_claims],
              ['Expiring ≤7 days', overview.expiring_in_7_days],
              ['Trading enabled', overview.trading_enabled_clients],
              ['Active sessions', overview.active_sessions],
              ['Open contracts', overview.open_contracts],
              ['Active codes', overview.active_codes],
          ]
        : [];

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>{localize('Command Center')}</h2>
                    <p className='premium-page__hint'>
                        {overview
                            ? `${localize('Data as of')} ${new Date(overview.generated_at).toLocaleString()} (UTC derived)`
                            : ''}
                    </p>
                </div>
                <button className='premium-btn premium-btn--ghost' onClick={load} disabled={busy}>
                    <RefreshCw size={14} /> {localize('Refresh')}
                </button>
            </div>
            {error && <div className='premium-alert premium-alert--error'>{error}</div>}
            <div className='premium-kpis'>
                {kpis.map(([label, value]) => (
                    <div className='premium-kpi' key={String(label)}>
                        <div className='premium-kpi__label'>{localize(String(label))}</div>
                        <div className='premium-kpi__value'>{String(value ?? 0)}</div>
                    </div>
                ))}
            </div>
            <section className='premium-section'>
                <h3>{localize('Safety switches')}</h3>
                {overview && (
                    <div className='premium-filters'>
                        <button
                            className={`premium-btn ${overview.switches.globalNewBuysEnabled ? 'premium-btn--secondary' : 'premium-btn--primary'}`}
                            disabled={busy}
                            onClick={() => toggleGlobalSwitch('premium_global_new_buys_enabled', overview.switches.globalNewBuysEnabled ? 'false' : 'true')}
                        >
                            {overview.switches.globalNewBuysEnabled
                                ? localize('Global NEW purchases: ENABLED — click to freeze')
                                : localize('Global NEW purchases: FROZEN — click to enable')}
                        </button>
                        <button
                            className={`premium-btn ${overview.switches.autonomousEnabled ? 'premium-btn--secondary' : 'premium-btn--primary'}`}
                            disabled={busy}
                            onClick={() => toggleGlobalSwitch('premium_autonomous_enabled', overview.switches.autonomousEnabled ? 'false' : 'true')}
                        >
                            {overview.switches.autonomousEnabled
                                ? localize('Autonomous trading: ENABLED — click to disable')
                                : localize('Autonomous trading: DISABLED — click to enable')}
                        </button>
                    </div>
                )}
            </section>
            <section className='premium-section'>
                <h3>{localize('Open incidents')}</h3>
                {incidents.length === 0 && <p className='premium-page__hint'>{localize('No open incidents.')}</p>}
                {incidents.map(incident => (
                    <div key={incident.id} className='premium-alert premium-alert--error' style={{ alignItems: 'flex-start' }}>
                        <AlertTriangle size={16} />
                        <div style={{ flex: 1 }}>
                            <strong>
                                [{incident.severity}] {incident.type}
                            </strong>
                            <div>{incident.message}</div>
                            <small>{new Date(incident.created_at).toLocaleString()}</small>
                        </div>
                        <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => resolveIncident(incident.id)}>
                            {localize('Resolve')}
                        </button>
                    </div>
                ))}
            </section>
        </div>
    );
};

export default PremiumOverviewPage;
