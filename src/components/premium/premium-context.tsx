import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { supabase } from '@/utils/supabase/client';
import { fetchPremiumMe, type TPremiumMe } from '@/utils/premium/api';

export type TPremiumState = 'loading' | 'signed_out' | 'restricted' | 'approved';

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
        try {
            const { data } = await supabase.auth.getSession();
            if (request !== revision.current) return;
            if (!data.session?.access_token) {
                setMe(null);
                setState('signed_out');
                return;
            }
            const response = await fetchPremiumMe();
            if (request !== revision.current) return;
            if (response.status === 401 || response.error === 'Authentication required') {
                setMe(null);
                setState('signed_out');
                return;
            }
            if (response.data) {
                setMe(response.data);
                setState(response.data.access === 'granted' ? 'approved' : 'restricted');
            } else {
                setMe(null);
                setState('restricted');
            }
        } catch {
            if (request !== revision.current) return;
            setMe(null);
            setState('restricted');
        }
    }, []);

    useEffect(() => {
        refresh();
        const { data: subscription } = supabase.auth.onAuthStateChange(event => {
            if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
                refresh();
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
