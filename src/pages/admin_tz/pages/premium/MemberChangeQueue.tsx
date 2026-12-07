import { type FormEvent, useCallback, useEffect, useState } from 'react';

import { premiumAdminAction } from '@/utils/premium/api';
import {
    type TMemberChange,
    type TMemberChangeState,
    memberChangeStateLabel,
} from '@/utils/premium/member-change-types';

type TAdminRequest = TMemberChange & {
    user_id: string;
    initiated_by: 'member' | 'admin';
    verified_deriv_ids: string[] | null;
    reviewed_at: string | null;
    reviewed_by: string | null;
};

const PAGE_SIZE = 25;

export const MemberChangeQueue = () => {
    const [state, setState] = useState<TMemberChangeState | ''>('ready_for_review');
    const [page, setPage] = useState(1);
    const [data, setData] = useState<{ requests: TAdminRequest[]; total: number; email_change_limit?: number }>();
    const [reviewId, setReviewId] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [revision, setRevision] = useState(0);
    const [limitDraft, setLimitDraft] = useState('1');
    const [limitBusy, setLimitBusy] = useState(false);
    const [limitMessage, setLimitMessage] = useState('');
    const [limitError, setLimitError] = useState('');
    const saveLimit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (limitBusy) return;
        const limit = Number(limitDraft);
        if (!Number.isInteger(limit) || limit < 1 || limit > 10) {
            setLimitError('Enter a whole number from 1 to 10.');
            return;
        }
        setLimitBusy(true);
        setLimitMessage('');
        setLimitError('');
        try {
            const result = await premiumAdminAction<{ daily_email_change_limit: number }>('member_email_policy_set', { daily_email_change_limit: limit });
            if (!result.ok || !result.data) throw new Error(result.error || 'Could not save the limit.');
            setLimitDraft(String(result.data.daily_email_change_limit));
            setData(value => value && ({ ...value, email_change_limit: result.data?.daily_email_change_limit }));
            setLimitMessage('Daily email change limit saved.');
        } catch (failure) {
            setLimitError(failure instanceof Error ? failure.message : 'Could not save the limit.');
        } finally {
            setLimitBusy(false);
        }
    };

    useEffect(() => {
        let active = true;
        setData(undefined);
        setError('');
        void premiumAdminAction<{ requests: TAdminRequest[]; total: number; email_change_limit?: number }>('member_changes', { state, page })
            .then(result => {
                if (!active) return;
                if (!result.ok || !result.data) setError(result.error ?? 'Could not load member requests.');
                else {
                    setData(result.data);
                    setLimitDraft(String(result.data.email_change_limit ?? 1));
                }
            })
            .catch(() => {
                if (active) setError('Could not load member requests.');
            });
        return () => {
            active = false;
        };
    }, [state, page, revision]);

    const choose = useCallback((id: string) => {
        setReviewId(id);
        setReason('');
        setError('');
        setNotice('');
    }, []);

    const submit = async (decision: 'approved' | 'rejected') => {
        if (busy || !reason.trim() || !reviewId) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const result = await premiumAdminAction('member_change_review', {
                id: reviewId,
                decision,
                reason: reason.trim(),
            });
            if (!result.ok) {
                setError(result.error ?? 'Could not save the review.');
                return;
            }
            setNotice(
                decision === 'approved'
                    ? 'Request approved. The current account remains in use until the change is applied.'
                    : 'Request rejected.'
            );
            setReviewId('');
            setRevision(value => value + 1);
        } catch {
            setError('Could not save the review.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <section aria-label='Member account change requests' className='premium-card'>
            <h3>Member account change requests</h3>
            {data?.email_change_limit !== undefined && <form onSubmit={saveLimit} aria-label='Member email change policy'>
                <label>Daily email changes per member
                    <input type='number' min={1} max={10} required value={limitDraft} disabled={limitBusy}
                        onChange={event => setLimitDraft(event.target.value)} />
                </label>
                <p>Resets at midnight EAT. Applies to both member and admin-assisted requests. Each approved email change sends two confirmations.</p>
                <button type='submit' disabled={limitBusy || Number(limitDraft) === data.email_change_limit}>Save email change limit</button>
                {limitMessage && <p role='status'>{limitMessage}</p>}
                {limitError && <p role='alert'>{limitError}</p>}
            </form>}
            <label>
                Request status{' '}
                <select
                    value={state}
                    disabled={busy}
                    onChange={event => {
                        setPage(1);
                        setState(event.target.value as typeof state);
                        choose('');
                    }}
                >
                    <option value=''>All statuses</option>
                    {Object.entries(memberChangeStateLabel).map(([value, label]) => (
                        <option key={value} value={value}>
                            {label}
                        </option>
                    ))}
                </select>
            </label>
            <button type='button' disabled={busy} onClick={() => setRevision(value => value + 1)}>
                Refresh requests
            </button>
            {error && <p role='alert'>{error}</p>}
            {notice && <p role='status'>{notice}</p>}
            {!data && !error && <p role='status'>Loading requests…</p>}
            {data?.requests.length === 0 && <p>No requests found.</p>}
            <ul>
                {data?.requests.map(row => {
                    const canApprove = row.state === 'ready_for_review' && Date.parse(row.expires_at) > Date.now();
                    const canReject =
                        (row.state === 'awaiting_proof' || row.state === 'ready_for_review') &&
                        Date.parse(row.expires_at) > Date.now();
                    return (
                        <li key={row.id}>
                            <strong>{row.kind === 'email' ? 'Membership email' : 'Linked Deriv account'}</strong>
                            {' · '}
                            {memberChangeStateLabel[row.state]}
                            <p>
                                Member: {row.user_id}. Requested {new Date(row.created_at).toLocaleString()}.
                            </p>
                            {row.requested_email && <p>Requested email: {row.requested_email}</p>}
                            {row.verified_deriv_ids?.length ? (
                                <p>
                                    Verified Deriv accounts:{' '}
                                    {row.verified_deriv_ids.map(id => `••••${id.slice(-4)}`).join(', ')}
                                </p>
                            ) : null}
                            {row.reviewed_by && (
                                <p>
                                    Reviewed by {row.reviewed_by}: {row.review_reason}
                                </p>
                            )}
                            {(canApprove || canReject) &&
                                (reviewId === row.id ? (
                                    <div>
                                        <label>
                                            Reason{' '}
                                            <textarea
                                                value={reason}
                                                maxLength={500}
                                                disabled={busy}
                                                onChange={event => setReason(event.target.value)}
                                            />
                                        </label>
                                        {canApprove && (
                                            <button
                                                type='button'
                                                disabled={busy || !reason.trim()}
                                                onClick={() => void submit('approved')}
                                            >
                                                Approve
                                            </button>
                                        )}
                                        {canReject && (
                                            <button
                                                type='button'
                                                disabled={busy || !reason.trim()}
                                                onClick={() => void submit('rejected')}
                                            >
                                                Reject
                                            </button>
                                        )}
                                        <button type='button' disabled={busy} onClick={() => choose('')}>
                                            Cancel review
                                        </button>
                                    </div>
                                ) : (
                                    <button type='button' disabled={busy} onClick={() => choose(row.id)}>
                                        Review request
                                    </button>
                                ))}
                        </li>
                    );
                })}
            </ul>
            {data && data.total > PAGE_SIZE && (
                <div aria-label='Request pages'>
                    <button
                        type='button'
                        disabled={page === 1 || busy}
                        onClick={() => {
                            choose('');
                            setPage(value => value - 1);
                        }}
                    >
                        Previous
                    </button>
                    <span> Page {page} </span>
                    <button
                        type='button'
                        disabled={page * PAGE_SIZE >= data.total || busy}
                        onClick={() => {
                            choose('');
                            setPage(value => value + 1);
                        }}
                    >
                        Next
                    </button>
                </div>
            )}
        </section>
    );
};
