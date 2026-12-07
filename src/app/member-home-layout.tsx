import { lazy, Suspense, useEffect, useState } from 'react';
import { matchPath, Outlet, useLocation } from 'react-router-dom';

const AppRoot = lazy(() => import('./app-root'));

/** This boundary sits inside the existing authenticated member gate. Do not
 * mount the trading shell on a direct visit to Guides or Materials. Once
 * visited, retain its initialization but not its interactive subtree. */
export default function MemberHomeLayout() {
    const { pathname } = useLocation();
    const homeActive = Boolean(matchPath('/home', pathname));
    const [hasVisitedHome, setHasVisitedHome] = useState(homeActive);

    useEffect(() => {
        if (homeActive) setHasVisitedHome(true);
    }, [homeActive]);

    return (
        <>
            {(homeActive || hasVisitedHome) && (
                <Suspense fallback={null}>
                    <AppRoot active={homeActive} />
                </Suspense>
            )}
            <Suspense fallback={null}>
                <Outlet />
            </Suspense>
        </>
    );
}
