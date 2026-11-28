// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — FLOATING START/STOP BUTTON
//
// An OPTIONAL, draggable floating Start/Stop button for the CURRENTLY
// selected Trading Lab tool:
//   • Enabled only through the "Floating Start/Stop" toggle in the
//     Start/Stop Control card (default OFF; the LAB resets it on every
//     tool switch — never transferred, never auto-restored).
//   • The floating control is ONLY Start/Stop. Reset is a STATIC control
//     of the Start/Stop Control card (immediately before the "Floating
//     Start/Stop" toggle) — it never rides the floating button, never
//     follows a drag and is never rendered inside it.
//   • Colors reflect the bot's ACTUAL execution state, not the last
//     button clicked: GREEN = stopped/inactive, BLUE = running — the
//     same session state the original card's green/red Start/Stop button
//     shows (one authoritative state, floating or not).
//   • Shares the ONE authoritative execution state: `isRunning` comes from
//     the same session the original card reads and the handlers are the
//     EXACT same validated start/stop callbacks. No separate engine,
//     no duplicate purchase mechanism.
//   • Clicks NEVER move the button and drags NEVER trigger actions:
//     a pointer interaction only becomes a drag after >10px of movement;
//     a jittery tap that never leaves the control ends in CLICK semantics
//     (position restored to the origin, action fires), so repeated
//     Start/Stop clicking can never wander the button — only a gesture
//     that deliberately pulls the control away repositions it. The
//     position is kept at module level, so trading-state transitions,
//     re-renders and even unmount/remount cycles can never reset or
//     "teleport" it.
//   • First-time default position: immediately BEFORE (left of) the tool's
//     own Start button — easy to find; once dragged anywhere, the chosen
//     position persists (bottom-right remains the fallback when the anchor
//     is not measurable, e.g. jsdom tests).
//   • Pointer Events drive BOTH mouse and touch dragging; the button is
//     clamped inside the viewport (safe margins) and re-clamped on resize
//     / orientation change; listeners are fully cleaned up on unmount.
// ═══════════════════════════════════════════════════════════════════════

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import classNames from 'classnames';

/** Movement (px) beyond which a pointer interaction counts as a drag, not a click. */
const DTA_DRAG_THRESHOLD_PX = 10;
/** Tolerance (px) around the ORIGINAL button rect for the stayed-on-control test. */
const DTA_TAP_SLOP_PX = 8;
/** Minimum distance kept from every viewport edge. */
const DTA_EDGE_MARGIN_PX = 8;
/** Fallback metrics when the button has not been measured yet (tests/jsdom). */
const DTA_FALLBACK_SIZE = { width: 112, height: 44 };

// Position survives remounts (state flips, tool re-renders): a click that
// changes the execution state must never move the button, and re-enabling
// floating mode returns it to where the user left it.
let savedFloatingPosition: { left: number; top: number } | null = null;

/**
 * Test-only: clear the module-level position so a spec can exercise the
 * FIRST-EVER enable path (anchor placement) deterministically.
 */
export const resetFloatingPositionForTests = (): void => {
    savedFloatingPosition = null;
};

export interface FloatingStartStopProps {
    /** The authoritative execution state of the CURRENT tool. */
    isRunning: boolean;
    /** Mirrors the original Start button's disabled logic. */
    isDisabled: boolean;
    startHint?: string;
    /** The EXACT handlers the original Start/Stop card uses. */
    onStart: () => void;
    onStop: () => void;
    /**
     * The tool's own Start button (from the SAME Start/Stop card) — read
     * ONCE to place the first-ever position just before that button so
     * first-time users find the floating control immediately.
     */
    defaultAnchorRef?: React.RefObject<HTMLElement | null>;
}

