export type Rect = { x: number; y: number; width: number; height: number };
export type GestureKind = 'move' | 'e' | 's' | 'se';
export const MARGIN = 8;
export const LAUNCHER = 56;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(v, high));

export function fitRect(rect: Rect, vw: number, vh: number, minWidth = 320, minHeight = 260): Rect {
    const usableWidth = Math.max(1, vw - MARGIN * 2);
    const usableHeight = Math.max(1, vh - MARGIN * 2);
    const width = clamp(rect.width, Math.min(minWidth, usableWidth), usableWidth);
    const height = clamp(rect.height, Math.min(minHeight, usableHeight), usableHeight);
    return {
        x: clamp(rect.x, MARGIN, vw - width - MARGIN),
        y: clamp(rect.y, MARGIN, vh - height - MARGIN),
        width, height,
    };
}

export function applyGesture(rect: Rect, dx: number, dy: number, kind: GestureKind, vw: number, vh: number, launcher = false) {
    if (kind === 'move') return fitRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, vw, vh,
        launcher ? LAUNCHER : 320, launcher ? LAUNCHER : 260);
    const width = kind.includes('e') ? Math.min(rect.width + dx, vw - rect.x - MARGIN) : rect.width;
    const height = kind.includes('s') ? Math.min(rect.height + dy, vh - rect.y - MARGIN) : rect.height;
    return fitRect({ ...rect, width, height }, vw, vh);
}
