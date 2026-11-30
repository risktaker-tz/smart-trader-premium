import { type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { usePremiumAccess, isGateExemptPath } from './premium-context';
import './premium.scss';

export const PremiumGate = ({ children }: { children: ReactNode }) => {
    const { state } = usePremiumAccess();
    const { pathname, hash } = useLocation();

    if (isGateExemptPath(window.location.pathname)) return <>{children}</>;
    if (state === 'loading') return <div className='premium-loading' aria-busy='true' />;
    // Signed-out / pending members are routed to the public Apply page, which
    // hosts the full membership workflow (signup, verification, claim, code,
    // approval status). No duplicate auth surfaces here.
    if (state === 'signed_out' || state === 'restricted') {
        const rangeRequested = pathname === '/range-trader' || (pathname === '/home' && hash === '#range_trader');
        return <Navigate to={rangeRequested ? '/apply?next=range_trader' : '/apply'} replace />;
    }
    return <>{children}</>;
};

export default PremiumGate;
