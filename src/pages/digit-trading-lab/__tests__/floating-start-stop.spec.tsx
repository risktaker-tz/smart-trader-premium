// Floating Start/Stop button (Phase 1 + separation fix) — focused acceptance tests.
import { fireEvent, render, screen } from '@testing-library/react';
import FloatingStartStop, { resetFloatingPositionForTests } from '../floating-start-stop';

const renderGroup = (overrides: Partial<Parameters<typeof FloatingStartStop>[0]> = {}) =>
    render(
        <FloatingStartStop isRunning={false} isDisabled={false} onStart={jest.fn()} onStop={jest.fn()} {...overrides} />
    );

// jsdom reports zero rects; the real interaction tests need the button to
// have a place on screen (its viewport rect at pointerdown).
const mockButtonRect = (button: HTMLElement, rect: { left: number; top: number; right: number; bottom: number }) => {
    jest.spyOn(button, 'getBoundingClientRect').mockReturnValue({
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
        x: rect.left,
        y: rect.top,
        toJSON: () => ({}),
    } as DOMRect);
};

const floatingGroup = () => document.body.querySelector('.dtl__floating-controls') as HTMLElement;

describe('FloatingStartStop', () => {
    beforeEach(() => {
        resetFloatingPositionForTests();
    });

    it('renders the Start state when not running and starts on tap', () => {
        const onStart = jest.fn();
        const onStop = jest.fn();
        renderGroup({ onStart, onStop });
        const button = screen.getByRole('button', { name: /start trading/i });
        expect(button).toBeTruthy();
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 40, clientY: 40, button: 0, pointerType: 'mouse' });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 40, clientY: 40 });
        expect(onStart).toHaveBeenCalledTimes(1);
        expect(onStop).not.toHaveBeenCalled();
    });

    it('renders the Stop state when running and stops on tap', () => {
        const onStart = jest.fn();
        const onStop = jest.fn();
        renderGroup({ isRunning: true, onStart, onStop });
        const button = screen.getByRole('button', { name: /stop trading/i });
        expect(button.textContent).toContain('Stop');
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 40, clientY: 40, button: 0, pointerType: 'mouse' });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 40, clientY: 40 });
        expect(onStop).toHaveBeenCalledTimes(1);
        expect(onStart).not.toHaveBeenCalled();
    });

    it('colors reflect the ACTUAL execution state — green idle, blue running', () => {
        const { unmount } = renderGroup({ isRunning: false });
        const idle = screen.getByRole('button', { name: /start trading/i });
        expect(idle.className).not.toContain('dtl__floating-start-stop--running');
        unmount();
        renderGroup({ isRunning: true });
        const running = screen.getByRole('button', { name: /stop trading/i });
        expect(running.className).toContain('dtl__floating-start-stop--running');
    });

    it('never starts/stops when dragging — repositioning is not a trade action', () => {
        const onStart = jest.fn();
        const onStop = jest.fn();
        renderGroup({ onStart, onStop });
        const button = screen.getByRole('button', { name: /start trading/i });
        mockButtonRect(button, { left: 880, top: 630, right: 992, bottom: 674 });
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 40, clientY: 40, button: 0, pointerType: 'mouse' });
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 140, clientY: 120 });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 140, clientY: 120 });
        expect(onStart).not.toHaveBeenCalled();
        expect(onStop).not.toHaveBeenCalled();
    });

    it('supports touch pointer types (mobile dragging)', () => {
        const onStart = jest.fn();
        renderGroup({ onStart });
        const button = screen.getByRole('button', { name: /start trading/i });
        mockButtonRect(button, { left: 880, top: 630, right: 992, bottom: 674 });
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 40, clientY: 40, pointerType: 'touch' });
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 90, clientY: 90, pointerType: 'touch' });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 90, clientY: 90, pointerType: 'touch' });
        expect(onStart).not.toHaveBeenCalled();
    });

    it('respects the disabled state — a tap does nothing', () => {
        const onStart = jest.fn();
        renderGroup({ isDisabled: true, onStart });
        const button = screen.getByRole('button', { name: /start trading/i });
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 40, clientY: 40, button: 0, pointerType: 'mouse' });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 40, clientY: 40 });
        expect(onStart).not.toHaveBeenCalled();
    });

    it('a cancelled gesture never fires a trade action', () => {
        const onStart = jest.fn();
        renderGroup({ onStart });
        const button = screen.getByRole('button', { name: /start trading/i });
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 40, clientY: 40, button: 0, pointerType: 'mouse' });
        fireEvent.pointerCancel(button, { pointerId: 1, clientX: 40, clientY: 40 });
        expect(onStart).not.toHaveBeenCalled();
    });

    // ── Reset separation: the floating control is ONLY Start/Stop — Reset
    // stays the card's static control and never rides the floating button. ──
    it('renders ONLY the Start/Stop control — Reset never appears inside the floating group', () => {
        renderGroup({});
        expect(screen.queryByRole('button', { name: /reset session/i })).toBeNull();
        const group = floatingGroup();
        expect(group.querySelectorAll('button')).toHaveLength(1);
        expect(group.querySelector('.dtl__floating-start-stop')).toBeTruthy();
        expect(group.querySelector('.dtl__floating-reset')).toBeNull();
    });

    // ── Clicking must NEVER move the button — only a deliberate drag may. ──
    it('a clean click never repositions (state flip only changes colors/handler)', () => {
        renderGroup({});
        const button = screen.getByRole('button', { name: /start trading/i });
        const before = floatingGroup().style.left;
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 40, clientY: 40, button: 0, pointerType: 'mouse' });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 40, clientY: 40 });
        expect(floatingGroup().style.left).toBe(before);
    });

    it('a jittery tap that stays on the control snaps back to the origin AND fires the action', () => {
        const onStart = jest.fn();
        renderGroup({ onStart });
        const button = screen.getByRole('button', { name: /start trading/i });
        // The button sits at its default position (jsdom viewport 1024×768,
        // fallback metrics 112×44 → bottom-right 888/636).
        mockButtonRect(button, { left: 880, top: 630, right: 992, bottom: 674 });
        const originLeft = floatingGroup().style.left;
        const originTop = floatingGroup().style.top;
        // 12px of movement — beyond the 10px drag threshold, but the gesture
        // never leaves the control (+ slop): a jittery tap, not a drag.
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 900, clientY: 650, button: 0, pointerType: 'mouse' });
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 912, clientY: 655 });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 912, clientY: 655 });
        expect(onStart).toHaveBeenCalledTimes(1);
        expect(floatingGroup().style.left).toBe(originLeft);
        expect(floatingGroup().style.top).toBe(originTop);
    });

    it('a gesture that pulls the control away repositions it and never fires the action', () => {
        const onStart = jest.fn();
        renderGroup({ onStart });
        const button = screen.getByRole('button', { name: /start trading/i });
        mockButtonRect(button, { left: 880, top: 630, right: 992, bottom: 674 });
        const originLeft = floatingGroup().style.left;
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 900, clientY: 650, button: 0, pointerType: 'mouse' });
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 960, clientY: 700 });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 960, clientY: 700 });
        expect(onStart).not.toHaveBeenCalled();
        expect(floatingGroup().style.left).not.toBe(originLeft);
    });

    it('repeated Start/Stop clicking leaves the position untouched (click → state flip → click)', () => {
        const onStart = jest.fn();
        renderGroup({ onStart });
        const button = screen.getByRole('button', { name: /start trading/i });
        mockButtonRect(button, { left: 880, top: 630, right: 992, bottom: 674 });
        const originLeft = floatingGroup().style.left;
        const originTop = floatingGroup().style.top;
        for (let cycle = 0; cycle < 3; cycle += 1) {
            fireEvent.pointerDown(button, {
                pointerId: cycle,
                clientX: 905,
                clientY: 655,
                button: 0,
                pointerType: 'mouse',
            });
            fireEvent.pointerMove(button, { pointerId: cycle, clientX: 914, clientY: 660 });
            fireEvent.pointerUp(button, { pointerId: cycle, clientX: 914, clientY: 660 });
            expect(onStart).toHaveBeenCalledTimes(cycle + 1);
        }
        expect(floatingGroup().style.left).toBe(originLeft);
        expect(floatingGroup().style.top).toBe(originTop);
    });

    it('keeps the position through a full unmount/remount cycle (click → state flip)', () => {
        const first = renderGroup({});
        const button = screen.getByRole('button', { name: /start trading/i });
        mockButtonRect(button, { left: 880, top: 630, right: 992, bottom: 674 });
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 40, clientY: 40, button: 0, pointerType: 'mouse' });
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 180, clientY: 260 });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 180, clientY: 260 });
        const draggedLeft = floatingGroup().style.left;
        const draggedTop = floatingGroup().style.top;
        expect(draggedLeft).toBeTruthy();
        first.unmount();
        // Remount with the OPPOSITE execution state (the Start→Stop flip).
        renderGroup({ isRunning: true });
        const restored = floatingGroup();
        expect(restored.style.left).toBe(draggedLeft);
        expect(restored.style.top).toBe(draggedTop);
    });

    // ── First-time default position: just BEFORE the tool's own Start
    // button (anchored), with the bottom-right fallback when unmeasurable. ──
    it('appears just before (left of) the anchored Start button on first enable', () => {
        const anchor = {
            getBoundingClientRect: () => ({ left: 400, top: 300, right: 500, bottom: 344 }),
        } as unknown as HTMLElement;
        renderGroup({ defaultAnchorRef: { current: anchor } });
        const group = floatingGroup();
        // Fallback metrics width 112 → left = 400 − 112 − 10 = 278; top aligned.
        expect(group.style.left).toBe('278px');
        expect(group.style.top).toBe('300px');
    });

    it('falls back to the bottom-right default when the anchor is not measurable', () => {
        renderGroup({});
        const group = floatingGroup();
        expect(parseFloat(group.style.left)).toBeGreaterThanOrEqual(8);
        expect(parseFloat(group.style.top)).toBeGreaterThanOrEqual(8);
        expect(parseFloat(group.style.left)).toBeLessThanOrEqual(window.innerWidth);
        expect(parseFloat(group.style.top)).toBeLessThanOrEqual(window.innerHeight);
    });

    it('restores the dragged position over the anchor on re-enable', () => {
        const anchor = {
            getBoundingClientRect: () => ({ left: 400, top: 300, right: 500, bottom: 344 }),
        } as unknown as HTMLElement;
        const first = renderGroup({ defaultAnchorRef: { current: anchor } });
        const button = screen.getByRole('button', { name: /start trading/i });
        mockButtonRect(button, { left: 278, top: 300, right: 390, bottom: 344 });
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 300, clientY: 320, button: 0, pointerType: 'mouse' });
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 700, clientY: 200 });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 700, clientY: 200 });
        const draggedLeft = floatingGroup().style.left;
        first.unmount();
        renderGroup({ defaultAnchorRef: { current: anchor } });
        expect(floatingGroup().style.left).toBe(draggedLeft);
        expect(floatingGroup().style.left).not.toBe('278px');
    });

    it('mounts through a body portal (only the button floats)', () => {
        const { container } = renderGroup({});
        expect(container.querySelector('.dtl__floating-controls')).toBeNull();
        expect(document.body.querySelector('.dtl__floating-controls')).toBeTruthy();
    });

    it('clamps the dragged position inside the viewport', () => {
        renderGroup({});
        const button = screen.getByRole('button', { name: /start trading/i });
        mockButtonRect(button, { left: 880, top: 630, right: 992, bottom: 674 });
        fireEvent.pointerDown(button, { pointerId: 1, clientX: 40, clientY: 40, button: 0, pointerType: 'mouse' });
        // Drag far beyond every viewport boundary (jsdom viewport 1024×768).
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 5000, clientY: 5000 });
        fireEvent.pointerUp(button, { pointerId: 1, clientX: 5000, clientY: 5000 });
        const group = floatingGroup();
        expect(parseFloat(group.style.left)).toBeLessThanOrEqual(window.innerWidth);
        expect(parseFloat(group.style.top)).toBeLessThanOrEqual(window.innerHeight);
    });
});
