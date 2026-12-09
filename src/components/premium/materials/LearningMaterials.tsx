import { memo, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import useThemeSwitcher from '@/hooks/useThemeSwitcher';
import { fetchMaterials, getAsset, type Kind, type LearningTopic, type Theme } from './api';
import './materials.scss';
import { localize } from '@deriv-com/translations';
import { PREMIUM_MEMBER_HOME } from '@/utils/premium/member-home';

const ROTATION_MS = 5700;

export function usePresentation() {
    const { is_dark_mode_on } = useThemeSwitcher();
    const [reduced, setReduced] = useState(true);
    useEffect(() => {
        const query = window.matchMedia('(prefers-reduced-motion: reduce)');
        const refresh = () => setReduced(query.matches);
        query.addEventListener('change', refresh);
        refresh();
        return () => query.removeEventListener('change', refresh);
    }, []);
    return { theme: is_dark_mode_on ? 'dark' as const : 'light' as const, reduced };
}

function ProtectedArtwork({ topic, kind, theme, index, label }: {
    topic: string; kind: Kind; theme: Theme; index: number; label: string;
}) {
    const [url, setUrl] = useState('');
    const [unavailable, setUnavailable] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        let objectUrl = '';
        getAsset(topic, kind, theme, index, controller.signal).then(blob => {
            if (controller.signal.aborted) return;
            objectUrl = URL.createObjectURL(blob);
            setUrl(objectUrl);
        }).catch(() => { if (!controller.signal.aborted) setUnavailable(true); });
        return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }, [topic, kind, theme, index]);
    return url ? <img src={url} alt={label} draggable={false} onContextMenu={event => event.preventDefault()} /> :
        <span className='learning-materials__placeholder'>{unavailable ? 'Artwork unavailable' : 'Loading artwork…'}</span>;
}

export const GalleryTrack = memo(function GalleryTrack({ topic, kind, theme, reduced, floating = false }: {
    topic: LearningTopic; kind: Kind; theme: Theme; reduced: boolean; floating?: boolean;
}) {
    const labels = kind === 'card' ? topic.cards : topic.readerPages;
    const [index, setIndex] = useState(0);
    const [pause, setPause] = useState<boolean | null>(null);
    const [visited, setVisited] = useState(() => new Set([0, 1]));
    const track = useRef<HTMLDivElement>(null);
    const swipe = useRef<number | null>(null);
    const suppressClick = useRef(false);
    const keyboardMove = useRef(false);
    const [hasSlideFocus, setHasSlideFocus] = useState(false);
    const paused = pause ?? reduced;
    const move = (delta: number) => setIndex(current => (current + delta + labels.length) % labels.length);
    useEffect(() => {
        if (paused || hasSlideFocus || kind === 'reader' || labels.length < 2) return;
        const timer = window.setTimeout(() => setIndex(current => (current + 1) % labels.length), ROTATION_MS);
        return () => window.clearTimeout(timer);
    }, [hasSlideFocus, index, kind, labels.length, paused]);
    useEffect(() => {
        setVisited(current => {
            const next = new Set([index, (index + 1) % labels.length].filter(value => !current.has(value)));
            return next.size ? new Set([...current, ...next]) : current;
        });
        const element = track.current;
        const target = element?.children[index] as HTMLElement | undefined;
        if (element && target) {
            if (keyboardMove.current) {
                keyboardMove.current = false;
                target.focus({ preventScroll: true });
            }
            // Floating slides are positioned by width-relative CSS, not a stale
            // pixel scroll offset. Resizing therefore never reveals another slide.
            if (!floating) {
                const left = element.scrollLeft + target.getBoundingClientRect().left - element.getBoundingClientRect().left - element.clientLeft;
                element.scrollTo({ left, behavior: reduced ? 'instant' : 'smooth' });
            }
        }
    }, [floating, index, labels.length, reduced, theme]);
    if (!labels.length) return null;
    return <section className='learning-materials__gallery' aria-label={kind === 'card' ? 'Gallery Track' : 'Reading edition'}
        onFocus={event => {
            if (event.target.matches(':focus-visible')) setHasSlideFocus(true);
        }}
        onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setHasSlideFocus(false);
        }}>
        <div className='learning-materials__track' ref={track} data-theme={theme}
            style={floating ? { transform: `translateX(-${index * 100}%)`, transitionDuration: reduced ? '0ms' : undefined } : undefined}>
            {labels.map((label, i) => <button type='button' key={i} tabIndex={i === index ? 0 : -1} aria-hidden={i !== index}
                aria-label={kind === 'card' ? `${label}. ${paused ? 'Resume' : 'Pause'} gallery` : label}
                className='learning-materials__slide'
                onClick={() => { if (!suppressClick.current && kind === 'card') setPause(!paused); suppressClick.current = false; }}
                onPointerDown={event => { swipe.current = event.clientX; suppressClick.current = false; }}
                onPointerCancel={() => { swipe.current = null; }}
                onPointerUp={event => {
                    if (swipe.current == null) return;
                    const travel = event.clientX - swipe.current;
                    swipe.current = null;
                    if (Math.abs(travel) >= 42) { suppressClick.current = true; move(travel < 0 ? 1 : -1); }
                }}
                onKeyDown={event => {
                    if (labels.length < 2 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? labels.length - 1 :
                        (index + (event.key === 'ArrowLeft' ? -1 : 1) + labels.length) % labels.length;
                    if (next === index) return;
                    keyboardMove.current = true;
                    setIndex(next);
                    setHasSlideFocus(true);
                }}>
                {visited.has(i) ?
                    <ProtectedArtwork key={`${theme}:${kind}:${i}`} topic={topic.slug} kind={kind} theme={theme} index={i} label={label} /> : null}
            </button>)}
        </div>
        <span className='learning-materials__announcement' aria-live={paused || hasSlideFocus || kind === 'reader' ? 'polite' : 'off'}>
            {index + 1} of {labels.length}: {labels[index]}
        </span>
    </section>;
});

