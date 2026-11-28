import { act, fireEvent, render, screen } from '@testing-library/react';
import {
    CARD_ORDER_STORAGE_KEY,
    CARD_REGISTRY,
    CardReorderProvider,
    cardTitleFor,
    computeCardMove,
    computeRepelDeltas,
    HOLD_TO_DRAG_MS,
    sanitizeCardOrder,
    SortableCard,
    useCardOrder,
} from '../card-reorder';

describe('card registry', () => {
    // Views that were previously grouped into one 'workspace' / one
    // 'trading_controls' / one outer 'trading' wrapper — the user must be
    // able to drag every foldable card of these tools individually.
    const TOOL_VIEWS = [
        'matches_tool',
        'differs_tool',
        'advanced_over_under_pro',
    ];

    it('exposes granular defaults for every previously grouped tool view', () => {
        TOOL_VIEWS.forEach(view => {
            const ids = CARD_REGISTRY[view].defaults;
            expect(ids.length).toBeGreaterThan(2);
            // The old grouped identity must be gone.
            expect(ids).not.toContain('workspace');
            expect(ids).not.toContain('trading_controls');
        });
    });

    it('gives every tool foldable card its own id, unique and titled', () => {
        Object.entries(CARD_REGISTRY).forEach(([view, { defaults, titles }]) => {
            expect(new Set(defaults).size).toBe(defaults.length);
            defaults.forEach(id => {
                expect(typeof titles[id]).toBe('string');
                expect(titles[id].length).toBeGreaterThan(0);
                expect(cardTitleFor(view, id)).toBe(titles[id]);
            });
        });
    });

    it('keeps the hedging card of High/Low Tick movable on its own', () => {
        expect(CARD_REGISTRY.high_low_tick.defaults).toContain('hedging');
        expect(CARD_REGISTRY.high_low_tick.titles.hedging).toBe('Hedging (High + Low)');
    });

    it('exposes the Accumulators view with the user\u2019s default arrangement — and never a missing entry', () => {
        // The registry entry is what makes the accumulator cards movable
        // at all: without it every orderOf() is −1, moves compute against
        // an empty permutation and a drag snaps straight back.
        const { defaults, titles } = CARD_REGISTRY.accumulators;
        // Right after the lab's pinned first card: Accumulator Settings,
        // Accumulators Chart, Accumulators Trading, then Trade Settings —
        // Trade Settings is its OWN card, never merged into the trading
        // card. An open deal joins at the end while one is open.
        expect(defaults).toEqual([
            'accumulator_settings',
            'chart',
            'trading',
            'trade_settings',
            'open_deal',
        ]);
        expect(titles.accumulator_settings).toBe('Accumulator Settings');
        expect(titles.chart).toBe('Accumulators Chart');
        expect(titles.trading).toBe('Accumulators Trading');
        expect(titles.trade_settings).toBe('Trade Settings');
        expect(titles.open_deal).toBe('Accumulators open deal');
    });

    it('registers the Over/Under Auto Market Monitor below Trade Settings in the contract — and never in the tool', () => {
        // The Auto Market Monitor belongs to the Over/Under CONTRACT view
        // only: its own movable card, directly below Trade Settings by
        // default (last in the contract's default order).
        const { defaults, titles } = CARD_REGISTRY.over_under;
        expect(defaults[defaults.length - 1]).toBe('auto_market_monitor');
        expect(defaults.indexOf('auto_market_monitor')).toBeGreaterThan(defaults.indexOf('trade_settings'));
        expect(titles.auto_market_monitor).toBe('Auto Market Monitor');
    });

    it('gives every granular view its own independent Trade Settings card', () => {
        // Trade Settings card independence — a GLOBAL requirement: every
        // contract and tool view registers a 'trade_settings' card (own
        // container, header, fold state and drag identity) instead of an
        // inline section of the trading card. The Strategy Builder view
        // has no card registry at all (its cards are not movable), so it
        // renders its own standalone settings card without drag.
        const granularViews = [
            'matches_differs',
            'matches_tool',
            'differs_tool',
            'advanced_over_under_pro',
            'rise_fall_tool',
            'only_ups_downs',
            'high_low_tick',
            'multipliers',
            'touch_no_touch',
            'vanilla_options',
            'turbo_options',
            'between_contracts',
            'in_out_contracts',
            'asian_options',
            'reset_call_put',
        ];
        for (const view of granularViews) {
            const { defaults, titles } = CARD_REGISTRY[view];
            expect(defaults).toContain('trade_settings');
            expect(titles.trade_settings).toBe('Trade Settings');
            // The settings card is registered once — never duplicated.
            expect(defaults.filter(id => id === 'trade_settings')).toHaveLength(1);
        }
        expect(CARD_REGISTRY.rise_fall_tool.defaults).toEqual([
            'analysis',
            'histogram',
            'trading',
            'trade_settings',
            'purchase_timing',
        ]);
        expect(CARD_REGISTRY.only_ups_downs.defaults).toEqual(['analysis', 'chart', 'trading', 'trade_settings']);
        // The views that already carried the independent card keep it.
        for (const view of ['over_under', 'even_odd', 'rise_fall', 'rise_fall_boom_crash', 'accumulators']) {
            expect(CARD_REGISTRY[view].defaults).toContain('trade_settings');
        }
    });
});

