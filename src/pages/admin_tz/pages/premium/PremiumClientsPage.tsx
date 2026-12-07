import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Ban, PauseCircle, PlayCircle, RefreshCw, ShieldOff, Trash2, XCircle } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';
import { AssistedMemberEmail } from './AssistedMemberEmail';
import { MemberChangeQueue } from './MemberChangeQueue';

type TAccessControls = { trading_paused_at: string | null; access_revoked_at: string | null };
type TAccessChange = 'pause' | 'resume' | 'revoke' | 'reapprove';
type TBulkAction = '' | 'suspend' | 'remove';
type TPlan = { id: string; name: string; is_active: boolean; price: number | null; currency: string | null };

type TClient = {
    id: string;
    email: string;
    display_name: string | null;
    status: string;
    rejection_reason: string | null;
    created_at: string;
    approved_at: string | null;
    last_login_at: string | null;
    access_controls?: TAccessControls | null;
    subscriptions: Array<{ plan_name: string; expires_at: string; status: string; starts_at: string }>;
};

type TClientDetail = {
    profile: TClient;
    trading_enabled: boolean;
    access_controls: TAccessControls | null;
    deriv_identity?: { consecutive_mismatches: number; suspended_at: string | null } | null;
    subscriptions: Array<{ id: string; plan_name: string; starts_at: string; expires_at: string; status: string; source: string; created_at: string }>;
    renewed_claim_ids?: string[];
    payment_claims: Array<{ id: string; method: string; reference: string | null; note: string | null; status: string; claimed_at: string; reviewed_at: string | null; reviewed_by: string | null; reject_reason: string | null }>;
    sessions: Array<{ id: string; status: string; mode: string; symbol: string; trade_count: number; cumulative_pl: number }>;
};

const statusChip = (status: string) => {
    if (status === 'approved') return 'premium-chip--approved';
    if (status === 'pending_approval') return 'premium-chip--pending';
    return 'premium-chip--rejected';
};

