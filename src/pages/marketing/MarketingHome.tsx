import { SMART_TRADERS_MARK_SRC } from '@/utils/premium/brand';
import { useEffect, useRef, useState } from 'react';
import { Activity, Bot, FlaskConical, MessageCircle, NotebookPen } from 'lucide-react';
import { RiskNotice } from './MarketingLayout';
import { fetchAdminGuides, getPublishedStrategyPosts } from '@/utils/supabase/adminGuides';

const BASE = process.env.PREMIUM_BASE_PATH || '/premium';

type TChannel = { id: string; type: string; label: string; href: string; featured: boolean };

// Check mark used by the hero membership panel (login-page pattern).
const CheckIcon = () => (
    <svg viewBox='0 0 16 16' aria-hidden='true'>
        <path
            d='M3.5 8.5l3 3 6-6.5'
            fill='none'
            stroke='currentColor'
            strokeWidth='2'
            strokeLinecap='round'
            strokeLinejoin='round'
        />
    </svg>
);

// Honest, verifiable membership figures rendered as a count-up stats band.
const STATS = [
    { value: 6, suffix: '', label: 'Approved strategy tools' },
    { value: 2, suffix: '', label: 'Authentication layers' },
    { value: 24, suffix: '/7', label: 'Automation coverage' },
    { value: 100, suffix: '%', label: 'Admin-verified access' },
];

