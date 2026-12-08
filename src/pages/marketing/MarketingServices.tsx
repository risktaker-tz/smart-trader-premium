import {
    BookOpen, Bot, FlaskConical, Gauge, MessageSquareShare,
    Radar, ShieldCheck, TimerReset, Wallet,
} from 'lucide-react';
import { RiskNotice } from './MarketingLayout';

const BASE = process.env.PREMIUM_BASE_PATH || '/premium';

/** Premium Services — detailed, grouped, vertically spaced feature information. */
const MarketingServices = () => (
            <main className='mkt-page' data-reveal>
            <p className='mkt-eyebrow'>Premium Services</p>
            <h1 className='mkt-title'>What your membership includes</h1>
            <p className='mkt-lede'>
                An approved, active Premium membership includes trading access. Connect your Deriv account to begin.
            </p>

            <section className='mkt-section' aria-labelledby='mkt-membership-services'>
                <h2 id='mkt-membership-services'>Included with Premium membership</h2>
                <div className='mkt-grid'>
                    <article className='mkt-card'>
                        <span className='mkt-card__icon'><Radar size={20} aria-hidden /></span>
                        <h3>Daily trading signals</h3>
                        <p>See daily trading setups in Signal Lab. Review each signal and decide whether it fits your trading plan.</p>
                    </article>
                    <article className='mkt-card'>
                        <span className='mkt-card__icon'><BookOpen size={20} aria-hidden /></span>
                        <h3>Trading materials on demand</h3>
                        <p>Study at your own pace with trading resources available anytime in the member area while your Premium membership is active.</p>
                    </article>
                </div>
            </section>

            <section className='mkt-section'>
                <h2>Long-duration automation that runs without you</h2>
                <p className='mkt-muted'>
                    For eligible contracts lasting fifteen minutes or longer, the platform keeps working after
                    you close the browser: purchases follow your configured entry, recovery rules and limits,
                    and settlements are reconciled against the broker.
                </p>
                <div className='mkt-grid'>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><TimerReset size={20} aria-hidden /></span>
                        <h3>Scheduled first entry</h3>
                        <p>Choose when the session should begin. The server wakes on schedule and executes your plan.</p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><Bot size={20} aria-hidden /></span>
                        <h3>Recovery with discipline</h3>
                        <p>Optional loss-recovery progression with configurable multiplier and a hard cap on rounds.</p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><Gauge size={20} aria-hidden /></span>
                        <h3>Take-profit &amp; stop-loss</h3>
                        <p>Sessions close automatically when your profit target or loss limit is reached.</p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><ShieldCheck size={20} aria-hidden /></span>
                        <h3>Stop that always wins</h3>
                        <p>Manual stop and administrator disable take precedence over every queued purchase.</p>
                    </div>
                </div>
            </section>

            <section className='mkt-section'>
                <h2>Approved Trading Lab tools</h2>
                <p className='mkt-muted'>
                    Every tool category in the lab is owner-approved, each tuned and tested,
                    with shorter-duration trades staying in the supervised in-browser flow.
                </p>
                <div className='mkt-grid'>
                    {[
                        ['Over / Under', 'Digit barrier strategies with configurable over and under entries.'],
                        ['Even / Odd', 'Parity trading with live digit distribution feedback.'],
                        ['Rise / Fall', 'Directional entries with trend identification support.'],
                        ['Rise/Fall Boom & Crash', 'Purpose-built behaviour for Boom and Crash indices.'],
                        ['Only Ups / Downs', 'Streak continuation entries on supported tick markets.'],
                        ['High / Low Tick', 'Tick-level barriers with fresh-tick validation.'],
                        ['In/Out (Ends Out / Goes Out)', 'Upper and lower barrier pair trades with distinct outcome rules.'],
                        ['Ends Between / Stays Between', 'Range trades between two barriers, settled inside the barrier pair.'],
                        ['Touch / No Touch', 'One-touch barrier contracts with market-supported durations.'],
                        ['Reset Call / Put', 'Reset contracts on the broker’s at-the-money barrier.'],
                        ['Multipliers', 'Leveraged Up / Down positions with broker trade limits and early close.'],
                        ['Turbo Options', 'Short-duration knock-out contracts with side-appropriate barriers.'],
                        ['Asian Options', 'Average-price Up / Down contracts on supported tick durations.'],
                        ['Vanilla Options', 'Call and put contracts on broker-provided strikes.'],
                        ['Digits Trading Automation V2', 'The advanced hybrid automation engine with editable recovery.'],
                    ].map(([title, copy]) => (
                        <div className='mkt-card' key={title}>
                            <span className='mkt-card__icon'><FlaskConical size={20} aria-hidden /></span>
                            <h3>{title}</h3>
                            <p>{copy}</p>
                        </div>
                    ))}
                </div>
            </section>


            <section className='mkt-section'>
                <h2>Account types &amp; safety gates</h2>
                <p className='mkt-muted'>
                    Active members can select a Demo or Live Deriv account. Each session shows the selected account
                    type. Background trading runs after you link that account and start a session.
                </p>
                <div className='mkt-grid'>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><Wallet size={20} aria-hidden /></span>
                        <h3>Practice &amp; live accounts</h3>
                        <p>
                            Connect your Deriv account. Your credentials are encrypted at rest, and each session
                            shows the active account.
                        </p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><ShieldCheck size={20} aria-hidden /></span>
                        <h3>Server-side entitlements</h3>
                        <p>
                            The server checks membership, broker authorization and risk limits before each purchase.
                        </p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><MessageSquareShare size={20} aria-hidden /></span>
                        <h3>Human verification</h3>
                        <p>
                            Payment claims are verified by the administrator against independent evidence —
                            a claim or code alone never unlocks access.
                        </p>
                    </div>
                </div>
            </section>

            <section className='mkt-section'>
                <h2>Ready to start?</h2>
                <p className='mkt-muted'>Register with your email, then contact the administrator to arrange membership.</p>
                <div className='mkt-hero__ctas'>
                    <a className='mkt-btn mkt-btn--primary' href={`${BASE}/apply`}>Apply for Access</a>
                    <a className='mkt-btn mkt-btn--ghost' href={`${BASE}/how-it-works`}>How It Works</a>
                </div>
            </section>

            <RiskNotice />
        </main>
    );

export default MarketingServices;

