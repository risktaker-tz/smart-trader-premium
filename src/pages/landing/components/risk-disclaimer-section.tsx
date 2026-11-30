import { useEffect, useRef, useState } from 'react';
import './risk-disclaimer-section.scss';

const RiskDisclaimerSection = () => {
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
            className={`risk-disclaimer-section ${isVisible ? 'risk-disclaimer-section--visible' : ''}`}
            data-section="risk-disclaimer"
        >
            <div className="risk-disclaimer-section__container">
                <div className="risk-disclaimer-section__panel">
                    <div className="risk-disclaimer-section__head">
                        <svg viewBox="0 0 16 16" aria-hidden="true" className="risk-disclaimer-section__head-icon">
                            <path
                                d="M8 1.5L15 14H1L8 1.5Z"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                strokeLinejoin="round"
                            />
                            <path d="M8 6V9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                            <circle cx="8" cy="11.6" r="0.9" fill="currentColor" />
                        </svg>
                        <h2 className="risk-disclaimer-section__title">Risk warning</h2>
                    </div>
                    <div className="risk-disclaimer-section__content">
                        <p className="risk-disclaimer-section__text">
                            Deriv offers complex derivatives, such as options and contracts for
                            difference (&ldquo;CFDs&rdquo;). These products may not be suitable for
                            all clients, and trading them puts you at risk. Please make sure that
                            you understand the following risks before trading Deriv products:
                        </p>
                        <ul className="risk-disclaimer-section__list">
                            <li className="risk-disclaimer-section__list-item">
                                You may lose some or all of the money you invest in the trade.
                            </li>
                            <li className="risk-disclaimer-section__list-item">
                                If your trade involves currency conversion, exchange rates will
                                affect your profit and loss.
                            </li>
                        </ul>
                        <p className="risk-disclaimer-section__text">
                            You should never trade with borrowed money or with money that you
                            cannot afford to lose.
                        </p>
                    </div>
                </div>
            </div>
        </section>
    );
};

export default RiskDisclaimerSection;
