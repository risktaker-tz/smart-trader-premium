import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, ClipboardList, ImagePlus, KeyRound, Link2, Mail, Menu, UserRound, X } from 'lucide-react';
import './member-account-drawer.scss';
import { normalizeMemberAvatar } from './member-avatar';

import { supabase } from '@/utils/supabase/client';
import { premiumRequest, type TPremiumMe } from '@/utils/premium/api';

import { startMemberRelink } from '@/utils/premium/deriv-member-relink';
import { memberChangeStateLabel, type TMemberChange } from '@/utils/premium/member-change-types';

import MemberPasswordForm from './MemberPasswordForm';

type TSection = 'profile' | 'password' | 'email' | 'deriv' | 'requests';
type TSettings = { requests: TMemberChange[]; linked_accounts: Array<{ label: string }>; avatar_data?: string | null; email_change_limit?: number };

const SECTIONS = [
    { id: 'profile', label: 'Profile', icon: UserRound },
    { id: 'password', label: 'Password', icon: KeyRound },
    { id: 'email', label: 'Request member email change', icon: Mail },
    { id: 'deriv', label: 'Linked Deriv account', icon: Link2 },
    { id: 'requests', label: 'My requests', icon: ClipboardList },
] as const;

const eatDate = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dar_es_Salaam', dateStyle: 'short' }).format(date);
const attemptedToday = (value?: string | null) => Boolean(value && !Number.isNaN(Date.parse(value)) && eatDate(new Date(value)) === eatDate(new Date()));

const defaultUsername = (email: string) => Array.from(email.split('@')[0].normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim()).slice(0, 40).join('') || 'Member';

