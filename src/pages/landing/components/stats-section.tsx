import { useEffect, useRef, useState } from 'react';
import './stats-section.scss';

const stats = [
    { value: 50000, suffix: '+', label: 'Active Traders', duration: 2000 },
    { value: 2.0, suffix: 'M+', label: 'Total Profits Generated', duration: 2000, isMoney: true },
    { value: 95, suffix: '%', label: 'Success Rate', duration: 2000 },
    { value: 24, suffix: '/7', label: 'Market Coverage', duration: 2000 }
];

const StatsSection = () => {
    const [isVisible, setIsVisible] = useState(false);
    const [countedValues, setCountedValues] = useState(stats.map(() => 0));
    const sectionRef = useRef<HTMLElement>(null);
    const hasAnimated = useRef(false);

    useEffect(() => {
        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting && !hasAnimated.current) {
                        setIsVisible(true);
                        hasAnimated.current = true;
                    }
                });
            },
            { threshold: 0.3 }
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

    useEffect(() => {
        if (!isVisible) return;

        stats.forEach((stat, index) => {
            const startTime = Date.now();
            const endValue = stat.value;
            const duration = stat.duration;

            const animate = () => {
                const now = Date.now();
                const elapsed = now - startTime;
                const progress = Math.min(elapsed / duration, 1);
                
                // Easing function for smooth animation
                const easeOutQuart = 1 - Math.pow(1 - progress, 4);
                const currentValue = endValue * easeOutQuart;

                setCountedValues((prev) => {
                    const newValues = [...prev];
                    newValues[index] = currentValue;
                    return newValues;
                });

                if (progress < 1) {
                    requestAnimationFrame(animate);
                }
            };

            requestAnimationFrame(animate);
        });
    }, [isVisible]);

    const formatValue = (value: number, stat: typeof stats[0]) => {
        if (stat.isMoney) {
            return `$${value.toFixed(1)}`;
        }
        if (stat.suffix === '%') {
            return Math.round(value).toString();
        }
        return Math.round(value).toLocaleString();
    };

    return (
        <section 
            className={`stats-section ${isVisible ? 'stats-section--visible' : ''}`} 
            ref={sectionRef} 
            data-section="stats"
        >
            <div className="stats-section__container">
                <div className="stats-section__grid">
                    {stats.map((stat, index) => (
                        <div key={index} className="stats-section__card">
                            <div className="stats-section__value">
                                {formatValue(countedValues[index], stat)}
                                <span className="stats-section__suffix">{stat.suffix}</span>
                            </div>
                            <div className="stats-section__label">{stat.label}</div>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
};

export default StatsSection;

