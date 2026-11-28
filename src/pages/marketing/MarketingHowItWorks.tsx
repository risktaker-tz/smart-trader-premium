import { Bot, KeyRound, MailCheck, ShieldCheck, Wallet } from 'lucide-react';
import MarketingLayout, { RiskNotice } from './MarketingLayout';

const BASE = process.env.PREMIUM_BASE_PATH || '/premium';

/** How It Works — the two mandatory access layers, as numbered steps. */
const MarketingHowItWorks = () => (
    <MarketingLayout>
        <main className='mkt-page'>
            <p className='mkt-eyebrow'>How It Works</p>
            <h1 className='mkt-title'>Access happens in two independent layers.</h1>
            <p className='mkt-lede'>
                First your membership is verified and approved by the administrator. Only then do you connect
                your broker account — and even then, trading remains a separate, explicit permission.
            </p>

            <div className='mkt-layer'>
                <h3>Layer 1 — Premium membership</h3>
                <p>
                    Email registration, verification, payment review, one-time access code and administrator
                    approval. Until all of these are complete, the trading workspace stays locked.
                </p>
            </div>
            <div className='mkt-layer'>
                <h3>Layer 2 — Broker authorization &amp; trading permission</h3>
                <p>
                    After approval you connect your own Deriv account through the official authorization flow.
                    The administrator must then explicitly enable trading for your account before any purchase
                    is possible.
                </p>
            </div>

            <section className='mkt-section'>
                <h2>The membership path, step by step</h2>
                <div className='mkt-steps'>
                    <div className='mkt-step'>
                        <h3>Register with your email</h3>
                        <p>Create your membership account on the Apply page and confirm your email address.</p>
                    </div>
                    <div className='mkt-step'>
                        <h3>Agree membership with the administrator</h3>
                        <p>Contact the administrator through the published channels to arrange payment and duration.</p>
                    </div>
                    <div className='mkt-step'>
                        <h3>Submit your payment claim</h3>
                        <p>Record your payment reference in the Apply page. A claim is reviewed — it never self-verifies.</p>
                    </div>
                    <div className='mkt-step'>
                        <h3>Receive &amp; redeem your one-time code</h3>
                        <p>After independent verification the administrator issues a single-use code with an expiry.</p>
                    </div>
                    <div className='mkt-step'>
                        <h3>Administrator approval</h3>
                        <p>With email verified, payment verified and the code redeemed, the administrator approves your membership for the agreed period.</p>
                    </div>
                    <div className='mkt-step'>
                        <h3>Connect your Deriv account</h3>
                        <p>Approved members link a practice or live account via the official Deriv authorization; your token is encrypted at rest.</p>
                    </div>
                    <div className='mkt-step'>
                        <h3>Trading enabled — separately</h3>
                        <p>The administrator enables trading for your account explicitly. Approval alone never allows purchases.</p>
                    </div>
                    <div className='mkt-step'>
                        <h3>Configure &amp; run</h3>
                        <p>Pick a tool, set stake, recovery, take-profit and stop-loss, then supervise short trades or let eligible long-duration sessions run offline.</p>
                    </div>
                </div>
            </section>

            <section className='mkt-section'>
                <h2>What keeps this safe</h2>
                <div className='mkt-grid'>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><MailCheck size={20} aria-hidden /></span>
                        <h3>Verified email required</h3>
                        <p>Claims, codes and approvals are bound to a verified email address.</p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><KeyRound size={20} aria-hidden /></span>
                        <h3>Single-use codes</h3>
                        <p>Codes are random, hashed, expiring, attempt-limited and redeemable exactly once.</p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><ShieldCheck size={20} aria-hidden /></span>
                        <h3>Server-side checks everywhere</h3>
                        <p>Every purchase re-validates membership, permission, session limits and stop state on the server.</p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><Bot size={20} aria-hidden /></span>
                        <h3>Broker-confirmed outcomes</h3>
                        <p>Settlements are reconciled against the broker; ambiguous purchases suspend trading rather than retry blindly.</p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><Wallet size={20} aria-hidden /></span>
                        <h3>Your keys, your account</h3>
                        <p>Authorization uses your own Deriv account; revoke it any time and trading stops immediately.</p>
                    </div>
                </div>
            </section>

            <section className='mkt-section'>
                <h2>Start your application</h2>
                <div className='mkt-hero__ctas'>
                    <a className='mkt-btn mkt-btn--primary' href={`${BASE}/apply`}>Apply for Access</a>
                    <a className='mkt-btn mkt-btn--ghost' href={`${BASE}/contact`}>Contact the administrator</a>
                </div>
            </section>

            <RiskNotice />
        </main>
    </MarketingLayout>
);

export default MarketingHowItWorks;
