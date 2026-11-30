import { useEffect } from 'react';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import CtaSection from './components/cta-section';
import FeaturesSection from './components/features-section';
import HeroSection from './components/hero-section';
import LandingHeader from './components/landing-header';
import RiskDisclaimerSection from './components/risk-disclaimer-section';
import StatsSection from './components/stats-section';
import WhyChooseSection from './components/why-choose-section';
import WithdrawalBubbles from './components/withdrawal-bubbles';
import './landing-page.scss';

/**
 * Second-layer sign-in page (approved Premium member without a Deriv
 * session). Visual composition matches the Smart Traders landing look
 * (smart-traderz @ ae62b67); the sign-in actions run through this app's own
 * `useAuthActions` (premium PKCE OAuth via generateDerivOAuthUrl), so the
 * Range Trader return path and scope handling are unchanged. The withdrawal
 * bubbles overlay is retained from the premium page.
 */
const LandingPage = () => {
    const store = useStore();
    const { isAuthorized } = useApiBase();

    const client = store?.client;
    const isLoggedIn = client?.is_logged_in || isAuthorized;

    // Set body class to prevent white flash and enable scrolling
    useEffect(() => {
        document.body.classList.add('landing-page-active');
        return () => {
            document.body.classList.remove('landing-page-active');
        };
    }, []);

    // If user is logged in, don't show landing page
    if (isLoggedIn) {
        return null;
    }

    return (
        <div className="landing-page">
            <WithdrawalBubbles />
            <LandingHeader />
            <main className="landing-page__main">
                <HeroSection />
                <FeaturesSection />
                <StatsSection />
                <WhyChooseSection />
                <CtaSection />
                <RiskDisclaimerSection />
            </main>
            <footer className="landing-page__footer">
                <span className="landing-page__footer-brand">
                    © {new Date().getFullYear()} Smart Traders. All rights reserved.
                </span>
                <span className="landing-page__footer-note">
                    Trading involves substantial risk of loss. See the risk warning below.
                </span>
            </footer>
        </div>
    );
};

export default LandingPage;
