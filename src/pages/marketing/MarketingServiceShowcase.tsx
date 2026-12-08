import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Blocks, BookOpen, BookOpenCheck, ChartCandlestick, ChartNoAxesCombined, Gem, NotebookTabs, Radar } from 'lucide-react';
import './marketing-service-showcase.scss';

const ROTATION_MS = 5500;
const TAP_SLOP_PX = 12;
const SWIPE_MIN_PX = 44;

const step = (state: { current: number; previous: number; count: number }, direction: 1 | -1) => ({
    current: (state.current + direction + SLIDES.length) % SLIDES.length,
    previous: state.current,
    count: state.count + 1,
});
const TRANSITION_MS = 650;
const BASE = process.env.PREMIUM_BASE_PATH || '/premium';
const homeArt = `${BASE}/static/premium-home-icons`;

const SLIDES = [
    {
        id: 'premium',
        label: 'Smart Traders Premium',
        icon: Gem,
        source: `${BASE}/custom-logos/gilded-porcelain-gold-rim.png`,
    },
    { id: 'bot-builder', label: 'Bot Builder', icon: Blocks, source: `${homeArt}/bot-builder.webp` },
    { id: 'trading-lab', label: 'Trading Lab', icon: ChartCandlestick, source: `${homeArt}/trading-lab.webp` },
    { id: 'signal-lab', label: 'Signal Lab', icon: Radar, source: `${homeArt}/signal-lab.webp` },
    { id: 'tradingview', label: 'TradingView', icon: ChartNoAxesCombined, source: `${homeArt}/tradingview.webp` },
    { id: 'guides', label: 'Guides', icon: BookOpen, source: `${homeArt}/guides.webp` },
    {
        id: 'materials',
        label: 'Extra Learning Materials',
        icon: NotebookTabs,
        source: `${BASE}/static/signal-lab/carousel-materials.webp`,
    },
    { id: 'trading-journal', label: 'Trading Journal', icon: BookOpenCheck, source: `${homeArt}/trading-journal.svg` },
] as const;

type TSlide = (typeof SLIDES)[number];

const Slide = ({ slide, ready, leaving }: { slide: TSlide; ready: boolean; leaving: boolean }) => {
    const Icon = slide.icon;
    return (
        <span
            className={`mkt-service-motion__slide${leaving ? ' mkt-service-motion__slide--leaving' : ''}`}
            data-service-slide={slide.id}
            data-leaving={leaving ? 'true' : undefined}
        >
            <span
                className={`mkt-service-motion__art mkt-service-motion__art--${slide.id}`}
                data-artwork={ready ? 'ready' : 'fallback'}
            >
                {ready ? <img src={slide.source} alt='' draggable={false} /> : null}
                {!ready && <Icon size={27} aria-hidden='true' />}
            </span>
            <strong>{slide.label}</strong>
        </span>
    );
};