export function CategoryNavigation({ topics, active, reduced, onSelect, regionId = 'learning-materials-category' }: {
    topics: LearningTopic[]; active: string; reduced: boolean; onSelect: (slug: string) => void; regionId?: string;
}) {
    const rail = useRef<HTMLDivElement>(null);
    const [edges, setEdges] = useState({ left: false, right: false });

    useEffect(() => {
        const strip = rail.current;
        if (!strip) return;
        const measure = () => {
            const left = strip.scrollLeft > 1;
            const right = strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1;
            setEdges(old => old.left === left && old.right === right ? old : { left, right });
        };
        measure();
        strip.addEventListener('scroll', measure, { passive: true });
        window.addEventListener('resize', measure);
        const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
        observer?.observe(strip);
        Array.from(strip.children).forEach(button => observer?.observe(button));
        return () => {
            strip.removeEventListener('scroll', measure);
            window.removeEventListener('resize', measure);
            observer?.disconnect();
        };
    }, [topics, active]);

    const reveal = (index: number, direction: -1 | 0 | 1) => {
        const strip = rail.current;
        const item = strip?.children[index] as HTMLElement | undefined;
        if (!strip || !item || strip.scrollWidth <= strip.clientWidth + 1) return;
        const viewport = strip.getBoundingClientRect();
        const current = item.getBoundingClientRect();
        const pad = 6;
        const left = viewport.left + strip.clientLeft + pad;
        const right = left + strip.clientWidth - pad * 2;
        let delta = current.left < left ? current.left - left : current.right > right ? current.right - right : 0;
        const neighbor = strip.children[index + direction]?.getBoundingClientRect();
        // Keep the selected title readable while revealing its next neighbor where space allows.
        if (neighbor && direction === 1 && neighbor.right > right)
            delta = Math.max(delta, Math.min(neighbor.right - right, current.left - left));
        if (neighbor && direction === -1 && neighbor.left < left)
            delta = Math.min(delta, Math.max(neighbor.left - left, current.right - right));
        if (Math.abs(delta) > 1) strip.scrollTo({ left: strip.scrollLeft + delta, behavior: reduced ? 'instant' : 'smooth' });
    };

    const browse = (direction: -1 | 1) => {
        const strip = rail.current;
        if (!strip || (direction < 0 ? !edges.left : !edges.right)) return;
        const rect = strip.getBoundingClientRect();
        const buttons = Array.from(strip.children);
        const next = direction < 0 ? buttons.map(button => button.getBoundingClientRect().left < rect.left + 1).lastIndexOf(true) :
            buttons.findIndex(button => button.getBoundingClientRect().right > rect.left + strip.clientWidth - 1);
        if (next >= 0) reveal(next, 0);
    };

    const activeIndex = topics.findIndex(item => item.slug === active);
    const overflowing = edges.left || edges.right;
    return <nav aria-label='Learning material categories' className='learning-materials__category-nav' data-overflow={overflowing}>
        <button type='button' className='learning-materials__category-arrow' aria-label='Scroll categories left'
            aria-disabled={!edges.left} onClick={() => browse(-1)}><span aria-hidden='true'>‹</span></button>
        <div className='learning-materials__categories' ref={rail}>
            {topics.map((item, i) => <button type='button' key={item.slug} title={item.title}
                aria-pressed={item.slug === active} aria-controls={regionId}
                onClick={() => {
                    reveal(i, i === activeIndex ? 0 : i < activeIndex ? -1 : 1);
                    onSelect(item.slug);
                }}>{item.title}</button>)}
        </div>
        <button type='button' className='learning-materials__category-arrow' aria-label='Scroll categories right'
            aria-disabled={!edges.right} onClick={() => browse(1)}><span aria-hidden='true'>›</span></button>
    </nav>;
}

