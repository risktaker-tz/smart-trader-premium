import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { CategoryNavigation, GalleryTrack, usePresentation } from '../LearningMaterials';
import { fetchMaterials, type LearningTopic } from '../api';
import { FloatingBookIcon } from './controls';
import { applyGesture, fitRect, LAUNCHER, MARGIN, type GestureKind, type Rect } from './geometry';
import './floating-materials.scss';

const GEOMETRY = 'premium_floating_materials_geometry';
const initialGeometry = () => {
    const w = window.innerWidth, h = window.innerHeight;
    const defaults = {
        panel: { x: w - 716, y: 96, width: 680, height: 466 },
        launcher: { x: w - LAUNCHER - 21, y: h - LAUNCHER - 110, width: LAUNCHER, height: LAUNCHER },
    };
    try {
        const saved = JSON.parse(localStorage.getItem(GEOMETRY) ?? 'null');
        for (const key of ['panel', 'launcher'] as const) {
            const r = saved?.[key];
            if (r && [r.x, r.y, r.width, r.height].every(Number.isFinite)) defaults[key] = r;
        }
    } catch { /* Invalid or unavailable storage uses safe defaults. */ }
    defaults.launcher.width = defaults.launcher.height = LAUNCHER;
    return defaults;
};
const toStyle = ({ x, y, width, height }: Rect) => ({ left: x, top: y, width, height });

