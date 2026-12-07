import { type FormEvent, useEffect, useState } from 'react';
import { ChevronDown, ClipboardList, Link2, Mail, RefreshCw, SlidersHorizontal } from 'lucide-react';

import { premiumAdminAction } from '@/utils/premium/api';
import { type TMemberChange, type TMemberChangeState, memberChangeStateLabel } from '@/utils/premium/member-change-types';
import './member-change-queue.scss';

type Decision = 'approved' | 'rejected';
type AdminRequest = TMemberChange & {
    user_id: string;
    initiated_by: 'member' | 'admin';
    verified_deriv_ids: string[] | null;
    reviewed_at: string | null;
    reviewed_by: string | null;
    member?: { email: string; display_name: string | null } | null;
};
type QueueData = { requests: AdminRequest[]; total: number; email_change_limit?: number };
type BulkOutcome = { id: string; outcome: 'updated' | 'failed' | 'no_longer_eligible' };
const PAGE_SIZE = 25;
const displayDate = (value: string) => new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Dar_es_Salaam', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value));
const memberName = (row: AdminRequest) => row.member?.display_name?.trim() || row.member?.email || row.user_id;
const eligible = (row: AdminRequest, decision: Decision) =>
    Date.parse(row.expires_at) > Date.now() &&
    (row.state === 'ready_for_review' || (decision === 'rejected' && row.state === 'awaiting_proof'));

const EmailChangePolicy = ({ savedLimit }: { savedLimit?: number }) => {
    const [limit, setLimit] = useState(savedLimit);
    const [draft, setDraft] = useState(String(savedLimit ?? 1));
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');
    useEffect(() => {
        if (savedLimit === undefined) return;
        setLimit(savedLimit);
        setDraft(String(savedLimit));
    }, [savedLimit]);
    const save = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy || limit === undefined) return;
        const amount = Number(draft);
        if (!Number.isInteger(amount) || amount < 1 || amount > 10) {
            setError('Enter a whole number from 1 to 10.');
            return;
        }
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const result = await premiumAdminAction<{ daily_email_change_limit: number }>(
                'member_email_policy_set', { daily_email_change_limit: amount }
            );
            if (!result.ok || !result.data) throw new Error(result.error || 'Could not save the limit.');
            setLimit(result.data.daily_email_change_limit);
            setDraft(String(result.data.daily_email_change_limit));
            setNotice('Daily email change limit saved.');
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Could not save the limit.');
        } finally {
            setBusy(false);
        }
    };
    return (
        <aside className='member-requests__policy premium-card' aria-label='Email change policy'>
            <h3><SlidersHorizontal size={18} aria-hidden='true' /> Email change policy</h3>
            <p>Applies to member and admin-assisted requests. The daily limit resets at midnight EAT.</p>
            {limit === undefined ? <p>Policy settings will appear when the queue loads.</p> : (
                <form onSubmit={save} aria-label='Member email change policy'>
                    <label>Daily email changes per member
                        <input type='number' min={1} max={10} required value={draft} disabled={busy}
                            onChange={event => setDraft(event.target.value)} />
                    </label>
                    <button type='submit' className='premium-btn premium-btn--primary' disabled={busy || Number(draft) === limit}>Save email change limit</button>
                    {notice && <p role='status'>{notice}</p>}
                    {error && <p role='alert'>{error}</p>}
                </form>
            )}
            <details>
                <summary>How email confirmations work <ChevronDown size={15} aria-hidden='true' /></summary>
                <p>An approval does not change the sign-in address. The member must still confirm from both inboxes.</p>
            </details>
        </aside>
    );
};

