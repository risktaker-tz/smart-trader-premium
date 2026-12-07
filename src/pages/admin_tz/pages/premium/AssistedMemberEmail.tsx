import { type FormEvent, useState } from 'react';

import { premiumAdminAction } from '@/utils/premium/api';

export const AssistedMemberEmail = ({ memberId }: { memberId: string }) => {
    const [email, setEmail] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const result = await premiumAdminAction('member_change_assist_email', { user_id: memberId, email });
            if (!result.ok) {
                setError(result.error ?? 'Could not submit the request.');
                return;
            }
            setEmail('');
            setNotice(
                'Request added to the review queue. The member must confirm both email addresses after approval.'
            );
        } catch {
            setError('Could not submit the request.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <details className='premium-section'>
            <summary>Help change member email</summary>
            <form onSubmit={submit}>
                <label>
                    Replacement email{' '}
                    <input
                        type='email'
                        value={email}
                        maxLength={254}
                        required
                        disabled={busy}
                        onChange={event => setEmail(event.target.value)}
                    />
                </label>
                <p>Submitting this request does not change the sign-in email or send a password reset.</p>
                <button type='submit' className='premium-btn premium-btn--secondary' disabled={busy}>
                    Submit assisted request
                </button>
                {notice && <p role='status'>{notice}</p>}
                {error && <p role='alert'>{error}</p>}
            </form>
        </details>
    );
};
