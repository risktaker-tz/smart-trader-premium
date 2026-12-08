import { Activity, Blocks, BookOpen, BookOpenCheck, ChartCandlestick, ChartNoAxesCombined, NotebookTabs, Radar } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { useMaterialsVisibility } from '@/components/premium/materials/useMaterialsVisibility';
import { SettlementActivity } from '@/components/premium/settlement-activity';
import { usePremiumAccess } from '@/components/premium/premium-context';
import { premiumRequest } from '@/utils/premium/api';
import { supabase } from '@/utils/supabase/client';
import { SIGNAL_LAB_BRAND_PREVIEW } from './brand-first-frame';
import './signal-lab.scss';

type Direction = 'CALL' | 'PUT';
type Settings = Record<string, string | number | boolean | null>;
type Mode = 'synchronized' | 'force_sync';
const durationUnits = { s: 'Seconds', m: 'Minutes', h: 'Hours', d: 'Days' } as const;
type DurationUnit = keyof typeof durationUnits;
const secondsPerUnit: Record<DurationUnit, number> = { s: 1, m: 60, h: 3600, d: 86400 };
const MIN_DURATION_SECONDS = 300;
const MAX_DURATION_SECONDS = 31536000;
const isDurationUnit = (value: string): value is DurationUnit => Object.prototype.hasOwnProperty.call(durationUnits, value);
type Signal = {
    id: string; revision: number; market_symbol: string; contract_family: string; direction: Direction;
    duration_value: number; duration_unit: string; entry_at: string; closes_at: string; suggested_settings: Settings;
};
type Feed = { signals: Signal[]; has_more: boolean };
type Group = {
    independent_limits?: boolean;
    id: string; signal_id: string; connection_id: string; trade_limit: number; take_profit: number | null;
    stop_loss: number | null; stop_reason: string | null;
};
type Layer = {
    session_id: string; group_id: string; signal_id?: string;
    request_id: string; arm_confirmed: boolean;
    session: { loginid: string; is_virtual: boolean; symbol: string; contract_type: string; status: string;
        scheduled_entry: string | null; duration_seconds?: number; force_sync?: boolean; trade_count: number; cumulative_pl: number; currency: string; stop_reason: string | null; last_error: string | null; };
    open_contract: { id?: string; expiry_time: string | null; stake: number } | null;
};
type RunsCursor = { created_at: string; session_id: string };
type Runs = { groups: Group[]; layers: Layer[]; recent?: Layer[]; has_more: boolean; next_cursor?: RunsCursor | null };
type Connection = { id: string; loginid: string; is_virtual: boolean; currency: string; status: string };

const time = (value: string) => new Date(value).toLocaleString();
const side = (value: string) => value === 'CALL' ? 'Rise' : 'Fall';
const timeframe = (value: number, unit: string) => {
    const names: Record<string, string> = { s: 'second', m: 'minute', h: 'hour', d: 'day' };
    const name = names[unit];
    return name ? value + ' ' + name + (value === 1 ? '' : 's') : value + ' ' + unit;
};
const label = (family: string) => family === 'rise_fall_boom_crash' ? 'Rise/Fall for Boom & Crash Indices' : 'Rise/Fall';
const newId = () => {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
};
type Pending = { id: string; payload: Record<string, unknown> };
const readPending = (key: string): Pending | undefined => {
    try {
        const item = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        return typeof item?.id === 'string' && item?.payload?.action === 'start' ? item : undefined;
    } catch { return undefined; }
};
const isTerminal = (state: string) => ['stopped', 'completed', 'suspended', 'error'].includes(state);
const messageByReason: Record<string, string> = {
    rise_fall_start_expired: 'Entry window missed',
    signal_force_waiting_boundary: 'Waiting for the next eligible entry boundary',
    signal_force_sync_window_too_short: 'Not enough time remained to place the synchronized entry',
    rise_fall_link: 'Linked account unavailable',
    rise_fall_connection: 'Waiting for Deriv to reconnect before entry',
    rise_fall_relink: 'Reconnect the original Deriv account before starting again',
    rise_fall_sync_rejected: 'Deriv rejected the synchronized expiry',
    rise_fall_quote_rejected: 'Deriv rejected the quote',
    manual_stop: 'Stopped by you',
    manual_sale: 'Sold before expiry',
    take_profit: 'Take profit reached',
    stop_loss: 'Stop loss reached',
    trade_limit: 'Trade limit reached',
    purchase_control_or_limit: 'New entry blocked by permissions or shared limits',
    buy_outcome_unknown: 'Purchase outcome needs review; no retry was sent',
};
// A stopped run can still have an open position until the broker settles it.
const showLiveLayer = (layer: Layer) => Boolean(layer.open_contract) || !isTerminal(layer.session.status);

const layerState = (layer: Layer, now: number) => {
    if (layer.open_contract) return layer.open_contract.expiry_time && Date.parse(layer.open_contract.expiry_time) <= now
        ? 'Awaiting settlement' : 'Open';
    if (layer.arm_confirmed === false) return 'Entry not confirmed';
    if (layer.session.status === 'waiting_contract') return 'Waiting for Deriv';
    return 'Waiting for entry';
};

const LiveTradesClock = createContext<number>(0);

function LiveTradesClockProvider({ lastExpiry, children }: { lastExpiry: number; children: ReactNode }) {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        let timer: number | undefined;
        const update = () => {
            window.clearTimeout(timer);
            if (document.hidden) return;
            const current = Date.now();
            setNow(current);
            if (current < lastExpiry) timer = window.setTimeout(update, Math.min(1000, lastExpiry - current));
        };
        update();
        document.addEventListener('visibilitychange', update);
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', update);
        };
    }, [lastExpiry]);
    return <LiveTradesClock.Provider value={now}>{children}</LiveTradesClock.Provider>;
}

const durationFromSeconds = (seconds: number) => {
    const unit = (['d', 'h', 'm', 's'] as const).find(value => seconds % secondsPerUnit[value] === 0) ?? 's';
    return timeframe(seconds / secondsPerUnit[unit], unit);
};

