// Full-view Trading View for the Trading Lab — the app's OWN Trading View:
// the exact same component and charts.deriv.com URL the app's Trading View
// tab uses, opened over the lab right below the app header. The header
// keeps its normal flow (Reports / live tick price) and carries the escape
// route ("Back to Trading Lab") while the view is open; the tab bar and the
// page content stay covered underneath, and closing returns the lab exactly
// as it was — nothing underneath is unmounted or scrolled.
//
// The hosted page's own "deriv" word strip is reclaimed for the chart: the
// embed is shifted up behind the layer's top edge (overflow hidden), which
// is exactly the vertical space the chart gains. Escape routes: the header
// button and the Escape key.
//
// THE HEADER STAYS REACHABLE: while the layer is open it toggles a
// `dtl-tv-view-open` class on <body>; the stylesheet raises the app header
// above the layer (the layer's top edge is the header's bottom, so the bar
// itself never covers the chart) — the header's dropdowns (the account
// switcher above all) open DOWNWARD into the layer's region and must float
// over the chart instead of being buried behind it. Without this, switching
// accounts while the full view is open is impossible.
import { useEffect, useRef } from 'react';
import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
    isTradingViewFullViewOpen,
    setTradingViewFullViewOpen,
    subscribeTradingViewFullViewOpen,
} from '@/components/trading-view-chart/full-view-bus';
import TradingViewComponent from '@/components/trading-view-chart/trading-view';
import TradingViewEscapeRoute from '@/components/layout/header/trading-view-escape-route';
import './trading-view-full-view.scss';

const TV_VIEW_OPEN_CLASS = 'dtl-tv-view-open';

const TradingViewFullView = () => {
    const isOpen = useSyncExternalStore(subscribeTradingViewFullViewOpen, isTradingViewFullViewOpen);
    const layerRef = useRef<HTMLDivElement | null>(null);

    // Escape closes the view.
    useEffect(() => {
        if (!isOpen) return undefined;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setTradingViewFullViewOpen(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen]);

    // The layer starts exactly where the app header ends (measured at
    // runtime, so it follows the header height on every breakpoint) and
    // fills the rest of the viewport. While the layer is open the header is
    // raised above it (body class — see the stylesheet) so every header
    // dropdown stays reachable; the class is removed on close so the app's
    // own stacking is restored byte-for-byte.
    useEffect(() => {
        if (!isOpen) return undefined;
        document.body.classList.add(TV_VIEW_OPEN_CLASS);
        const header = document.querySelector('.app-header, .deriv-header');
        const positionBelowHeader = () => {
            const top = header ? header.getBoundingClientRect().bottom : 78;
            layerRef.current?.style.setProperty('--dtl-tv-top', `${Math.max(0, top)}px`);
        };
        positionBelowHeader();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(positionBelowHeader) : null;
        if (header) observer?.observe(header);
        window.addEventListener('resize', positionBelowHeader);
        return () => {
            observer?.disconnect();
            document.body.classList.remove(TV_VIEW_OPEN_CLASS);
            window.removeEventListener('resize', positionBelowHeader);
        };
    }, [isOpen]);

    if (!isOpen) return null;

    // Body-level portal: immune to any stacking context inside the lab page,
    // positioned relative to the viewport.
    return createPortal(
        <section ref={layerRef} className='dtl__tv-view' aria-label='Trading View'>
            <div className='dtl__tv-toolbar'>
                <TradingViewEscapeRoute />
            </div>
            <div className='dtl__tv-frame'>
                <TradingViewComponent />
            </div>
        </section>,
        document.body
    );
};

export default TradingViewFullView;