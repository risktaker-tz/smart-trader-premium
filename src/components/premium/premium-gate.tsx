import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { AlertCircle, BadgeCheck, Clock, KeyRound, Lock, Mail, RefreshCw } from 'lucide-react';
import { usePremiumAccess, isGateExemptPath } from './premium-context';
import { redeemAccessCode, signOutPremium, submitPaymentClaim } from '@/utils/premium/api';
import './premium.scss';

type TAuthMode = 'signin' | 'signup';

const PremiumAuthScreen = () => {
    const [mode, setMode] = useState<TAuthMode>('signin');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setError('');
        setNotice('');
        setBusy(true);
        try {
            if (mode === 'signup') {
                if (password !== confirmPassword) throw new Error('Passwords do not match');
                if (password.length < 8) throw new Error('Password must be at least 8 characters');
                const { error: signUpError } = await import('@/utils/supabase/client').then(m =>
                    m.supabase.auth.signUp({ email, password })
                );
                if (signUpError) throw signUpError;
                setNotice('Account created. Check your email to verify your address, then sign in.');
                setMode('signin');
            } else {
                const { error: signInError } = await import('@/utils/supabase/client').then(m =>
                    m.supabase.auth.signInWithPassword({ email, password })
                );
                if (signInError) throw signInError;
            }
        } catch (err) {
            setError((err as Error)?.message || 'Authentication failed');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className='premium-shell'>
            <div className='premium-card premium-auth-card'>
                <div className='premium-card__brand'>
                    <span className='premium-brand-mark'>SP</span>
                    <div>
                        <h1 className='premium-card__title'>Smart Traders Premium</h1>
                        <p className='premium-card__subtitle'>Membership access — separate from your Deriv login</p>
                    </div>
                </div>
                <form className='premium-form' onSubmit={submit}>
                    <label className='premium-field'>
                        <span>Email</span>
                        <input
                            type='email'
                            value={email}
                            required
                            autoComplete='email'
                            onChange={e => setEmail(e.target.value)}
                            placeholder='you@example.com'
                        />
                    </label>
                    <label className='premium-field'>
                        <span>Password</span>
                        <input
                            type='password'
                            value={password}
                            required
                            minLength={8}
                            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                            onChange={e => setPassword(e.target.value)}
                            placeholder='••••••••'
                        />
                    </label>
                    {mode === 'signup' && (
                        <label className='premium-field'>
                            <span>Confirm password</span>
                            <input
                                type='password'
                                value={confirmPassword}
                                required
                                minLength={8}
                                autoComplete='new-password'
                                onChange={e => setConfirmPassword(e.target.value)}
                                placeholder='••••••••'
                            />
                        </label>
                    )}
                    {error && (
                        <div className='premium-alert premium-alert--error' role='alert'>
                            <AlertCircle size={16} /> {error}
                        </div>
                    )}
                    {notice && (
                        <div className='premium-alert premium-alert--info' role='status'>
                            <Mail size={16} /> {notice}
                        </div>
                    )}
                    <button className='premium-btn premium-btn--primary' type='submit' disabled={busy}>
                        {busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'}
                    </button>
                    <button
                        type='button'
                        className='premium-btn premium-btn--ghost'
                        onClick={() => {
                            setMode(mode === 'signup' ? 'signin' : 'signup');
                            setError('');
                            setNotice('');
                        }}
                    >
                        {mode === 'signup' ? 'I already have an account' : 'Need an account? Sign up'}
                    </button>
                </form>
                <p className='premium-card__footnote'>
                    Access follows: verified email → payment review → one-time code → administrator approval.
                </p>
            </div>
        </div>
    );
};

const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '—');

