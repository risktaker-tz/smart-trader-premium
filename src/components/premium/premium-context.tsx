import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { supabase } from '@/utils/supabase/client';
import { type TPremiumMe } from '@/utils/premium/api';
import { readPremiumAccess } from '@/utils/premium/read-premium-access';

export type TPremiumState = 'loading' | 'signed_out' | 'restricted' | 'approved' | 'unavailable';

type TPremiumContextValue = {
    state: TPremiumState;
    me: TPremiumMe | null;
    refresh: () => Promise<void>;
};

const PremiumContext = createContext<TPremiumContextValue>({
    state: 'loading',
    me: null,
    refresh: async () => {},
});

/**
 * Derives premium access from the server on mount and on every auth change.
 * The client never decides access by itself — `state` only mirrors the
 * authoritative /api/premium/me response.
 */
export const PremiumProvider = ({ children }: { children: ReactNode }) => {
    const [state, setState] = useState<TPremiumState>('loading');
    const [me, setMe] = useState<TPremiumMe | null>(null);

    const revision = useRef(0);
    const refresh = useCallback(async () => {
        const request = ++revision.current;
        const result = await readPremiumAccess();
        if (request !== revision.current) return;
        setMe(result.me);
        setState(result.state);
    }, []);

    useEffect(() => {
        void refresh();
        let authTimer: ReturnType<typeof setTimeout> | undefined;
        let observedUserId: string | null | undefined;
        const { data: subscription } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'SIGNED_OUT') {
                observedUserId = null;
                clearTimeout(authTimer);
                ++revision.current;
                setMe(null);
                setState('signed_out');
                return;
            }
            const userId = session?.user.id ?? null;
            if (event === 'INITIAL_SESSION') {
                observedUserId = userId;
                return;
            }
            if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
                clearTimeout(authTimer);
                ++revision.current;
                if (observedUserId !== undefined && observedUserId !== userId) {
                    setMe(null);
                    setState('loading');
                }
                observedUserId = userId;
                // Leave Supabase's auth callback before acquiring the session lock.
                authTimer = setTimeout(() => void refresh(), 0);
            }
        });
        let lastForegroundCheck = Date.now();
        const foregroundRefresh = () => {
            if (document.visibilityState !== 'visible' || Date.now() - lastForegroundCheck < 5_000) return;
            lastForegroundCheck = Date.now();
            void refresh();
        };
        window.addEventListener('focus', foregroundRefresh);
        document.addEventListener('visibilitychange', foregroundRefresh);
        // Check permissions periodically only on a visible member tab.
        const timer = window.setInterval(() => {
            if (!isGateExemptPath(window.location.pathname)) foregroundRefresh();
        }, 120_000);
        return () => {
            ++revision.current;
            clearTimeout(authTimer);
            window.removeEventListener('focus', foregroundRefresh);
            document.removeEventListener('visibilitychange', foregroundRefresh);
            window.clearInterval(timer);
            subscription.subscription?.unsubscribe();
        };
    }, [refresh]);

    const value = useMemo(() => ({ state, me, refresh }), [state, me, refresh]);
    return <PremiumContext.Provider value={value}>{children}</PremiumContext.Provider>;
};

export const usePremiumAccess = () => useContext(PremiumContext);

/** Routes that bypass the premium gate (OAuth return, admin, public content). */
const GATE_EXEMPT_PREFIXES = [
    '/callback', '/endpoint', '/admin_tz', '/adminTZ', '/tutorials',
    '/', '/services', '/how-it-works', '/contact', '/apply',
];

export const isGateExemptPath = (rawPathname: string) => {
    const base = (process.env.PREMIUM_BASE_PATH || '/premium').replace(/\/$/, '');
    const pathname = rawPathname.startsWith(`${base}/`) || rawPathname === base
        ? rawPathname.slice(base.length) || '/'
        : rawPathname;
    return GATE_EXEMPT_PREFIXES.some(
        prefix =>
            pathname === prefix ||
            (prefix !== '/' && pathname.startsWith(`${prefix}/`)) ||
            pathname.startsWith(`${prefix}?`)
    );
};
