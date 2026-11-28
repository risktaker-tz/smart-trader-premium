const createMemoryStorage = (): Storage => {
    const values = new Map<string, string>();

    return {
        get length() {
            return values.size;
        },
        clear: () => values.clear(),
        getItem: (key: string) => (values.has(String(key)) ? values.get(String(key)) || '' : null),
        key: (index: number) => Array.from(values.keys())[index] || null,
        removeItem: (key: string) => values.delete(String(key)),
        setItem: (key: string, value: string) => {
            values.set(String(key), String(value));
        },
    };
};

const defineGlobalFallback = <T>(name: string, value: T) => {
    try {
        if (typeof (globalThis as Record<string, unknown>)[name] === 'undefined') {
            Object.defineProperty(globalThis, name, {
                configurable: true,
                value,
            });
        }
    } catch {
        // Some embedded browsers expose non-configurable globals. Ignore safely.
    }
};

const getSafeStorage = (name: 'localStorage' | 'sessionStorage') => {
    try {
        const storage = window?.[name];
        const testKey = `__smart_traders_${name}_test__`;
        storage?.setItem(testKey, '1');
        storage?.removeItem(testKey);
        return storage || createMemoryStorage();
    } catch {
        return createMemoryStorage();
    }
};

if (typeof window !== 'undefined') {
    defineGlobalFallback('localStorage', getSafeStorage('localStorage'));
    defineGlobalFallback('sessionStorage', getSafeStorage('sessionStorage'));
    defineGlobalFallback('navigator', window.navigator || { userAgent: '' });
    defineGlobalFallback('crypto', window.crypto);
    defineGlobalFallback('performance', window.performance || { now: () => Date.now() });
}
