import { useEffect, useRef, useState } from 'react';
import './features-section.scss';

const features = [
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M24 12L28 20H36L29 26L31 34L24 28L17 34L19 26L12 20H20L24 12Z" stroke="#3b82f6" strokeWidth="2" fill="none"/>
            </svg>
        ),
        name: 'Free Automated Bots',
        description: 'Access to premium trading bots at no cost. Our platform provides a collection of professionally developed trading bots that can execute trades automatically based on predefined strategies. No coding required - just select and deploy.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M16 32L24 16L32 32M20 28H28" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
            </svg>
        ),
        name: 'Analysis Tool',
        description: 'Advanced market analysis and insights. Powerful analytical tools to help you understand market trends, identify trading opportunities, and make informed decisions with real-time data visualization.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M16 24L24 16L32 24M24 16V32" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
            </svg>
        ),
        name: 'Copytrading',
        description: 'Follow and copy expert traders automatically. Automatically replicate the trades of successful traders in real-time. Select from a variety of verified strategies and traders with proven track records.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <circle cx="24" cy="24" r="8" stroke="#3b82f6" strokeWidth="2" fill="none"/>
                <path d="M24 16V24L28 28" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
            </svg>
        ),
        name: 'Virtual Hook',
        description: 'Enhanced virtual trading environment. Practice and test your strategies in a risk-free virtual environment with realistic market conditions before trading with real funds.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M16 20L24 12L32 20M20 24L24 20L28 24M16 28L24 36L32 28" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
            </svg>
        ),
        name: 'Speedbot',
        description: 'Ultra-fast execution trading robots. High-frequency trading bots designed for rapid execution and minimal latency, maximizing opportunities in fast-moving markets.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M20 16L24 20L28 16M16 24H32M20 32L24 28L28 32" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
            </svg>
        ),
        name: 'Free Strategies',
        description: 'Access to professional trading strategies. A library of professionally developed trading strategies across multiple markets and timeframes, completely free for all users.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M24 16V32M16 24H32" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
                <circle cx="24" cy="24" r="2" fill="#3b82f6"/>
            </svg>
        ),
        name: 'Real-time Alerts',
        description: 'Stay informed with instant notifications. Receive real-time alerts for market movements, trade executions, and important events to never miss a trading opportunity.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <rect x="16" y="16" width="16" height="16" rx="2" stroke="#3b82f6" strokeWidth="2" fill="none"/>
                <path d="M20 20H28M20 24H28M20 28H24" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round"/>
            </svg>
        ),
        name: 'Portfolio Management',
        description: 'Comprehensive portfolio tracking and management. Monitor all your trades, analyze performance metrics, and optimize your portfolio with advanced management tools.'
    },
    {
        icon: (
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect width="48" height="48" rx="8" fill="rgba(59, 130, 246, 0.1)"/>
                <path d="M24 16L20 24H28L24 32" stroke="#3b82f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                <circle cx="24" cy="24" r="2" fill="#3b82f6"/>
            </svg>
        ),
        name: 'Risk Management Tools',
        description: 'Advanced risk control and protection. Built-in risk management tools including stop-loss, take-profit, and position sizing to protect your capital and optimize returns.'
    }
];

const FeaturesSection = () => {
    const [isVisible, setIsVisible] = useState(false);
    const sectionRef = useRef<HTMLElement>(null);

    useEffect(() => {
        const checkVisibility = () => {
            if (sectionRef.current) {
                const rect = sectionRef.current.getBoundingClientRect();
                const isInViewport = rect.top < window.innerHeight && rect.bottom > 0;
                if (isInViewport) {
                    setIsVisible(true);
                    return; // Don't set up observer if already visible
                }
            }
        };

        // Check immediately on mount
        checkVisibility();

        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        setIsVisible(true);
                    }
                });
            },
            { threshold: 0.1, rootMargin: '100px' } // Lower threshold and add margin to trigger earlier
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
            className={`features-section ${isVisible ? 'features-section--visible' : ''}`} 
            data-section="features"
        >
            <div className="features-section__container">
                <h2 className="features-section__title">Advanced Features</h2>
                <div className="features-section__grid">
                    {features.map((feature, index) => (
                        <div key={index} className="features-section__card">
                            <div className="features-section__icon">
                                {feature.icon}
                            </div>
                            <h3 className="features-section__card-title">{feature.name}</h3>
                            <p className="features-section__card-description">{feature.description}</p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};

export default FeaturesSection;

