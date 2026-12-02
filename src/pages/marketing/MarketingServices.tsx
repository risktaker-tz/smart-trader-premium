import {
    Bell, Bot, Clock3, FileClock, FlaskConical, Gauge, MessageSquareShare, NotebookPen,
    Radio, ShieldCheck, TimerReset, Wallet,
} from 'lucide-react';
import { RiskNotice } from './MarketingLayout';

const BASE = process.env.PREMIUM_BASE_PATH || '/premium';

/** Premium Services — detailed, grouped, vertically spaced feature information. */
const MarketingServices = () => (
            <main className='mkt-page' data-reveal>
            <p className='mkt-eyebrow'>Premium Services</p>
            <h1 className='mkt-title'>What your membership includes</h1>
            <p className='mkt-lede'>
                Everything below ships with an approved Premium membership. Trading itself is always a separate
                administrator decision — the platform stays useful, and safe, by default.
            </p>

            <section className='mkt-section'>
                <h2>Long-duration automation that runs without you</h2>
                <p className='mkt-muted'>
                    For eligible contracts lasting fifteen minutes or longer, the platform keeps working after
                    you close the browser: purchases follow your configured entry, recovery rules and limits,
                    and every settlement is reconciled against the broker before your journal is updated.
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
                <h2>Fifteen approved Trading Lab tools</h2>
                <p className='mkt-muted'>
                    The lab is deliberately scoped: fifteen owner-approved tool categories, each tuned and tested,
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
                <h2>Journal &amp; Active Trades</h2>
                <div className='mkt-grid'>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><NotebookPen size={20} aria-hidden /></span>
                        <h3>Trading journal</h3>
                        <p>
                            A persistent, searchable record of your trades with real signed profit or loss —
                            filter by date, symbol and mode, export to CSV, clear it when you choose.
                        </p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><FileClock size={20} aria-hidden /></span>
                        <h3>Active trades</h3>
                        <p>
                            Open positions as confirmed by the broker, not by guesswork. Early sale shows a
                            quoted price first and requires your explicit confirmation.
                        </p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><Bell size={20} aria-hidden /></span>
                        <h3>Settlement you can audit</h3>
                        <p>
                            Settled contracts post exactly once to the ledger, and unknown purchase outcomes
                            suspend trading until broker evidence resolves them.
                        </p>
                    </div>
                </div>
            </section>

            <section className='mkt-section'>
                <h2>Live Signals (new)</h2>
                <p className='mkt-muted'>
                    An optional advisory service: the administrator publishes time-bounded trade ideas —
                    market, direction, recommended contract duration, an explicit entry window and a signal
                    expiry — and approved members can follow them inside the workspace. Following a signal
                    only adds it to your watchlist and notifications; it never places an order on your
                    account. Money-management figures are guidance, recovery is capped and clearly labeled,
                    and every signal is archived with transparent, source-labeled outcome records. Signals
                    are not a guarantee of profit, and publisher reference outcomes are never presented as
                    your personal results.
                </p>
                <div className='mkt-grid'>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><SignalIcon /></span>
                        <h3>Follow, don't auto-trade</h3>
                        <p>Watchlist + in-app updates by default. Any future auto-follow of signals would be a separate, per-account explicit opt-in through the same guarded trading pipeline.</p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><ClockIcon /></span>
                        <h3>Explicit windows, no ambiguity</h3>
                        <p>Entry windows, preferred entries and expiry are separate, timestamped fields — shown in your timezone with a UTC reference, so &quot;three days left&quot; never means two different things.</p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><ShieldCheck size={20} aria-hidden /></span>
                        <h3>Transparent performance</h3>
                        <p>Signal history keeps immutable revisions, publisher reference outcomes (clearly labeled editorial records) and your own verified broker results apart. Win rates state their denominator; no cherry-picking.</p>
                    </div>
                </div>
            </section>

            <section className='mkt-section'>
                <h2>Account types &amp; safety gates</h2>
                <p className='mkt-muted'>
                    The platform supports practice (virtual) and live (real) accounts, selected explicitly at
                    connection time and labelled on every session. Live trading requires the same approvals as
                    any other session — there is no hidden shortcut, and no unattended purchases occur without
                    trading permission being granted to your account.
                </p>
                <div className='mkt-grid'>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><Wallet size={20} aria-hidden /></span>
                        <h3>Practice &amp; live accounts</h3>
                        <p>
                            Connect a Deriv account with its own API token, encrypted at rest; the active
                            account is always visible on the session.
                        </p>
                    </div>
                    <div className='mkt-card'>
                        <span className='mkt-card__icon'><ShieldCheck size={20} aria-hidden /></span>
                        <h3>Server-side entitlements</h3>
                        <p>
                            Subscription validity, trading permission and risk ceilings are re-checked
                            server-side on every purchase path — the interface cannot grant what the server
                            denies.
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

const SignalIcon = () => <Radio size={20} aria-hidden />;
const ClockIcon = () => <Clock3 size={20} aria-hidden />;
