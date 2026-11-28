import { useEffect, useRef, useState } from 'react';
import './why-choose-section.scss';

const reasons = [
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M24 16L28 24H36L29 28L31 36L24 32L17 36L19 28L12 24H20L24 16Z" stroke="#3b82f6" strokeWidth="2" fill="none"/>
            </svg>
        ),
        title: '100% Free Access',
        description: 'All premium features, bots, and strategies are completely free. No hidden fees, no subscription costs—just powerful trading tools at your fingertips.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M24 12L32 20V28L24 36L16 28V20L24 12Z" stroke="#3b82f6" strokeWidth="2" fill="none"/>
            </svg>
        ),
        title: 'Professional Grade Tools',
        description: 'Access the same advanced trading tools used by professional traders. Our platform is built with institutional-quality technology.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <circle cx="24" cy="24" r="8" stroke="#3b82f6" strokeWidth="2" fill="none"/>
                <path d="M24 16V24L28 28" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
            </svg>
        ),
        title: '24/7 Automated Trading',
        description: 'Never miss a trading opportunity. Our bots work around the clock, monitoring markets and executing trades even while you sleep.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M16 20L24 12L32 20M20 24L24 20L28 24M16 28L24 36L32 28" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
            </svg>
        ),
        title: 'Lightning Fast Execution',
        description: 'Ultra-low latency execution ensures you get the best prices. Our speedbot technology executes trades in milliseconds.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M20 16L24 20L28 16M16 24H32M20 32L24 28L28 32" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
            </svg>
        ),
        title: 'Risk-Free Practice',
        description: 'Test strategies in our virtual environment before risking real capital. Perfect for beginners and experienced traders alike.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M24 16V32M16 24H32" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
                <circle cx="24" cy="24" r="2" fill="#3b82f6"/>
            </svg>
        ),
        title: 'Expert Community Support',
        description: 'Join thousands of traders sharing strategies and insights. Learn from successful traders and grow your trading knowledge.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <rect x="16" y="16" width="16" height="16" rx="2" stroke="#3b82f6" strokeWidth="2" fill="none"/>
                <path d="M20 20H28M20 24H28M20 28H24" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
            </svg>
        ),
        title: 'Comprehensive Analytics',
        description: 'Track performance with detailed analytics and reporting. Understand what works and optimize your trading strategies.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M24 16L20 24H28L24 32" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                <circle cx="24" cy="24" r="2" fill="#3b82f6"/>
            </svg>
        ),
        title: 'Secure & Reliable',
        description: 'Your data and funds are protected with enterprise-grade security. Trade with confidence knowing your information is safe.'
    }
];

const WhyChooseSection = () => {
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
            className={`why-choose-section ${isVisible ? 'why-choose-section--visible' : ''}`} 
            data-section="why-choose"
        >
            <div className="why-choose-section__container">
                <h2 className="why-choose-section__title">Why Choose The smart Traders?</h2>
                <div className="why-choose-section__grid">
                    {reasons.map((reason, index) => (
                        <div key={index} className="why-choose-section__card">
                            <div className="why-choose-section__icon">
                                {reason.icon}
                            </div>
                            <h3 className="why-choose-section__card-title">{reason.title}</h3>
                            <p className="why-choose-section__card-description">{reason.description}</p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};

export default WhyChooseSection;

