import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw, Square } from 'lucide-react';
import { localize } from '@deriv-com/translations';
import { premiumRequest } from '@/utils/premium/api';
import '../../components/premium/premium.scss';

type TOpenPosition = {
    id: string;
    loginid: string;
    broker_contract_id: string;
    symbol: string | null;
    contract_type: string | null;
    stake: number | null;
    payout: number | null;
    purchase_time: string | null;
    expiry_time: string | null;
    status: string;
    session_id: string | null;
};

type TBotSession = {
    id: string;
    loginid: string;
    is_virtual: boolean;
    mode: string;
    symbol: string;
    contract_type: string;
    status: string;
    trade_count: number;
    win_count: number;
    loss_count: number;
    cumulative_pl: number;
    recovery_level: number;
    max_recovery_rounds: number;
    take_profit: number | null;
    stop_loss: number | null;
    max_trades: number;
    session_end: string | null;
    scheduled_entry: string | null;
    stop_reason: string | null;
    last_error: string | null;
    next_check_at: string;
    duration_label: string | null;
};

type TConnection = {
    id: string;
    loginid: string;
    is_virtual: boolean;
    currency: string | null;
    status: string;
};

const money = (value: number | null | undefined, currency?: string | null) => {
    if (value == null) return '—';
    const formatted = Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return currency ? `${formatted} ${currency}` : formatted;
};

const signedClass = (value: number | null | undefined) =>
    value == null ? '' : value > 0 ? 'pl-positive' : value < 0 ? 'pl-negative' : '';

const statusChip = (status: string) => {
    if (['running', 'waiting_contract', 'scheduled'].includes(status)) return 'premium-chip--open';
    if (['stopped', 'completed'].includes(status)) return 'premium-chip--settled';
    if (status === 'suspended' || status === 'error') return 'premium-chip--pending';
    return 'premium-chip--stopped';
};

