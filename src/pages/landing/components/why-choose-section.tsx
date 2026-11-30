import { useEffect, useRef, useState } from 'react';
import './why-choose-section.scss';

const reasons = [
    {
        title: 'Full Member Access',
        description:
            'Every premium feature, bot, and strategy is included with your membership. Administrator-verified access, no add-on purchases—just powerful trading tools at your fingertips.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <circle cx="24" cy="24" r="12" stroke="currentColor" strokeWidth="2" />
                <path d="M19 24L23 28L30 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
        ),
    },
    {
        title: 'Professional Grade Tools',
        description:
            'Access the same advanced trading tools used by professional traders. Our platform is built with institutional-quality technology.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M18 30L30 18M22 16H32V26" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M14 34L18 30" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
        ),
    },
    {
        title: '24/7 Automated Trading',
        description:
            'Never miss a trading opportunity. Our bots work around the clock, monitoring markets and executing trades even while you sleep.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <circle cx="24" cy="24" r="12" stroke="currentColor" strokeWidth="2" />
                <path d="M24 17V24L29 27" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
        ),
    },
    {
        title: 'Lightning Fast Execution',
        description:
            'Ultra-low latency execution ensures you get the best prices. Our speedbot technology executes trades in milliseconds.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M26 12L16 26H24L22 36L32 22H24L26 12Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            </svg>
        ),
    },
    {
        title: 'Practice Without Risk',
        description:
            'Test strategies in our simulated virtual environment before risking real capital. Perfect for beginners and experienced traders alike.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <circle cx="24" cy="24" r="12" stroke="currentColor" strokeWidth="2" />
                <path d="M24 24V16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                <circle cx="24" cy="30" r="1.6" fill="currentColor" />
            </svg>
        ),
    },
    {
        title: 'Expert Community Support',
        description:
            'Join thousands of traders sharing strategies and insights. Learn from successful traders and grow your trading knowledge.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <circle cx="19" cy="20" r="5" stroke="currentColor" strokeWidth="2" />
                <circle cx="30" cy="22" r="4" stroke="currentColor" strokeWidth="2" />
                <path d="M12 34C13 30 16 28 19 28C22 28 25 30 26 34" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                <path d="M28 30C31 30.4 33.6 32 34 34" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
        ),
    },
    {
        title: 'Comprehensive Analytics',
        description:
            'Track performance with detailed analytics and reporting. Understand what works and optimize your trading strategies.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M14 34V24M22 34V14M30 34V28M38 34V19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
        ),
    },
    {
        title: 'Secure & Reliable',
        description:
            'Your data and funds are protected with enterprise-grade security. Trade with confidence knowing your information is safe.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M24 12L34 16V24C34 30 29.6 34.6 24 36C18.4 34.6 14 30 14 24V16L24 12Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            </svg>
        ),
    },
];

const WhyChooseSection = () => {
    const [isVisible, setIsVisible] = useState(false);
    const sectionRef = useRef<HTMLElement>(null);

    useEffect(() => {
        const element = sectionRef.current;
        if (!element) {
            return undefined;
        }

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

        // Catch-up: a fast jump (End key, programmatic scroll) can move a tall
        // section fully past the viewport without ever intersecting it.
        const revealIfPassed = () => {
            if (element.getBoundingClientRect().bottom <= 0) {
                setIsVisible(true);
            }
        };

        observer.observe(element);
        revealIfPassed();
        window.addEventListener('scroll', revealIfPassed, { passive: true });

        return () => {
            observer.unobserve(element);
            window.removeEventListener('scroll', revealIfPassed);
        };
    }, []);

    return (
        <section
            ref={sectionRef}
            className={`why-choose-section ${isVisible ? 'why-choose-section--visible' : ''}`}
            data-section="why-choose"
        >
            <div className="why-choose-section__container">
                <span className="why-choose-section__eyebrow">Why Smart Traders</span>
                <h2 className="why-choose-section__title">Built for serious traders</h2>
                <p className="why-choose-section__subtitle">
                    A focused, professional environment for automated trading — without the noise
                    and without the price tag.
                </p>
                <div className="why-choose-section__grid">
                    {reasons.map((reason, index) => (
                        <div key={index} className="why-choose-section__card">
                            <div className="why-choose-section__icon">{reason.icon}</div>
                            <h3 className="why-choose-section__card-title">{reason.title}</h3>
                            <p className="why-choose-section__card-text">{reason.description}</p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};

export default WhyChooseSection;
