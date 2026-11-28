import { useEffect, useState } from 'react';
import { Activity, Bot, FlaskConical, MessageCircle, NotebookPen } from 'lucide-react';
import MarketingLayout, { RiskNotice } from './MarketingLayout';

const BASE = process.env.PREMIUM_BASE_PATH || '/premium';
const LOGO_SRC = `${BASE}/custom-logos/tst-high-resolution-logo-transparent.png`;

type TChannel = { id: string; type: string; label: string; href: string; featured: boolean };

/**
 * Public Home — essential content only: hero with the audited logo, one value
 * statement, two primary CTAs, two compact teasers and a contact entry.
 * Detail lives on the dedicated pages.
 */
const MarketingHome = () => {
    const [featured, setFeatured] = useState<TChannel | null>(null);

    useEffect(() => {
        let mounted = true;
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
        <MarketingLayout>
            <main className='mkt-page'>
                <section className='mkt-hero'>
                    <div>
                        <p className='mkt-eyebrow'>Smart Traders Premium</p>
                        <h1 className='mkt-title'>A focused trading workspace, run on your rules.</h1>
                        <p className='mkt-lede'>
                            Smart Traders Premium brings automated Deriv trading, six purpose-built strategy
                            tools and a disciplined journal into one membership — with administrator-verified
                            access and independent trading permission on every account.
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
                    <div className='mkt-hero__art' aria-hidden='true'>
                        <img src={LOGO_SRC} alt='' />
                        <div className='mkt-stat'>
                            <strong>Six approved strategy tools</strong>
                            <span>Over/Under · Even/Odd · Rise/Fall · Boom &amp; Crash · High/Low Tick · Digits Automation V2</span>
                        </div>
                        <div className='mkt-stat'>
                            <strong>Offline-capable automation</strong>
                            <span>Eligible long-duration contracts keep running with your browser closed</span>
                        </div>
                    </div>
                </section>

                <section className='mkt-section'>
                    <div className='mkt-grid'>
                        <div className='mkt-card'>
                            <span className='mkt-card__icon'><FlaskConical size={20} aria-hidden /></span>
                            <h3>The Trading Lab, scoped to what works</h3>
                            <p>
                                Six owner-approved tool categories — each with configurable entries, recovery
                                rules and risk ceilings enforced server-side before any purchase.
                            </p>
                            <a href={`${BASE}/services`} style={{ color: 'var(--mkt-accent-deep)', fontWeight: 600 }}>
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

                <RiskNotice />
            </main>
        </MarketingLayout>
    );
};

export default MarketingHome;