const PremiumClientsPage = () => {
    const { localize } = useTranslations();
    const [showChanges, setShowChanges] = useState(false);
    const [clients, setClients] = useState<TClient[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [search, setSearch] = useState('');
    const [sort, setSort] = useState('newest');
    const [checkedIds, setCheckedIds] = useState<string[]>([]);
    const [bulkAction, setBulkAction] = useState<TBulkAction>('');
    const [plans, setPlans] = useState<TPlan[]>([]);
    const [planId, setPlanId] = useState('');
    const [renewClaimId, setRenewClaimId] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [page, setPage] = useState(1);
    const [total, setTotal] = useState(0);
    const [selected, setSelected] = useState<TClientDetail | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const pageSize = 25;

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await premiumAdminAction<{ clients: TClient[]; total: number }>('clients', {
                search,
                status: statusFilter,
                sort,
                page,
                page_size: pageSize,
            });
            if (!response.ok) throw new Error(response.error || 'Failed to load clients');
            setClients((response.data?.clients || []).filter(client => client.status !== 'removed'));
            setTotal(response.data?.total || 0);
        } catch (err) {
            setError((err as Error)?.message || 'Failed to load clients');
        } finally {
            setLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [search, statusFilter, sort, page]);

    useEffect(() => {
        load();
    }, [load]);

    useEffect(() => {
        setCheckedIds([]);
        setBulkAction('');
    }, [search, statusFilter, sort, page]);

    useEffect(() => {
        let live = true;
        void premiumAdminAction<{ plans: TPlan[] }>('list_plans').then(response => {
            if (live && response.ok) setPlans((response.data?.plans || []).filter(plan => plan.is_active));
        }).catch(() => {});
        return () => { live = false; };
    }, []);

    const openDetail = async (userId: string) => {
        const response = await premiumAdminAction<TClientDetail>('client_detail', { user_id: userId });
        if (response.ok) setSelected(response.data);
        else {
            setSelected(null);
            setError(response.error || 'Could not load client permissions.');
        }
    };

    const act = async (
        fn: () => Promise<{ ok: boolean; error?: string; data: unknown }>,
        successMessage: string,
        closeInspector = false
    ) => {
        setBusy(true);
        setNotice('');
        setError('');
        try {
            const response = await fn();
            const result = response.data as { success?: boolean; error?: string } | null;
            if (!response.ok || result?.success === false) throw new Error(response.error || result?.error || 'Action failed');
            setNotice(successMessage);
            if (closeInspector) setSelected(null);
            await load();
            if (!closeInspector && selected?.profile?.id) await openDetail(selected.profile.id);
        } catch (err) {
            setError((err as Error)?.message || 'Action failed');
        } finally {
            setBusy(false);
        }
    };

    const changeAccess = (change: TAccessChange) => {
        if (!selected || busy) return;
        const messages = {
            pause: [
                'Pause new trading? This client keeps Premium access. Open contracts can settle or be sold. Old runs will not restart automatically.',
                'Trading paused. Premium access and settlement are unchanged.',
            ],
            resume: [
                'Allow new trading for this client? Old runs remain stopped.',
                'Trading permission restored for new runs, subject to active membership.',
            ],
            revoke: [
                'Revoke Premium access? This client returns to the public layer and cannot trade until you reapprove. Open positions continue to settle.',
                'Premium access revoked. Reapproval is required.',
            ],
            reapprove: [
                'Reapprove Premium access? Remaining paid time is restored without extending the subscription. Any separate trading pause stays in place.',
                'Revocation cleared. Access is available if the subscription is still active.',
            ],
        } as const;
        if (!window.confirm(localize(messages[change][0]))) return;
        void act(() => premiumAdminAction('client_change_access', {
            user_id: selected.profile.id,
            change,
            request_id: globalThis.crypto?.randomUUID?.(),
        }), localize(messages[change][1]));
    };

    const currentIds = clients.filter(client => client.status !== 'banned').map(client => client.id);
    const checkedClients = clients.filter(client => checkedIds.includes(client.id) && client.status !== 'banned');
    const runBulk = async () => {
        if (busy || !bulkAction || checkedClients.length === 0) return;
        const warning = bulkAction === 'remove'
            ? localize('Remove these memberships? Each client will need to reapply.')
            : localize('Suspend these memberships? Their active subscriptions will be revoked.');
        if (!window.confirm(warning + '\n\n' + checkedClients.map(client => client.email).join('\n'))) return;
        setBusy(true);
        setError('');
        setNotice('');
        const succeeded = new Set<string>();
        const failed: string[] = [];
        try {
            // Use the same permission checks and per-client audits as individual actions.
            for (const client of checkedClients) {
                try {
                    const result = bulkAction === 'remove'
                        ? await premiumAdminAction<{ success?: boolean; error?: string }>('client_remove', { user_id: client.id })
                        : await premiumAdminAction<{ success?: boolean; error?: string }>('set_status', {
                            user_id: client.id, status: 'suspended', reason: 'Suspended by admin in bulk',
                        });
                    if (!result.ok || result.data?.success === false) {
                        throw new Error(result.error || result.data?.error || localize('Action failed'));
                    }
                    succeeded.add(client.id);
                } catch (err) {
                    failed.push(client.email + ': ' + ((err as Error)?.message || localize('Action failed')));
                }
            }
            if (succeeded.size) setNotice(localize('Clients updated:') + ' ' + succeeded.size);
            if (failed.length) setError(localize('Not updated:') + ' ' + failed.join(' · '));
            setCheckedIds(checkedIds.filter(id => !succeeded.has(id)));
            if (selected && succeeded.has(selected.profile.id)) setSelected(null);
            await load();
            if (failed.length) setError(localize('Not updated:') + ' ' + failed.join(' · '));
        } finally {
            setBusy(false);
        }
    };

    const now = Date.now();
    const latestTerm = (selected?.subscriptions || [])
        .filter(sub => ['active', 'expired'].includes(sub.status) && Date.parse(sub.expires_at) <= now)
        .sort((a, b) => Date.parse(b.expires_at) - Date.parse(a.expires_at) || a.id.localeCompare(b.id))[0];
    const canRenew = selected?.profile.status === 'approved' && !selected.access_controls?.access_revoked_at &&
        Boolean(latestTerm) && !(selected?.subscriptions || []).some(sub =>
            ['active', 'pending_start'].includes(sub.status) && Date.parse(sub.expires_at) > now
        );
    const renewalClaims = (selected?.payment_claims || []).filter(claim =>
        claim.status === 'verified' && Boolean(claim.reference?.trim()) && latestTerm &&
        Date.parse(claim.claimed_at) > Date.parse(latestTerm.created_at) &&
        Boolean(claim.reviewed_at && Date.parse(claim.reviewed_at) > Date.parse(latestTerm.created_at)) &&
        !selected?.renewed_claim_ids?.includes(claim.id)
    );
    useEffect(() => {
        setPlanId('');
        setRenewClaimId('');
    }, [selected?.profile.id]);

    const renew = () => {
        const plan = plans.find(item => item.id === planId);
        const claim = renewalClaims.find(item => item.id === renewClaimId);
        if (!selected || !canRenew || !plan || !claim || busy) return;
        if (!window.confirm(localize('Confirm the verified payment covers the selected plan. Start the new term now?') +
            '\n\n' + selected.profile.email + ' · ' + plan.name + ' · ' + (claim.reference || claim.id))) return;
        void act(() => premiumAdminAction('renew_membership', {
            user_id: selected.profile.id, claim_id: claim.id, plan_id: plan.id,
        }), localize('Paid membership renewed. The new term starts now.'));
    };
    const pages = Math.max(1, Math.ceil(total / pageSize));
    useEffect(() => { if (page > pages && !loading) setPage(pages); }, [page, pages, loading]);

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>{localize('Clients')}</h2>
                    <p className='premium-page__hint'>
                        {localize('Manage approval, subscriptions and trading permissions.')}
                    </p>
                </div>
                <button className='premium-btn premium-btn--ghost' onClick={load} disabled={busy}>
                    <RefreshCw size={14} /> {localize('Refresh')}
                </button>
            </div>
            <button type='button' className='premium-btn premium-btn--ghost'
                aria-expanded={showChanges} onClick={() => setShowChanges(value => !value)}>
                {showChanges ? 'Hide member account requests' : 'Member account requests'}
            </button>
            {showChanges && <MemberChangeQueue />}
            {notice && <div className='premium-alert premium-alert--info' role='status'>{notice}</div>}
            {error && <div className='premium-alert premium-alert--error' role='alert'>{error}</div>}
            <div className='premium-filters'>
                <input aria-label={localize('Search email')} placeholder={localize('Search email')} value={search} onChange={e => { setPage(1); setSearch(e.target.value); }} />
                <select aria-label={localize('Filter client status')} value={statusFilter} onChange={e => { setPage(1); setStatusFilter(e.target.value); }}>
                    <option value=''>{localize('All statuses')}</option>
                    <option value='pending_approval'>{localize('Pending approval')}</option>
                    <option value='approved'>{localize('Approved')}</option>
                    <option value='rejected'>{localize('Rejected')}</option>
                    <option value='suspended'>{localize('Suspended')}</option>
                    <option value='banned'>{localize('Banned')}</option>
                </select>
                <select aria-label={localize('Sort clients')} value={sort} onChange={e => { setPage(1); setSort(e.target.value); }}>
                    <option value='newest'>{localize('Newest first')}</option>
                    <option value='oldest'>{localize('Oldest first')}</option>
                    <option value='email'>{localize('Email A–Z')}</option>
                </select>
            </div>
            {checkedClients.length > 0 && (
                <div className='premium-filters' aria-label={localize('Selected client actions')}>
                    <span>{localize('Selected:')} {checkedClients.length}</span>
                    <select aria-label={localize('Bulk action')} value={bulkAction} disabled={busy}
                        onChange={event => setBulkAction(event.target.value as TBulkAction)}>
                        <option value=''>{localize('Choose bulk action')}</option>
                        <option value='suspend'>{localize('Suspend memberships')}</option>
                        <option value='remove'>{localize('Remove memberships')}</option>
                    </select>
                    <button type='button' className='premium-btn premium-btn--secondary' disabled={busy || !bulkAction}
                        onClick={() => void runBulk()}>{localize('Review and apply')}</button>
                    <button type='button' className='premium-btn premium-btn--ghost' disabled={busy}
                        onClick={() => setCheckedIds([])}>{localize('Clear selection')}</button>
                </div>
            )}
            <div className='premium-table-wrap'>
                <table className='premium-table'>
                    <thead>
                        <tr>
                            <th>
                                <input type='checkbox' aria-label={localize('Select all clients on this page')}
                                    checked={currentIds.length > 0 && currentIds.every(id => checkedIds.includes(id))}
                                    disabled={busy || loading || currentIds.length === 0}
                                    onChange={event => setCheckedIds(event.target.checked ? currentIds : [])} />
                            </th>
                            <th>Email</th>
                            <th>Status</th>
                            <th>Trading</th>
                            <th>Subscription</th>
                            <th>Expires</th>
                            <th>Joined</th>
                            <th>{localize('Actions')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading && (
                            <tr><td colSpan={8}>Loading…</td></tr>
                        )}
                        {!loading && clients.length === 0 && (
                            <tr><td colSpan={8}>No clients found.</td></tr>
                        )}
                        {!loading &&
                            clients.map(client => {
                                const now = Date.now();
                                const activeSub = client.subscriptions?.find(s =>
                                    s.status === 'active' && Date.parse(s.starts_at) <= now && Date.parse(s.expires_at) > now
                                );
                                const expired = !activeSub && (client.subscriptions || []).some(sub =>
                                    ['active', 'expired'].includes(sub.status) && Date.parse(sub.expires_at) <= now
                                );
                                const status = client.access_controls?.access_revoked_at ? 'revoked' : client.status;
                                const paused = Boolean(client.access_controls?.trading_paused_at);
                                const canTrade = status === 'approved' && !paused && Boolean(activeSub);
                                const tradingStatus = status === 'revoked' ? 'OFF' : paused ? 'PAUSED' : canTrade ? 'ENABLED' : 'OFF';
                                return (
                                    <tr key={client.id}>
                                        <td><input type='checkbox' aria-label={localize('Select client:') + ' ' + client.email}
                                            disabled={busy || client.status === 'banned'} checked={checkedIds.includes(client.id)}
                                            onChange={event => setCheckedIds(ids => event.target.checked
                                                ? [...ids, client.id] : ids.filter(id => id !== client.id))} /></td>
                                        <td>{client.email}</td>
                                        <td>
                                            <span className={`premium-chip ${statusChip(status)}`}>{status}</span>
                                        </td>
                                        <td>
                                            <span className={`premium-chip ${canTrade ? 'premium-chip--trading-on' : 'premium-chip--trading-off'}`}>
                                                {localize(tradingStatus)}
                                            </span>
                                        </td>
                                        <td>{activeSub ? activeSub.plan_name : expired ? localize('Expired') : '—'}</td>
                                        <td>{activeSub ? new Date(activeSub.expires_at).toLocaleDateString() : '—'}</td>
                                        <td>{new Date(client.created_at).toLocaleDateString()}</td>
                                        <td>
                                            <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => void openDetail(client.id)}>
                                                {localize('Inspect')}
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                    </tbody>
                </table>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
                <button className='premium-btn premium-btn--ghost' disabled={page <= 1} onClick={() => setPage(p => p - 1)}>←</button>
                <span className='premium-page__hint'>Page {page}/{pages}</span>
                <button className='premium-btn premium-btn--ghost' disabled={page >= pages} onClick={() => setPage(p => p + 1)}>→</button>
            </div>

            {selected && (
                <div className='premium-card' style={{ maxWidth: '100%', marginTop: 18 }}>
                    <div className='premium-card__brand'>
                        <span className='premium-brand-mark'>{(selected.profile.email || '?')[0].toUpperCase()}</span>
                        <div>
                            <h3 className='premium-card__title'>{selected.profile.email}</h3>
                            <p className='premium-card__subtitle'>
                                {selected.access_controls?.access_revoked_at ? localize('Access revoked') : selected.profile.status} · joined {new Date(selected.profile.created_at).toLocaleDateString()}
                                {selected.trading_enabled ? ' · Trading enabled'
                                    : selected.access_controls?.trading_paused_at ? ' · Trading paused' : ' · Trading disabled'}
                            </p>
                        </div>
                    </div>

                    {selected.profile.status === 'approved' && !selected.access_controls?.access_revoked_at
                        && !selected.deriv_identity?.suspended_at && (
                        <AssistedMemberEmail key={selected.profile.id} memberId={selected.profile.id} />
                    )}

                    {canRenew && (
                        <section className='premium-section' aria-label={localize('Paid renewal')}>
                            <h3>{localize('Renew expired membership')}</h3>
                            <p className='premium-page__hint'>
                                {localize('Verify a new payment with a receipt reference below, then choose the plan it covers. Renewal starts a new term and preserves access and trading controls.')}
                            </p>
                            {renewalClaims.length === 0 ? (
                                <p className='premium-page__hint'>{localize('No unused verified payment claim for a new term.')}</p>
                            ) : (
                                <div className='premium-filters'>
                                    <label>{localize('Verified payment')} <select value={renewClaimId}
                                        disabled={busy} onChange={event => setRenewClaimId(event.target.value)}>
                                        <option value=''>{localize('Choose verified payment')}</option>
                                        {renewalClaims.map(claim => (
                                            <option key={claim.id} value={claim.id}>
                                                {(claim.reference || claim.method) + ' · ' + new Date(claim.claimed_at).toLocaleDateString()}
                                            </option>
                                        ))}
                                    </select></label>
                                    <label>{localize('Paid term')} <select value={planId} disabled={busy}
                                        onChange={event => setPlanId(event.target.value)}>
                                        <option value=''>{localize('Choose subscription plan')}</option>
                                        {plans.map(plan => <option key={plan.id} value={plan.id}>
                                            {plan.name}{plan.price !== null ? ' · ' + plan.price + ' ' + (plan.currency || '') : ''}
                                        </option>)}
                                    </select></label>
                                    <button className='premium-btn premium-btn--primary' type='button'
                                        disabled={busy || !renewClaimId || !planId}
                                        onClick={renew}>{localize('Renew membership')}</button>
                                </div>
                            )}
                        </section>
                    )}

                    {selected.profile.status === 'approved' && (
                        <section className='premium-section' aria-label={localize('Client access controls')}>
                            <h3>{localize('Access and trading')}</h3>
                            {selected.deriv_identity?.suspended_at && (
                                <p role='status'>
                                    {localize('Premium access was suspended after four consecutive Deriv sign-in mismatches. Reapproving resets the warnings and keeps the original Deriv account linked.')}
                                </p>
                            )}
                            {selected.access_controls?.access_revoked_at ? (
                                <button className='premium-btn premium-btn--primary' disabled={busy} onClick={() => changeAccess('reapprove')}>
                                    <BadgeCheck size={14} /> {localize('Reapprove Premium access')}
                                </button>
                            ) : (
                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                    {selected.access_controls?.trading_paused_at ? (
                                        <button className='premium-btn premium-btn--secondary' disabled={busy} onClick={() => changeAccess('resume')}>
                                            <PlayCircle size={14} /> {localize('Resume trading')}
                                        </button>
                                    ) : (
                                        <button className='premium-btn premium-btn--secondary' disabled={busy} onClick={() => changeAccess('pause')}>
                                            <PauseCircle size={14} /> {localize('Pause trading')}
                                        </button>
                                    )}
                                    <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => changeAccess('revoke')}>
                                        <ShieldOff size={14} /> {localize('Revoke Premium access')}
                                    </button>
                                </div>
                            )}
                        </section>
                    )}
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                        {!selected.access_controls?.access_revoked_at && ['pending_approval', 'rejected', 'suspended'].includes(selected.profile.status) && (
                            <>
                                <button
                                    className='premium-btn premium-btn--primary'
                                    disabled={busy}
                                    onClick={() =>
                                        act(
                                            () => premiumAdminAction('approve_user', { user_id: selected.profile.id }),
                                            'Access approved. Trading is available when the subscription is active.'
                                        )
                                    }
                                >
                                    <BadgeCheck size={14} /> {localize('Approve access')}
                                </button>
                                {selected.profile.status === 'pending_approval' && <button
                                    className='premium-btn premium-btn--ghost'
                                    disabled={busy}
                                    onClick={() =>
                                        act(
                                            () => premiumAdminAction('set_status', { user_id: selected.profile.id, status: 'rejected', reason: 'Rejected by admin' }),
                                            'Application rejected.'
                                        )
                                    }
                                >
                                    <XCircle size={14} /> {localize('Reject')}
                                </button>}
                            </>
                        )}
                        {selected.profile.status === 'approved' && (
                                <button
                                    className='premium-btn premium-btn--ghost'
                                    disabled={busy}
                                    onClick={() =>
                                        act(
                                            () => premiumAdminAction('set_status', { user_id: selected.profile.id, status: 'suspended', reason: 'Suspended by admin' }),
                                            'Account suspended and subscription revoked.'
                                        )
                                    }
                                >
                                    <ShieldOff size={14} /> {localize('Suspend')}
                                </button>
                        )}
                        {!['removed', 'banned'].includes(selected.profile.status) && (
                            <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => {
                                if (!window.confirm(localize('Delete this membership? The client loses access and must reapply.'))) return;
                                void act(() => premiumAdminAction('client_remove', { user_id: selected.profile.id }), localize('Membership removed.'), true);
                            }}>
                                <Trash2 size={14} /> {localize('Remove membership')}
                            </button>
                        )}
                        {selected.profile.status !== 'banned' && (
                            <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => {
                                if (!window.confirm(localize('Permanently ban this client from Premium and block reapplication?'))) return;
                                void act(() => premiumAdminAction('client_ban', { user_id: selected.profile.id }), localize('Client permanently banned.'));
                            }}>
                                <Ban size={14} /> {localize('Ban client')}
                            </button>
                        )}
                    </div>

                    <section className='premium-section'>
                        <h3>{localize('Payment claims')}</h3>
                        {(selected.payment_claims || []).length === 0 && <p className='premium-page__hint'>No claims submitted.</p>}
                        {(selected.payment_claims || []).map(claim => (
                            <div key={claim.id} className='premium-alert premium-alert--info' style={{ alignItems: 'center' }}>
                                <div style={{ flex: 1 }}>
                                    <strong>{claim.method}</strong> · {claim.reference || localize('no reference')} · {claim.status}
                                    {claim.note ? <div className='premium-page__hint'>{claim.note}</div> : null}
                                </div>
                                {claim.status === 'submitted' && (
                                    <>
                                        <button
                                            className='premium-btn premium-btn--secondary'
                                            disabled={busy}
                                            onClick={() => {
                                                if (!window.confirm(localize('Confirm you verified this payment independently against the actual receipt or transfer.'))) return;
                                                void act(
                                                    () => premiumAdminAction('review_claim', { claim_id: claim.id, outcome: 'verified' }),
                                                    'Payment marked verified. Choose the paid term to renew an expired membership.'
                                                );
                                            }}
                                        >
                                            {localize('Verify')}
                                        </button>
                                        <button
                                            className='premium-btn premium-btn--ghost'
                                            disabled={busy}
                                            onClick={() =>
                                                act(
                                                    () => premiumAdminAction('review_claim', { claim_id: claim.id, outcome: 'rejected', reason: 'Rejected by admin' }),
                                                    'Payment claim rejected.'
                                                )
                                            }
                                        >
                                            {localize('Reject')}
                                        </button>
                                    </>
                                )}
                            </div>
                        ))}
                    </section>

                    <section className='premium-section'>
                        <h3>{localize('Subscriptions')}</h3>
                        {(selected.subscriptions || []).map(sub => (
                            <div key={sub.id} className='premium-alert premium-alert--info' style={{ alignItems: 'center' }}>
                                <div style={{ flex: 1 }}>
                                    <strong>{sub.plan_name}</strong> · {sub.status} · {new Date(sub.starts_at).toLocaleDateString()} →{' '}
                                    {new Date(sub.expires_at).toLocaleDateString()} ({sub.source})
                                </div>
                                {selected.profile.status === 'approved' && !selected.access_controls?.access_revoked_at &&
                                    sub.status === 'active' && Date.parse(sub.starts_at) <= now && Date.parse(sub.expires_at) > now && (
                                    <>
                                        <button
                                            className='premium-btn premium-btn--ghost'
                                            disabled={busy}
                                            onClick={() =>
                                                act(
                                                    () => premiumAdminAction('extend_subscription', { subscription_id: sub.id, unit: 'week', count: 1, request_id: globalThis.crypto?.randomUUID?.(), reason: '1-week extension' }),
                                                    'Extended by 1 week.'
                                                )
                                            }
                                        >
                                            +1 {localize('week')}
                                        </button>
                                        <button
                                            className='premium-btn premium-btn--ghost'
                                            disabled={busy}
                                            onClick={() =>
                                                act(
                                                    () => premiumAdminAction('extend_subscription', { subscription_id: sub.id, unit: 'month', count: 1, request_id: globalThis.crypto?.randomUUID?.(), reason: '1-month extension' }),
                                                    'Extended by 1 month.'
                                                )
                                            }
                                        >
                                            +1 {localize('month')}
                                        </button>
                                        <button
                                            className='premium-btn premium-btn--ghost'
                                            disabled={busy}
                                            onClick={() =>
                                                act(
                                                    () => premiumAdminAction('extend_subscription', { subscription_id: sub.id, unit: 'year', count: 1, request_id: globalThis.crypto?.randomUUID?.(), reason: '1-year extension' }),
                                                    'Extended by 1 year.'
                                                )
                                            }
                                        >
                                            +1 {localize('year')}
                                        </button>
                                    </>
                                )}
                            </div>
                        ))}
                    </section>

                    <section className='premium-section'>
                        <h3>{localize('Bot sessions')}</h3>
                        <p className='premium-page__hint'>{selected.sessions?.length || 0}</p>
                    </section>

                    <div className='premium-card__actions'>
                        <button className='premium-btn premium-btn--ghost' onClick={() => setSelected(null)}>
                            {localize('Close inspector')}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default PremiumClientsPage;
