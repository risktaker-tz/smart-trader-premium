import { type ReactNode, useEffect, useRef } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { usePremiumAccess, isGateExemptPath } from './premium-context';
import './premium.scss';

export const PremiumGate = ({ children }: { children: ReactNode }) => {
    const { state, me, refresh } = usePremiumAccess();
    const { pathname } = useLocation();
    const previousPath = useRef(pathname);
    useEffect(() => {
        if (previousPath.current === pathname) return;
        previousPath.current = pathname;
        if (!isGateExemptPath(window.location.pathname)) void refresh();
    }, [pathname, refresh]);

    if (isGateExemptPath(window.location.pathname)) return <>{children}</>;
    if (state === 'loading') return (
        <div className='premium-loading' aria-busy='true'>
            <div className='premium-loading__card' role='status'>Loading Smart Traders Premium…</div>
        </div>
    );
    if (state === 'unavailable') return (
        <main className='premium-shell'>
            <section className='premium-card'>
                <h1 className='premium-card__title'>Checking Premium access</h1>
                <p className='premium-card__subtitle' role='status'>
                    We could not verify your membership yet. Retry without entering your password again.
                </p>
                <button type='button' className='premium-btn premium-btn--primary' onClick={() => void refresh()}>
                    Retry membership check
                </button>
            </section>
        </main>
    );
    // Signed-out / pending members are routed to the public Apply page, which
    // hosts the full membership workflow (signup, verification, claim, code,
    // approval status). No duplicate auth surfaces here.
    if (state === 'signed_out' || state === 'restricted') {
        return <Navigate to='/apply' replace />;
    }
    return <>
        {me?.trading.paused && (
            <div className='premium-alert premium-alert--info' role='status'>
                New trading is paused for your membership. You can still use Premium and manage open trades.
            </div>
        )}
        {children}
    </>;
};

export default PremiumGate;
