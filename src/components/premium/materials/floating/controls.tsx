import { lazy, Suspense, useSyncExternalStore } from 'react';
import { usePremiumAccess } from '@/components/premium/premium-context';
import { useLocation } from 'react-router-dom';

const ENABLED = 'premium_floating_materials_enabled';
const listeners = new Set<() => void>();
let sessionValue: boolean | undefined;
export function isFloatingMaterialsEnabled() {
    if (sessionValue !== undefined) return sessionValue;
    try { return window.localStorage.getItem(ENABLED) === '1'; } catch { return false; }
}
function subscribe(listener: () => void) {
    listeners.add(listener);
    const storageChanged = (event: StorageEvent) => {
        if (event.key === ENABLED || event.key === null) { sessionValue = undefined; listener(); }
    };
    window.addEventListener('storage', storageChanged);
    return () => { listeners.delete(listener); window.removeEventListener('storage', storageChanged); };
}
export function toggleFloatingMaterials() {
    const enabled = !isFloatingMaterialsEnabled();
    sessionValue = enabled;
    try {
        if (enabled) window.localStorage.setItem(ENABLED, '1');
        else window.localStorage.removeItem(ENABLED);
    } catch { /* In private browsing, keep the in-memory preference. */ }
    listeners.forEach(listener => listener());
}
const useEnabled = () => useSyncExternalStore(subscribe, isFloatingMaterialsEnabled, () => false);
export const useFloatingMaterialsAccess = () => {
    const { state } = usePremiumAccess();
    const { pathname } = useLocation();
    return state === 'approved' && /^\/(?:home|guides|materials|tutorials)(?:\/|$)/.test(pathname);
};
export function FloatingBookIcon({ className }: { className?: string }) {
    return <svg className={className} aria-hidden='true' viewBox='0 0 64 64' width='16' height='16' fill='none'>
        <circle cx='32' cy='32' r='30' fill='#191b21' stroke='#dbc084' strokeWidth='2' />
        <path d='M13 23Q22 20 30 26V44Q22 39 13 41ZM51 23Q42 20 34 26V44Q42 39 51 41Z' fill='#fff4dc' />
        <path d='M32 27v19' stroke='#ddae59' strokeWidth='2' strokeLinecap='round' />
        <path d='m37 37 4-5 3 2 5-8' stroke='#2575ff' strokeWidth='2.3' />
    </svg>;
}
export function FloatingMaterialsSwitch() {
    const enabled = useEnabled();
    return <span className={`bl-menu-switch ${enabled ? 'bl-menu-switch--on' : ''}`}
        role='switch' aria-label='Floating Materials' aria-checked={enabled}>
        <span className='bl-menu-switch__thumb' />
    </span>;
}
const FloatingMaterialsWindow = lazy(() => import('./FloatingMaterialsWindow'));
export function FloatingMaterialsHost() {
    const enabled = useEnabled();
    const allowed = useFloatingMaterialsAccess();
    return allowed && enabled ? <Suspense fallback={null}><FloatingMaterialsWindow /></Suspense> : null;
}
