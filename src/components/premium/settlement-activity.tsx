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
    if (!shown.length && !error) return null;
    const dismiss = (id: string) => {
        const next = new Set([...hidden, ...readHidden(storage), id]);
        try { localStorage.setItem(storage, JSON.stringify([...next].slice(-500))); } catch { /* still hides in this view */ }
        setHidden(next);
    };

    return <section className='premium-settlement-activity' aria-label='Recent settlements'>
        <h3>Recent settlements</h3>
        {error && <p role='status'>Could not refresh recent settlements.</p>}
        {shown.slice(0, visibleCount).map(row => {
            const direction = row.contractType === 'CALL' ? 'Rise' : row.contractType === 'PUT' ? 'Fall' : row.contractType;
            const title = [row.symbol, direction].filter(Boolean).join(' · ') || 'Contract';
            return <article key={row.id} className='premium-settlement-activity__card'>
                <header>
                    <strong>{title}</strong>
                    <button type='button' className='premium-settlement-activity__remove' onClick={() => dismiss(row.id)}
                        aria-label={`Remove settlement: ${title}, layer ${row.layer}`}>Remove</button>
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
