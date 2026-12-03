import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { premiumRequest } from '@/utils/premium/api';
import type { TSignal } from './types';
import { SIGNAL_MONEY_MANAGEMENT, signalDirectionLabel, signalMoneyManagementLabel } from '@/utils/premium/signal-display';

type TConnection = { id: string; loginid: string; is_virtual: boolean; status: string; currency: string | null };
type TTakeResult = { session_id: string; first_entry_utc?: string; already_taken?: boolean; scheduler_armed: boolean };


const TakeSignalDialog = ({ signal, onClose }: { signal: TSignal; onClose: () => void }) => {
    const panel = useRef<HTMLElement | null>(null);
    const [connections, setConnections] = useState<TConnection[]>([]);
    const [connectionId, setConnectionId] = useState('');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [result, setResult] = useState<TTakeResult | null>(null);
    const [stake, setStake] = useState('');
    const [maxStake, setMaxStake] = useState('');
    const [method, setMethod] = useState('none');
    const [parameter, setParameter] = useState('');
    const [maxTrades, setMaxTrades] = useState(String(signal.risk_guidance.suggested_max_attempts ?? 1));
    const [recovery, setRecovery] = useState(String(signal.risk_guidance.max_recovery_attempts ?? 0));
    const system = SIGNAL_MONEY_MANAGEMENT.find(item => item.value === method);
    const account = connections.find(item => item.id === connectionId);
    const suggestion = signalMoneyManagementLabel(signal.risk_guidance.progression_type);

    useEffect(() => {
        panel.current?.scrollIntoView?.({ block: 'nearest' });
    }, []);

    useEffect(() => {
        let active = true;
        void premiumRequest<{ connections: TConnection[] }>('/connections').then(response => {
            if (!active) return;
            if (response.ok) setConnections((response.data?.connections ?? []).filter(item => item.status === 'active'));
            else setError(response.error || 'Could not load saved Deriv accounts.');
            setLoading(false);
        });
        return () => { active = false; };
    }, []);

    const confirm = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!account || busy || result) return;
        setBusy(true);
        setError('');
        const response = await premiumRequest<TTakeResult>('/signals', {
            method: 'POST',
            body: {
                action: 'take',
                signal_id: signal.id,
                version: signal.version,
                deriv_connection_id: connectionId,
                stake: Number(stake),
                max_stake: Number(maxStake),
                max_trades: Number(maxTrades),
                recovery_rounds: method === 'martingale' ? Number(recovery) : 0,
                expires_at: signal.schedule.expires_at,
                money_management: { system: method, parameter: system?.parameter ? Number(parameter) : 0 },
            },
        });
        if (response.ok && response.data) setResult(response.data);
        else setError(response.error || 'Could not schedule the signal.');
        setBusy(false);
    };

    return (
        <section ref={panel} className='signals-inline-panel' aria-label='Take Signal'>
            <div className='signals-inline-panel__content'>
                <div className='signals-inline-panel__head'>
                    <h3>Take Signal</h3>
                    <button className='signals-btn signals-btn--ghost' type='button' disabled={busy} onClick={onClose}>Close</button>
                </div>
                <p>{signal.title} · {signal.symbol_label || signal.symbol} · {signal.duration.value}{signal.duration.unit}</p>
                <p>{signalDirectionLabel(signal.contract_category, signal.direction)}</p>
                {signal.barrier && (
                    <p>{signal.barrier2 ? 'Upper / lower barriers' : 'Barrier'} {signal.barrier}
                        {signal.barrier2 && ` / ${signal.barrier2}`}
                    </p>
                )}
                {error && <p className='signals-alert signals-alert--error' role='alert'>{error}</p>}
                {result ? (
                    <p role='status'>
                        {result.already_taken ? 'This signal was already taken.' : 'Signal scheduled.'}
                        {result.first_entry_utc && ` First entry: ${new Date(result.first_entry_utc).toLocaleString()}.`}
                        {!result.scheduler_armed && ' The scheduler handoff is pending.'}
                    </p>
                ) : (
                    <form className='premium-section' onSubmit={confirm}>
                        <div className='premium-grid-2'>
                            <label className='premium-field'>
                                <span>Deriv account</span>
                                <select required value={connectionId} disabled={loading || busy} onChange={event => setConnectionId(event.target.value)}>
                                    <option value=''>{loading ? 'Loading accounts…' : 'Select an account'}</option>
                                    {connections.map(item => (
                                        <option key={item.id} value={item.id}>
                                            {item.loginid} · {item.is_virtual ? 'Demo' : 'Real'}{item.currency && ` · ${item.currency}`}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label className='premium-field'>
                                <span>Stake</span>
                                <input required type='number' min='0.01' step='0.01' value={stake} disabled={busy} onChange={event => setStake(event.target.value)} />
                            </label>
                            <label className='premium-field'>
                                <span>Maximum stake</span>
                                <input required type='number' min={Number(stake) || 0.01} step='0.01' value={maxStake} disabled={busy} onChange={event => setMaxStake(event.target.value)} />
                            </label>
                            <label className='premium-field'>
                                <span>Money management</span>
                                <select value={method} disabled={busy} onChange={event => { setMethod(event.target.value); setParameter(''); }}>
                                    {SIGNAL_MONEY_MANAGEMENT.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                                </select>
                                {suggestion && signal.risk_guidance.progression_type !== 'none' && (
                                    <small className='signals-page__hint'>Suggested by the publisher: {suggestion}</small>
                                )}
                            </label>
                            {system?.parameter && (
                                <label className='premium-field'>
                                    <span>{system.parameter}</span>
                                    <input required type='number' min='0.01' step='0.01' value={parameter} disabled={busy} onChange={event => setParameter(event.target.value)} />
                                </label>
                            )}
                            <label className='premium-field'>
                                <span>Maximum purchases</span>
                                <input required type='number' min={1} step={1} value={maxTrades} disabled={busy} onChange={event => setMaxTrades(event.target.value)} />
                            </label>
                            {method === 'martingale' && (
                                <label className='premium-field'>
                                    <span>Maximum recovery rounds</span>
                                    <input required type='number' min={0} step={1} value={recovery} disabled={busy} onChange={event => setRecovery(event.target.value)} />
                                </label>
                            )}
                        </div>
                        <p className='signals-page__hint'>New entries stop at the signal expiry, {new Date(signal.schedule.expires_at).toLocaleString()}.</p>
                        {!loading && connections.length === 0 && <p>Connect a Deriv account in Premium before taking a signal.</p>}
                        <p className='signals-page__hint'>Choose your stake and money management settings. Confirming authorizes the scheduled purchases on the selected account.</p>
                        <button className='signals-btn signals-btn--primary' type='submit' disabled={!account || busy}>
                            {busy ? 'Scheduling…' : 'Confirm Take Signal'}
                        </button>
                    </form>
                )}
            </div>
        </section>
    );
};

export default TakeSignalDialog;