const MktStats = () => {
    const [values, setValues] = useState(STATS.map(() => 0));
    const sectionRef = useRef<HTMLElement>(null);
    const started = useRef(false);

    useEffect(() => {
        const el = sectionRef.current;
        if (!el) return;
        const finish = () => setValues(STATS.map(stat => stat.value));
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduce || !('IntersectionObserver' in window)) {
            finish();
            return;
        }
        const observer = new IntersectionObserver(
            entries => {
                if (!entries.some(entry => entry.isIntersecting) || started.current) return;
                started.current = true;
                observer.disconnect();
                const start = Date.now();
                const tick = () => {
                    const progress = Math.min((Date.now() - start) / 1400, 1);
                    const ease = 1 - Math.pow(1 - progress, 4);
                    setValues(STATS.map(stat => stat.value * ease));
                    if (progress < 1) requestAnimationFrame(tick);
                    else finish();
                };
                requestAnimationFrame(tick);
            },
            { threshold: 0.3 }
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    return (
        <section className='mkt-statsband' ref={sectionRef} aria-label='Membership at a glance'>
            <div className='mkt-statsband__grid'>
                {STATS.map((stat, index) => (
                    <div className='mkt-statsband__card' key={stat.label}>
                        <div className='mkt-statsband__value'>
                            {Math.round(values[index]).toLocaleString('en-US')}
                            {stat.suffix ? <span className='mkt-statsband__suffix'>{stat.suffix}</span> : null}
                        </div>
                        <div className='mkt-statsband__label'>{stat.label}</div>
                    </div>
                ))}
            </div>
        </section>
    );
};

/**
 * Public Home — essential content only: hero with the audited logo, one value
 * statement, two primary CTAs, two compact teasers and a contact entry.
 * Detail lives on the dedicated pages.
 */
const MarketingHome = () => {
    const [featured, setFeatured] = useState<TChannel | null>(null);
    const [strategies, setStrategies] = useState<ReturnType<typeof getPublishedStrategyPosts>>([]);

    useEffect(() => {
        let mounted = true;
        fetchAdminGuides()
            .then(posts => { if (mounted) setStrategies(getPublishedStrategyPosts(posts)); })
            .catch(() => {});
        fetch(`${BASE}/api/premium/contacts`)
            .then(response => (response.ok ? response.json() : null))
            .then(data => {
                if (mounted && data?.featured) setFeatured(data.featured);
            })
            .catch(() => {});
        return () => {
            mounted = false;
        };
    }, []);

    return (
                    <main className='mkt-page' data-reveal>
                <section className='mkt-hero' data-reveal>
                    <div>
                        <span className='mkt-eyebrow'>Automated Deriv trading · Administrator-verified</span>
                        <h1 className='mkt-title'>Smart Traders Premium</h1>
                        <p className='mkt-tagline'>A focused trading workspace, run on your rules.</p>
                        <p className='mkt-lede'>
                            Smart Traders Premium brings automated Deriv trading, purpose-built strategy
                            tools and a disciplined journal into one membership — with administrator-verified
                            access and immediate trading eligibility for active members.
                        </p>
                        <div className='mkt-hero__ctas'>
                            <a className='mkt-btn mkt-btn--primary' href={`${BASE}/apply`}>
                                Apply for Access
                            </a>
                            <a className='mkt-btn mkt-btn--ghost' href={`${BASE}/services`}>
                                Explore Services
                            </a>
                        </div>
                    </div>
                    <div className='mkt-hero__art'>
                        <div className='mkt-hero__panel-head'>
                            <img src={SMART_TRADERS_MARK_SRC} alt='' aria-hidden='true' />
                            <div className='mkt-hero__panel-id'>
                                <strong>Smart Traders Premium</strong>
                                <span>Members-only trading workspace</span>
                            </div>
                            <span className='mkt-hero__panel-chip'>Members</span>
                        </div>
                        <ul className='mkt-hero__panel-list'>
                            <li>
                                <CheckIcon />
                                Approved strategy tools — Over/Under, Even/Odd, Rise/Fall, Boom &amp; Crash, High/Low Tick, Digits Automation V2
                            </li>
                            <li>
                                <CheckIcon />
                                Offline-capable automation on eligible long-duration contracts
                            </li>
                            <li>
                                <CheckIcon />
                                Administrator-verified access codes on every account
                            </li>
                            <li>
                                <CheckIcon />
                                Journal with broker-confirmed results and a quote-before-sale flow
                            </li>
                        </ul>
                        <div className='mkt-hero__panel-foot'>
                            Members trade through their own authorized Deriv account.
                        </div>
                    </div>
                </section>

                <MktStats />

                <section className='mkt-section'>
                    <div className='mkt-grid'>
                        <div className='mkt-card'>
                            <span className='mkt-card__icon'><FlaskConical size={20} aria-hidden /></span>
                            <h3>The Trading Lab, scoped to what works</h3>
                            <p>
                                Owner-approved tool categories — each with configurable entries, recovery
                                rules and risk ceilings enforced server-side before any purchase.
                            </p>
                            <a href={`${BASE}/services`} style={{ color: 'var(--mkt-accent)', fontWeight: 600 }}>
                                See the tools →
                            </a>
                        </div>
                        <div className='mkt-card'>
                            <span className='mkt-card__icon'><NotebookPen size={20} aria-hidden /></span>
                            <h3>Journal &amp; Active Trades</h3>
                            <p>
                                Every settled position lands in your journal with actual signed profit or loss.
                                Open positions stay visible with broker-confirmed data and an explicit
                                quote-before-sale flow.
                            </p>
                        </div>
                    </div>
                </section>

                <section className='mkt-section'>
                    <h2>Talk to the administrator</h2>
                    <p className='mkt-muted'>
                        Membership, payment verification and access codes are handled personally. Reach out on
                        your preferred channel — or apply first and continue by contact.
                    </p>
                    <div className='mkt-contact-grid'>
                        {featured ? (
                            <a
                                className='mkt-contact-card mkt-contact-card--featured'
                                href={featured.href}
                                target='_blank'
                                rel='noopener noreferrer'
                            >
                                <span className='mkt-contact-card__icon'><MessageCircle size={20} aria-hidden /></span>
                                <span>
                                    <strong>{featured.label}</strong>
                                    <span>Featured WhatsApp — fastest response for membership questions.</span>
                                </span>
                            </a>
                        ) : (
                            <a className='mkt-contact-card' href={`${BASE}/contact`}>
                                <span className='mkt-contact-card__icon'><MessageCircle size={20} aria-hidden /></span>
                                <span>
                                    <strong>Contact</strong>
                                    <span>See all published contact channels.</span>
                                </span>
                            </a>
                        )}
                        <a className='mkt-contact-card' href={`${BASE}/apply`}>
                            <span className='mkt-contact-card__icon'><Bot size={20} aria-hidden /></span>
                            <span>
                                <strong>Apply for access</strong>
                                <span>Register with email, verify, and track your approval status.</span>
                            </span>
                        </a>
                        <a className='mkt-contact-card' href={`${BASE}/how-it-works`}>
                            <span className='mkt-contact-card__icon'><Activity size={20} aria-hidden /></span>
                            <span>
                                <strong>How membership works</strong>
                                <span>Two authentication layers, explained step by step.</span>
                            </span>
                        </a>
                    </div>
                </section>

                {strategies.length > 0 && (
                    <section className='mkt-section' aria-label='Strategies'>
                        <h2>Strategies</h2>
                        <div className='mkt-grid'>
                            {strategies.map(strategy => (
                                <article className='mkt-card' key={strategy.id}>
                                    <h3>{strategy.title}</h3>
                                    <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{strategy.content}</p>
                                </article>
                            ))}
                        </div>
                    </section>
                )}
                <RiskNotice />
            </main>
            );
};

export default MarketingHome;