const countdown = (expiry: number, now: number) => {
    const total = Math.max(0, Math.ceil((expiry - now) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = String(Math.floor(total / 60) % 60).padStart(2, '0');
    const seconds = String(total % 60).padStart(2, '0');
    return hours ? hours + ':' + minutes + ':' + seconds : minutes + ':' + seconds;
};

function LiveLayerDetails({ layer }: { layer: Layer }) {
    const now = useContext(LiveTradesClock);
    const { session, open_contract: position } = layer;
    const status = layerState(layer, now);
    const expiry = Date.parse(position?.expiry_time ?? '');
    const scheduledEntry = Date.parse(session.scheduled_entry ?? '');
    return <div>
        <strong>{session.symbol} · {side(session.contract_type)}</strong>
        <div className='signal-lab__layer-badges'>
            <span className='signal-lab__layer-status' data-open={status === 'Open'}>{status}</span>
            {session.force_sync && status === 'Open' && <span className='signal-lab__layer-status'>Force Sync</span>}
            {Number.isFinite(expiry) && expiry > now && <span className='signal-lab__layer-timer' role='timer'
                aria-label='Time until Deriv contract expiry'>{countdown(expiry, now)} remaining</span>}
        </div>
        <dl className='signal-lab__layer-details'>
            <div><dt>Layer ID</dt><dd title={layer.session_id}>{layer.session_id.slice(-8)}</dd></div>
            {Number.isSafeInteger(session.duration_seconds) && session.duration_seconds! > 0 &&
                <div><dt>Timeframe</dt><dd>{durationFromSeconds(session.duration_seconds!)}</dd></div>}
            {position && Number.isFinite(position.stake) && <div><dt>Stake</dt><dd>{formatResale(position.stake, session.currency)}</dd></div>}
            {position?.expiry_time && Number.isFinite(expiry) &&
                <div><dt>Contract expiry</dt><dd><time dateTime={position.expiry_time}>{time(position.expiry_time)}</time></dd></div>}
            {!position && !isTerminal(session.status) && session.scheduled_entry && Number.isFinite(scheduledEntry) &&
                <div><dt>Scheduled entry</dt><dd><time dateTime={session.scheduled_entry}>{time(session.scheduled_entry)}</time></dd></div>}
        </dl>
        {session.stop_reason && <p>{messageByReason[session.stop_reason] ?? 'Layer stopped.'}</p>}
        {session.last_error && messageByReason[session.last_error] && <p>{messageByReason[session.last_error]}</p>}
    </div>;
}

type SaleFence = 'sending' | 'sold' | 'unknown';
type ResaleOffer =
    | { kind: 'offered'; gross: number; offerId: string; expires: number }
    | { kind: 'unavailable' };

const formatResale = (value: number, currency: string, signed = false) => {
    const amount = Math.abs(value) < 1e-8 ? 0 : value;
    try {
        return new Intl.NumberFormat(undefined, {
            style: 'currency', currency, currencyDisplay: 'code', maximumFractionDigits: 8,
            signDisplay: signed ? 'always' : 'auto',
        }).format(amount);
    } catch {
        return `${signed && amount >= 0 ? '+' : ''}${amount.toFixed(2)} ${currency}`;
    }
};

function LayerResale({ layerId, contractId, expiresAt, stake, currency, loginid, refreshVersion, fence, setFence, refreshLayer }: {
    layerId: string; contractId: string; expiresAt: number; stake: number; currency: string; loginid: string;
    refreshVersion: number; fence?: SaleFence;
    setFence: (id: string, fence?: SaleFence) => void; refreshLayer: () => Promise<void>;
}) {
    const [offerState, setOffer] = useState<{ offer: ResaleOffer; refreshVersion: number }>();
    const offer = offerState?.refreshVersion === refreshVersion ? offerState.offer : undefined;
    const [checking, setChecking] = useState(false);
    const [reviewingOffer, setReviewingOffer] = useState<string>();
    const [saleError, setSaleError] = useState('');
    const [closed, setClosed] = useState(() => expiresAt <= Date.now());
    const offerPanel = useRef<HTMLDivElement>(null);
    const checkedVersion = useRef<number>();
    const requested = useRef(false);
    const sale = useRef(false);

    useEffect(() => {
        let timer: number | undefined;
        const checkExpiry = () => {
            const delay = expiresAt - Date.now();
            setClosed(delay <= 0);
            if (delay > 0) timer = window.setTimeout(checkExpiry, Math.min(delay, 2_147_483_647));
        };
        checkExpiry();
        return () => window.clearTimeout(timer);
    }, [expiresAt]);

    useEffect(() => {
        if (offer?.kind !== 'offered') return;
        const timer = window.setTimeout(() => setOffer(current => current?.offer === offer ? {
            ...current, offer: { kind: 'unavailable' },
        } : current), Math.max(0, offer.expires - Date.now()));
        return () => window.clearTimeout(timer);
    }, [offer]);

    const checkResale = useCallback(async () => {
        if (requested.current || checkedVersion.current === refreshVersion || closed || Date.now() >= expiresAt || fence) return;
        requested.current = true;
        checkedVersion.current = refreshVersion;
        setChecking(true);
        setOffer(undefined);
        setReviewingOffer(undefined);
        setSaleError('');
        const update = (next: ResaleOffer) => setOffer({ offer: next, refreshVersion });
        try {
            const result = await premiumRequest<{ quote?: { sell_price: number } | null; offer_id?: string; code?: string }>(
                '/signal-lab-runs', { method: 'POST', body: { action: 'resale_quote', id: layerId,
                    contract_id: contractId, account_loginid: loginid } }
            );
            const gross = result.data?.quote?.sell_price;
            const offerId = result.data?.offer_id;
            if (result.data?.code === 'sale_outcome_unknown') {
                setFence(contractId, 'unknown');
            } else if (result.ok && typeof gross === 'number' && Number.isFinite(gross) && gross > 0 &&
                offerId && Number.isFinite(stake)) {
                const expires = Math.min(expiresAt, Date.now() + 20_000);
                update(expires > Date.now() ? { kind: 'offered', gross, offerId, expires } : { kind: 'unavailable' });
            } else {
                update({ kind: 'unavailable' });
            }
        } catch {
            update({ kind: 'unavailable' });
        } finally { requested.current = false; setChecking(false); }
    }, [closed, contractId, expiresAt, fence, layerId, loginid, refreshVersion, setFence, stake]);

    useEffect(() => {
        const panel = offerPanel.current;
        if (!panel || checkedVersion.current === refreshVersion || checking || closed || fence) return;
        const lookup = () => { if (!document.hidden) void checkResale(); };
        if (typeof IntersectionObserver === 'undefined') {
            // Older browsers: check only in-view rows, also on scroll.
            const checkVisible = () => {
                const rect = panel.getBoundingClientRect();
                if (rect.bottom >= 0 && rect.top < window.innerHeight) lookup();
            };
            const timer = window.setTimeout(checkVisible, 0);
            document.addEventListener('scroll', checkVisible, true);
            return () => {
                window.clearTimeout(timer);
                document.removeEventListener('scroll', checkVisible, true);
            };
        }
        let timer: number | undefined;
        const observer = new IntersectionObserver(([entry]) => {
            window.clearTimeout(timer);
            if (!entry?.isIntersecting) return;
            // Skip rows which pass through the viewport during a quick scroll.
            timer = window.setTimeout(lookup, 450);
        });
        observer.observe(panel);
        return () => { window.clearTimeout(timer); observer.disconnect(); };
    }, [checkResale, checking, closed, fence, refreshVersion]);

    async function confirmSale() {
        if (sale.current || fence || checking || closed || offer?.kind !== 'offered' || offer.gross <= 0 ||
            !offer.offerId || reviewingOffer !== offer.offerId || Date.now() >= Math.min(offer.expires, expiresAt)) return;
        sale.current = true;
        setFence(contractId, 'sending');
        setOffer(undefined);
        try {
            const result = await premiumRequest<{ sold: boolean; code?: string }>('/signal-lab-runs', {
                method: 'POST', body: { action: 'resale_sell', id: layerId, contract_id: contractId,
                    account_loginid: loginid, offer_id: offer.offerId, price: offer.gross },
            });
            if (result.ok && result.data?.sold === true) {
                setFence(contractId, 'sold');
            } else if (result.status === 409 && result.data?.code !== 'sale_outcome_unknown') {
                setFence(contractId, undefined);
                setOffer({ refreshVersion, offer: { kind: 'unavailable' } });
                setSaleError('The offer changed. Refresh before trying again.');
            } else if (result.data?.code === 'sale_outcome_unknown' || result.ok || result.status === 0 || result.status >= 500) {
                setFence(contractId, 'unknown');
            } else {
                setFence(contractId, undefined);
                setOffer({ refreshVersion, offer: { kind: 'unavailable' } });
                setSaleError('The sale was not confirmed.');
            }
        } catch {
            setFence(contractId, 'unknown');
        } finally {
            sale.current = false;
            // Read-only: never retry or repeat a sale when checking the outcome.
            await refreshLayer();
        }
    }

    if (fence || closed) return fence && <p className='signal-lab__resale' role='status'>
        {fence === 'sending' ? 'Confirming sale…' : fence === 'sold' ? 'Sale confirmed. Updating your trades…'
            : 'Sale could not be confirmed. Check this contract’s status in Deriv before taking another action.'}
    </p>;

    return <div ref={offerPanel} className='signal-lab__resale'>
        {offer?.kind === 'offered' ? (reviewingOffer === offer.offerId ? <>
            <p>Deriv resale price: {formatResale(offer.gross, currency)}. Profit/loss: {formatResale(offer.gross - stake, currency, true)}.</p>
            <p>Confirming sells this contract at this offer or better and stops only this layer.</p>
            <div className='signal-lab__layer-actions'>
                <button type='button' className='premium-btn premium-btn--primary' onClick={() => void confirmSale()}>Confirm sale</button>
                <button type='button' className='premium-btn premium-btn--ghost' onClick={() => setReviewingOffer(undefined)}>Cancel</button>
            </div>
        </> : <button type='button' className='premium-btn premium-btn--ghost'
            onClick={() => setReviewingOffer(offer.offerId)}>Resale offer: {formatResale(offer.gross - stake, currency, true)}</button>
        ) : <button type='button' className='premium-btn premium-btn--ghost' disabled aria-busy={checking}>
            {offer ? 'Resale offer not available' : 'Loading resale offer…'}
        </button>}
        {saleError && <p role='alert'>{saleError}</p>}
    </div>;
}

export type SignalLabWorkspace = 'bot-builder' | 'trading-lab' | 'signal-lab' | 'tradingview' | 'guides' | 'materials' | 'trading-journal';
const carouselCards = [
    { workspace: 'bot-builder', title: 'Bot Builder', detail: 'Build your bot' },
    { workspace: 'trading-lab', title: 'Trading Lab', detail: 'Choose and configure trades' },
    { workspace: 'signal-lab', title: 'Signal Lab', detail: 'View trading signals' },
    { workspace: 'tradingview', title: 'TradingView', detail: 'Explore charts' },
    { workspace: 'guides', title: 'Guides', detail: 'Learn how Premium works' },
    { workspace: 'materials', title: 'Extra Learning Materials', detail: 'Explore member resources' },
    { workspace: 'trading-journal', title: 'Trading Journal', detail: 'Review your trading activity' },
] as const;
const premiumBasePath = process.env.PREMIUM_BASE_PATH || '/premium';
const standaloneArtworkPath = `${premiumBasePath}/static/premium-home-icons`;
const materialsArtwork = `${premiumBasePath}/static/signal-lab/carousel-materials.webp`;
const brandArtwork = `${premiumBasePath}/custom-logos/gilded-porcelain-full-transparent.png`;
const artworkByWorkspace: Record<SignalLabWorkspace, { source: string; icon: LucideIcon }> = {
    'bot-builder': { source: `${standaloneArtworkPath}/bot-builder.webp`, icon: Blocks },
    'trading-lab': { source: `${standaloneArtworkPath}/trading-lab.webp`, icon: ChartCandlestick },
    'signal-lab': { source: `${standaloneArtworkPath}/signal-lab.webp`, icon: Radar },
    tradingview: { source: `${standaloneArtworkPath}/tradingview.webp`, icon: ChartNoAxesCombined },
    guides: { source: `${standaloneArtworkPath}/guides.webp`, icon: BookOpen },
    materials: { source: materialsArtwork, icon: NotebookTabs },
    'trading-journal': { source: `${standaloneArtworkPath}/trading-journal.svg`, icon: BookOpenCheck },
};
const visibleCarouselCards = (showMaterials: boolean) =>
    showMaterials ? carouselCards : carouselCards.filter(card => card.workspace !== 'materials');

function preloadArtwork(source: string) {
    const image = new Image();
    const decoded = new Promise<boolean>(resolve => {
        const finish = (ok: boolean) => {
            image.onload = null;
            image.onerror = null;
            resolve(ok);
        };
        image.onload = () => {
            if (!image.naturalWidth) return finish(false);
            if (typeof image.decode !== 'function') return finish(true);
            // Decode before attaching the artwork to a rotating slide, but never hold the slide.
            void Promise.resolve().then(() => image.decode()).then(() => finish(true), () => finish(false));
        };
        image.onerror = () => finish(false);
        image.decoding = 'async';
        image.src = source;
    });
    // Keep decoded artwork warm for repeat rotations.
    return { image, decoded };
}

function useGalleryArtwork(active: boolean, showMaterials: boolean) {
    const cache = useRef(new Map<string, ReturnType<typeof preloadArtwork>>());
    const [ready, setReady] = useState<ReadonlySet<string>>(() => new Set());

    useEffect(() => {
        if (!active) return;
        let mounted = true;
        const subscribed = new Set<string>();
        const warm = () => {
            if (document.visibilityState === 'hidden') return;
            const sources = [brandArtwork, ...visibleCarouselCards(showMaterials)
                .map(card => artworkByWorkspace[card.workspace].source)];
            for (const source of sources) {
                if (subscribed.has(source)) continue;
                subscribed.add(source);
                const existing = cache.current.get(source);
                const preload = existing ?? preloadArtwork(source);
                if (!existing) cache.current.set(source, preload);
                void preload.decoded.then(ok => {
                    if (!ok) {
                        // No retries on rotation; a later activation can retry a transient failure.
                        if (cache.current.get(source) === preload) cache.current.delete(source);
                        return;
                    }
                    if (mounted) setReady(current => current.has(source) ? current : new Set([...current, source]));
                });
            }
        };
        warm();
        document.addEventListener('visibilitychange', warm);
        return () => {
            mounted = false;
            document.removeEventListener('visibilitychange', warm);
        };
    }, [active, showMaterials]);

    return ready;
}

function WorkspaceArtwork({ workspace, enabled }: { workspace: SignalLabWorkspace; enabled: boolean }) {
    const { source, icon: Icon } = artworkByWorkspace[workspace];
    const [failed, setFailed] = useState(false);
    const ready = enabled && !failed;
    return (
        <span aria-hidden='true' className={`signal-lab__workspace-icon signal-lab__workspace-icon--${workspace}`}
            data-artwork={ready ? 'ready' : 'fallback'}>
            {ready ? (
                <img src={source} alt='' draggable={false} onError={() => setFailed(true)} />
            ) : (
                <Icon className='signal-lab__artwork-fallback' focusable='false' strokeWidth={1.5} />
            )}
        </span>
    );
}

const workspaceArt = (workspace: SignalLabWorkspace, sourceReady: (source: string) => boolean) => (
    <WorkspaceArtwork key={workspace} workspace={workspace} enabled={sourceReady(artworkByWorkspace[workspace].source)} />
);
const workspaceText = (card: typeof carouselCards[number]) => (
    <><span className='signal-lab__workspace-copy'><strong>{card.title}</strong><span>{card.detail}</span></span>
        <span className='signal-lab__workspace-arrow' aria-hidden='true'>›</span></>
);
function GalleryBrandMark({ enabled }: { enabled: boolean }) {
    const [paintable, setPaintable] = useState(false);
    const [failed, setFailed] = useState(false);
    const checkCachedImage = useCallback((image: HTMLImageElement | null) => {
        if (image?.complete && image.naturalWidth > 0) setPaintable(true);
    }, []);
    const className = 'signal-lab__brand-artwork';
    const ready = enabled && paintable && !failed;
    return (
        <>
            {enabled && !failed && (
                <img className={className} data-brand-artwork={ready ? 'ready' : 'pending'} src={brandArtwork} alt='' draggable={false}
                    ref={checkCachedImage} onLoad={event => setPaintable(event.currentTarget.naturalWidth > 0)}
                    onError={() => setFailed(true)} />
            )}
            {!ready && <img className={className} data-brand-preview='true'
                src={SIGNAL_LAB_BRAND_PREVIEW} aria-hidden='true' alt='' draggable={false} />}
        </>
    );
}

const premiumLogoSlide = (sourceReady: (source: string) => boolean) => (
    <div className='signal-lab__showcase'>
        <GalleryBrandMark key={String(sourceReady(brandArtwork))} enabled={sourceReady(brandArtwork)} />
        <strong>Smart Traders Premium</strong>
    </div>
);

function WorkspaceGallery({ active, onWorkspace, showMaterials, readyArtwork }: {
    active: boolean;
    onWorkspace: (workspace: SignalLabWorkspace) => void;
    showMaterials: boolean;
    readyArtwork: ReadonlySet<string>;
}) {
    const cards = visibleCarouselCards(showMaterials);
    const slideCount = cards.length + 1;
    const sourceReady = (source: string) => active && readyArtwork.has(source);
    const [rotation, setRotation] = useState({ step: 0, departing: -1, direction: 1, revision: 0 });
    const { step, departing, direction, revision } = rotation;
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const gesture = useRef<{ id: number; x: number; y: number } | null>(null);
    const suppressClick = useRef(false);
    const [reducedMotion, setReducedMotion] = useState(() => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches));
    const shown = step > 0 ? cards[step - 1] : undefined;
    const leaving = departing > 0 ? cards[departing - 1] : undefined;
    const move = useCallback((delta: number) => setRotation(previous => ({
        step: (previous.step + delta + slideCount) % slideCount,
        departing: reducedMotion ? -1 : previous.step,
        direction: delta,
        revision: previous.revision + 1,
    })), [reducedMotion, slideCount]);

    useEffect(() => {
        const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
        const update = () => setReducedMotion(Boolean(query?.matches));
        update();
        query?.addEventListener?.('change', update);
        return () => query?.removeEventListener?.('change', update);
    }, []);
    useEffect(() => {
        if (!active || hovered || focused || reducedMotion) return;
        const timer = window.setInterval(() => {
            if (!gesture.current && document.visibilityState === 'visible') move(1);
        }, 5500);
        return () => window.clearInterval(timer);
    }, [active, hovered, focused, reducedMotion, step, move]);
    useEffect(() => {
        if (departing < 0) return;
        const timer = window.setTimeout(() => setRotation(current => current.revision === revision
            ? { ...current, departing: -1 } : current), 650);
        return () => window.clearTimeout(timer);
    }, [departing, revision]);

    return (
        <div className='signal-lab__gallery'>
            <div className='signal-lab__carousel' role='region' tabIndex={0}
                aria-label='Explore Premium workspaces. Swipe or use the left and right arrow keys.'
                onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(true); }}
                onPointerLeave={event => {
                    if (event.pointerType === 'mouse') {
                        setHovered(false);
                        if (gesture.current?.id === event.pointerId) gesture.current = null;
                    }
                }}
                onFocus={() => setFocused(true)} onBlur={event => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
                }} onKeyDown={event => {
                    if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
                    event.preventDefault();
                    move(event.key === 'ArrowRight' ? 1 : -1);
                    if (event.target !== event.currentTarget) event.currentTarget.focus();
                }} onPointerDown={event => {
                    if (!event.isPrimary || event.button !== 0) return;
                    suppressClick.current = false;
                    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
                }} onPointerCancel={event => {
                    if (gesture.current?.id === event.pointerId) gesture.current = null;
                }} onPointerUp={event => {
                    const start = gesture.current;
                    if (!start || start.id !== event.pointerId) return;
                    gesture.current = null;
                    const x = event.clientX - start.x;
                    const y = event.clientY - start.y;
                    if (Math.abs(x) < 40 || Math.abs(x) < Math.abs(y) * 1.35) return;
                    suppressClick.current = true;
                    move(x < 0 ? 1 : -1);
                }} onClickCapture={event => {
                    if (!suppressClick.current || event.detail === 0) return;
                    suppressClick.current = false;
                    event.preventDefault();
                    event.stopPropagation();
                }}>
                <div className='signal-lab__carousel-stage' data-turn={direction < 0 ? 'back' : 'forward'}>
                    {leaving && !reducedMotion && <div key={`leaving-${revision}`} aria-hidden='true'
                        className='signal-lab__workspace-card signal-lab__workspace-card--leaving'>
                        {workspaceArt(leaving.workspace, sourceReady)}{workspaceText(leaving)}
                    </div>}
                    {departing === 0 && !reducedMotion && <div key={`leaving-logo-${revision}`} aria-hidden='true'
                        className='signal-lab__logo-scene signal-lab__logo-scene--leaving'>{premiumLogoSlide(sourceReady)}</div>}
                    {!shown ? <div key={`entering-logo-${revision}`} className='signal-lab__logo-scene signal-lab__logo-scene--entering'>
                        {premiumLogoSlide(sourceReady)}
                    </div> : (
                        <button type='button' key={`entering-${revision}`} className='signal-lab__workspace-card signal-lab__workspace-card--entering'
                            aria-label={`Open ${shown.title}`} onClick={() => onWorkspace(shown.workspace)}>
                            {workspaceArt(shown.workspace, sourceReady)}{workspaceText(shown)}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}

export default function SignalLab({ active = true, onOpenWorkspace, headerAccountLoginId }: {
    active?: boolean;
    onOpenWorkspace?: (workspace: SignalLabWorkspace) => void;
    headerAccountLoginId?: string;
} = {}) {
    const { me } = usePremiumAccess();
    const showMaterials = useMaterialsVisibility(active ? me?.profile.id || '' : '');
    const readyArtwork = useGalleryArtwork(active, showMaterials);
    const [signals, setSignals] = useState<Signal[]>();
    const [more, setMore] = useState(false);
    const [page, setPage] = useState(0);
    const [runs, setRuns] = useState<Runs>({ groups: [], layers: [], has_more: false });
    const liveLayers = runs.layers.filter(showLiveLayer);
    const [selectedGroups, setSelectedGroups] = useState<Runs['groups']>([]);
    const [runsPage, setRunsPage] = useState(0);
    const [recentRuns, setRecentRuns] = useState<Layer[]>([]);
    const [removingOutcome, setRemovingOutcome] = useState<string>();
    const [refreshing, setRefreshing] = useState(false);
    const [resaleRefreshVersion, setResaleRefreshVersion] = useState(0);
    const [saleFences, setSaleFences] = useState<Record<string, SaleFence | undefined>>({});
    const markSale = useCallback((contract: string, fence?: SaleFence) => {
        setSaleFences(previous => ({ ...previous, [contract]: fence }));
    }, []);
    const dismissedOutcomes = useRef(new Set<string>());
    const dismissing = useRef(false);
    const refreshingRef = useRef(false);
    const runsCursors = useRef<Record<number, RunsCursor>>({});
    const [connections, setConnections] = useState<Connection[]>();
    const [selected, setSelected] = useState<Signal>();
    const [direction, setDirection] = useState<Direction>('CALL');
    const [mode, setMode] = useState<Mode>('synchronized');
    const [settings, setSettings] = useState<Settings>({});
    const [durationValue, setDurationValue] = useState('');
    const [durationUnit, setDurationUnit] = useState<DurationUnit | ''>('');
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);
    const scrollPane = useRef<HTMLElement>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const setupHeading = useRef<HTMLHeadingElement>(null);
    const liveHeading = useRef<HTMLHeadingElement>(null);
    const directionName = useId();
    const durationError = useId();
    const sending = useRef(false);
    const runsRequest = useRef(0);
    const groupRequest = useRef(0);
    const requestIds = useRef<Record<string, Pending>>({});
    const [pendingId, setPendingId] = useState<string>();
    const pendingKey = selected ? 'premium-signal-lab-start:' + selected.id : '';
    const pendingStart = selected && selected.id === pendingId
        ? requestIds.current[pendingKey] ?? readPending(pendingKey) : undefined;
    const group = selectedGroups.find(item => item.signal_id === selected?.id && !item.independent_limits) ??
        runs.groups.find(item => item.signal_id === selected?.id && !item.independent_limits);
    // The global account switcher is the only account selector. Never infer
    // an account from a signal, an existing run, or the first saved link.
    const matching = headerAccountLoginId ? connections?.filter(conn => conn.loginid === headerAccountLoginId) : undefined;
    const connection = matching?.length === 1 ? matching[0] : undefined;
    const groupMismatch = Boolean(connection && group && connection.id !== group.connection_id);
    const matchesPendingAccount = (attempt: Pending, activeConnection: Connection) =>
        attempt.payload.connection_id === activeConnection.id &&
        (attempt.payload.account_loginid == null || attempt.payload.account_loginid === activeConnection.loginid);
    const retryMatchesHeader = Boolean(connection && pendingStart && matchesPendingAccount(pendingStart, connection));
    const durationNumber = Number(durationValue);
    const durationSeconds = durationUnit ? durationNumber * secondsPerUnit[durationUnit] : NaN;
    const durationProblem = !durationUnit || !Number.isSafeInteger(durationNumber) || durationNumber <= 0
        ? 'Enter a whole purchase duration and choose its unit.'
        : durationSeconds < MIN_DURATION_SECONDS ? 'Purchase duration must be at least 5 minutes.'
        : durationSeconds > MAX_DURATION_SECONDS ? 'Purchase duration cannot exceed 365 days.' : '';
    const accountProblem = !headerAccountLoginId ? 'Select a Deriv account in the header.'
        : errors.connections ? 'Unable to verify the selected account. Refresh to try again.'
        : !connections ? 'Checking the selected Deriv account…'
        : matching && matching.length > 1 ? 'More than one linked connection matches this account. Resolve the duplicate links before starting.'
        : !connection ? 'The selected Deriv account is not linked to Premium. Link that account or switch accounts in the header.'
        : groupMismatch ? 'This signal has a run on another account. Select that account in the header to add a layer.'
        : '';


    const message = useCallback((key: string, value: string) => setErrors(current => ({ ...current, [key]: value })), []);

    const loadFeed = useCallback(async (next = 0) => {
        const result = await premiumRequest<Feed>('/signal-lab', { query: { page: String(next) } });
        if (!result.ok || !result.data) return message('feed', result.error ?? 'Could not load signals.');
        setSignals(result.data.signals);
        setMore(result.data.has_more);
        setPage(next);
        message('feed', '');
    }, [message]);

    const loadRuns = useCallback(async (next = 0, signalId?: string) => {
        const sequence = signalId ? groupRequest : runsRequest;
        const generation = ++sequence.current;
        const cursor = signalId ? undefined : runsCursors.current[next];
        if (!signalId && next !== 0 && !cursor) return;
        const query: Record<string, string> = signalId ? { page: String(next), signal_id: signalId }
            : { view: 'live', ...(cursor ? { before_time: cursor.created_at, before_id: cursor.session_id } : {}) };
        const result = await premiumRequest<Runs>('/signal-lab-runs', { query });
        if (generation !== sequence.current) return;
        const errorKey = signalId ? 'signalGroup' : 'runs';
        if (!result.ok || !result.data) return message(errorKey, result.error ?? 'Could not load your live trades.');
        if (signalId) setSelectedGroups(result.data.groups);
        else {
            setRuns(result.data);
            setRunsPage(next);
            if (next === 0) setRecentRuns((result.data.recent ?? []).filter(layer => !dismissedOutcomes.current.has(layer.session_id)));
            if (result.data.next_cursor) runsCursors.current[next + 1] = result.data.next_cursor;
            else delete runsCursors.current[next + 1];
        }
        message(errorKey, '');
    }, [message]);

    const loadConnections = useCallback(async () => {
        const result = await premiumRequest<{ connections: Connection[] }>('/connections');
        if (!result.ok || !result.data) {
            setConnections(undefined);
            return message('connections', result.error ?? 'Could not load linked accounts.');
        }
        setConnections(result.data.connections.filter(conn => conn.status === 'active'));
        message('connections', '');
    }, [message]);

    useEffect(() => {
        const channel = supabase.channel('premium-signal-lab-feed-revision')
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'premium_signal_lab_feed_revision' }, () => {
                if (document.visibilityState === 'visible') void loadFeed(page);
            }).subscribe();
        return () => { void supabase.removeChannel(channel); };
    }, [loadFeed, page]);

    useEffect(() => { void loadFeed(); void loadRuns(); }, [loadFeed, loadRuns]);
    useEffect(() => { if (headerAccountLoginId) void loadConnections(); }, [headerAccountLoginId, loadConnections]);
    useEffect(() => {
        if (!signals?.length) return;
        const next = Math.min(...signals.map(signal => Date.parse(signal.closes_at)).filter(ms => ms > Date.now()));
        if (!Number.isFinite(next)) return;
        const timer = window.setTimeout(() => void loadFeed(page), Math.min(2147483647, Math.max(500, next - Date.now() + 250)));
        return () => window.clearTimeout(timer);
    }, [signals, page, loadFeed]);
    useEffect(() => {
        const relevant = runs.layers.filter(showLiveLayer);
        if (!relevant.length) return;
        const next = Math.min(...relevant.map(layer => {
            const value = Date.parse(layer.open_contract?.expiry_time ?? layer.session.scheduled_entry ?? '');
            return Number.isFinite(value) ? value : Date.now() + 15_000;
        }));
        const delay = next <= Date.now() ? 15_000 : Math.min(2147483647, next - Date.now() + 1500);
        const timer = window.setTimeout(() => {
            if (document.visibilityState === 'visible') {
                void loadRuns(runsPage);
                if (selected) void loadRuns(0, selected.id);
            }
        }, delay);
        return () => window.clearTimeout(timer);
    }, [loadRuns, runs.layers, runsPage, selected?.id]);
    useEffect(() => {
        const onVisible = () => {
            if (document.visibilityState === 'visible') {
                void loadFeed(page);
                void loadRuns(runsPage);
                if (selected) void loadRuns(0, selected.id);
            }
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [loadFeed, loadRuns, page, runsPage, selected?.id]);

    const open = (signal: Signal) => {
        setSelected(signal);
        setSelectedGroups([]);
        const key = 'premium-signal-lab-start:' + signal.id;
        setPendingId((requestIds.current[key] ?? readPending(key)) ? signal.id : undefined);
        setDirection(signal.direction);
        setMode('synchronized');
        setDurationValue(String(signal.duration_value));
        setDurationUnit(isDurationUnit(signal.duration_unit) ? signal.duration_unit : '');
        setSettings({ ...signal.suggested_settings });
        setNotice('');
        message('action', '');
        void loadRuns(0, signal.id);
    };
    const focusSetup = useCallback(() => {
        const pane = scrollPane.current;
        const target = setupHeading.current;
        if (!pane || !target) return;
        // Move the native Signal Lab pane only; focusing without preventScroll
        // can also move the shell's overflow-hidden tab viewport.
        target.focus({ preventScroll: true });
        pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12;
    }, []);

    useEffect(() => {
        if (selected?.id) focusSetup();
    }, [focusSetup, selected?.id]);

    const returnToHeading = () => {
        if (scrollPane.current) scrollPane.current.scrollTop = 0;
        heading.current?.focus({ preventScroll: true });
    };

    const goBack = () => {
        setSelected(undefined);
        groupRequest.current += 1;
        message('signalGroup', '');
        setNotice('');
        message('action', '');
        void loadRuns();
        returnToHeading();
    };

    const focusLiveTrades = () => {
        const target = liveHeading.current;
        const pane = scrollPane.current;
        if (target && pane) {
            target.focus({ preventScroll: true });
            pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12;
        }
    };

    const start = async () => {
        if (!selected || sending.current || !connection) return;
        const key = 'premium-signal-lab-start:' + selected.id;
        // When the first request was unconfirmed, retry exactly that envelope.
        // Changing the header account or parameters cannot retarget a retry.
        const old = requestIds.current[key] ?? readPending(key);
        if (old) {
            if (!matchesPendingAccount(old, connection)) return;
        } else if (groupMismatch || durationProblem ||
            !durationUnit || Date.now() >= Date.parse(selected.closes_at)) return;

        sending.current = true;
        setBusy(true);
        message('action', '');
        setNotice('');
        try {
            const payload = {
                action: 'start', signal_id: selected.id, revision: selected.revision, connection_id: connection.id, account_loginid: connection.loginid,
                direction, mode, add_layer: Boolean(group),
                ...(group ? { independent_layer_limits: true } : {}),
                ...(group && mode === 'force_sync' ? { force_sync_layer_timing: true } : {}),
                duration_value: durationNumber, duration_unit: durationUnit, settings: { ...settings },
            };
            const stored = old ?? { id: newId(), payload };
            requestIds.current[key] = stored;
            setPendingId(selected.id);
            try { sessionStorage.setItem(key, JSON.stringify(stored)); } catch { /* Memory-backed retry. */ }
            const result = await premiumRequest<{ id?: string; code?: string }>('/signal-lab-runs', {
                method: 'POST', body: { ...stored.payload, request_id: stored.id },
            });
            const clearPending = () => {
                delete requestIds.current[key];
                setPendingId(undefined);
                try { sessionStorage.removeItem(key); } catch { /* None stored. */ }
            };
            if (!result.ok) {
                const preflightRejected = result.data?.code === 'duration_verification_unavailable';
                // A fresh attempt explicitly rejected before enrollment can be edited
                // and started again; retain an older uncertain attempt’s original key.
                if ([400, 401, 403, 409].includes(result.status) || (preflightRejected && !old)) clearPending();
                message('action', result.error ?? 'Start was not confirmed. Retry the same Start.');
                if (result.status === 503 && !preflightRejected) await Promise.all([loadRuns(0, selected.id), loadRuns(0)]);
                return;
            }
            clearPending();
            setNotice(stored.payload.force_sync_layer_timing ? 'Force Sync layer confirmed. Check Live Trades for entry status.'
                : stored.payload.add_layer ? 'Layer started. It will wait for its eligible entry.'
                : 'Run started. It will wait for its eligible entry.');
            await Promise.all([loadRuns(0, selected.id), loadRuns(0)]);
            focusLiveTrades();
        } finally { sending.current = false; setBusy(false); }
    };

    const retrySaved = async (layer: Layer) => {
        if (sending.current || !connection || layer.session.loginid !== connection.loginid) return;
        sending.current = true;
        setBusy(true);
        message('action', '');
        setNotice('');
        try {
            const result = await premiumRequest('/signal-lab-runs', {
                method: 'POST', body: { action: 'arm_saved', id: layer.session_id, connection_id: connection.id, account_loginid: connection.loginid },
            });
            if (!result.ok) {
                message('action', result.error ?? 'The saved entry was not confirmed.');
                if (result.status === 409) await loadRuns(runsPage);
                return;
            }
            const signalId = layer.signal_id ?? runs.groups.find(item => item.id === layer.group_id)?.signal_id;
            const key = 'premium-signal-lab-start:' + signalId;
            const stored = requestIds.current[key] ?? readPending(key);
            if (signalId && stored?.id === layer.request_id) {
                delete requestIds.current[key];
                setPendingId(current => current === signalId ? undefined : current);
                try { sessionStorage.removeItem(key); } catch { /* None stored. */ }
            }
            setNotice('Confirmed the saved layer. Its original entry rules still apply.');
            await loadRuns(runsPage);
            if (selected) await loadRuns(0, selected.id);
        } finally { sending.current = false; setBusy(false); }
    };

    const stop = async (id: string) => {
        if (sending.current) return;
        sending.current = true;
        setBusy(true);
        try {
            const result = await premiumRequest('/signal-lab-runs', { method: 'POST', body: { action: 'stop', id } });
            if (!result.ok) return message('action', result.error ?? 'Stop could not be confirmed.');
            message('action', '');
            setNotice('Stopped new entries for that layer. Open contracts can settle.');
            await loadRuns(runsPage);
            if (selected) await loadRuns(0, selected.id);
        } finally { sending.current = false; setBusy(false); }
    };

    const refresh = async () => {
        if (refreshingRef.current) return;
        refreshingRef.current = true;
        setRefreshing(true);
        setResaleRefreshVersion(version => version + 1);
        try {
            await Promise.all([loadFeed(page), loadRuns(), loadConnections(), ...(selected ? [loadRuns(0, selected.id)] : [])]);
        } finally {
            refreshingRef.current = false;
            setRefreshing(false);
        }
    };

    const dismissOutcome = async (id: string) => {
        if (dismissing.current) return;
        dismissing.current = true;
        setRemovingOutcome(id);
        message('outcome', '');
        try {
            const result = await premiumRequest<{ dismissed: boolean }>('/signal-lab-runs', {
                method: 'POST', body: { action: 'dismiss_outcome', id },
            });
            if (!result.ok || !result.data?.dismissed) {
                message('outcome', result.error ?? 'This outcome could not be removed. Please try again.');
                return;
            }
            dismissedOutcomes.current.add(id);
            setRecentRuns(current => current.filter(layer => layer.session_id !== id));
        } finally {
            dismissing.current = false;
            setRemovingOutcome(undefined);
        }
    };

    const update = (key: string, value: string | number | boolean | null) => setSettings(current => ({ ...current, [key]: value }));
    const num = (key: string, name: string, step = '0.01') => (
        <label key={key} className='premium-field'>{name}
            <input type='number' min={0} step={step} value={String(settings[key] ?? '')}
                onChange={event => update(key, event.target.value === '' ? null : Number(event.target.value))} />
        </label>
    );
    const selectSetting = (key: string, name: string, options: [string, string][]) => (
        <label key={key} className='premium-field'>{name}<select value={String(settings[key] ?? '')} onChange={e => update(key, e.target.value || null)}>
            {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select></label>
    );

    const closed = Boolean(selected && Date.now() >= Date.parse(selected.closes_at));
    const cards = signals?.filter(signal => Date.parse(signal.closes_at) > Date.now());

    return (
        <section ref={scrollPane} tabIndex={0} className='premium-page signal-lab' aria-label='Signal Lab'>
            <header className='premium-page__header'>
                <div><h1 ref={heading} tabIndex={-1}>Signal Lab</h1><p className='premium-page__hint'>Review an admin signal and decide whether to start your own run.</p></div>
                <div className='signal-lab__actions'>
                    <button type='button' className='premium-btn premium-btn--ghost' onClick={focusLiveTrades}>Go to Live Trades</button>
                    <button type='button' className='premium-btn premium-btn--ghost' disabled={busy || refreshing}
                        aria-busy={refreshing} onClick={() => void refresh()}>{refreshing ? 'Refreshing…' : 'Refresh'}</button>
                    {selected && <button type='button' className='premium-btn premium-btn--ghost' onClick={goBack} disabled={busy}>Back to signals</button>}
                </div>
            </header>
            {Object.entries(errors).map(([key, error]) => error && <p className='premium-alert premium-alert--error' key={key} role='alert'>{error}</p>)}
            {notice && <p role='status' className='premium-alert premium-alert--info'>{notice}</p>}
            <WorkspaceGallery key={showMaterials ? 'with-materials' : 'without-materials'} active={active} showMaterials={showMaterials} readyArtwork={readyArtwork} onWorkspace={workspace => {
                if (workspace === 'signal-lab') returnToHeading();
                else onOpenWorkspace?.(workspace);
            }} />
            <section className='signal-lab__published' aria-label='Published signals'>
                <h2>Published signals</h2>
                {!cards && !errors.feed && <p role='status'>Loading signals…</p>}
                {cards?.length === 0 && !errors.feed && <div className='premium-card signal-lab__no-signals'>
                    <h3>No active signals right now</h3>
                    <p>New signals appear as soon as an admin publishes them.</p>
                </div>}
                {Boolean(cards?.length) && <div className='signal-lab__cards'>
                    {cards?.map(signal => (
                        <button type='button' key={signal.id} aria-pressed={selected?.id === signal.id}
                            className='premium-card signal-lab__card' disabled={busy}
                            onClick={() => {
                                if (selected?.id !== signal.id) open(signal);
                                else focusSetup();
                            }}>
                            <strong>{signal.market_symbol} · {side(signal.direction)}</strong>
                            <span>{label(signal.contract_family)} · {timeframe(signal.duration_value, signal.duration_unit)}</span>
                            <span>First entry: {time(signal.entry_at)}</span><span>Enrollment closes: {time(signal.closes_at)}</span>
                        </button>
                    ))}
                </div>}
                {(page > 0 || more) && <div className='signal-lab__actions'>
                    {page > 0 && <button type='button' className='premium-btn premium-btn--ghost' onClick={() => void loadFeed(page - 1)}>Previous signals</button>}
                    {more && <button type='button' className='premium-btn premium-btn--ghost' onClick={() => void loadFeed(page + 1)}>More signals</button>}
                </div>}
            </section>
            {selected && (
                <section className='signal-lab__setup' aria-label='Signal setup'>
                    <h2 tabIndex={-1} ref={setupHeading}>Configure {selected.market_symbol}</h2>
                    <div className='signal-lab__setup-grid'>
                        <fieldset className='premium-card signal-lab__setup-card' disabled={busy || closed}>
                            <legend>Market &amp; Contract</legend>
                            <p><strong>{selected.market_symbol}</strong> · {label(selected.contract_family)}</p>
                            <p>Suggested duration: <strong>{timeframe(selected.duration_value, selected.duration_unit)}</strong> · Suggested direction: {side(selected.direction)}</p>
                            <div className='premium-grid-2 signal-lab__duration'>
                                <label className='premium-field'>Purchase duration
                                    <input type='number' value={durationValue} step={1}
                                        min={durationUnit ? Math.ceil(MIN_DURATION_SECONDS / secondsPerUnit[durationUnit]) : 1}
                                        max={durationUnit ? Math.floor(MAX_DURATION_SECONDS / secondsPerUnit[durationUnit]) : undefined}
                                        onChange={event => setDurationValue(event.target.value)}
                                        aria-invalid={Boolean(durationProblem)} aria-describedby={durationProblem ? durationError : undefined} />
                                </label>
                                <label className='premium-field'>Purchase duration unit
                                    <select value={durationUnit}
                                        onChange={event => setDurationUnit(isDurationUnit(event.target.value) ? event.target.value : '')}>
                                        {!durationUnit && <option value=''>Choose unit</option>}
                                        {Object.entries(durationUnits).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                                    </select>
                                </label>
                            </div>
                            {durationProblem && <p className='signal-lab__constraint' id={durationError} role='status'>{durationProblem}</p>}
                            <p>First entry: {time(selected.entry_at)} · Enrollment closes: {time(selected.closes_at)}</p>
                            <fieldset className='signal-lab__direction'>
                                <legend>Your direction</legend>
                                <div className='signal-lab__directions'>
                                    {(['CALL', 'PUT'] as const).map(choice => (
                                        <label key={choice} className={'signal-lab__direction-choice signal-lab__direction-choice--' + choice.toLowerCase()}>
                                            <input type='radio' name={directionName} checked={direction === choice} onChange={() => setDirection(choice)} />
                                            <span><span aria-hidden='true'>{choice === 'CALL' ? '↗' : '↘'}</span> {side(choice)}</span>
                                        </label>
                                    ))}
                                </div>
                            </fieldset>
                        </fieldset>
                        <fieldset className='premium-card signal-lab__setup-card signal-lab__force' disabled={busy || closed}>
                            <legend>Force Sync</legend>
                            <div className='signal-lab__force-controls'>
                                <label className='signal-lab__force-toggle'>
                                    <input type='checkbox' role='switch' aria-label='Force Sync' checked={mode === 'force_sync'}
                                        onChange={event => setMode(event.target.checked ? 'force_sync' : 'synchronized')} />
                                    <span aria-hidden='true' className='signal-lab__switch-track' />
                                    <span aria-hidden='true' className='signal-lab__switch-state'>{mode === 'force_sync' ? 'On' : 'Off'}</span>
                                </label>
                                <details key={selected.id} className='signal-lab__force-help'>
                                    <summary aria-label='About Force Sync'><span aria-hidden='true'>?</span></summary>
                                    <p><strong>Off:</strong> Wait for the next scheduled entry allowed by the signal. <strong>On:</strong> {group
                                            ? 'Add layer can start before the signal opens and use the remaining time in your selected interval. If that is too short, it waits for the next boundary.'
                                            : 'Apply Force Sync during an eligible window. It does not open a trade by itself or shorten a duration you edit.'}
                                        {durationProblem ? '' : ' Selected duration: ' + timeframe(durationNumber, durationUnit) + '.'}</p>
                                </details>
                            </div>
                        </fieldset>
                        <fieldset className='premium-card signal-lab__setup-card signal-lab__settings' disabled={busy || closed}>
                            <legend>Trade Settings</legend>
                            <section className='signal-lab__settings-group' aria-label='Stake & limits'>
                                <h3>Stake &amp; limits</h3>
                                {group && <p>These settings apply only to the new layer.</p>}
                                <div className='premium-grid-2'>
                                    {selectSetting('stakeMode', 'Stake mode', [['fixed', 'Fixed'], ['percentage', 'Balance percentage']])}
                                    {settings.stakeMode === 'percentage' ? num('percentageStake', 'Balance percentage') : num('baseStake', 'Basic stake')}
                                    {num('takeProfit', 'Take profit')}{num('stopLoss', 'Stop loss')}{num('tradeLimit', 'Trade limit', '1')}
                                </div>
                            </section>
                            <section className='signal-lab__settings-group' aria-label='Money management'>
                                <h3>Money management</h3>
                                <div className='premium-grid-2'>
                                    {selectSetting('mmType', 'Money management', [['none', 'None'], ['martingale', 'Martingale'], ['add', 'Add Fixed'],
                                        ['percentage', 'Account %'], ['stake_list', 'Stake list'], ['compound_win', 'Compound Win + Stake'],
                                        ['compound_loss', 'Compound Loss + Stake'], ['cwr', 'Compound with Recovery']])}
                                    {settings.mmType === 'stake_list' ? <label className='premium-field'>Stake list
                                        <input value={String(settings.stakeList ?? '')} onChange={e => update('stakeList', e.target.value)} />
                                    </label> : (
                                        settings.mmType === 'martingale' ? num('mmParam', 'Multiplier') :
                                        settings.mmType === 'add' ? num('mmParam', 'Fixed amount') :
                                        settings.mmType === 'percentage' ? num('mmParam', 'Account percentage') : null
                                    )}
                                    {settings.mmType === 'cwr' && <>
                                        {selectSetting('cwrRecoveryMode', 'Recovery method', [['none', 'None'], ['martingale', 'Martingale'],
                                            ['add_fixed', 'Add Fixed'], ['percentage_balance', 'Account %']])}
                                        {num('cwrRecoveryMultiplier', 'Recovery amount')}
                                    </>}
                                </div>
                                <div className='signal-lab__settings-subgroup'>
                                    <h4>When to apply</h4>
                                    <div className='premium-grid-2'>
                                        {selectSetting('activationTrigger', 'Apply on', [['', 'Always'], ['loss', 'Loss'], ['win', 'Win'],
                                            ['recovery_win', 'Recovery win'], ['drawdown', 'Drawdown'], ['total_trades', 'Total trades'], ['profit_target', 'Profit target']])}
                                        {num('activationCount', 'Apply after', '1')}
                                    </div>
                                </div>
                            </section>
                            <section className='signal-lab__settings-group' aria-label='Stake reset'>
                                <h3>Stake reset</h3>
                                <div className='premium-grid-2'>
                                    {num('resetStakeCount', 'Reset to base stake after', '1')}
                                    <label className='premium-field'>Reset trigger
                                        <select
                                            value={settings.resetStakeEnabled === true ? String(settings.resetStakeTrigger ?? 'win') : 'off'}
                                            onChange={e => {
                                                const trigger = e.target.value;
                                                setSettings(current => ({
                                                    ...current,
                                                    resetStakeEnabled: trigger !== 'off',
                                                    ...(trigger === 'off' ? {} : { resetStakeTrigger: trigger }),
                                                }));
                                            }}
                                        >
                                            <option value='win'>Win</option>
                                            <option value='loss'>Loss</option>
                                            <option value='profit_gte'>Profit threshold</option>
                                            <option value='off'>Off</option>
                                        </select>
                                    </label>
                                    {settings.resetStakeEnabled === true && settings.resetStakeTrigger === 'profit_gte' && <>
                                        {selectSetting('resetStakeProfitMode', 'Threshold basis', [['base_stake', 'Base stake'], ['custom', 'Custom']])}
                                        {settings.resetStakeProfitMode === 'custom' && num('resetStakeProfitThreshold', 'Reset threshold')}
                                    </>}
                                </div>
                            </section>
                            <p>Tick speed: Normal</p>
                        </fieldset>
                        <fieldset className='premium-card signal-lab__setup-card signal-lab__start' disabled={busy || closed}>
                            <legend>Start / Stop</legend>
                            {accountProblem && <p className='signal-lab__constraint' role='status'>{accountProblem}</p>}
                            <button type='button' className='premium-btn premium-btn--primary signal-lab__start-action' onClick={() => void start()}
                                disabled={Boolean(pendingStart) || Boolean(accountProblem) || Boolean(durationProblem)}>{group ? 'Add layer' : 'Start signal'}</button>
                        </fieldset>
                    </div>
                    {pendingStart && <>
                        {!retryMatchesHeader && <p className='signal-lab__constraint' role='status'>Select the original Deriv account in the header to retry this unconfirmed start.</p>}
                        <button type='button' className='premium-btn premium-btn--ghost'
                            onClick={() => void start()} disabled={busy || !retryMatchesHeader}>Retry unconfirmed start</button>
                    </>}
                    {closed && <p>Enrollment has closed. Runs you already started remain in Live Trades.</p>}
                </section>
            )}
            <section className='premium-card signal-lab__live' aria-label='Live Trades'>
                <header className='signal-lab__live-header'>
                    <Activity aria-hidden='true' focusable='false' className='signal-lab__live-icon' />
                    <div>
                        <h2 ref={liveHeading} tabIndex={-1}>Live Trades</h2>
                        <p>Manage your scheduled entries and open positions here.</p>
                    </div>
                </header>
                {!liveLayers.length && !errors.runs && <p>No active Signal Lab runs{runsPage > 0 || runs.has_more ? ' on this page' : ''}.</p>}
                <LiveTradesClockProvider lastExpiry={liveLayers.reduce(
                    (last, layer) => Math.max(last, Date.parse(layer.open_contract?.expiry_time ?? '') || 0), 0
                )}>
                {liveLayers.map(layer => {
                    const position = layer.open_contract;
                    const expiry = Date.parse(position?.expiry_time ?? '');
                    const resaleAllowed = active && position?.id && Number.isFinite(expiry) &&
                        expiry > Date.now() && connection?.loginid === layer.session.loginid &&
                        connection?.is_virtual === layer.session.is_virtual && !errors.connections;
                    return <div key={layer.session_id} className='signal-lab__layer'>
                        <LiveLayerDetails layer={layer} />
                        {resaleAllowed && position?.id && connection && <LayerResale key={position.id}
                            layerId={layer.session_id} contractId={position.id} expiresAt={expiry}
                            stake={position.stake} currency={layer.session.currency} loginid={connection.loginid}
                            refreshVersion={resaleRefreshVersion} fence={saleFences[position.id]} setFence={markSale}
                            refreshLayer={() => loadRuns(runsPage)} />}
                        {!isTerminal(layer.session.status) && <div className='signal-lab__layer-actions'>
                            {!layer.open_contract && layer.arm_confirmed === false &&
                                <>
                                    <button type='button' className='premium-btn premium-btn--ghost'
                                        disabled={busy || !connection || layer.session.loginid !== connection.loginid}
                                        onClick={() => void retrySaved(layer)}>Retry saved entry</button>
                                    {(!connection || layer.session.loginid !== connection.loginid) && <p className='signal-lab__constraint'>
                                        Switch to the original account in the header to retry.
                                    </p>}
                                </>}
                            <button type='button' className='premium-btn premium-btn--ghost signal-lab__stop-action'
                                disabled={busy} onClick={() => void stop(layer.session_id)}>Stop layer</button>
                        </div>}
                    </div>;
                })}
                </LiveTradesClockProvider>
                {(runsPage > 0 || runs.has_more) && <nav className='signal-lab__live-pages' aria-label='Live trade pages'>
                    {runsPage > 0 && <button type='button' className='premium-btn premium-btn--ghost' onClick={() => void loadRuns(runsPage - 1)}>Previous layers</button>}
                    <span>Page {runsPage + 1}</span>
                    {runs.has_more && runs.next_cursor && <button type='button' className='premium-btn premium-btn--ghost' onClick={() => void loadRuns(runsPage + 1)}>More layers</button>}
                </nav>}
                <SettlementActivity lab='signal' loginid={headerAccountLoginId} active={active} refreshVersion={resaleRefreshVersion} />
                {!!recentRuns.length && <section className='signal-lab__recent' aria-label='Recent outcomes'>
                    <h3>Recent outcomes</h3>
                    <p>These layers are no longer active.</p>
                    {recentRuns.map(layer => (
                        <div key={layer.session_id} className='signal-lab__layer signal-lab__layer--ended'>
                            <strong>{layer.session.symbol} · {side(layer.session.contract_type)}</strong>
                            <div className='signal-lab__layer-badges'>
                                <span className='signal-lab__layer-status'>{layer.session.status === 'completed' ? 'Completed' : 'Ended'}</span>
                            </div>
                            {layer.session.stop_reason && <p>{messageByReason[layer.session.stop_reason] ?? 'Layer stopped.'}</p>}
                            <div className='signal-lab__layer-actions'>
                                <button type='button' className='premium-btn premium-btn--ghost' disabled={Boolean(removingOutcome)}
                                    aria-label={`Remove outcome: ${layer.session.symbol} · ${side(layer.session.contract_type)}`}
                                    aria-busy={removingOutcome === layer.session_id}
                                    onClick={() => void dismissOutcome(layer.session_id)}>
                                    {removingOutcome === layer.session_id ? 'Removing…' : 'Remove'}
                                </button>
                            </div>
                        </div>
                    ))}
                </section>}
            </section>
        </section>
    );
}
