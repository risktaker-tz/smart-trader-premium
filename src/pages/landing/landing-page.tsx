import { useEffect } from 'react';
import { useStore } from '@/hooks/useStore';
import { useApiBase } from '@/hooks/useApiBase';
import HeroSection from './components/hero-section';
import RiskDisclaimerSection from './components/risk-disclaimer-section';
import FeaturesSection from './components/features-section';
import StatsSection from './components/stats-section';
import WhyChooseSection from './components/why-choose-section';
import CtaSection from './components/cta-section';
import WithdrawalBubbles from './components/withdrawal-bubbles';
import './landing-page.scss';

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
            <div className="landing-page__background">
                <div className="landing-page__background-gradient"></div>
                <div className="landing-page__background-grid"></div>
                <div className="landing-page__background-glow">
                    <div className="landing-page__glow-orb landing-page__glow-orb--1"></div>
                    <div className="landing-page__glow-orb landing-page__glow-orb--2"></div>
                    <div className="landing-page__glow-orb landing-page__glow-orb--3"></div>
                    <div className="landing-page__glow-orb landing-page__glow-orb--4"></div>
                </div>
                <div className="landing-page__background-particles">
                    {Array.from({ length: 8 }).map((_, index) => (
                        <div key={index} className={`landing-page__particle landing-page__particle--${index + 1}`}></div>
                    ))}
                </div>
            </div>
            
            <div className="landing-page__glassmorphic-overlay">
                <WithdrawalBubbles />
                <HeroSection />
                <RiskDisclaimerSection />
                <FeaturesSection />
                <StatsSection />
                <WhyChooseSection />
                <CtaSection />
            </div>
        </div>
    );
};

export default LandingPage;

