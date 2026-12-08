import { useEffect, useState } from 'react';
import { premiumRequest } from '@/utils/premium/api';
import { usePremiumAccess } from './premium-context';
import './settlement-activity.scss';

type Settlement = {
    id: string; layer: string; settledAt: string; stake: number | null; profit: number; layerProfit: number;
    currency: string; symbol: string | null; contractType: string | null; sold: boolean; action: string; nextEntry: string | null;
};
type Props = { loginid?: string; lab: 'trading' | 'signal'; gold?: boolean; active?: boolean; refreshVersion?: number };

const storageKey = (profile: string, account: string, lab: string, variant: string) =>
    ['premium-settlement-hidden-v1', profile, account, lab, variant].join(':');
function readHidden(key: string) {
    try {
        const ids: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
        return new Set<string>(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []);
    } catch { return new Set<string>(); }
}
const money = (amount: number | null, currency: string, signed = false) => {
    if (amount == null) return 'Not recorded';
    const value = Number(amount);
    if (!Number.isFinite(value)) return 'Not recorded';
    return `${signed && value > 0 ? '+' : ''}${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
};

export function SettlementActivity({ loginid, lab, gold, active = true, refreshVersion }: Props) {
    const { state, me } = usePremiumAccess();
    const profile = me?.profile.id;
    if (!loginid || !profile || state !== 'approved' || !active) return null;
    const variant = gold ? 'gold' : 'standard';
    const key = storageKey(profile, loginid, lab, variant);
    return <SettlementList key={key} storage={key} loginid={loginid} lab={lab} variant={variant} refreshVersion={refreshVersion} />;
}

function SettlementList({ storage, loginid, lab, variant, refreshVersion }: {
    storage: string; loginid: string; lab: Props['lab']; variant: string; refreshVersion?: number;
}) {
    const [hidden, setHidden] = useState(() => readHidden(storage));
    const [rows, setRows] = useState<Settlement[]>([]);
    const [error, setError] = useState(false);
    const [visibleCount, setVisibleCount] = useState(5);
    const [selection, setSelection] = useState<Set<string> | null>(null);
    const [lastBulkRemoval, setLastBulkRemoval] = useState<string[]>([]);

    useEffect(() => {
        let cancelled = false;
        let fetching = false;
        let timer: number | undefined;
        async function load() {
            window.clearTimeout(timer);
            if (cancelled || fetching || document.hidden) return;
            fetching = true;
            try {
                const result = await premiumRequest<{ settlements: Settlement[] }>('/settlement-activity', { query: { loginid, lab, variant } });
                if (cancelled) return;
                if (result.ok && Array.isArray(result.data?.settlements)) {
                    setRows(result.data.settlements);
                    setError(false);
                } else {
                    setError(true);
                    if ([401, 403].includes(result.status)) setRows([]);
                }
            } finally {
                fetching = false;
                if (!cancelled && !document.hidden) timer = window.setTimeout(() => void load(), 15_000);
            }
        }
        const refresh = () => { void load(); };
        const syncHidden = (event: StorageEvent) => { if (event.key === storage) setHidden(readHidden(storage)); };
        refresh();
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('storage', syncHidden);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', refresh);
            window.removeEventListener('storage', syncHidden);
        };
    }, [storage, loginid, lab, variant, refreshVersion]);

    const shown = rows.filter(row => !hidden.has(row.id));
    const selected = shown.filter(row => selection?.has(row.id)).map(row => row.id);
    const allSelected = shown.length > 0 && selected.length === shown.length;
    if (!shown.length && !error && !lastBulkRemoval.length) return null;

    const updateHidden = (update: (ids: Set<string>) => void) => {
        const next = new Set([...hidden, ...readHidden(storage)]);
        update(next);
        try { localStorage.setItem(storage, JSON.stringify([...next].slice(-500))); } catch { /* still updates this view */ }
        setHidden(next);
    };
    const removeSelected = () => {
        if (!selected.length) return;
        updateHidden(ids => selected.forEach(id => ids.add(id)));
        setLastBulkRemoval(selected);
        setSelection(null);
    };
    const undoBulkRemoval = () => {
        updateHidden(ids => lastBulkRemoval.forEach(id => ids.delete(id)));
        setLastBulkRemoval([]);
    };
    const toggleSelection = (id: string) => {
        setSelection(current => {
            if (!current) return current;
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    return <section className='premium-settlement-activity' aria-label='Recent settlements'>
        <header>
            <h3>Recent settlements</h3>
            {shown.length > 0 && !selection && <button type='button' className='premium-settlement-activity__remove'
                onClick={() => setSelection(new Set())}>Select settlements</button>}
        </header>
        {error && <p role='status'>Could not refresh recent settlements.</p>}
        {!!lastBulkRemoval.length && <div className='premium-settlement-activity__selection'>
            <p role='status'>{lastBulkRemoval.length} {lastBulkRemoval.length === 1 ? 'settlement' : 'settlements'} hidden.</p>
            <button type='button' className='premium-settlement-activity__remove' onClick={undoBulkRemoval}>Undo</button>
        </div>}
        {selection && shown.length > 0 && <div className='premium-settlement-activity__selection'>
            <button type='button' className='premium-settlement-activity__remove'
                onClick={() => setSelection(allSelected ? new Set() : new Set(shown.map(row => row.id)))}>
                {allSelected ? 'Deselect all' : 'Select all'} {!allSelected && `(${shown.length})`}
            </button>
            <button type='button' className='premium-settlement-activity__remove'
                onClick={removeSelected} disabled={!selected.length}>Remove selected{selected.length ? ` (${selected.length})` : ''}</button>
            <button type='button' className='premium-settlement-activity__remove' onClick={() => setSelection(null)}>Cancel selection</button>
        </div>}
        {shown.slice(0, visibleCount).map(row => {
            const direction = row.contractType === 'CALL' ? 'Rise' : row.contractType === 'PUT' ? 'Fall' : row.contractType;
            const title = [row.symbol, direction].filter(Boolean).join(' · ') || 'Contract';
            return <article key={row.id} className='premium-settlement-activity__card'>
                <header>
                    <strong>{title}</strong>
                    {selection ? <label className='premium-settlement-activity__check'>
                        <input type='checkbox' checked={selection.has(row.id)} onChange={() => toggleSelection(row.id)}
                            aria-label={`Select settlement: ${title}, layer ${row.layer}, ${new Date(row.settledAt).toLocaleString()}`} />
                        Select
                    </label> : <button type='button' className='premium-settlement-activity__remove'
                        onClick={() => updateHidden(ids => ids.add(row.id))}
                        aria-label={`Remove settlement: ${title}, layer ${row.layer}`}>Remove</button>}
                </header>
                <p className='premium-settlement-activity__meta'>Layer {row.layer} · {row.sold ? 'Resold' : 'Settled'}{' '}
                    <time dateTime={row.settledAt}>{new Date(row.settledAt).toLocaleString()}</time>
                </p>
                <dl>
                    <div><dt>Stake</dt><dd>{money(row.stake, row.currency)}</dd></div>
                    <div><dt>Realized P&amp;L</dt><dd>{money(row.profit, row.currency, true)}</dd></div>
                    <div><dt>Layer P&amp;L to date</dt><dd>{money(row.layerProfit, row.currency, true)}</dd></div>
                </dl>
                <p className='premium-settlement-activity__action'><strong>Server action:</strong> {row.action}
                    {row.nextEntry && <> · <time dateTime={row.nextEntry}>{new Date(row.nextEntry).toLocaleString()}</time></>}
                </p>
            </article>;
        })}
        {shown.length > visibleCount && <button type='button' className='premium-settlement-activity__remove'
            onClick={() => setVisibleCount(count => count + 5)}>Show more settlements</button>}
    </section>;
}
