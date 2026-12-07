import { useCallback, useEffect, useState } from 'react';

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
    const [data, setData] = useState<{ requests: TAdminRequest[]; total: number }>();
    const [reviewId, setReviewId] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [revision, setRevision] = useState(0);

    useEffect(() => {
        let active = true;
        setData(undefined);
        setError('');
        void premiumAdminAction<{ requests: TAdminRequest[]; total: number }>('member_changes', { state, page })
            .then(result => {
                if (!active) return;
                if (!result.ok || !result.data) setError(result.error ?? 'Could not load member requests.');
                else setData(result.data);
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