const MarketingServiceShowcase = () => {
    const root = useRef<HTMLElement>(null);
    const gesture = useRef<{ id: number; x: number; y: number } | null>(null);
    const suppressClick = useRef(false);
    const [inView, setInView] = useState(false);
    const [shown, setShown] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
    const [reduced, setReduced] = useState(
        () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    );
    const [paused, setPaused] = useState(false);
    const [rotation, setRotation] = useState({ current: 0, previous: -1, count: 0 });
    const [loaded, setLoaded] = useState<ReadonlySet<string>>(() => new Set());

    useEffect(() => {
        const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
        const update = () => setReduced(Boolean(media?.matches));
        const updateShown = () => setShown(document.visibilityState !== 'hidden');
        media?.addEventListener?.('change', update);
        document.addEventListener('visibilitychange', updateShown);
        const el = root.current;
        const observer =
            el && 'IntersectionObserver' in window
                ? new IntersectionObserver(entries => setInView(entries.some(entry => entry.isIntersecting)))
                : null;
        if (el && observer) observer.observe(el);
        else setInView(true);
        return () => {
            observer?.disconnect();
            media?.removeEventListener?.('change', update);
            document.removeEventListener('visibilitychange', updateShown);
        };
    }, []);

    useEffect(() => {
        let active = true;
        const sources = reduced ? [SLIDES[0].source] : Array.from(new Set(SLIDES.map(slide => slide.source)));
        const images = sources.map(source => {
            const image = new Image();
            const ready = () => {
                if (active && image.naturalWidth > 0) setLoaded(previous => new Set(previous).add(source));
            };
            image.onload = ready;
            image.src = source;
            if (image.complete) ready();
            return image;
        });
        return () => {
            active = false;
            images.forEach(image => {
                image.onload = null;
            });
        };
    }, [reduced]);

    useEffect(() => {
        if (!inView || !shown || paused || reduced) return;
        const timer = window.setTimeout(() => setRotation(state => step(state, 1)), ROTATION_MS);
        return () => window.clearTimeout(timer);
    }, [inView, shown, paused, reduced, rotation.count]);

    useEffect(() => {
        if (rotation.previous < 0) return;
        const timer = window.setTimeout(() => setRotation(state => ({ ...state, previous: -1 })), TRANSITION_MS);
        return () => window.clearTimeout(timer);
    }, [rotation.count, rotation.previous]);

    const beginGesture = (event: PointerEvent<HTMLButtonElement>) => {
        if (!event.isPrimary || event.button !== 0) return;
        suppressClick.current = false;
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture?.(event.pointerId);
    };

    const endGesture = (event: PointerEvent<HTMLButtonElement>) => {
        const start = gesture.current;
        if (!start || start.id !== event.pointerId) return;
        gesture.current = null;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        const dragged = Math.max(Math.abs(dx), Math.abs(dy)) > TAP_SLOP_PX;
        const directTap = event.pointerType === 'touch' || event.pointerType === 'pen';
        // The platform may omit or delay the synthesized click after a swipe.
        suppressClick.current = dragged || directTap;
        if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy)) {
            setRotation(state => step(state, dx < 0 ? 1 : -1));
        } else if (directTap && !dragged) {
            setPaused(value => !value);
        }
    };

    const trackCursor = (event: PointerEvent<HTMLButtonElement>) => {
        if (event.pointerType !== 'mouse' || gesture.current) return;
        const target = event.currentTarget;
        const bounds = target.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        const relative = (position: number, edge: number, size: number) =>
            Math.max(-1, Math.min(1, ((position - edge) / size) * 2 - 1));
        target.dataset.cursor = 'true';
        target.style.setProperty('--mkt-icon-x', `${relative(event.clientX, bounds.left, bounds.width) * 3}px`);
        target.style.setProperty('--mkt-icon-y', `${relative(event.clientY, bounds.top, bounds.height) * 3 - 2}px`);
    };

    const clearCursor = (event: PointerEvent<HTMLButtonElement>) => {
        const target = event.currentTarget;
        delete target.dataset.cursor;
        target.style.removeProperty('--mkt-icon-x');
        target.style.removeProperty('--mkt-icon-y');
    };

    const slide = SLIDES[reduced ? 0 : rotation.current];
    const last = rotation.previous >= 0 ? SLIDES[rotation.previous] : null;
    const slides = (
        <>
            {!reduced && last && (
                <Slide key={`previous-${rotation.count}`} slide={last} ready={loaded.has(last.source)} leaving />
            )}
            <Slide key={rotation.count} slide={slide} ready={loaded.has(slide.source)} leaving={false} />
        </>
    );

    return (
        <section ref={root} className='mkt-service-motion' aria-label='Premium tools and services'>
            <span className='mkt-service-motion__sr'>
                Bot Builder, Trading Lab, Signal Lab, TradingView, Guides, Extra Learning Materials, and Trading Journal.
            </span>
            {reduced ? (
                <div className='mkt-service-motion__stage' aria-hidden='true'>
                    {slides}
                </div>
            ) : (
                <button
                    className='mkt-service-motion__stage mkt-service-motion__stage--interactive'
                    type='button'
                    aria-label='Pause icon animation'
                    aria-pressed={paused}
                    onPointerMove={trackCursor}
                    onPointerLeave={clearCursor}
                    onPointerDown={beginGesture}
                    onPointerUp={endGesture}
                    onPointerCancel={event => {
                        clearCursor(event);
                        if (gesture.current?.id !== event.pointerId) return;
                        gesture.current = null;
                        suppressClick.current = true;
                    }}
                    onClick={event => {
                        if (event.detail !== 0 && suppressClick.current) {
                            suppressClick.current = false;
                            return;
                        }
                        setPaused(value => !value);
                    }}
                    onKeyDown={event => {
                        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                        event.preventDefault();
                        setRotation(state => step(state, event.key === 'ArrowRight' ? 1 : -1));
                    }}
                >
                    <span className='mkt-service-motion__visual' aria-hidden='true'>
                        {slides}
                    </span>
                </button>
            )}
        </section>
    );
};

export default MarketingServiceShowcase;
