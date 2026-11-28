import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Square } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';

type TAdminSession = {
    id: string;
    status: string;
    mode: string;
    loginid: string;
    is_virtual: boolean;
    symbol: string;
    contract_type: string;
    duration_label: string | null;
    trade_count: number;
    win_count: number;
    loss_count: number;
    cumulative_pl: number;
    recovery_level: number;
    stop_reason: string | null;
    last_error: string | null;
    next_check_at: string;
    profiles: { email: string } | null;
};

type TAdminContract = {
    id: string;
    broker_contract_id: string;
    loginid: string;
    symbol: string | null;
    contract_type: string | null;
    stake: number | null;
    payout: number | null;
    status: string;
    purchase_time: string | null;
    expiry_time: string | null;
    profiles: { email: string } | null;
};

const statusChip = (status: string) => {
    if (['running', 'waiting_contract', 'scheduled'].includes(status)) return 'premium-chip--open';
    if (['stopped', 'completed'].includes(status)) return 'premium-chip--settled';
    if (status === 'suspended') return 'premium-chip--pending';
    return 'premium-chip--stopped';
};

const PremiumTradingDeskPage = () => {
    const { localize } = useTranslations();
    const [sessions, setSessions] = useState<TAdminSession[]>([]);
    const [contracts, setContracts] = useState<TAdminContract[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const [sessionsResponse, contractsResponse] = await Promise.all([
                premiumAdminAction<{ sessions: TAdminSession[] }>('sessions'),
                premiumAdminAction<{ contracts: TAdminContract[] }>('contracts'),
            ]);
            if (!sessionsResponse.ok) throw new Error(sessionsResponse.error || 'Failed to load sessions');
            setSessions(sessionsResponse.data?.sessions || []);
            if (contractsResponse.ok) setContracts(contractsResponse.data?.contracts || []);
        } catch (err) {
            setError((err as Error)?.message || 'Failed to load');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const stopSession = async (sessionId: string) => {
        setBusy(true);
        try {
            await premiumAdminAction('admin_stop_session', { session_id: sessionId, reason: 'admin_stop' });
            await load();
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>{localize('Bot Sessions & Open Contracts')}</h2>
                    <p className='premium-page__hint'>
                        {localize(
                            'Read-only oversight of trading desks. Admin stop is authoritative for NEW purchases; open contracts are always reconciled, never silently sold.'
                        )}
                    </p>
                </div>
                <button className='premium-btn premium-btn--ghost' onClick={load} disabled={busy}>
                    <RefreshCw size={14} /> {localize('Refresh')}
                </button>
            </div>
            {error && <div className='premium-alert premium-alert--error'>{error}</div>}

            <section className='premium-section'>
                <h3>{localize('Sessions')}</h3>
                <div className='premium-table-wrap'>
                    <table className='premium-table'>
                        <thead>
                            <tr>
                                <th>{localize('Client')}</th>
                                <th>{localize('Status')}</th>
                                <th>{localize('Mode')}</th>
                                <th>{localize('Account')}</th>
                                <th>{localize('Market / contract')}</th>
                                <th>{localize('Trades')}</th>
                                <th>{localize('P/L')}</th>
                                <th>{localize('Recovery')}</th>
                                <th>{localize('Note')}</th>
                                <th></th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading && <tr><td colSpan={10}>{localize('Loading…')}</td></tr>}
                            {!loading && sessions.length === 0 && <tr><td colSpan={10}>{localize('No sessions.')}</td></tr>}
                            {!loading &&
                                sessions.map(session => (
                                    <tr key={session.id}>
                                        <td>{session.profiles?.email || '—'}</td>
                                        <td>
                                            <span className={`premium-chip ${statusChip(session.status)}`}>{session.status}</span>
                                        </td>
                                        <td>{session.mode}</td>
                                        <td>
                                            {session.loginid}{' '}
                                            <span className={`premium-chip ${session.is_virtual ? 'premium-chip--demo' : 'premium-chip--live'}`}>
                                                {session.is_virtual ? 'PRACTICE' : 'LIVE'}
                                            </span>
                                        </td>
                                        <td>
                                            {session.symbol} · {session.contract_type} · {session.duration_label || ''}
                                        </td>
                                        <td>
                                            {session.trade_count} (<span className='pl-positive'>{session.win_count}</span>/
                                            <span className='pl-negative'>{session.loss_count}</span>)
                                        </td>
                                        <td className={Number(session.cumulative_pl) > 0 ? 'pl-positive' : Number(session.cumulative_pl) < 0 ? 'pl-negative' : ''}>
                                            {Number(session.cumulative_pl).toFixed(2)}
                                        </td>
                                        <td>{session.recovery_level}</td>
                                        <td className='premium-page__hint'>{session.stop_reason || session.last_error || ''}</td>
                                        <td>
                                            {['running', 'scheduled', 'waiting_contract'].includes(session.status) && (
                                                <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => stopSession(session.id)}>
                                                    <Square size={12} /> {localize('Stop')}
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                        </tbody>
                    </table>
                </div>
            </section>

            <section className='premium-section'>
                <h3>{localize('Open & recent contracts')}</h3>
                <div className='premium-table-wrap'>
                    <table className='premium-table'>
                        <thead>
                            <tr>
                                <th>{localize('Client')}</th>
                                <th>{localize('Account')}</th>
                                <th>{localize('Broker contract')}</th>
                                <th>{localize('Market')}</th>
                                <th>{localize('Stake')}</th>
                                <th>{localize('Payout')}</th>
                                <th>{localize('Status')}</th>
                                <th>{localize('Expires')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading && <tr><td colSpan={8}>{localize('Loading…')}</td></tr>}
                            {!loading && contracts.length === 0 && <tr><td colSpan={8}>{localize('No contracts.')}</td></tr>}
                            {!loading &&
                                contracts.map(contract => (
                                    <tr key={contract.id}>
                                        <td>{contract.profiles?.email || '—'}</td>
                                        <td>{contract.loginid}</td>
                                        <td>{contract.broker_contract_id}</td>
                                        <td>
                                            {contract.symbol} · {contract.contract_type}
                                        </td>
                                        <td>{contract.stake ?? '—'}</td>
                                        <td>{contract.payout ?? '—'}</td>
                                        <td>
                                            <span
                                                className={`premium-chip ${
                                                    contract.status === 'open'
                                                        ? 'premium-chip--open'
                                                        : contract.status === 'settled'
                                                          ? 'premium-chip--settled'
                                                          : 'premium-chip--sold'
                                                }`}
                                            >
                                                {contract.status}
                                            </span>
                                        </td>
                                        <td>{contract.expiry_time ? new Date(contract.expiry_time).toLocaleString() : '—'}</td>
                                    </tr>
                                ))}
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
    );
};

export default PremiumTradingDeskPage;
