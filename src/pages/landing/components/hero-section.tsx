import { BadgeCheck, ChartNoAxesCombined, NotebookPen, ShieldCheck, UserRoundCheck, Workflow } from 'lucide-react';
import { useAuthActions } from '@/hooks/useAuthActions';
import './hero-section.scss';

// This app is served under the /premium base; the panel mark is this app's
// own logo from the previous version (same asset the splash screen uses).
const BASE = process.env.PREMIUM_BASE_PATH || '/premium';
const BRAND_MARK_SRC = `${BASE}/custom-logos/gilded-porcelain-full-transparent.png`;

const panelItems = [
    { label: 'Approved strategy tools', Icon: ChartNoAxesCombined },
    { label: 'Automated trading on your own Deriv account', Icon: Workflow },
    { label: 'Journal with broker-confirmed results', Icon: NotebookPen },
    { label: 'Administrator-verified access', Icon: ShieldCheck },
];

const HeroSection = () => {
    const { handleLogin, handleSignUp, signupPending, signupUnavailable } = useAuthActions();

    return (
        <section className="hero-section" data-section="hero">
            <div className="hero-section__inner">
                <div className="hero-section__copy">
                    <span className="hero-section__eyebrow" data-landing-cinema>
                        <BadgeCheck size={17} aria-hidden="true" />
                        <span>Automated Deriv trading · Members-only</span>
                    </span>
                    <h1 className="hero-section__title">
                        Trade smarter.
                        <br />
                        Automate every move.
                    </h1>
                    <p className="hero-section__lead">
                        Your Smart Traders Premium membership brings automated Deriv trading,
                        purpose-built strategy tools and a disciplined journal into one workspace —
                        with administrator-verified access and immediate trading eligibility.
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
                            disabled={signupPending}
                        >
                            Create Deriv account
                        </button>
                    </div>
                    {signupUnavailable && <p role="alert">Deriv signup is unavailable. Please try again.</p>}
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
                            Full access included with membership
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
                            Strategy tools, automation and journal included
                        </li>
                    </ul>
                </div>
                <div className="hero-section__aside">
                    <div className="hero-section__panel" data-landing-cinema>
                        <div className="hero-section__panel-head">
                            <img
                                className="hero-section__panel-mark"
                                src={BRAND_MARK_SRC}
                                alt=""
                                aria-hidden="true"
                            />
                            <div className="hero-section__panel-id">
                                <strong>Smart Traders Premium</strong>
                                <span>Members-only trading workspace</span>
                            </div>
                            <span className="hero-section__panel-chip">
                                <BadgeCheck size={14} aria-hidden="true" />
                                Members
                            </span>
                        </div>
                        <ul className="hero-section__panel-list">
                            {panelItems.map(({ label, Icon }) => (
                                <li key={label} className="hero-section__panel-item">
                                    <span className="hero-section__panel-item-icon" aria-hidden="true">
                                        <Icon size={18} />
                                    </span>
                                    <span>{label}</span>
                                </li>
                            ))}
                        </ul>
                        <div className="hero-section__panel-foot">
                            <span className="hero-section__panel-item-icon" aria-hidden="true">
                                <UserRoundCheck size={18} />
                            </span>
                            <span>Members trade through their own authorized Deriv account.</span>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
};

export default HeroSection;
