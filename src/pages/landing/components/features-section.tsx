import { useEffect, useRef, useState } from 'react';
import './features-section.scss';

const features = [
    {
        name: 'Approved Strategy Tools',
        description:
            'Professionally developed trading bots included with your membership. They execute trades automatically on your own authorized Deriv account, based on predefined strategies. No coding required - just select and deploy.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <rect x="12" y="16" width="24" height="20" rx="4" stroke="currentColor" strokeWidth="2" />
                <circle cx="20" cy="26" r="2" fill="currentColor" />
                <circle cx="28" cy="26" r="2" fill="currentColor" />
                <path d="M24 12V16M12 22H8M36 22H32" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
        ),
    },
    {
        name: 'Analysis Tool',
        description:
            'Advanced market analysis and insights. Powerful analytical tools to help you understand market trends, identify trading opportunities, and make informed decisions with real-time data visualization.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M12 34L20 24L26 28L36 16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M36 16H30M36 16V22" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
        ),
    },
    {
        name: 'Copytrading',
        description:
            'Follow and copy expert traders automatically. Automatically replicate the trades of successful traders in real-time. Select from a variety of verified strategies and traders with proven track records.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <rect x="12" y="12" width="16" height="16" rx="3" stroke="currentColor" strokeWidth="2" />
                <rect x="20" y="20" width="16" height="16" rx="3" stroke="currentColor" strokeWidth="2" />
            </svg>
        ),
    },
    {
        name: 'Virtual Hook',
        description:
            'Enhanced virtual trading environment. Practice and test your strategies in a simulated virtual environment with realistic market conditions before trading with real funds.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <circle cx="24" cy="24" r="12" stroke="currentColor" strokeWidth="2" />
                <path d="M24 18V24L28 28" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
        ),
    },
    {
        name: 'Speedbot',
        description:
            'Ultra-fast execution trading robots. High-frequency trading bots designed for rapid execution and minimal latency, maximizing opportunities in fast-moving markets.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M26 12L16 26H24L22 36L32 22H24L26 12Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            </svg>
        ),
    },
    {
        name: 'Member Strategies',
        description:
            'Access to professional trading strategies. A library of professionally developed trading strategies across multiple markets and timeframes, included with every membership.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M14 14H30V22H14V14Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                <path d="M14 26H34V34H14V26Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            </svg>
        ),
    },
    {
        name: 'Real-time Alerts',
        description:
            'Stay informed with instant notifications. Receive real-time alerts for market movements, trade executions, and important events to never miss a trading opportunity.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M24 14C19 14 16 18 16 23V29L13 33H35L32 29V23C32 18 29 14 24 14Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                <path d="M21 36C21.8 37.2 22.8 38 24 38C25.2 38 26.2 37.2 27 36" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
        ),
    },
    {
        name: 'Portfolio Management',
        description:
            'Comprehensive portfolio tracking and management. Monitor all your trades, analyze performance metrics, and optimize your portfolio with advanced management tools.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <rect x="12" y="18" width="24" height="18" rx="3" stroke="currentColor" strokeWidth="2" />
                <path d="M18 18V15C18 13.9 18.9 13 20 13H28C29.1 13 30 13.9 30 15V18" stroke="currentColor" strokeWidth="2" />
                <path d="M12 24H36" stroke="currentColor" strokeWidth="2" />
            </svg>
        ),
    },
    {
        name: 'Risk Management Tools',
        description:
            'Advanced risk control and protection. Built-in risk management tools including stop-loss, take-profit, and position sizing to protect your capital and optimize returns.',
        icon: (
            <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M24 12L34 16V24C34 30 29.6 34.6 24 36C18.4 34.6 14 30 14 24V16L24 12Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                <path d="M20 24L23 27L29 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
        ),
    },
];

const FeaturesSection = () => {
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
            className={`features-section ${isVisible ? 'features-section--visible' : ''}`}
            data-section="features"
        >
            <div className="features-section__container">
                <span className="features-section__eyebrow">The platform</span>
                <h2 className="features-section__title">Professional tools. One membership.</h2>
                <p className="features-section__subtitle">
                    Everything you need to research, automate and manage your trading — included
                    with every Smart Traders Premium membership.
                </p>
                <div className="features-section__grid">
                    {features.map((feature, index) => (
                        <div key={index} className="features-section__card">
                            <div className="features-section__icon">{feature.icon}</div>
                            <h3 className="features-section__card-title">{feature.name}</h3>
                            <p className="features-section__card-text">{feature.description}</p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};

export default FeaturesSection;
