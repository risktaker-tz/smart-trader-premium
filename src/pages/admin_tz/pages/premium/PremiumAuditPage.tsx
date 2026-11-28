import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';

type TAuditEvent = {
    id: number;
    actor: string;
    action: string;
    target_type: string | null;
    target_id: string | null;
    old_state: Record<string, unknown> | null;
    new_state: Record<string, unknown> | null;
    reason: string | null;
    created_at: string;
};

const PremiumAuditPage = () => {
    const { localize } = useTranslations();
    const [events, setEvents] = useState<TAuditEvent[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busy] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await premiumAdminAction<{ events: TAuditEvent[] }>('audit', { limit: 200 });
            if (!response.ok) throw new Error(response.error || 'Failed to load audit log');
            setEvents(response.data?.events || []);
        } catch (err) {
            setError((err as Error)?.message || 'Failed to load audit log');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>{localize('Audit & Security')}</h2>
                    <p className='premium-page__hint'>
                        {localize('Append-only administrative action journal. Secrets and payment evidence are redacted by design.')}
                    </p>
                </div>
                <button className='premium-btn premium-btn--ghost' onClick={load} disabled={busy}>
                    <RefreshCw size={14} /> {localize('Refresh')}
                </button>
            </div>
            {error && <div className='premium-alert premium-alert--error'>{error}</div>}
            <div className='premium-table-wrap'>
                <table className='premium-table'>
                    <thead>
                        <tr>
                            <th>{localize('Time')}</th>
                            <th>{localize('Actor')}</th>
                            <th>{localize('Action')}</th>
                            <th>{localize('Target')}</th>
                            <th>{localize('Change')}</th>
                            <th>{localize('Reason')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading && <tr><td colSpan={6}>{localize('Loading…')}</td></tr>}
                        {!loading && events.length === 0 && <tr><td colSpan={6}>{localize('No audit events yet.')}</td></tr>}
                        {!loading &&
                            events.map(event => (
                                <tr key={event.id}>
                                    <td>{new Date(event.created_at).toLocaleString()}</td>
                                    <td>{event.actor}</td>
                                    <td>{event.action}</td>
                                    <td>
                                        {event.target_type}
                                        {event.target_id ? ` · ${String(event.target_id).slice(0, 12)}…` : ''}
                                    </td>
                                    <td className='premium-page__hint'>
                                        {event.old_state ? `${JSON.stringify(event.old_state)} → ` : ''}
                                        {event.new_state ? JSON.stringify(event.new_state) : ''}
                                    </td>
                                    <td>{event.reason || '—'}</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default PremiumAuditPage;