export default function LearningMaterials() {
    const [topics, setTopics] = useState<LearningTopic[] | null>(null);
    const [selected, setSelected] = useState('');
    const [reader, setReader] = useState(false);
    const preference = usePresentation();
    useEffect(() => {
        let valid = true;
        let latest = 0;
        const refresh = async () => {
            if (document.visibilityState === 'hidden') return;
            const request = ++latest;
            const result = await fetchMaterials();
            if (valid && request === latest) setTopics(result.ok && result.data?.enabled ? result.data.topics : []);
        };
        void refresh();
        const interval = window.setInterval(refresh, 60000);
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        return () => { valid = false; window.clearInterval(interval); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
    }, []);
    const topic = topics?.find(item => item.slug === selected) ?? topics?.[0];
    return <main className='learning-materials' data-theme={preference.theme}>
        <Link className='learning-materials__back' to={PREMIUM_MEMBER_HOME}>{localize('Back to Home')}</Link>
        <h1>Extra Learning Materials</h1>
        {topics === null ? <p role='status'>Loading learning materials…</p> : !topic ? <p role='status'>Learning materials are not available.</p> : <>
            {topics.length > 1 && <CategoryNavigation topics={topics} active={topic.slug} reduced={preference.reduced}
                onSelect={slug => {
                    if (slug === topic.slug) return;
                    setSelected(slug);
                    setReader(false);
                }} />}
            <div id='learning-materials-category' role='region' aria-labelledby='learning-materials-category-title'>
                <h2 id='learning-materials-category-title'>{topic.title}</h2><p>{topic.description}</p>
                {topic.readerPages.length > 0 && <button type='button' onClick={() => setReader(value => !value)}>
                    {reader ? 'Back to gallery' : 'Open reading edition'}
                </button>}
                {!(reader && topic.readerPages.length) && <p className='learning-materials__hint'>Swipe to browse. Tap to pause or resume.</p>}
                <GalleryTrack key={`${topic.slug}:${reader}:${preference.theme}`} topic={topic} kind={reader && topic.readerPages.length ? 'reader' : 'card'} {...preference} />
            </div>
        </>}
    </main>;
}
