import { useEffect, useRef, useState } from 'react';
import { useAuthActions } from '@/hooks/useAuthActions';
import './hero-section.scss';

const HeroSection = () => {
    const { handleLogin, handleSignUp } = useAuthActions();
    // Hero section should be visible immediately since it's at the top
    const [isVisible, setIsVisible] = useState(true);
    const sectionRef = useRef<HTMLElement>(null);

    useEffect(() => {
        // Hero section is always visible - no need for intersection observer
        // But we can add a small delay for smooth entrance animation
        const timer = setTimeout(() => {
            setIsVisible(true);
        }, 100);

        return () => clearTimeout(timer);
    }, []);

    return (
        <section 
            ref={sectionRef}
            className={`hero-section ${isVisible ? 'hero-section--visible' : ''}`} 
            data-section="hero"
        >
            <div className="hero-section__glass-card">
                <div className="hero-section__content">
                    <div className="hero-section__logo-container">
                        <h1 className="hero-section__logo">
                            The smart Traders
                        </h1>
                        <div className="hero-section__cta-buttons">
                            <button 
                                className="hero-section__cta-button hero-section__cta-button--login"
                                onClick={handleLogin}
                            >
                                Login
                            </button>
                            <button 
                                className="hero-section__cta-button hero-section__cta-button--signup"
                                onClick={handleSignUp}
                            >
                                Sign Up
                            </button>
                        </div>
                    </div>
                    <p className="hero-section__tagline">
                        Transform Your Trading with Intelligent Automation
                    </p>
                    <p className="hero-section__description">
                        Experience the future of trading with our advanced automated platform. 
                        Access professional-grade bots, real-time analysis tools, and proven strategies 
                        designed to maximize your trading potential—all at no cost.
                    </p>
                </div>
            </div>
        </section>
    );
};

export default HeroSection;