const SessionLauncher = ({ onStarted }: { onStarted: () => void }) => {
    const [connections, setConnections] = useState<TConnection[]>([]);
    const [connectionId, setConnectionId] = useState('');
    const [symbol, setSymbol] = useState('R_100');
    const [contractType, setContractType] = useState('DIGITOVER');
    const [barrier, setBarrier] = useState('5');
    const [durationMinutes, setDurationMinutes] = useState(15);
    const [baseStake, setBaseStake] = useState('1');
    const [recoveryEnabled, setRecoveryEnabled] = useState(true);
    const [recoveryMultiplier, setRecoveryMultiplier] = useState('2');
    const [maxRecoveryRounds, setMaxRecoveryRounds] = useState('4');
    const [maxTrades, setMaxTrades] = useState('10');
    const [takeProfit, setTakeProfit] = useState('');
    const [stopLoss, setStopLoss] = useState('');
    const [sessionWindowHours, setSessionWindowHours] = useState('12');
    const [scheduledAt, setScheduledAt] = useState('');
    const [apiToken, setApiToken] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        premiumRequest<{ connections: TConnection[] }>('/connections')
            .then(response => {
                if (response.ok) {
                    setConnections(response.data?.connections || []);
                    if (!connectionId && response.data?.connections?.length) {
                        setConnectionId(response.data.connections[0].id);
                    }
                }
            })
            .catch(() => {});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const connectToken = async () => {
        setBusy(true);
        setError('');
        setMessage('');
        try {
            const response = await premiumRequest<{ connection: TConnection }>('/connections', {
                method: 'POST',
                body: { api_token: apiToken.trim() },
            });
            if (!response.ok) throw new Error(response.error || 'Connection failed');
            setMessage(localize('Deriv account connected and encrypted at rest.'));
            setApiToken('');
            const list = await premiumRequest<{ connections: TConnection[] }>('/connections');
            setConnections(list.data?.connections || []);
            if (list.data?.connections?.length) setConnectionId(list.data.connections[0].id);
        } catch (err) {
            setError((err as Error)?.message || 'Connection failed');
        } finally {
            setBusy(false);
        }
    };

    const startSession = async () => {
        setBusy(true);
        setError('');
        setMessage('');
        try {
            const response = await premiumRequest<{ session: TBotSession; note: string }>('/sessions', {
                method: 'POST',
                body: {
                    deriv_connection_id: connectionId,
                    symbol,
                    contract_type: contractType,
                    mode: 'autonomous',
                    duration_seconds: Math.round(durationMinutes * 60),
                    duration_label: `${durationMinutes}m`,
                    base_stake: Number(baseStake),
                    strategy_config: {
                        recovery_enabled: recoveryEnabled,
                        recovery_multiplier: Number(recoveryMultiplier),
                        max_recovery_rounds: Number(maxRecoveryRounds),
                        max_stake: null,
                        trade_params: {
                            duration_unit: durationMinutes % 60 === 0 ? 'm' : 's',
                            barrier: barrier || null,
                        },
                    },
                    max_trades: Number(maxTrades),
                    take_profit: takeProfit ? Number(takeProfit) : null,
                    stop_loss: stopLoss ? Number(stopLoss) : null,
                    session_window_minutes: Math.round(Number(sessionWindowHours) * 60),
                    scheduled_entry: scheduledAt ? new Date(scheduledAt).toISOString() : null,
                },
            });
            if (!response.ok) throw new Error(response.error || 'Failed to start session');
            setMessage(response.data?.note || 'Session started.');
            onStarted();
        } catch (err) {
            setError((err as Error)?.message || 'Failed to start session');
        } finally {
            setBusy(false);
        }
    };

    return (
        <section className='premium-section'>
            <h3>{localize('Automated session (offline-capable)')}</h3>
            <p className='premium-section__hint'>
                {localize(
                    'For eligible contracts lasting 15 minutes or longer. The server monitor purchases and settles contracts on schedule — your browser can be closed. Shorter contracts stay in the supervised Trading Lab flow.'
                )}
            </p>
            <div className='premium-grid-2'>
                <label className='premium-field'>
                    <span>{localize('Deriv account')}</span>
                    {connections.length > 0 ? (
                        <select value={connectionId} onChange={e => setConnectionId(e.target.value)}>
                            {connections.map(c => (
                                <option key={c.id} value={c.id}>
                                    {c.loginid} {c.is_virtual ? '(Practice)' : '(Live)'} {c.currency || ''}
                                </option>
                            ))}
                        </select>
                    ) : (
                        <input
                            placeholder={localize('Paste a Deriv API token to connect')}
                            value={apiToken}
                            onChange={e => setApiToken(e.target.value)}
                        />
                    )}
                </label>
                <label className='premium-field'>
                    <span>{localize('Symbol')}</span>
                    <input value={symbol} onChange={e => setSymbol(e.target.value)} />
                </label>
                <label className='premium-field'>
                    <span>{localize('Contract type')}</span>
                    <select value={contractType} onChange={e => setContractType(e.target.value)}>
                        <option value='DIGITOVER'>Over (DIGITOVER)</option>
                        <option value='DIGITUNDER'>Under (DIGITUNDER)</option>
                        <option value='DIGITEVEN'>Even (DIGITEVEN)</option>
                        <option value='DIGITODD'>Odd (DIGITODD)</option>
                        <option value='CALL'>Rise (CALL)</option>
                        <option value='PUT'>Fall (PUT)</option>
                    </select>
                </label>
                <label className='premium-field'>
                    <span>{localize('Barrier / prediction')}</span>
                    <input value={barrier} onChange={e => setBarrier(e.target.value)} />
                </label>
                <label className='premium-field'>
                    <span>{localize('Contract duration (minutes, ≥15)')}</span>
                    <input
                        type='number'
                        min={15}
                        value={durationMinutes}
                        onChange={e => setDurationMinutes(Math.max(15, Number(e.target.value) || 15))}
                    />
                </label>
                <label className='premium-field'>
                    <span>{localize('Base stake')}</span>
                    <input type='number' min={0.35} step='0.35' value={baseStake} onChange={e => setBaseStake(e.target.value)} />
                </label>
                <label className='premium-field'>
                    <span>{localize('Take profit')}</span>
                    <input type='number' placeholder={localize('optional')} value={takeProfit} onChange={e => setTakeProfit(e.target.value)} />
                </label>
                <label className='premium-field'>
                    <span>{localize('Stop loss')}</span>
                    <input type='number' placeholder={localize('optional')} value={stopLoss} onChange={e => setStopLoss(e.target.value)} />
                </label>
                <label className='premium-field'>
                    <span>{localize('Max trades')}</span>
                    <input type='number' min={1} value={maxTrades} onChange={e => setMaxTrades(e.target.value)} />
                </label>
                <label className='premium-field'>
                    <span>{localize('Recovery')}</span>
                    <select value={recoveryEnabled ? 'on' : 'off'} onChange={e => setRecoveryEnabled(e.target.value === 'on')}>
                        <option value='on'>{localize('Martingale on loss')}</option>
                        <option value='off'>{localize('Fixed stake')}</option>
                    </select>
                </label>
                <label className='premium-field'>
                    <span>{localize('Recovery multiplier')}</span>
                    <input type='number' step='0.5' min={1} max={2.5} value={recoveryMultiplier} onChange={e => setRecoveryMultiplier(e.target.value)} disabled={!recoveryEnabled} />
                </label>
                <label className='premium-field'>
                    <span>{localize('Max recovery rounds')}</span>
                    <input type='number' min={0} max={8} value={maxRecoveryRounds} onChange={e => setMaxRecoveryRounds(e.target.value)} disabled={!recoveryEnabled} />
                </label>
                <label className='premium-field'>
                    <span>{localize('Session window (hours)')}</span>
                    <input type='number' min={0.25} max={168} value={sessionWindowHours} onChange={e => setSessionWindowHours(e.target.value)} />
                </label>
                <label className='premium-field'>
                    <span>{localize('Scheduled first entry (optional)')}</span>
                    <input type='datetime-local' value={scheduledAt} onChange={e => setScheduledAt(e.target.value)} />
                </label>
            </div>
            {message && <div className='premium-alert premium-alert--info'>{message}</div>}
            {error && <div className='premium-alert premium-alert--error'>{error}</div>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className='premium-btn premium-btn--primary' onClick={startSession} disabled={busy || !connectionId}>
                    <Activity size={14} /> {busy ? localize('Working…') : localize('Start automated session')}
                </button>
                {connections.length > 0 && (
                    <button className='premium-btn premium-btn--ghost' onClick={connectToken} disabled={busy || !apiToken}>
                        {localize('Add another account')}
                    </button>
                )}
            </div>
        </section>
    );
};

const ActiveTradesPage = () => {
    const [positions, setPositions] = useState<TOpenPosition[]>([]);
    const [sessions, setSessions] = useState<TBotSession[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [quote, setQuote] = useState<{ contract_row_id: string; sell_price: number | null } | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const [positionsResponse, sessionsResponse] = await Promise.all([
                premiumRequest<{ open_positions: TOpenPosition[] }>('/positions'),
                premiumRequest<{ sessions: TBotSession[] }>('/sessions'),
            ]);
            if (!positionsResponse.ok) throw new Error(positionsResponse.error || 'Failed to load positions');
            setPositions(positionsResponse.data?.open_positions || []);
            setSessions(sessionsResponse.data?.sessions || []);
        } catch (err) {
            setError((err as Error)?.message || 'Failed to load');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const quoteSale = async (rowId: string) => {
        setBusy(true);
        setNotice('');
        setError('');
        try {
            const response = await premiumRequest<{ quote: { sell_price: number | null } | null; reason?: string }>('/positions', {
                method: 'POST',
                body: { action: 'quote', contract_row_id: rowId },
            });
            if (!response.ok) throw new Error(response.error || 'Quote failed');
            if (response.data?.quote) {
                setQuote({ contract_row_id: rowId, sell_price: response.data.quote.sell_price });
            } else {
                setNotice(response.data?.reason || 'Early sale is not available for this contract.');
                setQuote(null);
            }
        } catch (err) {
            setError((err as Error)?.message || 'Quote failed');
        } finally {
            setBusy(false);
        }
    };

    const confirmSell = async (rowId: string) => {
        setBusy(true);
        setError('');
        try {
            const response = await premiumRequest<{ sold: boolean; sold_for: number | null }>('/positions', {
                method: 'POST',
                body: { action: 'sell', contract_row_id: rowId, confirm: true },
            });
            if (!response.ok) throw new Error(response.error || 'Sell failed');
            setNotice(localize('Sale confirmed by broker.'));
            setQuote(null);
            await load();
        } catch (err) {
            setError((err as Error)?.message || 'Sell failed');
        } finally {
            setBusy(false);
        }
    };

    const stopSession = async (sessionId: string) => {
        setBusy(true);
        setError('');
        try {
            const response = await premiumRequest('/sessions', { method: 'PUT', body: { session_id: sessionId } });
            if (!response.ok) throw new Error(response.error || 'Stop failed');
            await load();
        } catch (err) {
            setError((err as Error)?.message || 'Stop failed');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>{localize('Active Trades')}</h2>
                    <p className='premium-page__hint'>
                        {localize('Broker-confirmed open positions and automated sessions. Early sale requires a quote and explicit confirmation.')}
                    </p>
                </div>
                <button className='premium-btn premium-btn--ghost' onClick={load} disabled={busy}>
                    <RefreshCw size={14} /> {localize('Refresh')}
                </button>
            </div>
            {notice && <div className='premium-alert premium-alert--info'>{notice}</div>}
            {error && <div className='premium-alert premium-alert--error'>{error}</div>}

            <section className='premium-section'>
                <h3>{localize('Open positions')}</h3>
                <div className='premium-table-wrap'>
                    <table className='premium-table'>
                        <thead>
                            <tr>
                                <th>{localize('Account')}</th>
                                <th>{localize('Symbol')}</th>
                                <th>{localize('Contract')}</th>
                                <th>{localize('Stake')}</th>
                                <th>{localize('Potential payout')}</th>
                                <th>{localize('Purchased')}</th>
                                <th>{localize('Expires')}</th>
                                <th>{localize('Actions')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading && (
                                <tr>
                                    <td colSpan={8}>{localize('Loading…')}</td>
                                </tr>
                            )}
                            {!loading && positions.length === 0 && (
                                <tr>
                                    <td colSpan={8}>{localize('No open positions.')}</td>
                                </tr>
                            )}
                            {!loading &&
                                positions.map(position => (
                                    <tr key={position.id}>
                                        <td>{position.loginid}</td>
                                        <td>{position.symbol || '—'}</td>
                                        <td>{position.contract_type || '—'}</td>
                                        <td>{money(position.stake)}</td>
                                        <td>{money(position.payout)}</td>
                                        <td>{position.purchase_time ? new Date(position.purchase_time).toLocaleString() : '—'}</td>
                                        <td>{position.expiry_time ? new Date(position.expiry_time).toLocaleString() : '—'}</td>
                                        <td>
                                            {quote?.contract_row_id === position.id ? (
                                                <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                                                    <span>
                                                        {localize('Quote')}: <strong>{money(quote.sell_price)}</strong>
                                                    </span>
                                                    <button className='premium-btn premium-btn--primary' disabled={busy} onClick={() => confirmSell(position.id)}>
                                                        {localize('Confirm sale')}
                                                    </button>
                                                    <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => setQuote(null)}>
                                                        {localize('Cancel')}
                                                    </button>
                                                </span>
                                            ) : (
                                                <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => quoteSale(position.id)}>
                                                    {localize('Sell…')}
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
                <h3>{localize('Automated sessions')}</h3>
                <div className='premium-table-wrap'>
                    <table className='premium-table'>
                        <thead>
                            <tr>
                                <th>{localize('Status')}</th>
                                <th>{localize('Account')}</th>
                                <th>{localize('Mode')}</th>
                                <th>{localize('Market / contract')}</th>
                                <th>{localize('Trades')}</th>
                                <th>{localize('Recovery')}</th>
                                <th>{localize('Cumulative P/L')}</th>
                                <th>{localize('Limits')}</th>
                                <th>{localize('Next check')}</th>
                                <th>{localize('Actions')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading && (
                                <tr>
                                    <td colSpan={10}>{localize('Loading…')}</td>
                                </tr>
                            )}
                            {!loading && sessions.length === 0 && (
                                <tr>
                                    <td colSpan={10}>{localize('No sessions yet.')}</td>
                                </tr>
                            )}
                            {!loading &&
                                sessions.map(session => (
                                    <tr key={session.id}>
                                        <td>
                                            <span className={`premium-chip ${statusChip(session.status)}`}>{session.status}</span>
                                        </td>
                                        <td>
                                            {session.loginid}{' '}
                                            <span className={`premium-chip ${session.is_virtual ? 'premium-chip--demo' : 'premium-chip--live'}`}>
                                                {session.is_virtual ? 'PRACTICE' : 'LIVE'}
                                            </span>
                                        </td>
                                        <td>{session.mode}</td>
                                        <td>
                                            {session.symbol} · {session.contract_type} · {session.duration_label || ''}
                                        </td>
                                        <td>
                                            {session.trade_count}
                                            {session.max_trades ? ` / ${session.max_trades}` : ''} (
                                            <span className='pl-positive'>{session.win_count}</span>/
                                            <span className='pl-negative'>{session.loss_count}</span>)
                                        </td>
                                        <td>
                                            {session.recovery_level}/{session.max_recovery_rounds}
                                        </td>
                                        <td className={signedClass(Number(session.cumulative_pl))}>{money(session.cumulative_pl)}</td>
                                        <td>
                                            {session.take_profit ? `TP ${money(session.take_profit)} · ` : ''}
                                            {session.stop_loss ? `SL ${money(session.stop_loss)} · ` : ''}
                                            {localize('ends')} {session.session_end ? new Date(session.session_end).toLocaleTimeString() : '—'}
                                        </td>
                                        <td>{session.next_check_at ? new Date(session.next_check_at).toLocaleTimeString() : '—'}</td>
                                        <td>
                                            {['running', 'scheduled', 'waiting_contract'].includes(session.status) && (
                                                <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => stopSession(session.id)}>
                                                    <Square size={12} /> {localize('Stop')}
                                                </button>
                                            )}
                                            {session.stop_reason && <span className='premium-page__hint'>{session.stop_reason}</span>}
                                            {session.last_error && <span className='premium-page__hint'>{session.last_error}</span>}
                                        </td>
                                    </tr>
                                ))}
                        </tbody>
                    </table>
                </div>
            </section>

            <SessionLauncher onStarted={load} />
        </div>
    );
};

export default ActiveTradesPage;