describe('card order sanitizer', () => {
    const defaults = ['trading', 'analysis', 'automation', 'histogram'];

    it('falls back to the default order when nothing is saved', () => {
        expect(sanitizeCardOrder(undefined, defaults)).toEqual(defaults);
        expect(sanitizeCardOrder(null, defaults)).toEqual(defaults);
        expect(sanitizeCardOrder('nonsense', defaults)).toEqual(defaults);
    });

    it('keeps a valid saved permutation as-is', () => {
        expect(sanitizeCardOrder(['automation', 'trading', 'histogram', 'analysis'], defaults)).toEqual([
            'automation',
            'trading',
            'histogram',
            'analysis',
        ]);
    });

    it('drops unknown ids and duplicates', () => {
        expect(sanitizeCardOrder(['ghost', 'analysis', 'analysis', 'trading'], defaults)).toEqual([
            'analysis',
            'trading',
            'automation',
            'histogram',
        ]);
    });

    it('appends newly introduced cards in their default positions at the end', () => {
        expect(sanitizeCardOrder(['histogram', 'trading'], defaults)).toEqual([
            'histogram',
            'trading',
            'analysis',
            'automation',
        ]);
    });

    it('returns an empty order for an empty default set', () => {
        expect(sanitizeCardOrder(['trading'], [])).toEqual([]);
    });

    it('migrates a pre-granular saved order to the new tool card ids', () => {
        // Saved before the flattening: the tool views stored the grouped
        // 'workspace' / 'trading_controls' identities. Those ids no longer
        // exist — the sanitizer drops them and appends every new
        // granular card in its default position (no crash, clean slate).
        const matchesToolDefaults = CARD_REGISTRY.matches_tool.defaults;
        expect(sanitizeCardOrder(['workspace', 'trading_controls'], matchesToolDefaults)).toEqual(
            matchesToolDefaults
        );
        // A saved order that knew some granular ids keeps them in order.
        const differsToolDefaults = CARD_REGISTRY.differs_tool.defaults;
        const saved = ['auto_scanner', 'workspace', 'markets', 'trading'];
        expect(sanitizeCardOrder(saved, differsToolDefaults)).toEqual([
            'auto_scanner',
            'markets',
            'trading',
            ...differsToolDefaults.filter(id => !['auto_scanner', 'markets', 'trading'].includes(id)),
        ]);
    });
});

describe('card move computation', () => {
    const order = ['trading', 'analysis', 'automation', 'histogram'];

    it('moves a card before the target', () => {
        expect(computeCardMove(order, 'histogram', 'analysis', 'before')).toEqual([
            'trading',
            'histogram',
            'analysis',
            'automation',
        ]);
    });

    it('moves a card after the target', () => {
        expect(computeCardMove(order, 'trading', 'automation', 'after')).toEqual([
            'analysis',
            'automation',
            'trading',
            'histogram',
        ]);
    });

    it('returns the same reference for a no-op, a self-move or unknown ids', () => {
        expect(computeCardMove(order, 'trading', 'analysis', 'before')).toBe(order);
        expect(computeCardMove(order, 'analysis', 'analysis', 'before')).toBe(order);
        expect(computeCardMove(order, 'ghost', 'analysis', 'before')).toBe(order);
        expect(computeCardMove(order, 'trading', 'ghost', 'before')).toBe(order);
    });
});

