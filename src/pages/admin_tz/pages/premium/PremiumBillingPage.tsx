import { useCallback, useEffect, useState } from 'react';
import { KeyRound, RefreshCw, ShieldBan } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';

type TCode = {
    id: string;
    code_hint: string;
    purpose: string;
    intended_email: string | null;
    issued_by: string;
    issued_at: string;
    expires_at: string;
    attempts: number;
    max_attempts: number;
    status: string;
    redeemed_at: string | null;
};

const PremiumBillingPage = () => {
    const { localize } = useTranslations();
    const [codes, setCodes] = useState<TCode[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [issuedCode, setIssuedCode] = useState('');
    const [intendedEmail, setIntendedEmail] = useState('');
    const [expiresHours, setExpiresHours] = useState('48');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await premiumAdminAction<{ codes: TCode[] }>('list_codes');
            if (!response.ok) throw new Error(response.error || 'Failed to load codes');
            setCodes(response.data?.codes || []);
        } catch (err) {
            setError((err as Error)?.message || 'Failed to load codes');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const issueCode = async () => {
        setBusy(true);
        setNotice('');
        setError('');
        try {
            const response = await premiumAdminAction<{ code: string }>('issue_code', {
                intended_email: intendedEmail || null,
                expires_hours: Number(expiresHours) || 48,
            });
            if (!response.ok) throw new Error(response.error || 'Issue failed');
            // Displayed exactly once — never stored or re-displayed by the UI.
            setIssuedCode(response.data?.code || '');
            await load();
        } catch (err) {
            setError((err as Error)?.message || 'Issue failed');
        } finally {
            setBusy(false);
        }
    };

    const revokeCode = async (codeId: string) => {
        setBusy(true);
        try {
            await premiumAdminAction('revoke_code', { code_id: codeId, reason: 'Revoked by admin' });
            await load();
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>{localize('Access Codes')}</h2>
                    <p className='premium-page__hint'>
                        {localize(
                            'One-time codes are CSPRNG-generated, SHA-256 hashed at rest, bound to an optional email, expiring and single-use. The plaintext is shown exactly once at issuance.'
                        )}
                    </p>
                </div>
                <button className='premium-btn premium-btn--ghost' onClick={load} disabled={busy}>
                    <RefreshCw size={14} /> {localize('Refresh')}
                </button>
            </div>
            {notice && <div className='premium-alert premium-alert--info'>{notice}</div>}
            {error && <div className='premium-alert premium-alert--error'>{error}</div>}

            <section className='premium-section'>
                <h3>{localize('Issue a one-time code')}</h3>
                <div className='premium-grid-2'>
                    <label className='premium-field'>
                        <span>{localize('Bind to email (optional)')}</span>
                        <input value={intendedEmail} onChange={e => setIntendedEmail(e.target.value)} placeholder='client@example.com' />
                    </label>
                    <label className='premium-field'>
                        <span>{localize('Expires in (hours)')}</span>
                        <input type='number' min={1} max={720} value={expiresHours} onChange={e => setExpiresHours(e.target.value)} />
                    </label>
                </div>
                <button className='premium-btn premium-btn--primary' onClick={issueCode} disabled={busy}>
                    <KeyRound size={14} /> {localize('Issue code')}
                </button>
                {issuedCode && (
                    <div className='premium-alert premium-alert--info'>
                        <div>
                            <strong>{localize('New code (shown once — deliver through a secure channel)')}:</strong>
                            <div style={{ fontSize: '1.2rem', letterSpacing: 1, marginTop: 4 }}>{issuedCode}</div>
                        </div>
                    </div>
                )}
            </section>

            <section className='premium-section'>
                <h3>{localize('Issued codes')}</h3>
                <div className='premium-table-wrap'>
                    <table className='premium-table'>
                        <thead>
                            <tr>
                                <th>{localize('Hint')}</th>
                                <th>{localize('Bound email')}</th>
                                <th>{localize('Status')}</th>
                                <th>{localize('Attempts')}</th>
                                <th>{localize('Issued')}</th>
                                <th>{localize('Expires')}</th>
                                <th></th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading && (
                                <tr><td colSpan={7}>{localize('Loading…')}</td></tr>
                            )}
                            {!loading && codes.length === 0 && (
                                <tr><td colSpan={7}>{localize('No codes issued yet.')}</td></tr>
                            )}
                            {!loading &&
                                codes.map(code => (
                                    <tr key={code.id}>
                                        <td>•••• {code.code_hint}</td>
                                        <td>{code.intended_email || '—'}</td>
                                        <td>
                                            <span
                                                className={`premium-chip ${
                                                    code.status === 'active'
                                                        ? 'premium-chip--active'
                                                        : code.status === 'redeemed'
                                                          ? 'premium-chip--settled'
                                                          : 'premium-chip--stopped'
                                                }`}
                                            >
                                                {code.status}
                                            </span>
                                        </td>
                                        <td>
                                            {code.attempts}/{code.max_attempts}
                                        </td>
                                        <td>{new Date(code.issued_at).toLocaleString()}</td>
                                        <td>{new Date(code.expires_at).toLocaleString()}</td>
                                        <td>
                                            {code.status === 'active' && (
                                                <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => revokeCode(code.id)}>
                                                    <ShieldBan size={12} /> {localize('Revoke')}
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
    );
};

export default PremiumBillingPage;
