import { type FormEvent, useState } from 'react';

import { changeMemberPassword } from '@/utils/premium/change-member-password';

const MemberPasswordForm = ({ memberId }: { memberId: string }) => {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [failed, setFailed] = useState(false);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy) return;
        const form = event.currentTarget;
        const fields = new FormData(form);
        const currentPassword = String(fields.get('current') || '');
        const newPassword = String(fields.get('new') || '');
        const confirmation = String(fields.get('confirm') || '');
        form.reset();
        setMessage('');
        setBusy(true);
        try {
            const error = await changeMemberPassword({ memberId, currentPassword, newPassword, confirmation });
            setFailed(Boolean(error));
            setMessage(error ?? 'Your password was changed.');
        } catch {
            setFailed(true);
            setMessage('Could not confirm the password change. Try signing in with the new password before retrying.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <form onSubmit={submit} aria-label='Change member password'>
            <fieldset disabled={busy}>
                <legend>Change password</legend>
                <label>
                    Current password <input name='current' autoComplete='current-password' type='password' required />
                </label>
                <label>
                    New password{' '}
                    <input
                        name='new'
                        autoComplete='new-password'
                        type='password'
                        minLength={8}
                        maxLength={128}
                        required
                    />
                </label>
                <label>
                    Confirm new password{' '}
                    <input
                        name='confirm'
                        autoComplete='new-password'
                        type='password'
                        minLength={8}
                        maxLength={128}
                        required
                    />
                </label>
                <button type='submit' className='mkt-btn mkt-btn--primary'>
                    {busy ? 'Saving…' : 'Change password'}
                </button>
            </fieldset>
            {message && <p role={failed ? 'alert' : 'status'}>{message}</p>}
        </form>
    );
};

export default MemberPasswordForm;
