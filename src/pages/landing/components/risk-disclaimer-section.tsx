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
            className={`risk-disclaimer-section ${isVisible ? 'risk-disclaimer-section--visible' : ''}`} 
            data-section="risk-disclaimer"
        >
            <div className="risk-disclaimer-section__glass-card">
                <h2 className="risk-disclaimer-section__title">Risk Disclaimer</h2>
                <div className="risk-disclaimer-section__content">
                    <p className="risk-disclaimer-section__text">
                        Deriv offers complex derivatives, such as options and contracts for difference ("CFDs"). 
                        These products may not be suitable for all clients, and trading them puts you at risk. 
                        Please make sure that you understand the following risks before trading Deriv products:
                    </p>
                    <ul className="risk-disclaimer-section__list">
                        <li className="risk-disclaimer-section__list-item">
                            You may lose some or all of the money you invest in the trade.
                        </li>
                        <li className="risk-disclaimer-section__list-item">
                            If your trade involves currency conversion, exchange rates will affect your profit and loss.
                        </li>
                    </ul>
                    <p className="risk-disclaimer-section__text">
                        You should never trade with borrowed money or with money that you cannot afford to lose.
                    </p>
                </div>
            </div>
        </section>
    );
};

export default RiskDisclaimerSection;
