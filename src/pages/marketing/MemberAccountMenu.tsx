import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Menu } from 'lucide-react';

import { supabase } from '@/utils/supabase/client';
import { premiumRequest, type TPremiumMe } from '@/utils/premium/api';

import { startMemberRelink } from '@/utils/premium/deriv-member-relink';
import { memberChangeStateLabel, type TMemberChange } from '@/utils/premium/member-change-types';

import MemberPasswordForm from './MemberPasswordForm';

type TSection = 'profile' | 'password' | 'deriv' | 'requests';
type TSettings = { requests: TMemberChange[]; linked_accounts: Array<{ label: string }> };

const MemberAccountMenu = ({ profile }: { profile: TPremiumMe['profile'] }) => {
    const id = useId();
    const toggle = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [section, setSection] = useState<TSection>('profile');

    const [replacementEmail, setReplacementEmail] = useState('');
    const [actionBusy, setActionBusy] = useState(false);
    const [actionError, setActionError] = useState('');
    const [actionNotice, setActionNotice] = useState('');
    const submitChange = async (operation: () => Promise<string>) => {
        if (actionBusy) return;
        setActionBusy(true);
        setActionError('');
        setActionNotice('');
        try {
            setActionNotice(await operation());
            setLoadRevision(value => value + 1);
        } catch (error) {
            setActionError(error instanceof Error ? error.message : 'Could not complete your request.');
        } finally {
            setActionBusy(false);
        }
    };
    const requestEmail = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void submitChange(async () => {
            const response = await premiumRequest('/me', {
                method: 'POST',
                body: { action: 'request_email_change', email: replacementEmail },
            });
            if (!response.ok) throw new Error(response.error || 'Could not submit your request.');
            setReplacementEmail('');
            return 'Email change requested. Your current sign-in email is unchanged.';
        });
    };
    const continueRequest = (row: TMemberChange) =>
        void submitChange(async () => {
            if (row.kind === 'email' && row.requested_email) {
                const redirect = `${window.location.origin}${process.env.PREMIUM_BASE_PATH || '/premium'}/apply`;
                const { error } = await supabase.auth.updateUser(
                    { email: row.requested_email },
                    { emailRedirectTo: redirect }
                );
                if (error) throw new Error('Could not send confirmation. Check the request and try again later.');
                return 'Check both your current and new inboxes. Confirm both messages to change your sign-in email.';
            }
            if (row.kind !== 'deriv') throw new Error('This request cannot be continued.');
            const response = await premiumRequest('/me', {
                method: 'POST',
                body: { action: 'finalize_deriv_change', id: row.id },
            });
            if (!response.ok) throw new Error(response.error || 'Could not apply the new link.');
            return 'Your new Deriv login is linked. Open the trading workspace and sign in with the replacement login.';
        });

    const [settings, setSettings] = useState<TSettings>();
    const [loadError, setLoadError] = useState('');
    const [loadRevision, setLoadRevision] = useState(0);
    const [linkBusy, setLinkBusy] = useState(false);
    const [linkError, setLinkError] = useState('');
    const relink = async () => {
        if (linkBusy) return;
        setLinkBusy(true);
        setLinkError('');
        try {
            await startMemberRelink();
        } catch (error) {
            setLinkError(error instanceof Error ? error.message : 'Could not start Deriv verification.');
            setLinkBusy(false);
        }
    };

    useEffect(() => {
        if (!open || (section !== 'deriv' && section !== 'requests')) return;
        let active = true;
        setSettings(undefined);
        setLoadError('');
        void premiumRequest<TSettings>('/me', { query: { view: 'member_settings' } })
            .then(result => {
                if (!active) return;
                if (result.ok && result.data) setSettings(result.data);
                else setLoadError(result.error ?? 'Could not load account settings.');
            })
            .catch(() => {
                if (active) setLoadError('Could not load account settings.');
            });
        return () => {
            active = false;
        };
    }, [open, section, loadRevision]);

    const [displayName, setDisplayName] = useState(profile.display_name ?? '');
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState('');
    const [error, setError] = useState('');

    const saveUsername = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (saving) return;
        setSaving(true);
        setError('');
        setSaved('');
        try {
            const result = await premiumRequest<{ display_name: string }>('/me', {
                method: 'POST',
                body: { action: 'edit_display_name', display_name: displayName },
            });
            if (!result.ok || !result.data) {
                setError(result.error ?? 'Could not save your username.');
                return;
            }
            setDisplayName(result.data.display_name);
            setSaved('Username saved.');
        } catch {
            setError('Could not save your username.');
        } finally {
            setSaving(false);
        }
    };

    const close = () => {
        setOpen(false);
        toggle.current?.focus();
    };

    return (
        <div
            onKeyDown={event => {
                if (open && event.key === 'Escape') {
                    event.stopPropagation();
                    close();
                }
            }}
        >
            <button
                ref={toggle}
                type='button'
                className='mkt-btn mkt-btn--ghost'
                aria-label='Member account settings'
                aria-expanded={open}
                aria-controls={id}
                onClick={() => setOpen(value => !value)}
            >
                <Menu size={20} aria-hidden='true' />
            </button>
            <section id={id} aria-label='Member account settings' className='mkt-form-card' hidden={!open}>
                {open && (
                    <>
                        {actionNotice && <p role='status'>{actionNotice}</p>}
                        {actionError && <p role='alert'>{actionError}</p>}
                        <nav aria-label='Account sections'>
                            <button
                                type='button'
                                aria-pressed={section === 'profile'}
                                onClick={() => setSection('profile')}
                            >
                                Profile
                            </button>
                            <button
                                type='button'
                                aria-pressed={section === 'password'}
                                onClick={() => setSection('password')}
                            >
                                Password
                            </button>
                            <button
                                type='button'
                                aria-pressed={section === 'deriv'}
                                onClick={() => setSection('deriv')}
                            >
                                Linked Deriv account
                            </button>
                            <button
                                type='button'
                                aria-pressed={section === 'requests'}
                                onClick={() => setSection('requests')}
                            >
                                My requests
                            </button>
                        </nav>
                        {section === 'profile' ? (
                            <>
                                <dl>
                                    <dt>Member email</dt>
                                    <dd>{profile.email}</dd>
                                </dl>
                                <form onSubmit={saveUsername}>
                                    <label>
                                        Username{' '}
                                        <input
                                            value={displayName}
                                            maxLength={40}
                                            required
                                            onChange={event => setDisplayName(event.target.value)}
                                            disabled={saving}
                                        />
                                    </label>
                                    <p>This is your profile name. You still sign in with your member email.</p>
                                    <button type='submit' className='mkt-btn mkt-btn--primary' disabled={saving}>
                                        {saving ? 'Saving…' : 'Save username'}
                                    </button>
                                    {saved && <p role='status'>{saved}</p>}
                                    {error && <p role='alert'>{error}</p>}
                                </form>
                                <form onSubmit={requestEmail}>
                                    <label>
                                        Replacement email{' '}
                                        <input
                                            type='email'
                                            required
                                            maxLength={254}
                                            value={replacementEmail}
                                            disabled={actionBusy}
                                            onChange={event => setReplacementEmail(event.target.value)}
                                        />
                                    </label>
                                    <p>Admin approval and confirmation from both email addresses are required.</p>
                                    <button type='submit' className='mkt-btn mkt-btn--ghost' disabled={actionBusy}>
                                        Request email change
                                    </button>
                                </form>
                            </>
                        ) : section === 'password' ? (
                            <MemberPasswordForm memberId={profile.id} />
                        ) : (
                            <div>
                                {loadError && (
                                    <div>
                                        <p role='alert'>{loadError}</p>
                                        <button type='button' onClick={() => setLoadRevision(value => value + 1)}>
                                            Retry
                                        </button>
                                    </div>
                                )}
                                {!settings && !loadError && <p role='status'>Loading account settings…</p>}
                                {settings && section === 'deriv' && (
                                    <div>
                                        <h3>Linked Deriv account</h3>
                                        {settings.linked_accounts.length ? (
                                            <ul>
                                                {settings.linked_accounts.map(({ label }, idx) => (
                                                    <li key={`${label}-${idx}`}>{label}</li>
                                                ))}
                                            </ul>
                                        ) : (
                                            <p>No Deriv login is linked.</p>
                                        )}
                                        {!!settings.linked_accounts.length && (
                                            <>
                                                <p>
                                                    Your current link will stay active during verification and review.
                                                </p>
                                                <button
                                                    type='button'
                                                    className='mkt-btn mkt-btn--primary'
                                                    disabled={linkBusy}
                                                    onClick={() => void relink()}
                                                >
                                                    {linkBusy ? 'Opening Deriv…' : 'Verify a replacement Deriv login'}
                                                </button>
                                                {linkError && <p role='alert'>{linkError}</p>}
                                            </>
                                        )}
                                    </div>
                                )}
                                {settings && section === 'requests' && (
                                    <div>
                                        <h3>My requests</h3>
                                        {!settings.requests.length && <p>No account change requests yet.</p>}
                                        <ul>
                                            {settings.requests.map(row => (
                                                <li key={row.id}>
                                                    <strong>
                                                        {row.kind === 'email'
                                                            ? 'Membership email'
                                                            : 'Linked Deriv account'}
                                                    </strong>
                                                    {' · '}
                                                    {memberChangeStateLabel[row.state]}
                                                    {row.requested_email && <p>{row.requested_email}</p>}
                                                    {row.review_reason && <p>Admin response: {row.review_reason}</p>}
                                                    {row.state === 'approved' &&
                                                        Date.parse(row.expires_at) > Date.now() && (
                                                            <button
                                                                type='button'
                                                                className='mkt-btn mkt-btn--primary'
                                                                disabled={actionBusy}
                                                                onClick={() => continueRequest(row)}
                                                            >
                                                                {row.kind === 'email'
                                                                    ? 'Send email confirmations'
                                                                    : 'Apply approved Deriv change'}
                                                            </button>
                                                        )}
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                            </div>
                        )}
                    </>
                )}
            </section>
        </div>
    );
};

export default MemberAccountMenu;
