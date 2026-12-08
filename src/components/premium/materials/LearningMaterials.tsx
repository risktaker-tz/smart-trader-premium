import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import useThemeSwitcher from '@/hooks/useThemeSwitcher';
import { fetchMaterials, getAsset, type Kind, type LearningTopic, type Theme } from './api';
import './materials.scss';
import { localize } from '@deriv-com/translations';
import { PREMIUM_MEMBER_HOME } from '@/utils/premium/member-home';

const ROTATION_MS = 5700;

function usePresentation() {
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

function GalleryTrack({ topic, kind, theme, reduced }: {
    topic: LearningTopic; kind: Kind; theme: Theme; reduced: boolean;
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
            const left = element.scrollLeft + target.getBoundingClientRect().left - element.getBoundingClientRect().left - element.clientLeft;
            element.scrollTo({ left, behavior: reduced ? 'instant' : 'smooth' });
        }
    }, [index, labels.length, reduced, theme]);
    if (!labels.length) return null;
    return <section className='learning-materials__gallery' aria-label={kind === 'card' ? 'Gallery Track' : 'Reading edition'}
        onFocus={event => {
            if (event.target.matches(':focus-visible')) setHasSlideFocus(true);
        }}
        onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setHasSlideFocus(false);
        }}>
        <div className='learning-materials__track' ref={track} data-theme={theme}>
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
            {topics.length > 1 && <div role='group' aria-label='Learning material categories' className='learning-materials__categories'>
                {topics.map(item => <button type='button' key={item.slug} aria-pressed={item.slug === topic.slug}
                    aria-controls='learning-materials-category'
                    onClick={() => {
                        if (item.slug === topic.slug) return;
                        setSelected(item.slug);
                        setReader(false);
                    }}>{item.title}</button>)}
            </div>}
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