const PremiumPendingScreen = () => {
    const { me, refresh } = usePremiumAccess();
    const [reference, setReference] = useState('');
    const [note, setNote] = useState('');
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');

    const openClaim = (me?.payment_claims || []).find(c => c.status === 'submitted');
    const latestClaim = (me?.payment_claims || [])[0];
    const status = me?.profile?.status || 'pending_approval';
    const sub = me?.subscription;

    const claim = async () => {
        setBusy(true);
        setError('');
        setMessage('');
        try {
            const response = await submitPaymentClaim({ method: 'manual', reference, note });
            if (!response.ok) throw new Error(response.error || 'Claim failed');
            setMessage('Payment claim submitted for administrator review.');
            await refresh();
        } catch (err) {
            setError((err as Error)?.message || 'Claim failed');
        } finally {
            setBusy(false);
        }
    };

    const redeem = async () => {
        setBusy(true);
        setError('');
        setMessage('');
        try {
            const response = await redeemAccessCode(code.trim());
            if (!response.ok) throw new Error(response.error || 'Redemption failed');
            setMessage(response.data?.message || 'Code redeemed. Awaiting administrator review.');
            setCode('');
            await refresh();
        } catch (err) {
            setError((err as Error)?.message || 'Redemption failed');
        } finally {
            setBusy(false);
        }
    };

    const steps = [
        { label: 'Email verified', done: Boolean(me?.email_confirmed), icon: Mail },
        { label: 'Payment claim', done: Boolean(latestClaim && latestClaim.status !== 'submitted'), partial: Boolean(openClaim), icon: Clock },
        { label: 'One-time code', done: Boolean(me?.code_redeemed), icon: KeyRound },
        { label: 'Administrator approval', done: status === 'approved', icon: BadgeCheck },
    ];

    return (
        <div className='premium-shell'>
            <div className='premium-card'>
                <div className='premium-card__brand'>
                    <span className='premium-brand-mark'>SP</span>
                    <div>
                        <h1 className='premium-card__title'>Premium access workflow</h1>
                        <p className='premium-card__subtitle'>{me?.profile?.email}</p>
                    </div>
                </div>
                <ol className='premium-steps'>
                    {steps.map(step => (
                        <li key={step.label} className={`premium-step ${step.done ? 'is-done' : ''} ${step.partial ? 'is-partial' : ''}`}>
                            <step.icon size={16} />
                            <span>{step.label}</span>
                            <em>{step.done ? 'Done' : step.partial ? 'Awaiting review' : 'Pending'}</em>
                        </li>
                    ))}
                </ol>
                {status === 'rejected' && (
                    <div className='premium-alert premium-alert--error'>
                        <AlertCircle size={16} /> Your application was not approved{me?.profile?.rejection_reason ? `: ${me.profile.rejection_reason}` : '.'}
                    </div>
                )}
                {status === 'suspended' && (
                    <div className='premium-alert premium-alert--error'>
                        <Lock size={16} /> Your account is suspended. Contact your administrator.
                    </div>
                )}
                {sub && sub.status === 'active' && (
                    <div className='premium-alert premium-alert--info'>
                        <BadgeCheck size={16} /> Plan {sub.plan_name} · expires {formatDate(sub.expires_at)}
                    </div>
                )}
                {message && <div className='premium-alert premium-alert--info'>{message}</div>}
                {error && <div className='premium-alert premium-alert--error'>{error}</div>}

                {!openClaim && !latestClaim && (
                    <section className='premium-section'>
                        <h3>1 · Submit payment claim</h3>
                        <p className='premium-section__hint'>
                            Submit your payment reference. A claim is an unverified statement — an administrator
                            validates the actual payment independently before any access is granted.
                        </p>
                        <input
                            className='premium-input'
                            value={reference}
                            onChange={e => setReference(e.target.value)}
                            placeholder='Transaction reference (optional)'
                        />
                        <textarea
                            className='premium-textarea'
                            value={note}
                            onChange={e => setNote(e.target.value)}
                            placeholder='Notes for the administrator (optional)'
                            rows={2}
                        />
                        <button className='premium-btn premium-btn--primary' onClick={claim} disabled={busy}>
                            Submit claim
                        </button>
                    </section>
                )}
                {openClaim && (
                    <section className='premium-section'>
                        <h3>1 · Payment claim submitted</h3>
                        <p className='premium-section__hint'>
                            Claim {openClaim.id.slice(0, 8)}… is awaiting administrator review (submitted {formatDate(openClaim.claimed_at)}).
                        </p>
                    </section>
                )}
                <section className='premium-section'>
                    <h3>2 · Redeem one-time code</h3>
                    <p className='premium-section__hint'>
                        After payment verification, the administrator issues a one-time code. Redeeming it does not
                        grant access by itself — approval follows.
                    </p>
                    <input
                        className='premium-input'
                        value={code}
                        onChange={e => setCode(e.target.value)}
                        placeholder='STP-XXXX-XXXX-XXXX'
                    />
                    <button className='premium-btn premium-btn--secondary' onClick={redeem} disabled={busy || !code}>
                        Redeem code
                    </button>
                </section>
                <div className='premium-card__actions'>
                    <button className='premium-btn premium-btn--ghost' onClick={refresh}>
                        <RefreshCw size={14} /> Refresh status
                    </button>
                    <button className='premium-btn premium-btn--ghost' onClick={() => signOutPremium()}>
                        Sign out
                    </button>
                </div>
            </div>
        </div>
    );
};

export const PremiumGate = ({ children }: { children: ReactNode }) => {
    const { state } = usePremiumAccess();
    const [pathname, setPathname] = useState(window.location.pathname);

    useEffect(() => {
        const onNavigate = () => setPathname(window.location.pathname);
        window.addEventListener('popstate', onNavigate);
        return () => window.removeEventListener('popstate', onNavigate);
    }, []);

    if (isGateExemptPath(pathname)) return <>{children}</>;
    if (state === 'loading') return <div className='premium-loading' aria-busy='true' />;
    if (state === 'signed_out') return <PremiumAuthScreen />;
    if (state === 'restricted') return <PremiumPendingScreen />;
    return <>{children}</>;
};

export default PremiumGate;