interface DtaDragState {
    pointerId: number;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
    /** The button's viewport rect at pointerdown (null when unmeasurable). */
    originRect: { left: number; top: number; right: number; bottom: number } | null;
    /** The gesture moved ≥ DTA_DRAG_THRESHOLD_PX. */
    moved: boolean;
    /** The gesture at any point left the control (+ slop) — a real drag intent. */
    leftControl: boolean;
}

const clampToViewport = (left: number, top: number, width: number, height: number): { left: number; top: number } => {
    const safeWidth = width > 0 ? width : DTA_FALLBACK_SIZE.width;
    const safeHeight = height > 0 ? height : DTA_FALLBACK_SIZE.height;
    const maxLeft = Math.max(DTA_EDGE_MARGIN_PX, window.innerWidth - safeWidth - DTA_EDGE_MARGIN_PX);
    const maxTop = Math.max(DTA_EDGE_MARGIN_PX, window.innerHeight - safeHeight - DTA_EDGE_MARGIN_PX);
    return {
        left: Math.min(Math.max(DTA_EDGE_MARGIN_PX, left), maxLeft),
        top: Math.min(Math.max(DTA_EDGE_MARGIN_PX, top), maxTop),
    };
};

const isWithinTapSlop = (
    x: number,
    y: number,
    rect: { left: number; top: number; right: number; bottom: number } | null
): boolean => {
    if (!rect) return false;
    return (
        x >= rect.left - DTA_TAP_SLOP_PX &&
        x <= rect.right + DTA_TAP_SLOP_PX &&
        y >= rect.top - DTA_TAP_SLOP_PX &&
        y <= rect.bottom + DTA_TAP_SLOP_PX
    );
};

