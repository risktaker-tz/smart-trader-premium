// Shared open/close state for the Trading Lab's full-view Trading View.
//
// The full view is opened from the Live Chart cards ("Open Trading View")
// but its escape route lives in the APP HEADER ("Back to Trading Lab",
// right after the live tick price) — the header renders outside the lab
// page, so both sides talk through this tiny store instead of threading
// state through the whole component tree.
//
// The chart itself is the app's own Trading View — the same component and
// charts.deriv.com URL the app's Trading View tab uses — and behaves
// exactly like it always has: it opens on its own last state and its
// built-in symbol search can load ANY market.

type TradingViewFullViewListener = (isOpen: boolean) => void;

let isOpen = false;
const listeners = new Set<TradingViewFullViewListener>();

const emit = () => {
    listeners.forEach(listener => listener(isOpen));
};

export const setTradingViewFullViewOpen = (next: boolean): void => {
    if (next === isOpen) return;
    isOpen = next;
    emit();
};

export const isTradingViewFullViewOpen = (): boolean => isOpen;

export const subscribeTradingViewFullViewOpen = (listener: TradingViewFullViewListener): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};
