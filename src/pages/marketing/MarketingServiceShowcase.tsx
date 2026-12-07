import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
    Blocks,
    BookOpen,
    ChartCandlestick,
    ChartNoAxesCombined,
    Gem,
    NotebookTabs,
    Pause,
    Play,
    Radar,
} from 'lucide-react';
import { SMART_TRADERS_MARK_SRC } from '@/utils/premium/brand';
import './marketing-service-showcase.scss';

const ROTATION_MS = 5500;
const TRANSITION_MS = 650;
const BASE = process.env.PREMIUM_BASE_PATH || '/premium';
const art = `${BASE}/static/signal-lab`;
const sprite = `${art}/carousel-workspaces.webp`;
const trading = `${art}/carousel-trading-lab.webp`;
const materials = `${art}/carousel-materials.webp`;

// Use the same published artwork and crop geometry as the member gallery,
// without importing its interactive navigation or any private workspace code.
const SLIDES = [
    { id: 'premium', label: 'Smart Traders Premium', icon: Gem, source: SMART_TRADERS_MARK_SRC },
    {
        id: 'bot-builder',
        label: 'Bot Builder',
        icon: Blocks,
        source: sprite,
        position: '3.4% 30.2%',
        scale: '640% auto',
    },
    {
        id: 'trading-lab',
        label: 'Trading Lab',
        icon: ChartCandlestick,
        source: trading,
        position: '11.9% 47%',
        scale: '309% auto',
    },
    { id: 'signal-lab', label: 'Signal Lab', icon: Radar, source: sprite, position: '80% 30.4%', scale: '640% auto' },
    {
        id: 'tradingview',
        label: 'TradingView',
        icon: ChartNoAxesCombined,
        source: sprite,
        position: '15.4% 72%',
        scale: '640% auto',
    },
    { id: 'guides', label: 'Guides', icon: BookOpen, source: sprite, position: '61.8% 71.8%', scale: '640% auto' },
    {
        id: 'materials',
        label: 'Extra Learning Materials',
        icon: NotebookTabs,
        source: materials,
        position: 'center',
        scale: 'contain',
    },
] as const;

type TSlide = (typeof SLIDES)[number];

const Slide = ({ slide, ready, leaving }: { slide: TSlide; ready: boolean; leaving: boolean }) => {
    const Icon = slide.icon;
    const style: CSSProperties | undefined =
        ready && 'position' in slide
            ? {
                  backgroundImage: `url("${slide.source}")`,
                  backgroundPosition: slide.position,
                  backgroundSize: slide.scale,
              }
            : undefined;
    return (
        <div
            className={`mkt-service-motion__slide${leaving ? ' mkt-service-motion__slide--leaving' : ''}`}
            data-service-slide={slide.id}
            data-leaving={leaving ? 'true' : undefined}
        >
            <span
                className={`mkt-service-motion__art mkt-service-motion__art--${slide.id}`}
                data-artwork={ready ? 'ready' : 'fallback'}
                style={style}
            >
                {ready && slide.id === 'premium' ? <img src={slide.source} alt='' draggable={false} /> : null}
                {!ready && <Icon size={27} aria-hidden='true' />}
            </span>
            <strong>{slide.label}</strong>
        </div>
    );
};

const MarketingServiceShowcase = () => {
    const root = useRef<HTMLElement>(null);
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
        const timer = window.setTimeout(
            () =>
                setRotation(state => ({
                    current: (state.current + 1) % SLIDES.length,
                    previous: state.current,
                    count: state.count + 1,
                })),
            ROTATION_MS
        );
        return () => window.clearTimeout(timer);
    }, [inView, shown, paused, reduced, rotation.count]);

    useEffect(() => {
        if (rotation.previous < 0) return;
        const timer = window.setTimeout(() => setRotation(state => ({ ...state, previous: -1 })), TRANSITION_MS);
        return () => window.clearTimeout(timer);
    }, [rotation.count, rotation.previous]);

    const slide = SLIDES[reduced ? 0 : rotation.current];
    const last = rotation.previous >= 0 ? SLIDES[rotation.previous] : null;
    return (
        <section ref={root} className='mkt-service-motion' aria-label='Premium tools and services'>
            <span className='mkt-service-motion__sr'>
                Bot Builder, Trading Lab, Signal Lab, TradingView, Guides, and Extra Learning Materials.
            </span>
            <div className='mkt-service-motion__stage' aria-hidden='true'>
                {!reduced && last && (
                    <Slide key={`previous-${rotation.count}`} slide={last} ready={loaded.has(last.source)} leaving />
                )}
                <Slide key={rotation.count} slide={slide} ready={loaded.has(slide.source)} leaving={false} />
            </div>
            {!reduced && (
                <button
                    className='mkt-service-motion__pause'
                    type='button'
                    aria-label={paused ? 'Resume icon animation' : 'Pause icon animation'}
                    onClick={() => setPaused(value => !value)}
                >
                    {paused ? <Play size={15} aria-hidden='true' /> : <Pause size={15} aria-hidden='true' />}
                </button>
            )}
        </section>
    );
};

export default MarketingServiceShowcase;