describe('magnetic repel deltas', () => {
    const geom = (top: number, height: number) => ({ top, bottom: top + height, height });

    /** pinned(0–100) gap 10 a(110–310) gap 10 b(320–520) gap 10 c(530–730) */
    const makeGeometry = () => {
        const map = new Map<string, ReturnType<typeof geom>>();
        map.set('pinned', geom(0, 100));
        map.set('a', geom(110, 200));
        map.set('b', geom(320, 200));
        map.set('c', geom(530, 200));
        return map;
    };
    const visual = ['pinned', 'a', 'b', 'c'];
    const perm = ['a', 'b', 'c'];

    it('pushes the passed cards aside by exactly one slot', () => {
        const next = computeCardMove(perm, 'a', 'c', 'after'); // [b, c, a]
        const deltas = computeRepelDeltas(visual, makeGeometry(), perm, next);
        expect(deltas.get('a')).toBe(420); // the source slot travels two slots down
        expect(deltas.get('b')).toBe(-210); // b and c are pushed up one slot each
        expect(deltas.get('c')).toBe(-210);
        expect(deltas.has('pinned')).toBe(false); // locked cards keep their slot
    });

    it('pulls the passed cards aside when moving up', () => {
        const next = computeCardMove(perm, 'c', 'a', 'before'); // [c, a, b]
        const deltas = computeRepelDeltas(visual, makeGeometry(), perm, next);
        expect(deltas.get('c')).toBe(-420);
        expect(deltas.get('a')).toBe(210);
        expect(deltas.get('b')).toBe(210);
    });

    it('lands cards exactly when heights differ', () => {
        const map = new Map<string, ReturnType<typeof geom>>();
        map.set('pinned', geom(0, 100));
        map.set('tall', geom(110, 300));
        map.set('short', geom(420, 100));
        const deltas = computeRepelDeltas(['pinned', 'tall', 'short'], map, ['tall', 'short'], ['short', 'tall']);
        expect(deltas.get('short')).toBe(-310);
        expect(deltas.get('tall')).toBe(110);
    });

    it('ignores collapsed cards that occupy no visual slot', () => {
        const map = new Map<string, ReturnType<typeof geom>>();
        map.set('pinned', geom(0, 100));
        map.set('b', geom(110, 200)); // 'a' is collapsed — no geometry
        const deltas = computeRepelDeltas(['pinned', 'b'], map, ['a', 'b'], ['b', 'a']);
        expect(deltas.size).toBe(0);
    });

    it('returns no deltas for a no-op move or missing target', () => {
        expect(computeRepelDeltas(visual, makeGeometry(), perm, perm).size).toBe(0);
        expect(computeRepelDeltas(visual, makeGeometry(), perm, null).size).toBe(0);
    });
});

describe('useCardOrder persistence', () => {
    beforeEach(() => {
        window.localStorage.clear();
    });

    const HookProbe = ({ view }: { view: string }) => {
        const { order } = useCardOrder(view, ['trading', 'analysis']);
        return <div data-testid='order'>{order.join(',')}</div>;
    };

    it('renders the default order and persists a saved one across remounts', () => {
        const { unmount } = render(<HookProbe view='rise_fall' />);
        expect(screen.getByTestId('order').textContent).toBe('trading,analysis');
        unmount();

        window.localStorage.setItem(CARD_ORDER_STORAGE_KEY, JSON.stringify({ rise_fall: ['analysis', 'trading'] }));
        render(<HookProbe view='rise_fall' />);
        expect(screen.getByTestId('order').textContent).toBe('analysis,trading');
    });

    it('ignores saved orders that belong to a different view', () => {
        window.localStorage.setItem(CARD_ORDER_STORAGE_KEY, JSON.stringify({ over_under: ['analysis', 'trading'] }));
        render(<HookProbe view='rise_fall' />);
        expect(screen.getByTestId('order').textContent).toBe('trading,analysis');
    });

    it('survives corrupt storage without throwing', () => {
        window.localStorage.setItem(CARD_ORDER_STORAGE_KEY, '{not json');
        render(<HookProbe view='rise_fall' />);
        expect(screen.getByTestId('order').textContent).toBe('trading,analysis');
    });
});

