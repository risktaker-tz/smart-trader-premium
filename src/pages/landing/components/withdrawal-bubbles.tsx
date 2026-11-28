import { useEffect, useRef, useState } from 'react';
import './withdrawal-bubbles.scss';

type TBubble = {
    id: number;
    name: string;
    amount: number;
    time: number;
    left: number;
    top: number;
    opacity: number;
};

const firstNames = ['Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Avery', 'Quinn', 'Sage', 'River', 'Blake', 'Cameron', 'Dakota', 'Hayden', 'Parker'];
const lastNames = ['Chen', 'Kumar', 'Rodriguez', 'Schmidt', 'Anderson', 'Patel', 'Kim', 'Brown', 'Wilson', 'Martinez', 'Lee', 'Garcia', 'Singh', 'Thompson', 'White'];

const generateRandomName = (): string => {
    const firstName = firstNames[Math.floor(Math.random() * firstNames.length)];
    const lastName = lastNames[Math.floor(Math.random() * lastNames.length)];
    return `${firstName} ${lastName}`;
};

const generateRandomAmount = (): number => {
    return Math.floor(Math.random() * 50000) + 1000; // $1,000 to $51,000
};

const generateRandomTime = (): number => {
    return Math.floor(Math.random() * 60) + 1; // 1 to 60 minutes
};

const WithdrawalBubbles = () => {
    const [bubbles, setBubbles] = useState<TBubble[]>([]);
    const [nextId, setNextId] = useState(0);
    // One-shot fade timers are tracked here so they can be cleared when the
    // component unmounts. They must survive the [nextId] effect re-runs (that is
    // how bubbles keep fading while new ones are scheduled), so they live in a
    // ref that only the unmount-only effect below clears (audit PERF-004).
    const bubble_timers_ref = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
    const trackBubbleTimer = (id: ReturnType<typeof setTimeout>) => {
        bubble_timers_ref.current.add(id);
    };

    // Unmount-only cleanup: no setState after unmount from the fade timers.
    useEffect(() => {
        return () => {
            bubble_timers_ref.current.forEach(id => clearTimeout(id));
            bubble_timers_ref.current.clear();
        };
    }, []);

    useEffect(() => {
        const createBubble = (): TBubble => {
            return {
                id: nextId,
                name: generateRandomName(),
                amount: generateRandomAmount(),
                time: generateRandomTime(),
                left: Math.random() * 80 + 10, // 10% to 90%
                top: Math.random() * 80 + 10, // 10% to 90%
                opacity: 0
            };
        };

        const showBubble = () => {
            const bubble = createBubble();
            setBubbles((prev) => [...prev, bubble]);
            setNextId((prev) => prev + 1);

            // Fade in
            trackBubbleTimer(
                setTimeout(() => {
                    setBubbles((prev) =>
                        prev.map((b) =>
                            b.id === bubble.id ? { ...b, opacity: 1 } : b
                        )
                    );
                }, 10)
            );

            // Fade out and remove after 4 seconds
            trackBubbleTimer(
                setTimeout(() => {
                    setBubbles((prev) =>
                        prev.map((b) =>
                            b.id === bubble.id ? { ...b, opacity: 0 } : b
                        )
                    );
                    trackBubbleTimer(
                        setTimeout(() => {
                            setBubbles((prev) => prev.filter((b) => b.id !== bubble.id));
                        }, 500)
                    );
                }, 4000)
            );
        };

        // Show bubbles only on time intervals (every 5-8 seconds)
        const getRandomInterval = () => Math.random() * 3000 + 5000; // 5-8 seconds
        
        let timeoutId: NodeJS.Timeout;
        const scheduleNextBubble = () => {
            timeoutId = setTimeout(() => {
                showBubble();
                scheduleNextBubble();
            }, getRandomInterval());
        };
        
        // Start the interval
        scheduleNextBubble();

        return () => {
            if (timeoutId) {
                clearTimeout(timeoutId);
            }
        };
    }, [nextId]);

    return (
        <div className="withdrawal-bubbles">
            {bubbles.map((bubble) => (
                <div
                    key={bubble.id}
                    className="withdrawal-bubbles__bubble"
                    style={{
                        left: `${bubble.left}%`,
                        top: `${bubble.top}%`,
                        opacity: bubble.opacity,
                    }}
                >
                    <div className="withdrawal-bubbles__content">
                        <div className="withdrawal-bubbles__name">{bubble.name}</div>
                        <div className="withdrawal-bubbles__amount">${bubble.amount.toLocaleString()} withdrawn</div>
                        <div className="withdrawal-bubbles__time">{bubble.time} min ago</div>
                    </div>
                </div>
            ))}
        </div>
    );
};

export default WithdrawalBubbles;