export default function FloatingMaterialsWindow() {
    const [open, setOpen] = useState(false);
    const [maximized, setMaximized] = useState(false);
    const [closing, setClosing] = useState(false);
    const closeTimer = useRef<number | undefined>(undefined);
    const [geometry, setGeometry] = useState(initialGeometry);
    const [viewport, setViewport] = useState(() => [window.innerWidth, window.innerHeight] as const);
    const [topics, setTopics] = useState<LearningTopic[] | null>(null);
    const [selected, setSelected] = useState('');
    const [zoom, setZoom] = useState(1);
    const [categoriesVisible, setCategoriesVisible] = useState(true);
    const preference = usePresentation();
    const launcherButton = useRef<HTMLButtonElement>(null);
    const minimizeButton = useRef<HTMLButtonElement>(null);
    const shouldFocus = useRef(false);
    const wasDragged = useRef(false);
    const activeGesture = useRef<{
        pointer: number; x: number; y: number; kind: GestureKind; target: keyof typeof geometry; start: Rect; last: Rect;
    } | null>(null);
    const [vw, vh] = viewport;
    const panel = fitRect(geometry.panel, vw, vh);
    const launcher = fitRect(geometry.launcher, vw, vh, LAUNCHER, LAUNCHER);

    useEffect(() => () => window.clearTimeout(closeTimer.current), []);
    useEffect(() => {
        const update = () => setViewport([window.innerWidth, window.innerHeight]);
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, []);
    useEffect(() => {
        if (!shouldFocus.current) return;
        (open ? minimizeButton : launcherButton).current?.focus({ preventScroll: true });
    }, [open]);
    useEffect(() => {
        if (!open) return;
        let alive = true, latest = 0;
        const refresh = async () => {
            if (document.visibilityState === 'hidden') return;
            const ticket = ++latest;
            try {
                const result = await fetchMaterials();
                if (alive && ticket === latest) setTopics(result.ok && result.data?.enabled ? result.data.topics : []);
            } catch { if (alive && ticket === latest) setTopics([]); }
        };
        void refresh();
        const timeout = window.setInterval(refresh, 60000);
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            alive = false;
            window.clearInterval(timeout);
            window.removeEventListener('focus', refresh);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [open]);
    const topic = topics?.find(item => item.slug === selected) ?? topics?.[0];
    const persist = (target: keyof typeof geometry, next: Rect) => {
        try { localStorage.setItem(GEOMETRY, JSON.stringify({ ...geometry, [target]: next })); } catch { /* visual state only */ }
        setGeometry(current => ({ ...current, [target]: next }));
    };
    const begin = (target: keyof typeof geometry, kind: GestureKind, start: Rect) => (e: PointerEvent<HTMLElement>) => {
        if (!e.isPrimary || e.button !== 0 || activeGesture.current) return;
        wasDragged.current = false;
        e.currentTarget.setPointerCapture(e.pointerId);
        activeGesture.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, kind, target, start, last: start };
    };
    const move = (e: PointerEvent<HTMLElement>) => {
        const g = activeGesture.current;
        if (!g || g.pointer !== e.pointerId) return;
        const dx = e.clientX - g.x, dy = e.clientY - g.y;
        if (!wasDragged.current && Math.hypot(dx, dy) < 5) return;
        wasDragged.current = true;
        g.last = applyGesture(g.start, dx, dy, g.kind, vw, vh, g.target === 'launcher');
        setGeometry(current => ({ ...current, [g.target]: g.last }));
    };
    const end = (e: PointerEvent<HTMLElement>) => {
        const g = activeGesture.current;
        if (!g || g.pointer !== e.pointerId) return;
        activeGesture.current = null;
        if (wasDragged.current) persist(g.target, g.last);
    };
    const pointers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end };
    const minimize = () => {
        shouldFocus.current = true;
        wasDragged.current = false;
        activeGesture.current = null;
        if (closing) return;
        const close = () => { setTopics(null); setOpen(false); setMaximized(false); setClosing(false); };
        if (preference.reduced) close();
        else { setClosing(true); closeTimer.current = window.setTimeout(close, 185); }
    };
    const zoomBy = (change: number) => setZoom(z => Math.max(1, Math.min(2, +(z + change).toFixed(2))));
    const changeTopic = (slug: string) => {
        if (slug === topic?.slug) return;
        setSelected(slug);
        setZoom(1);
    };
    return createPortal(open ? (
        <section className={`fm-window learning-materials${closing ? ' fm-window--closing' : ''}`} data-theme={preference.theme} aria-label='Floating Materials window'
            style={{ ...toStyle(maximized ? { x: MARGIN, y: MARGIN, width: vw - 2 * MARGIN, height: vh - 2 * MARGIN } : panel),
                '--fm-zoom': zoom, '--fm-origin-x': `${launcher.x + launcher.width / 2 - (maximized ? MARGIN : panel.x)}px`,
                '--fm-origin-y': `${launcher.y + launcher.height / 2 - (maximized ? MARGIN : panel.y)}px` } as CSSProperties}
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); minimize(); } }}>
            <header className='fm-window__header'>
                <div className='fm-window__drag' onPointerDown={maximized ? undefined : begin('panel', 'move', panel)}
                    {...pointers} onDoubleClick={() => setMaximized(value => !value)}>
                    <FloatingBookIcon /><h2>Floating Materials</h2>
                </div>
                {!!topic && <button type='button' className='fm-window__category-toggle'
                    aria-label={categoriesVisible ? 'Hide categories' : 'Show categories'}
                    title={categoriesVisible ? 'Hide categories' : 'Show categories'}
                    aria-expanded={categoriesVisible} aria-controls='fm-category-bar'
                    onClick={() => setCategoriesVisible(value => !value)}>
                    <svg aria-hidden='true' viewBox='0 0 24 24' width='19' height='19' fill='none'
                        stroke='currentColor' strokeWidth='1.5' strokeLinecap='round'>
                        <rect x='2.5' y='5' width='19' height='14' rx='2.5' />
                        <path d='M6 9h2m3 0h2m3 0h2' />
                        {!categoriesVisible && <path d='M5 20 20 4' />}
                    </svg>
                </button>}
                <span className='fm-window__header-spacer' />
                <button ref={minimizeButton} type='button' aria-label='Minimize Floating Materials' title='Minimize' onClick={minimize}>−</button>
                <button type='button' aria-label={maximized ? 'Restore Floating Materials' : 'Maximize Floating Materials'}
                    title={maximized ? 'Restore' : 'Maximize'} onClick={() => setMaximized(v => !v)}>{maximized ? '❐' : '□'}</button>
                <button type='button' aria-label='Close Floating Materials to launcher' title='Close to launcher' onClick={minimize}>×</button>
            </header>
            {!!topic && !!topics && <div id='fm-category-bar' hidden={!categoriesVisible}>
                <CategoryNavigation topics={topics} active={topic.slug} reduced={preference.reduced}
                    onSelect={changeTopic} regionId='fm-current-material' />
            </div>}
            <div id='fm-current-material' className='fm-window__body'>
                {topics === null ? <p role='status'>Loading learning materials…</p> : !topic ? <p role='status'>Learning materials are not available.</p> :
                    topic.cards.length ? <GalleryTrack key={`${topic.slug}:${preference.theme}`} topic={topic} kind='card' floating {...preference} /> :
                        <p role='status'>No slides available in this category.</p>}
            </div>
            <footer className='fm-window__footer'>
                <span>Swipe slides · tap to pause</span>
                <button type='button' aria-label='Zoom out' disabled={zoom <= 1 || !topic} onClick={() => zoomBy(-.25)}>−</button>
                <button type='button' aria-label='Reset zoom' title='Reset zoom' disabled={!topic} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
                <button type='button' aria-label='Zoom in' disabled={zoom >= 2 || !topic} onClick={() => zoomBy(.25)}>+</button>
            </footer>
            {!maximized && (['e', 's', 'se'] as const).map(kind => <div key={kind} aria-hidden='true' className={`fm-resize fm-resize--${kind}`}
                onPointerDown={begin('panel', kind, panel)} {...pointers} />)}
        </section>
    ) : (
        <button type='button' ref={launcherButton} className='fm-launcher' aria-label='Open Floating Materials'
            title='Open Floating Materials' style={toStyle(launcher)} onPointerDown={begin('launcher', 'move', launcher)}
            {...pointers} onKeyDown={e => {
                const direction = { ArrowUp: [0, -8], ArrowDown: [0, 8], ArrowLeft: [-8, 0], ArrowRight: [8, 0] }[e.key];
                if (!direction) return;
                e.preventDefault();
                persist('launcher', applyGesture(launcher, direction[0], direction[1], 'move', vw, vh, true));
            }} onClick={e => {
                if (wasDragged.current && e.detail > 0) { wasDragged.current = false; return; }
                wasDragged.current = false;
                shouldFocus.current = true;
                setOpen(true);
            }}><FloatingBookIcon /></button>
    ), document.body);
}
