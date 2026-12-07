import { useEffect, useRef, useState } from 'react';
import { useAuthActions } from '@/hooks/useAuthActions';
import './cta-section.scss';

const CtaSection = () => {
    const { handleLogin, handleSignUp, signupPending, signupUnavailable } = useAuthActions();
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
            { threshold: 0.1, rootMargin: '0px 0px -20px 0px' }
        );

        const element = sectionRef.current;
        if (!element) {
            return undefined;
        }

        observer.observe(element);

        return () => {
            observer.unobserve(element);
        };
    }, []);

    return (
        <section
            ref={sectionRef}
            className={`cta-section ${isVisible ? 'cta-section--visible' : ''}`}
            data-section="cta"
        >
            <div className="cta-section__container">
                <div className="cta-section__band">
                    <h2 className="cta-section__title">Ready to trade smarter?</h2>
                    <p className="cta-section__subtitle">
                        Sign in with your Deriv account and continue trading as a Smart Traders
                        Premium member — your workspace is ready.
                    </p>
                    <div className="cta-section__buttons">
                        <button
                            type="button"
                            className="cta-section__button cta-section__button--login"
                            onClick={handleLogin}
                        >
                            Log in
                        </button>
                        <button
                            type="button"
                            className="cta-section__button cta-section__button--signup"
                            onClick={handleSignUp}
                            disabled={signupPending}
                        >
                            Create Deriv account
                        </button>
                    </div>
                    {signupUnavailable && <p role="alert">Deriv signup is unavailable. Please try again.</p>}
                </div>
            </div>
        </section>
    );
};

export default CtaSection;