describe('SortableCard drag wiring', () => {
    const defaults = ['card_a', 'card_b'];

    const Harness = () => {
        const { order, orderOf, moveCard } = useCardOrder('view', defaults);
        return (
            <CardReorderProvider order={order} orderOf={orderOf} moveCard={moveCard}>
                <SortableCard id='card_a' title='Card A'>
                    <div>content-a</div>
                </SortableCard>
                <SortableCard id='card_b' title='Card B'>
                    <div>content-b</div>
                </SortableCard>
                <SortableCard id='pinned' title='Pinned' locked pinnedOrder={-1}>
                    <div>content-pinned</div>
                </SortableCard>
            </CardReorderProvider>
        );
    };

    it('renders a grip handle on movable cards but none on locked ones', () => {
        render(<Harness />);
        expect(screen.getByRole('button', { name: /Move Card A/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Move Pinned/ })).not.toBeInTheDocument();
        expect(screen.getByText('content-pinned')).toBeInTheDocument();
    });

    it('applies the persisted flex order to each wrapper', () => {
        window.localStorage.setItem(CARD_ORDER_STORAGE_KEY, JSON.stringify({ view: ['card_b', 'card_a'] }));
        render(<Harness />);
        const wrapperA = screen.getByText('content-a').parentElement!;
        const wrapperB = screen.getByText('content-b').parentElement!;
        expect(wrapperA).toHaveStyle({ order: 1 });
        expect(wrapperB).toHaveStyle({ order: 0 });
        // The pinned card keeps its explicit negative order.
        const pinned = screen.getByText('content-pinned').parentElement!;
        expect(pinned).toHaveStyle({ order: -1 });
    });

    it('moves a card with the ArrowUp / ArrowDown keys and persists the result', () => {
        render(<Harness />);
        fireEvent.keyDown(screen.getByRole('button', { name: /Move Card B/ }), { key: 'ArrowUp' });
        expect(window.localStorage.getItem(CARD_ORDER_STORAGE_KEY)).toContain('"view":["card_b","card_a"]');
        fireEvent.keyDown(screen.getByRole('button', { name: /Move Card B/ }), { key: 'ArrowDown' });
        expect(window.localStorage.getItem(CARD_ORDER_STORAGE_KEY)).toContain('"view":["card_a","card_b"]');
    });
});