const FloatingStartStop: React.FC<FloatingStartStopProps> = ({
    isRunning,
    isDisabled,
    startHint,
    onStart,
    onStop,
    defaultAnchorRef,
}) => {
    const groupRef = useRef<HTMLDivElement | null>(null);
    const dragRef = useRef<DtaDragState | null>(null);
    const [position, setPosition] = useState<{ left: number; top: number } | null>(savedFloatingPosition);
    const [isDragging, setIsDragging] = useState(false);

    const measure = (): { width: number; height: number } => ({
        width: groupRef.current?.offsetWidth || DTA_FALLBACK_SIZE.width,
        height: groupRef.current?.offsetHeight || DTA_FALLBACK_SIZE.height,
    });

    // Default position (first enable only): immediately BEFORE (left of)
    // the tool's own Start button when its rect is measurable — first-time
    // users find the floating control right next to the button they know.
    // Without a measurable anchor the previous bottom-right default stands.
    // A previously dragged position is always restored instead — rerenders
    // and state transitions never reposition.
    useLayoutEffect(() => {
        if (position) return;
        const size = measure();
        const anchorRect = defaultAnchorRef?.current?.getBoundingClientRect();
        const anchored =
            anchorRect && anchorRect.right > 0 && anchorRect.bottom > 0
                ? clampToViewport(anchorRect.left - size.width - 10, anchorRect.top, size.width, size.height)
                : null;
        const next =
            anchored ??
            clampToViewport(
                window.innerWidth - size.width - 24,
                window.innerHeight - size.height - 88,
                size.width,
                size.height
            );
        savedFloatingPosition = next;
        setPosition(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only default
    }, []);

    // Stay inside the viewport on resize / orientation change.
    useEffect(() => {
        const reclamp = () => {
            setPosition(prev => {
                if (!prev) return prev;
                const size = measure();
                const next = clampToViewport(prev.left, prev.top, size.width, size.height);
                savedFloatingPosition = next;
                return next;
            });
        };
        window.addEventListener('resize', reclamp);
        window.addEventListener('orientationchange', reclamp);
        return () => {
            window.removeEventListener('resize', reclamp);
            window.removeEventListener('orientationchange', reclamp);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- measure is a stable ref read
    }, []);

    const handlePointerDown = (event: React.PointerEvent<HTMLElement>): void => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const current = position ?? { left: 0, top: 0 };
        let originRect: { left: number; top: number; right: number; bottom: number } | null = null;
        try {
            const rect = event.currentTarget.getBoundingClientRect();
            originRect = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
        } catch {
            originRect = null;
        }
        dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originLeft: current.left,
            originTop: current.top,
            originRect,
            moved: false,
            leftControl: false,
        };
        try {
            event.currentTarget.setPointerCapture?.(event.pointerId);
        } catch {
            /* jsdom / older browsers: capture is optional */
        }
    };

    const handlePointerMove = (event: React.PointerEvent<HTMLElement>): void => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) < DTA_DRAG_THRESHOLD_PX) return;
        drag.moved = true;
        if (!isWithinTapSlop(event.clientX, event.clientY, drag.originRect)) drag.leftControl = true;
        setIsDragging(true);
        const size = measure();
        const next = clampToViewport(drag.originLeft + dx, drag.originTop + dy, size.width, size.height);
        savedFloatingPosition = next;
        setPosition(next);
    };

    // A cancelled gesture is an aborted gesture — never a trade action; any
    // drag offset already applied simply stands (standard drag semantics).
    const handlePointerCancel = (event: React.PointerEvent<HTMLElement>): void => {
        dragRef.current = null;
        setIsDragging(false);
        try {
            event.currentTarget.releasePointerCapture?.(event.pointerId);
        } catch {
            /* capture is optional */
        }
    };

    const fireAction = (event: React.PointerEvent<HTMLElement>): void => {
        const action = event.currentTarget.dataset.dtlFloatingAction;
        if (action === 'start' && !isDisabled) onStart();
        else if (action === 'stop' && isRunning) onStop();
    };

    const handlePointerUp = (event: React.PointerEvent<HTMLElement>): void => {
        const drag = dragRef.current;
        dragRef.current = null;
        setIsDragging(false);
        try {
            event.currentTarget.releasePointerCapture?.(event.pointerId);
        } catch {
            /* capture is optional */
        }
        if (!drag) return;
        if (!drag.moved) {
            // Clean tap: no drag classification — the intended action fires
            // and the position was never touched.
            fireAction(event);
            return;
        }
        if (!drag.leftControl && isWithinTapSlop(event.clientX, event.clientY, drag.originRect)) {
            // The gesture moved a little but STAYED on the control — a
            // jittery tap, not a deliberate drag: restore the origin position
            // (clicking can never move the button) and fire the action.
            savedFloatingPosition = { left: drag.originLeft, top: drag.originTop };
            setPosition({ left: drag.originLeft, top: drag.originTop });
            fireAction(event);
            return;
        }
        // Deliberate drag: the reposition stands; it must NEVER start/stop.
    };

    return createPortal(
        <div
            ref={groupRef}
            className={classNames('dtl__floating-controls', {
                'dtl__floating-controls--running': isRunning,
                'dtl__floating-controls--dragging': isDragging,
            })}
            style={position ? { left: position.left, top: position.top } : undefined}
        >
            <button
                type='button'
                data-dtl-floating-action={isRunning ? 'stop' : 'start'}
                className={classNames('dtl__floating-start-stop', {
                    // GREEN = stopped/inactive · BLUE = running — the REAL
                    // execution state, mirroring the Start/Stop card's own
                    // state (its button is green/red for the same states).
                    'dtl__floating-start-stop--running': isRunning,
                    'dtl__floating-start-stop--dragging': isDragging,
                })}
                aria-label={isRunning ? 'Stop trading (floating control)' : 'Start trading (floating control)'}
                title={
                    isRunning
                        ? 'Stop — the same control as the Start/Stop card'
                        : startHint || 'Start — the same control as the Start/Stop card'
                }
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                onClick={event => event.preventDefault()}
            >
                {isRunning ? '■ Stop' : '▶ Start'}
            </button>
        </div>,
        document.body
    );
};

export default FloatingStartStop;
