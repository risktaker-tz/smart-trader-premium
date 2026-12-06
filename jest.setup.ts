import '@testing-library/jest-dom/jest-globals';
import '@testing-library/jest-dom';

// jsdom's crypto is a partial WebCrypto: randomUUID/getRandomValues/subtle are
// missing on some versions, which crashed engine tests that mint session ids
// (makeId). Node's webcrypto always provides them — backfill only the gaps so
// real implementations are never overridden.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const nodeWebcrypto = require('node:crypto').webcrypto as Crypto;
{
    const g = globalThis as { crypto?: Crypto };
    if (!g.crypto) {
        g.crypto = nodeWebcrypto;
    } else {
        for (const method of ['randomUUID', 'getRandomValues', 'subtle'] as const) {
            const existing = g.crypto[method] as unknown;
            const provided = nodeWebcrypto[method] as unknown;
            if (typeof existing !== 'function' && typeof provided === 'function') {
                (g.crypto as Record<string, unknown>)[method] =
                    typeof provided === 'function' ? (provided as (...a: unknown[]) => unknown).bind(nodeWebcrypto) : provided;
            }
        }
    }
}

let originalLocalStorage: Storage;
const localStorageMock: Storage = {
    clear() {
        this.store = {};
    },
    getItem(key) {
        return this.store[key];
    },
    key() {
        return 'test key';
    },
    length: 0,
    removeItem(key) {
        delete this.store[key];
    },
    setItem(key, value) {
        this.store[key] = value.toString();
    },
    store: {},
};

export const mockLocalStorageBeforeEachTest = () => {
    originalLocalStorage = global.localStorage;
    Object.defineProperty(global, 'localStorage', { value: localStorageMock });
};

export const restoreLocalStorageAfterEachTest = () => {
    Object.defineProperty(global, 'localStorage', { value: originalLocalStorage });
};

if (typeof window !== 'undefined') Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: jest.fn().mockImplementation(query => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
    })),
});

// Mock fetch for tests
global.fetch = jest.fn(() =>
    Promise.resolve({
        ok: true,
        json: () => Promise.resolve({}),
    })
) as jest.Mock;

// Minimal PointerEvent polyfill: jsdom (≤22) ships no PointerEvent constructor,
// so fireEvent would deliver pointer gestures as plain Events WITHOUT
// coordinates — making the Bubble Lab drag/resize gestures untestable. Only
// installed when the runtime lacks the constructor; test-infra only.
if (typeof window !== 'undefined' && typeof window.PointerEvent === 'undefined') {
    class PointerEventPolyfill extends MouseEvent {
        public pointerId: number;
        public pointerType: string;
        public isPrimary: boolean;
        constructor(type: string, params: PointerEventInit = {}) {
            super(type, params);
            this.pointerId = params.pointerId ?? 0;
            this.pointerType = params.pointerType ?? '';
            this.isPrimary = params.isPrimary ?? false;
        }
    }
    window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}