export const MemberChangeQueue = () => {
    const [state, setState] = useState<TMemberChangeState | ''>('ready_for_review');
    const [kind, setKind] = useState<AdminRequest['kind'] | ''>('');
    const [page, setPage] = useState(1);
    const [data, setData] = useState<QueueData>();
    const [limit, setLimit] = useState<number>();
    const [reviewId, setReviewId] = useState('');
    const [reason, setReason] = useState('');
    const [selected, setSelected] = useState<string[]>([]);
    const [bulkDecision, setBulkDecision] = useState<Decision>();
    const [bulkResults, setBulkResults] = useState<Array<{ id: string; label: string; outcome: BulkOutcome['outcome'] }>>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [revision, setRevision] = useState(0);

    useEffect(() => {
        let active = true;
        setData(undefined);
        setError('');
        void premiumAdminAction<QueueData>('member_changes', { state, page, ...(kind ? { kind } : {}) })
            .then(result => {
                if (!active) return;
                if (!result.ok || !result.data) setError(result.error ?? 'Could not load member requests.');
                else {
                    setData(result.data);
                    if (typeof result.data.email_change_limit === 'number') setLimit(result.data.email_change_limit);
                    if (page > Math.max(1, Math.ceil(result.data.total / PAGE_SIZE))) {
                        setPage(Math.max(1, Math.ceil(result.data.total / PAGE_SIZE)));
                    }
                }
            })
            .catch(() => { if (active) setError('Could not load member requests.'); });
        return () => { active = false; };
    }, [state, kind, page, revision]);

    const resetSelection = () => {
        setSelected([]);
        setBulkDecision(undefined);
        setReviewId('');
        setReason('');
    };
    const rows = data?.requests ?? [];
    const actionable = rows.filter(row => eligible(row, 'rejected'));
    const selectedRows = actionable.filter(row => selected.includes(row.id));
    const allSelected = actionable.length > 0 && actionable.every(row => selected.includes(row.id));
    const canBulkApprove = selectedRows.length > 0 && selectedRows.every(row => eligible(row, 'approved'));
    const choose = (id: string) => {
        resetSelection();
        setReviewId(id);
        setError('');
        setNotice('');
        setBulkResults([]);
    };
    const toggleSelection = (id: string) => {
        setReviewId('');
        setBulkDecision(undefined);
        setReason('');
        setSelected(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]);
    };
    const startBulk = (decision: Decision) => {
        if (!selectedRows.length || (decision === 'approved' && !canBulkApprove)) return;
        setReviewId('');
        setBulkDecision(decision);
        setReason('');
        setNotice('');
        setError('');
        setBulkResults([]);
    };

    const submit = async (decision: Decision, bulk = false) => {
        const targets = bulk ? selectedRows : rows.filter(row => row.id === reviewId);
        if (busy || !reason.trim() || !targets.length || targets.some(row => !eligible(row, decision))) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            if (bulk) {
                const response = await premiumAdminAction<{ results: BulkOutcome[] }>('member_change_review_bulk', {
                    ids: targets.map(row => row.id), decision, reason: reason.trim(),
                });
                if (!response.ok || !response.data) throw new Error(response.error ?? 'Could not save the bulk review.');
                const outcomes = new Map(response.data.results.map(result => [result.id, result.outcome]));
                const detailed = targets.map(row => ({ id: row.id, label: memberName(row), outcome: outcomes.get(row.id) ?? 'failed' as const }));
                const updated = detailed.filter(row => row.outcome === 'updated').length;
                setBulkResults(detailed);
                setNotice(`${updated} of ${targets.length} ${decision}. ${targets.length - updated} not changed.`);
            } else {
                const result = await premiumAdminAction('member_change_review', { id: targets[0].id, decision, reason: reason.trim() });
                if (!result.ok) throw new Error(result.error ?? 'Could not save the review.');
                setNotice(decision === 'approved'
                    ? 'Request approved. The current account remains in use until the change is applied.'
                    : 'Request rejected.');
            }
            resetSelection();
            setRevision(value => value + 1);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Could not save the review.');
        } finally {
            setBusy(false);
        }
    };
    const navigatePage = (next: number) => { resetSelection(); setPage(next); };

    return (
        <div className='premium-page member-requests'>
            <header className='premium-page__header member-requests__header'>
                <div>
                    <p className='member-requests__eyebrow'>Members &amp; Payments</p>
                    <h2>Member Account Requests</h2>
                    <p className='premium-page__hint'>Review member email and linked Deriv changes without changing their current access.</p>
                </div>
                <button type='button' className='premium-btn premium-btn--ghost' disabled={busy}
                    onClick={() => { resetSelection(); setRevision(value => value + 1); }}>
                    <RefreshCw size={16} aria-hidden='true' /> Refresh requests
                </button>
            </header>

            <div className='member-requests__workspace'>
                <section aria-label='Member account change requests' className='premium-card member-requests__queue'>
                    <header className='member-requests__queue-head'>
                        <h3><ClipboardList size={18} aria-hidden='true' /> Review queue</h3>
                        {data && <span className='member-requests__count'>{data.total} {data.total === 1 ? 'request' : 'requests'}</span>}
                    </header>
                    <div className='member-requests__filters'>
                        <label>Request status
                            <select value={state} disabled={busy} onChange={event => {
                                setPage(1);
                                setState(event.target.value as typeof state);
                                resetSelection();
                            }}>
                                <option value=''>All statuses</option>
                                {Object.entries(memberChangeStateLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                            </select>
                        </label>
                        <label>Request type
                            <select value={kind} disabled={busy} onChange={event => {
                                setPage(1);
                                setKind(event.target.value as typeof kind);
                                resetSelection();
                            }}>
                                <option value=''>All types</option>
                                <option value='email'>Membership email</option>
                                <option value='deriv'>Linked Deriv account</option>
                            </select>
                        </label>
                    </div>

                    {error && <p className='premium-alert premium-alert--error' role='alert'>{error}</p>}
                    {notice && <p className='premium-alert premium-alert--info' role='status'>{notice}</p>}
                    {bulkResults.length > 0 && <details className='member-requests__outcomes' open={bulkResults.some(row => row.outcome !== 'updated')}>
                        <summary>Bulk review results</summary>
                        <ul aria-label='Individual bulk review results'>
                            {bulkResults.map(row => <li key={row.id}>{row.label}: {row.outcome === 'updated'
                                ? 'Review saved' : row.outcome === 'failed' ? 'Could not save the review' : 'No longer eligible'}</li>)}
                        </ul>
                    </details>}
                    {!data && !error && <p role='status'>Loading requests…</p>}
                    {data?.requests.length === 0 && <div className='member-requests__empty'><h4>No requests found.</h4><p>Try another status or request type.</p></div>}

                    {actionable.length > 0 && <div className='member-requests__bulk' aria-label='Bulk review controls'>
                        <label className='member-requests__check'>
                            <input type='checkbox' checked={allSelected} disabled={busy} onChange={event => {
                                resetSelection();
                                setSelected(event.target.checked ? actionable.map(row => row.id) : []);
                            }} /> Select eligible on this page
                        </label>
                        {selectedRows.length > 0 && <div className='member-requests__actions'>
                            <span>{selectedRows.length} selected</span>
                            <button type='button' className='premium-btn premium-btn--primary' disabled={busy || !canBulkApprove} onClick={() => startBulk('approved')}>Approve selected</button>
                            <button type='button' className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => startBulk('rejected')}>Reject selected</button>
                        </div>}
                        {selectedRows.length > 0 && !canBulkApprove && <p>Approval is available only for requests ready for review.</p>}
                        {bulkDecision && <div className='member-requests__review'>
                            <strong>{bulkDecision === 'approved' ? 'Approve' : 'Reject'} {selectedRows.length} selected {selectedRows.length === 1 ? 'request' : 'requests'}?</strong>
                            <label>Reason for this bulk decision
                                <textarea value={reason} maxLength={500} disabled={busy} onChange={event => setReason(event.target.value)} />
                            </label>
                            <div className='member-requests__actions'>
                                <button type='button' className='premium-btn premium-btn--primary' disabled={busy || !reason.trim()} onClick={() => void submit(bulkDecision, true)}>Confirm bulk {bulkDecision === 'approved' ? 'approval' : 'rejection'}</button>
                                <button type='button' className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => { setBulkDecision(undefined); setReason(''); }}>Cancel bulk review</button>
                            </div>
                        </div>}
                    </div>}

                    <ul className='member-requests__list'>
                        {rows.map(row => {
                            const canApprove = eligible(row, 'approved');
                            const canReject = eligible(row, 'rejected');
                            return (
                                <li key={row.id} className='member-requests__item'>
                                    <header className='member-requests__item-head'>
                                        {canReject && <input type='checkbox' aria-label={`Select request for ${memberName(row)} (${row.kind === 'email' ? 'email' : 'Deriv'})`} checked={selected.includes(row.id)}
                                            onChange={() => toggleSelection(row.id)} disabled={busy} />}
                                        <div className='member-requests__name'>
                                            <strong>{memberName(row)}</strong>
                                            {row.member?.display_name && row.member.email && <small>{row.member.email}</small>}
                                        </div>
                                        <span className={'member-requests__status member-requests__status--' + row.state}>{memberChangeStateLabel[row.state]}</span>
                                    </header>
                                    <dl className='member-requests__facts'>
                                        <div><dt>Request</dt><dd>{row.kind === 'email' ? <Mail size={15} aria-hidden='true' /> : <Link2 size={15} aria-hidden='true' />}{row.kind === 'email' ? 'Membership email' : 'Linked Deriv account'}</dd></div>
                                        <div><dt>Requested</dt><dd>{displayDate(row.created_at)} EAT</dd></div>
                                        <div><dt>Started by</dt><dd>{row.initiated_by === 'admin' ? 'Admin' : 'Member'}</dd></div>
                                        {row.requested_email && <div><dt>Requested email</dt><dd>{row.requested_email}</dd></div>}
                                        {row.verified_deriv_ids?.length ? <div><dt>Verified Deriv accounts</dt><dd>{row.verified_deriv_ids.map(id => `••••${id.slice(-4)}`).join(', ')}</dd></div> : null}
                                        {row.reviewed_by && <div><dt>Reviewed by</dt><dd>{row.reviewed_by}{row.review_reason ? `: ${row.review_reason}` : ''}</dd></div>}
                                    </dl>
                                    {canReject && (reviewId === row.id ? (
                                        <div className='member-requests__review'>
                                            <label>Reason<textarea value={reason} maxLength={500} disabled={busy} onChange={event => setReason(event.target.value)} /></label>
                                            <div className='member-requests__actions'>
                                                {canApprove && <button type='button' className='premium-btn premium-btn--primary' disabled={busy || !reason.trim()} onClick={() => void submit('approved')}>Approve</button>}
                                                <button type='button' className='premium-btn premium-btn--ghost' disabled={busy || !reason.trim()} onClick={() => void submit('rejected')}>Reject</button>
                                                <button type='button' className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => choose('')}>Cancel review</button>
                                            </div>
                                        </div>
                                    ) : <button type='button' className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => choose(row.id)}>Review request</button>)}
                                </li>
                            );
                        })}
                    </ul>
                    {data && data.total > PAGE_SIZE && <nav aria-label='Request pages' className='member-requests__pagination'>
                        <button type='button' className='premium-btn premium-btn--ghost' disabled={page === 1 || busy} onClick={() => navigatePage(page - 1)}>Previous</button>
                        <span>Page {page} of {Math.ceil(data.total / PAGE_SIZE)}</span>
                        <button type='button' className='premium-btn premium-btn--ghost' disabled={page * PAGE_SIZE >= data.total || busy} onClick={() => navigatePage(page + 1)}>Next</button>
                    </nav>}
                </section>
                <EmailChangePolicy savedLimit={limit} />
            </div>
        </div>
    );
};
