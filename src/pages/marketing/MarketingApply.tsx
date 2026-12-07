import { FormEvent, useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { createClient } from '@supabase/supabase-js';
import { AlertCircle, Mail, RefreshCw } from 'lucide-react';

import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '@/utils/supabase/client';
import {
    premiumRequest,
    redeemAccessCode,
    signOutPremium,
    submitPaymentClaim,
    TPremiumMe,
} from '@/utils/premium/api';
import { PREMIUM_MEMBER_HOME } from '@/utils/premium/member-home';
import { readPremiumAccess } from '@/utils/premium/read-premium-access';

import MemberAccountMenu from './MemberAccountMenu';
import type { TMarketingHeader } from './MarketingLayout';

const BASE = process.env.PREMIUM_BASE_PATH || '/premium';

type TMode = 'signup' | 'signin' | 'request_reset' | 'reset';

/**
 * Apply / Member Login — email-first membership signup, verification,
 * payment claim, one-time code redemption and approval status.
 * Deriv authorization is deliberately NOT offered before membership approval.
 */
const MarketingApply = () => {
    const marketingHeader = useOutletContext<TMarketingHeader | undefined>();
    const [mode, setMode] = useState<TMode>('signup');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const recoveryClient = useRef<typeof supabase | null>(null);
    const initialized = useRef(false);

    const [me, setMe] = useState<TPremiumMe | null>(null);
    const [checking, setChecking] = useState(true);
    const [membershipUnavailable, setMembershipUnavailable] = useState(false);
    const refreshRevision = useRef(0);
    const [code, setCode] = useState('');
    const [claimReference, setClaimReference] = useState('');
    const [claimNote, setClaimNote] = useState('');

    const refresh = async () => {
        const request = ++refreshRevision.current;
        setChecking(true);
        const result = await readPremiumAccess();
        if (request !== refreshRevision.current) return;
        setMe(result.me);
        setMembershipUnavailable(result.state === 'unavailable');
        setChecking(false);
    };

    const reapply = async () => {
        setBusy(true);
        setError('');
        const response = await premiumRequest('/me', { method: 'POST', body: { action: 'reapply' } });
        if (response.ok) {
            setNotice('Your new application is awaiting review.');
            await refresh();
        } else {
            setError(response.error || 'Could not reapply. Please try again.');
        }
        setBusy(false);
    };

    useEffect(() => {
        if (initialized.current) return;
        initialized.current = true;

        const params = new URLSearchParams(window.location.hash.slice(1));
        if (params.get('type') === 'email_change') {
            window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
            setNotice('Email confirmation received. Use your new email once both confirmations are complete.');
            void refresh();
            return;
        }
        if (params.get('type') !== 'recovery' && !params.has('error_code')) {
            const request = new URLSearchParams(window.location.search).get('account_request');
            if (request === 'verified') setNotice('Your replacement Deriv login was verified and sent for admin review.');
            if (request === 'unverified') setError('Deriv verification did not complete. Your current link is unchanged.');
            if (request) {
                const url = new URL(window.location.href);
                url.searchParams.delete('account_request');
                window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
            }
            void refresh();
            return;
        }

        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
        const access_token = params.get('access_token');
        const refresh_token = params.get('refresh_token');
        if (!access_token || !refresh_token || params.get('type') !== 'recovery') {
            setMode('request_reset');
            setError('This link is invalid or expired. You can request a new password reset email.');
            setChecking(false);
            return;
        }

        // Keep the recovery credentials in memory and leave the regular member session intact.
        const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
            auth: {
                storageKey: 'premium-password-recovery',
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
            },
        });
        void (async () => {
            try {
                const { data, error } = await client.auth.setSession({ access_token, refresh_token });
                if (error || !data.session) throw new Error('Invalid recovery session');
                recoveryClient.current = client;
                setMode('reset');
            } catch {
                setMode('request_reset');
                setError('This link is invalid or expired. You can request a new password reset email.');
            } finally {
                setChecking(false);
            }
        })();
    }, []);

    const selectMode = (nextMode: TMode) => {
        setMode(nextMode);
        setError('');
        setNotice('');
        setPassword('');
        setConfirmPassword('');
    };

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setError('');
        setNotice('');
        setBusy(true);
        try {
            if (mode === 'request_reset') {
                const redirectTo = new URL(`${BASE}/apply`, window.location.origin).href;
                const { error: recoveryError } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
                if (recoveryError) throw new Error('Unable to send a reset link right now. Please try again shortly.');
                setNotice('If this email has a Premium account, you will receive a password reset link.');
                return;
            }
            if (mode === 'signup' || mode === 'reset') {
                if (password !== confirmPassword) throw new Error('Passwords do not match');
                if (password.length < 8) throw new Error('Password must be at least 8 characters');
            }
            if (mode === 'reset') {
                const client = recoveryClient.current;
                if (!client) throw new Error('This reset session has expired. Request a new password reset link.');
                const { error: updateError } = await client.auth.updateUser({ password });
                if (updateError) throw updateError;
                recoveryClient.current = null;
                await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
                selectMode('signin');
                setNotice('Password updated. Sign in with your new Premium password.');
                return;
            }
            if (mode === 'signup') {
                const { error: signUpError } = await supabase.auth.signUp({ email, password });
                if (signUpError) throw signUpError;
                setNotice('Account created. Check your inbox for the verification link, then sign in below.');
                setPassword('');
                setConfirmPassword('');
                setMode('signin');
            } else {
                const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
                if (signInError) throw signInError;
                setNotice('Signed in. Your membership status is below.');
                await refresh();
            }
        } catch (err) {
            setError((err as Error)?.message || 'Something went wrong');
        } finally {
            setBusy(false);
        }
    };

    const sendClaim = async () => {
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const response = await submitPaymentClaim({ method: 'manual', reference: claimReference, note: claimNote });
            if (!response.ok) throw new Error(response.error || 'Claim failed');
            setNotice(me?.membership_expired
                ? 'Renewal claim submitted. The administrator will verify payment and choose the paid term.'
                : 'Payment claim submitted. The administrator verifies every claim independently before issuing a code.'
            );
            setClaimReference('');
            setClaimNote('');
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
        setNotice('');
        try {
            const response = await redeemAccessCode(code.trim());
            if (!response.ok) throw new Error(response.error || 'Redemption failed');
            setNotice(response.data?.message || 'Code redeemed. Your application now waits for administrator approval.');
            setCode('');
            await refresh();
        } catch (err) {
            setError((err as Error)?.message || 'Redemption failed');
        } finally {
            setBusy(false);
        }
    };

    const isPasswordReset = mode === 'request_reset' || mode === 'reset';
    const submitLabel = {
        signup: 'Create account',
        signin: 'Sign in',
        request_reset: 'Send reset link',
        reset: 'Update password',
    }[mode];

    const approved = me?.access === 'granted';
    const renewing = me?.membership_expired === true && !me.access_revoked;
    const status = me?.profile?.status;
    const openClaim = (me?.payment_claims || []).find(claim => claim.status === 'submitted');
    const latestClaim = (me?.payment_claims || [])[0];
    const verifiedRenewal = renewing && latestClaim?.status === 'verified' && Boolean(
        me?.subscription?.starts_at && Date.parse(latestClaim.claimed_at) > Date.parse(me.subscription.starts_at)
    );

    const steps = [
        { label: 'Email verified', done: Boolean(me?.email_confirmed), partial: false },
        { label: 'Payment claim submitted', done: Boolean(latestClaim && latestClaim.status !== 'submitted'), partial: Boolean(openClaim) },
        { label: 'One-time code redeemed', done: Boolean(me?.code_redeemed), partial: false },
        { label: 'Administrator approval', done: status === 'approved', partial: false },
    ];

    return (
                    <main className='mkt-page' data-reveal>
                {!checking && !isPasswordReset && approved && me?.email_confirmed && me.profile.status === 'approved' &&
                    !me.access_revoked && !me.deriv_identity_suspended && <MemberAccountMenu key={me.profile.id} profile={me.profile} headerSlot={marketingHeader?.accountSlot} />}
                <p className='mkt-eyebrow'>Apply / Member Login</p>
                <h1 className='mkt-title'>{isPasswordReset ? 'Reset your Premium password'
                    : renewing ? 'Renew your Premium membership.' : 'Start your Premium membership application.'}</h1>
                {!isPasswordReset && !renewing && (
                    <p className='mkt-lede'>
                        Register with your email, verify it, and follow the guided steps below. Broker
                        authorization happens only after the administrator approves your membership.
                    </p>
                )}

                {checking && <p className='mkt-muted' style={{ marginTop: 20 }} role='status'>Checking your session…</p>}

                {!checking && membershipUnavailable && (
                    <div className='mkt-form-card'>
                        <p className='mkt-muted' role='status'>Your membership could not be verified yet. Retry without signing in again.</p>
                        <button className='mkt-btn mkt-btn--primary' type='button' onClick={() => void refresh()}>
                            Retry membership check
                        </button>
                    </div>
                )}

                {!checking && !me && !membershipUnavailable && (
                    <div className='mkt-form-card'>
                        {!isPasswordReset && (
                            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                                <button
                                    type='button'
                                    className={`mkt-btn ${mode === 'signup' ? 'mkt-btn--primary' : 'mkt-btn--ghost'}`}
                                    style={{ minHeight: 42 }}
                                    onClick={() => selectMode('signup')}
                                >
                                    Create account
                                </button>
                                <button
                                    type='button'
                                    className={`mkt-btn ${mode === 'signin' ? 'mkt-btn--primary' : 'mkt-btn--ghost'}`}
                                    style={{ minHeight: 42 }}
                                    onClick={() => selectMode('signin')}
                                >
                                    Member login
                                </button>
                            </div>
                        )}
                        <form onSubmit={submit}>
                            {mode !== 'reset' && (
                                <label className='mkt-field'>
                                    Email
                                    <input type='email' required autoComplete='email' value={email} onChange={e => setEmail(e.target.value)} />
                                </label>
                            )}
                            {mode !== 'request_reset' && (
                                <label className='mkt-field'>
                                    {mode === 'reset' ? 'New Premium password' : 'Password'}
                                    <input
                                        type='password'
                                        required
                                        minLength={8}
                                        autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                                        value={password}
                                        onChange={e => setPassword(e.target.value)}
                                    />
                                </label>
                            )}
                            {(mode === 'signup' || mode === 'reset') && (
                                <label className='mkt-field'>
                                    Confirm password
                                    <input
                                        type='password'
                                        required
                                        minLength={8}
                                        autoComplete='new-password'
                                        value={confirmPassword}
                                        onChange={e => setConfirmPassword(e.target.value)}
                                    />
                                </label>
                            )}
                            {error && <div className='mkt-alert mkt-alert--error' role='alert'><AlertCircle size={14} /> {error}</div>}
                            {notice && <div className='mkt-alert mkt-alert--info' role='status'><Mail size={14} /> {notice}</div>}
                            <button className='mkt-btn mkt-btn--primary' type='submit' disabled={busy} style={{ width: '100%' }}>
                                {busy ? 'Please wait…' : submitLabel}
                            </button>
                        </form>
                        {mode === 'signin' && (
                            <button type='button' className='mkt-btn mkt-btn--ghost' disabled={busy} onClick={() => selectMode('request_reset')}>
                                Forgot password
                            </button>
                        )}
                        {mode === 'request_reset' && (
                            <button type='button' className='mkt-btn mkt-btn--ghost' disabled={busy} onClick={() => selectMode('signin')}>
                                Back to member login
                            </button>
                        )}
                        {!isPasswordReset && (
                            <p style={{ color: 'var(--mkt-muted)', fontSize: '0.82rem', lineHeight: 1.6, marginTop: 12 }}>
                                Your membership account is separate from your Deriv trading account. After approval,
                                the workspace asks you to authorize Deriv through the official flow.
                            </p>
                        )}
                    </div>
                )}

                {!checking && me && ['removed', 'banned'].includes(status || '') && (
                    <div className='mkt-form-card' style={{ maxWidth: 640 }}>
                        <h2>Membership status</h2>
                        <p role='status'>{status === 'banned'
                            ? 'This membership is permanently banned.'
                            : 'Your membership was removed. Submit a fresh application to request access.'}</p>
                        {status === 'removed' && (
                            <button className='mkt-btn mkt-btn--primary' type='button' disabled={busy} onClick={() => void reapply()}>
                                Reapply
                            </button>
                        )}
                        {error && <div className='mkt-alert mkt-alert--error' role='alert'>{error}</div>}
                        <button className='mkt-btn mkt-btn--ghost' type='button' onClick={async () => { await signOutPremium(); await refresh(); }}>
                            Sign out
                        </button>
                    </div>
                )}

                {!checking && me?.access_revoked && !['removed', 'banned'].includes(status || '') && (
                    <div className='mkt-form-card' style={{ maxWidth: 640 }}>
                        <h2>Premium access revoked</h2>
                        <p role='status'>An administrator must reapprove your access. Any open broker contracts can still settle.</p>
                        <button className='mkt-btn mkt-btn--primary' type='button' onClick={() => void refresh()}>
                            <RefreshCw size={14} /> Refresh status
                        </button>
                        <button className='mkt-btn mkt-btn--ghost' type='button' onClick={async () => { await signOutPremium(); await refresh(); }}>
                            Sign out
                        </button>
                    </div>
                )}

                {!checking && me && !approved && !me.access_revoked && !['removed', 'banned'].includes(status || '') && (
                    <div className='mkt-form-card' style={{ maxWidth: 640 }}>
                        <h2 style={{ margin: '0 0 4px', fontSize: '1.2rem' }}>Membership status</h2>
                        <p className='mkt-muted' style={{ margin: 0, fontSize: '0.9rem' }}>{me.profile.email}</p>
                        {renewing && <p className='mkt-muted'>
                            Your Premium term has expired. Submit the payment for your next term.
                            No application or access code is needed for renewal.
                        </p>}
                        {!renewing && <ol className='mkt-status-list'>
                            {steps.map(step => (
                                <li key={step.label} className={`${step.done ? 'is-done' : ''} ${step.partial ? 'is-partial' : ''}`}>
                                    {step.label}
                                    <em>{step.done ? 'Done' : step.partial ? 'Awaiting review' : 'Pending'}</em>
                                </li>
                            ))}
                        </ol>}
                        {status === 'rejected' && (
                            <div className='mkt-alert mkt-alert--error' role='alert'>
                                Your application was not approved{me.profile.rejection_reason ? `: ${me.profile.rejection_reason}` : '.'} Contact the administrator for next steps.
                            </div>
                        )}
                        {status === 'suspended' && (
                            <div className='mkt-alert mkt-alert--error' role='alert'>
                                Your membership is suspended. Contact the administrator.
                            </div>
                        )}
                        {me.subscription && (
                            <div className='mkt-alert mkt-alert--info' role='status'>
                                Plan: {me.subscription.plan_name} · status: {me.subscription.status}
                                {me.subscription.expires_at ? ` · expires ${new Date(me.subscription.expires_at).toLocaleDateString()}` : ''}
                            </div>
                        )}
                        {notice && <div className='mkt-alert mkt-alert--info' role='status'>{notice}</div>}
                        {error && <div className='mkt-alert mkt-alert--error' role='alert'>{error}</div>}

                        {!openClaim && (renewing ? !verifiedRenewal : !latestClaim) && (
                            <section style={{ marginTop: 16 }}>
                                <h3 style={{ margin: '0 0 4px', fontSize: '1rem' }}>{renewing ? 'Submit your renewal payment claim' : '1 · Submit your payment claim'}</h3>
                                <p className='mkt-muted' style={{ fontSize: '0.86rem', marginTop: 0 }}>
                                    After agreeing membership terms with the administrator, record your payment
                                    reference here. Every claim is verified against independent evidence.
                                </p>
                                <input
                                    className='mkt-field input'
                                    style={{ width: '100%' }}
                                    placeholder={renewing ? 'Payment receipt reference (required)' : 'Transaction reference (optional)'}
                                    aria-label={renewing ? 'Payment receipt reference' : 'Transaction reference'}
                                    value={claimReference}
                                    onChange={e => setClaimReference(e.target.value)}
                                />
                                <textarea
                                    style={{ width: '100%', border: '1px solid var(--mkt-line)', borderRadius: 10, padding: '12px 14px', background: 'var(--mkt-surface-2)' }}
                                    rows={2}
                                    placeholder='Notes for the administrator (optional)'
                                    value={claimNote}
                                    onChange={e => setClaimNote(e.target.value)}
                                />
                                <button className='mkt-btn mkt-btn--primary' onClick={sendClaim} disabled={busy || (renewing && !claimReference.trim())}>
                                    Submit claim
                                </button>
                            </section>
                        )}
                        {openClaim && (
                            <section style={{ marginTop: 16 }}>
                                <h3 style={{ margin: '0 0 4px', fontSize: '1rem' }}>{renewing ? 'Renewal payment under review' : '1 · Payment claim under review'}</h3>
                                <p className='mkt-muted' style={{ fontSize: '0.86rem', margin: 0 }}>
                                    Submitted {new Date(openClaim.claimed_at).toLocaleString()}. The administrator verifies
                                    payments independently. {renewing
                                        ? 'Once verified, they can activate the term this payment covers.'
                                        : 'You will receive a one-time code once verified.'}
                                </p>
                            </section>
                        )}

                        {verifiedRenewal && <p className='mkt-muted' role='status'>
                            Your renewal payment is verified. The administrator still needs to activate the paid term.
                        </p>}
                        {!renewing && <section style={{ marginTop: 18 }}>
                            <h3 style={{ margin: '0 0 4px', fontSize: '1rem' }}>2 · Redeem your one-time code</h3>
                            <p className='mkt-muted' style={{ fontSize: '0.86rem', marginTop: 0 }}>
                                Redeeming a code does not unlock access by itself — final approval is always the
                                administrator&apos;s explicit action.
                            </p>
                            <input
                                style={{ width: '100%', border: '1px solid var(--mkt-line)', borderRadius: 10, padding: '12px 14px', background: 'var(--mkt-surface-2)' }}
                                placeholder='STP-XXXX-XXXX-XXXX'
                                value={code}
                                onChange={e => setCode(e.target.value)}
                            />
                            <button className='mkt-btn mkt-btn--secondary' style={{ marginTop: 10 }} onClick={redeem} disabled={busy || !code}>
                                Redeem code
                            </button>
                        </section>}

                        <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
                            <button className='mkt-btn mkt-btn--ghost' onClick={refresh} disabled={busy}>
                                <RefreshCw size={14} /> Refresh status
                            </button>
                            <a className='mkt-btn mkt-btn--ghost' href={`${BASE}/contact`}>Contact administrator</a>
                            <button className='mkt-btn mkt-btn--ghost' onClick={() => signOutPremium().then(refresh)} disabled={busy}>
                                Sign out
                            </button>
                        </div>
                    </div>
                )}

                {!checking && approved && (
                    <div className='mkt-form-card'>
                        {notice && <p className='mkt-alert mkt-alert--info' role='status'>{notice}</p>}
                        {error && <p className='mkt-alert mkt-alert--error' role='alert'>{error}</p>}
                        <div className='mkt-alert mkt-alert--info' role='status'>
                            Your membership is active. Open the trading workspace to continue — you will be
                            asked to authorize your Deriv account if it is not linked yet.
                        </div>
                        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                            {/* A fresh member document also initializes any saved Deriv account;
                                Apply intentionally skips Deriv startup for password recovery. */}
                            <a className='mkt-btn mkt-btn--primary' href={`${BASE}${PREMIUM_MEMBER_HOME}`}>
                                Open trading workspace
                            </a>
                            <a className='mkt-btn mkt-btn--ghost' href={`${BASE}/contact`}>Contact administrator</a>
                            <button className='mkt-btn mkt-btn--ghost' onClick={() => signOutPremium().then(refresh)} disabled={busy}>
                                Sign out
                            </button>
                        </div>
                    </div>
                )}
            </main>
            );
};

export default MarketingApply;
