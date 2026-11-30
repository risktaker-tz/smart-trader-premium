import { useAuthActions } from '@/hooks/useAuthActions';
import './hero-section.scss';

// This app is served under the /premium base; the panel mark is this app's
// own logo from the previous version (same asset the splash screen uses).
const BASE = process.env.PREMIUM_BASE_PATH || '/premium';
const BRAND_MARK_SRC = `${BASE}/custom-logos/128X128-TST.png`;

const panelItems = [
    'Free automated bots',
    'Copytrading from proven traders',
    'Real-time analysis tools',
    'Built-in risk management',
];

const HeroSection = () => {
    const { handleLogin, handleSignUp } = useAuthActions();

    return (
        <section className="hero-section" data-section="hero">
            <div className="hero-section__inner">
                <div className="hero-section__copy">
                    <span className="hero-section__eyebrow">Automated Deriv trading</span>
                    <h1 className="hero-section__title">
                        Trade smarter.
                        <br />
                        Automate every move.
                    </h1>
                    <p className="hero-section__lead">
                        Experience the future of trading with our advanced automated platform.
                        Access professional-grade bots, real-time analysis tools, and proven
                        strategies designed to maximize your trading potential — all at no cost.
                    </p>
                    <div className="hero-section__actions">
                        <button
                            type="button"
                            className="hero-section__button hero-section__button--primary"
                            onClick={handleLogin}
                        >
                            Log in
                        </button>
                        <button
                            type="button"
                            className="hero-section__button hero-section__button--ghost"
                            onClick={handleSignUp}
                        >
                            Create free account
                        </button>
                    </div>
                    <ul className="hero-section__points">
                        <li>
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                                <path
                                    d="M3.5 8.5l3 3 6-6.5"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                />
                            </svg>
                            Free to start — no subscription
                        </li>
                        <li>
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                                <path
                                    d="M3.5 8.5l3 3 6-6.5"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                />
                            </svg>
                            Secure sign-in through Deriv
                        </li>
                        <li>
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                                <path
                                    d="M3.5 8.5l3 3 6-6.5"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                />
                            </svg>
                            Bots, copytrading and analytics included
                        </li>
                    </ul>
                </div>
                <div className="hero-section__aside">
                    <div className="hero-section__panel">
                        <div className="hero-section__panel-head">
                            <img
                                className="hero-section__panel-mark"
                                src={BRAND_MARK_SRC}
                                alt=""
                                aria-hidden="true"
                            />
                            <div className="hero-section__panel-id">
                                <strong>Smart Traders</strong>
                                <span>Trade Smarter</span>
                            </div>
                            <span className="hero-section__panel-chip">Free</span>
                        </div>
                        <ul className="hero-section__panel-list">
                            {panelItems.map((item) => (
                                <li key={item} className="hero-section__panel-item">
                                    <svg viewBox="0 0 16 16" aria-hidden="true">
                                        <path
                                            d="M3.5 8.5l3 3 6-6.5"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth="2"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                        />
                                    </svg>
                                    {item}
                                </li>
                            ))}
                        </ul>
                        <div className="hero-section__panel-foot">
                            No credit card required — sign in and start.
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
};

export default HeroSection;
