import { useEffect, useRef, useState } from 'react';
import { useAuthActions } from '@/hooks/useAuthActions';
import './cta-section.scss';

const CtaSection = () => {
    const { handleLogin, handleSignUp } = useAuthActions();
    const [isVisible, setIsVisible] = useState(false);
    const sectionRef = useRef<HTMLElement>(null);

    useEffect(() => {
        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        setIsVisible(true);
                    }
                });
            },
            { threshold: 0.2 }
        );

        if (sectionRef.current) {
            observer.observe(sectionRef.current);
        }

        return () => {
            if (sectionRef.current) {
                observer.unobserve(sectionRef.current);
            }
        };
    }, []);

    return (
        <section 
            ref={sectionRef}
            className={`cta-section ${isVisible ? 'cta-section--visible' : ''}`} 
            data-section="cta"
        >
            <div className="cta-section__glass-card">
                <h2 className="cta-section__title">Ready to Transform Your Trading Journey?</h2>
                <p className="cta-section__subtitle">
                    Join thousands of successful traders and start automating your trades today. 
                    No credit card required, completely free to get started.
                </p>
                <div className="cta-section__buttons">
                    <button 
                        className="cta-section__button cta-section__button--login"
                        onClick={handleLogin}
                    >
                        Login
                    </button>
                    <button 
                        className="cta-section__button cta-section__button--signup"
                        onClick={handleSignUp}
                    >
                        Sign Up
                    </button>
                </div>
            </div>
        </section>
    );
};

export default CtaSection;