const MemberAccountMenu = ({ profile, headerSlot }: { profile: TPremiumMe['profile']; headerSlot?: HTMLElement | null }) => {
    const id = useId();
    const toggle = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [section, setSection] = useState<TSection | null>(null);
    const panel = useRef<HTMLDialogElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    const nativeDialog = typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function';
    useEffect(() => {
        const el = panel.current;
        if (!el || !nativeDialog) return;
        if (open && !el.open) {
            el.showModal();
            closeButton.current?.focus();
        } else if (!open && el.open) el.close();
    }, [nativeDialog, open]);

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
                const claim = await premiumRequest('/me', { method: 'POST', body: { action: 'claim_email_confirmation', id: row.id } });
                if (!claim.ok) throw new Error(claim.error || 'Could not start email confirmation.');
                setLoadRevision(value => value + 1);
                const redirect = `${window.location.origin}${process.env.PREMIUM_BASE_PATH || '/premium'}/apply`;
                const { error } = await supabase.auth.updateUser(
                    { email: row.requested_email },
                    { emailRedirectTo: redirect }
                );
                if (error) throw new Error('Could not finish sending the confirmations. Check both inboxes before trying again tomorrow.');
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
    const [avatar, setAvatar] = useState<string | null>(null);
    const [avatarBusy, setAvatarBusy] = useState(false);
    const [avatarError, setAvatarError] = useState('');
    const [avatarNotice, setAvatarNotice] = useState('');
    const [emailLimit, setEmailLimit] = useState(1);
    const saveAvatar = async (file: File | null) => {
        if (avatarBusy) return;
        setAvatarBusy(true);
        setAvatarError('');
        setAvatarNotice('');
        try {
            const avatar_data = file ? await normalizeMemberAvatar(file) : null;
            const result = await premiumRequest<{ avatar_data: string | null }>('/me', { method: 'POST', body: { action: 'edit_avatar', avatar_data } });
            if (!result.ok || !result.data) throw new Error(result.error || 'Could not save your profile photo.');
            setAvatar(result.data.avatar_data);
            setAvatarNotice(file ? 'Profile photo saved.' : 'Profile photo removed.');
        } catch (issue) {
            setAvatarError(issue instanceof Error ? issue.message : 'Could not save your profile photo.');
        } finally {
            setAvatarBusy(false);
        }
    };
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
        if (!open || section === 'password') return;
        let active = true;
        setSettings(undefined);
        setLoadError('');
        void premiumRequest<TSettings>('/me', { query: { view: 'member_settings' } })
            .then(result => {
                if (!active) return;
                if (result.ok && result.data) {
                    setSettings(result.data);
                    setAvatar(result.data.avatar_data ?? null);
                    setEmailLimit(result.data.email_change_limit ?? 1);
                }
                else setLoadError(result.error ?? 'Could not load account settings.');
            })
            .catch(() => {
                if (active) setLoadError('Could not load account settings.');
            });
        return () => {
            active = false;
        };
    }, [open, section, loadRevision]);

    const [displayName, setDisplayName] = useState(profile.display_name?.trim() || defaultUsername(profile.email));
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
        if (panel.current?.open && nativeDialog) panel.current.close();
        setOpen(false);
        setSection(null);
        toggle.current?.focus();
    };

    const trigger = (
        <button ref={toggle} type='button' className='premium-member-trigger' aria-label='Member account settings'
            aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
            <Menu size={22} aria-hidden='true' />
        </button>
    );

    return (
        <>
            {headerSlot ? createPortal(trigger, headerSlot) : (headerSlot === undefined ? trigger : null)}
            <dialog id={id} ref={panel} aria-label='Member account settings' className='premium-member-drawer'
                open={nativeDialog ? undefined : open}
                onCancel={event => { event.preventDefault(); close(); }}
                onClick={event => { if (event.target === event.currentTarget) close(); }}
                onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close(); } }}>
                {open && (
                    <div className='premium-member-drawer__surface'>
                        <header className='premium-member-drawer__header'>
                            <div><p>Smart Traders Premium</p><h2>Member account</h2></div>
                            <button ref={closeButton} type='button' aria-label='Close member account settings' onClick={close}>
                                <X size={21} aria-hidden='true' />
                            </button>
                        </header>
                        <div className='premium-member-drawer__identity'>
                            <span className='premium-member-drawer__avatar' aria-hidden='true'>
                                {avatar ? <img src={avatar} alt='' /> : displayName.slice(0, 1).toLocaleUpperCase()}
                            </span>
                            <div><strong>{displayName || defaultUsername(profile.email)}</strong><p>{profile.email}</p></div>
                        </div>
                        <nav aria-label='Account sections' className='premium-member-drawer__nav'>
                            {SECTIONS.map(({ id: key, label, icon: Icon }) => (
                                <button key={key} type='button' aria-pressed={section === key} onClick={() => setSection(value => value === key ? null : key)}>
                                    <Icon size={17} aria-hidden='true' /><span>{label}</span><ChevronRight size={15} aria-hidden='true' />
                                </button>
                            ))}
                        </nav>
                        <div className='premium-member-drawer__content'>
                        {actionNotice && <p role='status'>{actionNotice}</p>}
                        {actionError && <p role='alert'>{actionError}</p>}
                        {section === 'profile' ? (
                            <>
                                <section className='premium-member-drawer__card' aria-label='Profile photo'>
                                    <h3>Profile photo <span>Optional</span></h3>
                                    <p>Your photo is only shown in your member settings.</p>
                                    <label className='premium-member-drawer__upload'>
                                        <ImagePlus size={16} aria-hidden='true' /> Upload photo
                                        <input type='file' accept='image/jpeg,image/png,image/webp' disabled={avatarBusy}
                                            onChange={event => {
                                                const file = event.currentTarget.files?.[0];
                                                event.currentTarget.value = '';
                                                if (file) void saveAvatar(file);
                                            }} />
                                    </label>
                                    {avatar && <button type='button' disabled={avatarBusy} onClick={() => void saveAvatar(null)}>Remove photo</button>}
                                    {avatarBusy && <p role='status'>Saving photo…</p>}
                                    {avatarNotice && <p role='status'>{avatarNotice}</p>}
                                    {avatarError && <p role='alert'>{avatarError}</p>}
                                </section>
                                <form className='premium-member-drawer__card' onSubmit={saveUsername}>
                                    <h3>Username</h3>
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
                            </>
                        ) : section === 'email' ? (
                                <form className='premium-member-drawer__card' onSubmit={requestEmail}>
                                    <h3>Request member email change</h3>
                                    <p>Current sign-in email: <strong>{profile.email}</strong></p>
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
                                    <p>{emailLimit === 1 ? 'One email change request per day.' : `${emailLimit} email change requests per day.`} The limit resets at midnight EAT.</p>
                                    <button type='submit' className='mkt-btn mkt-btn--ghost' disabled={actionBusy}>
                                        Submit email change request
                                    </button>
                                </form>
                        ) : section === 'password' ? (
                            <MemberPasswordForm memberId={profile.id} />
                        ) : section === 'deriv' || section === 'requests' ? (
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
                                                    {row.kind === 'email' && row.state === 'approved' && attemptedToday(row.last_mail_attempt_at) &&
                                                        <p>Confirmations requested today. Check both inboxes.</p>}
                                                    {row.state === 'approved' && !(row.kind === 'email' && attemptedToday(row.last_mail_attempt_at)) &&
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
                        ) : null}
                        </div>
                    </div>
                )}
            </dialog>
        </>
    );
};

export default MemberAccountMenu;
