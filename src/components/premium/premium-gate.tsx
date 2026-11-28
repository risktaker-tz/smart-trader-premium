import { ReactNode, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { usePremiumAccess, isGateExemptPath } from './premium-context';
import './premium.scss';

export const PremiumGate = ({ children }: { children: ReactNode }) => {
    const { state } = usePremiumAccess();
    const [pathname, setPathname] = useState(window.location.pathname);

    useEffect(() => {
        const onNavigate = () => setPathname(window.location.pathname);
        window.addEventListener('popstate', onNavigate);
        return () => window.removeEventListener('popstate', onNavigate);
    }, []);

    if (isGateExemptPath(pathname)) return <>{children}</>;
    if (state === 'loading') return <div className='premium-loading' aria-busy='true' />;
    // Signed-out / pending members are routed to the public Apply page, which
    // hosts the full membership workflow (signup, verification, claim, code,
    // approval status). No duplicate auth surfaces here.
    if (state === 'signed_out' || state === 'restricted') {
        return <Navigate to={`${process.env.PREMIUM_BASE_PATH || '/premium'}/apply`} replace />;
    }
    return <>{children}</>;
};

export default PremiumGate;
