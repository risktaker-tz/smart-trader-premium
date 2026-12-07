import { useEffect, useRef } from 'react';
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
import './landing-premium-finish.scss';

const LANDING_CARDS =
    '.features-section__card, .stats-section__card, .why-choose-section__card, .cta-section__band, .risk-disclaimer-section__panel';

/**
 * Second-layer sign-in page (approved Premium member without a Deriv
 * session). Visual composition matches the Smart Traders landing look
 * (smart-traderz @ ae62b67); the sign-in actions run through this app's own
 * `useAuthActions` (premium PKCE OAuth via generateDerivOAuthUrl), so the
 * Range Trader return path and scope handling are unchanged. The withdrawal
 * bubbles overlay is retained from the premium page.
 */
const LandingPage = () => {
    const landingRef = useRef<HTMLDivElement>(null);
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

    // Start the visual cycle only while its surface is visible.
    useEffect(() => {
        const page = landingRef.current;
        if (isLoggedIn || !page) return;
        const surfaces = Array.from(page.querySelectorAll<HTMLElement>('[data-landing-cinema]'));
        const cards = Array.from(page.querySelectorAll<HTMLElement>(LANDING_CARDS));
        const visible = new Set<HTMLElement>();
        const update = () => {
            for (const surface of surfaces) {
                const inView = visible.has(surface);
                if (inView) surface.dataset.cinemaStarted = 'true';
                surface.dataset.cinemaPlaying = inView && document.visibilityState !== 'hidden' ? 'true' : 'false';
            }
        };
        const observer =
            'IntersectionObserver' in window
                ? new IntersectionObserver(
                      (entries, observer) => {
                          for (const { target, isIntersecting } of entries) {
                              const surface = target as HTMLElement;
                              if (!surface.hasAttribute('data-landing-cinema')) {
                                  if (isIntersecting) {
                                      surface.dataset.goldRevealed = 'true';
                                      observer.unobserve(surface);
                                  }
                                  continue;
                              }
                              if (isIntersecting) visible.add(surface);
                              else visible.delete(surface);
                          }
                          update();
                      },
                      { threshold: 0.15 }
                  )
                : null;
        for (const surface of surfaces) {
            if (observer) observer.observe(surface);
            else visible.add(surface);
        }
        for (const card of cards) observer?.observe(card);
        document.addEventListener('visibilitychange', update);
        update();
        return () => {
            observer?.disconnect();
            document.removeEventListener('visibilitychange', update);
        };
    }, [isLoggedIn]);

    // If user is logged in, don't show landing page
    if (isLoggedIn) {
        return null;
    }

    return (
        <div className="landing-page" ref={landingRef}>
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