describe('live drag preview and drop exchange', () => {
    const defaults = ['card_a', 'card_b'];

    const Harness = () => {
        const { order, orderOf, moveCard } = useCardOrder('view', defaults);
        return (
            <CardReorderProvider order={order} orderOf={orderOf} moveCard={moveCard}>
                <SortableCard id='card_a' title='Card A'>
                    <div id='inner_a'>content-a</div>
                </SortableCard>
                <SortableCard id='card_b' title='Card B'>
                    <div>content-b</div>
                </SortableCard>
                <SortableCard id='pinned' title='Pinned' locked pinnedOrder={-1}>
                    <div>content-pinned</div>
                </SortableCard>
            </CardReorderProvider>
        );
    };

    /** RTL's pointer events carry no clientX in jsdom (no PointerEvent
     * support) — dispatch raw MouseEvents with real coordinates. */
    const firePointer = (target: Window | Element, type: string, x: number, y: number) => {
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    };

    const clearLeftovers = () => {
        document.querySelectorAll('.dtl__card-drag-preview-host').forEach(node => node.remove());
    };

    beforeEach(() => {
        window.localStorage.clear();
        clearLeftovers();
    });

    afterEach(() => {
        clearLeftovers();
        jest.useRealTimers();
    });

    /** Map elements to measurable boxes: card_a spans 0–200, card_b
     * 210–410, pinned 420–520. jsdom defines getBoundingClientRect on
     * Element.prototype (own property), so the spy restores cleanly. */
    const mockRects = () => {
        const boxFor = (el: Element) => {
            const sortable = el.closest('.dtl__sortable') ?? el;
            const all = Array.from(document.querySelectorAll('.dtl__sortable'));
            const index = all.indexOf(sortable as HTMLElement);
            const boxes = [
                { top: 0, height: 200 },
                { top: 210, height: 200 },
                { top: 420, height: 100 },
            ];
            const box = boxes[index] ?? boxes[2];
            return {
                x: 0,
                y: box.top,
                left: 0,
                top: box.top,
                right: 300,
                bottom: box.top + box.height,
                width: 300,
                height: box.height,
                toJSON: () => ({}),
            };
        };
        return jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            return boxFor(this);
        });
    };

    it('lifts a live preview of the card, follows the pointer and exchanges on release', () => {
        jest.useFakeTimers();
        const rectSpy = mockRects();
        try {
            render(<Harness />);
            const handle = screen.getByRole('button', { name: /Move Card A/ });

            // pointerType is undefined in jsdom → touch path: the drag
            // starts after the touch-and-hold.
            firePointer(handle, 'pointerdown', 250, 20);
            expect(document.querySelector('.dtl__card-drag-preview-host')).toBeNull();
            act(() => {
                jest.advanceTimersByTime(HOLD_TO_DRAG_MS + 20);
            });

            // The preview is a live clone of the grabbed card — content
            // and all — with duplicate ids stripped.
            const preview = document.querySelector('.dtl__card-drag-preview');
            expect(preview).not.toBeNull();
            expect(preview!.textContent).toContain('content-a');
            expect(preview!.querySelector('#inner_a')).toBeNull();

            // It follows the pointer imperatively (translate3d on host).
            firePointer(window, 'pointermove', 250, 320);
            const host = document.querySelector('.dtl__card-drag-preview-host') as HTMLElement;
            expect(host.style.transform).toBe('translate3d(0px, 300px, 0)');

            // Release over the bottom half of card B → A moves after B.
            firePointer(window, 'pointerup', 250, 320);
            expect(window.localStorage.getItem(CARD_ORDER_STORAGE_KEY)).toContain('"view":["card_b","card_a"]');

            // The preview fades (dropped class) and is then removed.
            expect(host.classList.contains('dtl__card-drag-preview-host--dropped')).toBe(true);
            act(() => {
                jest.advanceTimersByTime(400);
            });
            expect(document.querySelector('.dtl__card-drag-preview-host')).toBeNull();
        } finally {
            rectSpy.mockRestore();
        }
    });

    it('creates no preview when the card has no measurable box and stays quiet on a no-op drop', () => {
        jest.useFakeTimers();
        try {
            render(<Harness />);
            const handle = screen.getByRole('button', { name: /Move Card A/ });
            firePointer(handle, 'pointerdown', 10, 10);
            act(() => {
                jest.advanceTimersByTime(HOLD_TO_DRAG_MS + 20);
            });
            expect(document.querySelector('.dtl__card-drag-preview-host')).toBeNull();
            // Moving over zero-sized cards finds no target; releasing is a
            // no-op — nothing persisted, nothing crashed.
            firePointer(window, 'pointermove', 10, 300);
            firePointer(window, 'pointerup', 10, 300);
            expect(window.localStorage.getItem(CARD_ORDER_STORAGE_KEY)).toBeNull();
            act(() => {
                jest.advanceTimersByTime(400);
            });
            expect(document.querySelector('.dtl__card-drag-preview-host')).toBeNull();
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('magnetic repel during drag', () => {
    const defaults = ['card_a', 'card_b'];

    const Harness = () => {
        const { order, orderOf, moveCard } = useCardOrder('view', defaults);
        return (
            <CardReorderProvider order={order} orderOf={orderOf} moveCard={moveCard}>
                <SortableCard id='card_a' title='Card A'>
                    <div>content-a</div>
                </SortableCard>
                <SortableCard id='card_b' title='Card B'>
                    <div>content-b</div>
                </SortableCard>
                <SortableCard id='pinned' title='Pinned' locked pinnedOrder={-1}>
                    <div>content-pinned</div>
                </SortableCard>
            </CardReorderProvider>
        );
    };

    /** RTL's pointer events carry no clientX in jsdom (no PointerEvent
     * support) — dispatch raw MouseEvents with real coordinates. */
    const firePointer = (target: Window | Element, type: string, x: number, y: number) => {
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }));
    };

    const clearLeftovers = () => {
        document.querySelectorAll('.dtl__card-drag-preview-host').forEach(node => node.remove());
    };

    beforeEach(() => {
        window.localStorage.clear();
        clearLeftovers();
    });

    afterEach(() => {
        clearLeftovers();
        jest.useRealTimers();
    });

    /** Like the browser: the mocked layout box plus any live translate3d
     * the repel has applied to the wrapper — so hit-tests against these
     * rects prove they see through the offsets. */
    const mockRects = () => {
        const baseFor = (el: Element) => {
            const sortable = el.closest('.dtl__sortable') ?? el;
            const all = Array.from(document.querySelectorAll('.dtl__sortable'));
            const index = all.indexOf(sortable as HTMLElement);
            const boxes = [
                { top: 0, height: 200 },
                { top: 210, height: 200 },
                { top: 420, height: 100 },
            ];
            const box = boxes[index] ?? boxes[2];
            return { left: 0, right: 300, width: 300, top: box.top, height: box.height };
        };
        return jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            const base = baseFor(this);
            const sortable = this.closest('.dtl__sortable') as HTMLElement | null;
            const match = sortable ? /translate3d\(0px,\s*(-?[\d.]+)px/.exec(sortable.style.transform) : null;
            const dy = match ? parseFloat(match[1]) : 0;
            return {
                x: base.left,
                y: base.top + dy,
                left: base.left,
                top: base.top + dy,
                right: base.right,
                bottom: base.top + dy + base.height,
                width: base.width,
                height: base.height,
                toJSON: () => ({}),
            };
        });
    };

    it('pushes the passed card aside while dragging and settles the exchange on release', () => {
        jest.useFakeTimers();
        const rectSpy = mockRects();
        try {
            render(<Harness />);
            const wrapperA = screen.getByText('content-a').parentElement!;
            const wrapperB = screen.getByText('content-b').parentElement!;
            const handle = screen.getByRole('button', { name: /Move Card A/ });

            firePointer(handle, 'pointerdown', 250, 20);
            act(() => {
                jest.advanceTimersByTime(HOLD_TO_DRAG_MS + 20);
            });

            // Dragging over the bottom half of card B repels it: B slides
            // up one slot (210px) to make room while A's dimmed source
            // slot travels down into the freed space.
            act(() => {
                firePointer(window, 'pointermove', 250, 320);
            });
            expect(wrapperB.style.transform).toBe('translate3d(0px, -210px, 0)');
            expect(wrapperA.style.transform).toBe('translate3d(0px, 210px, 0)');

            // Hovering the same spot again must not chase the displaced
            // layout — the hit-test reads the base geometry, so the
            // target stays put instead of oscillating.
            act(() => {
                firePointer(window, 'pointermove', 250, 320);
            });
            expect(wrapperB.style.transform).toBe('translate3d(0px, -210px, 0)');
            expect(wrapperA.style.transform).toBe('translate3d(0px, 210px, 0)');

            // Back near home: the repelled cards glide back (offsets clear).
            act(() => {
                firePointer(window, 'pointermove', 250, 100);
            });
            expect(wrapperB.style.transform).toBe('');
            expect(wrapperA.style.transform).toBe('');

            // Over B again, then release: the exchange commits and every
            // inline offset is cleared — the committed layout owns the
            // positions from here on.
            act(() => {
                firePointer(window, 'pointermove', 250, 320);
            });
            expect(wrapperB.style.transform).not.toBe('');
            act(() => {
                firePointer(window, 'pointerup', 250, 320);
            });
            expect(window.localStorage.getItem(CARD_ORDER_STORAGE_KEY)).toContain('"view":["card_b","card_a"]');
            expect(wrapperA.style.transform).toBe('');
            expect(wrapperB.style.transform).toBe('');
        } finally {
            rectSpy.mockRestore();
        }
    });

    it('glides the repelled cards home when the drag is cancelled', () => {
        jest.useFakeTimers();
        const rectSpy = mockRects();
        try {
            render(<Harness />);
            const wrapperB = screen.getByText('content-b').parentElement!;
            const handle = screen.getByRole('button', { name: /Move Card A/ });

            firePointer(handle, 'pointerdown', 250, 20);
            act(() => {
                jest.advanceTimersByTime(HOLD_TO_DRAG_MS + 20);
            });
            act(() => {
                firePointer(window, 'pointermove', 250, 320);
            });
            expect(wrapperB.style.transform).toBe('translate3d(0px, -210px, 0)');

            fireEvent.keyDown(window, { key: 'Escape' });
            expect(wrapperB.style.transform).toBe('');
            expect(window.localStorage.getItem(CARD_ORDER_STORAGE_KEY)).toBeNull();

            act(() => {
                jest.advanceTimersByTime(400);
            });
            expect(document.querySelector('.dtl__card-drag-preview-host')).toBeNull();
        } finally {
            rectSpy.mockRestore();
        }
    });
});
