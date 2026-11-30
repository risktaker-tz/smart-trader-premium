const section = { maxWidth: 760, margin: '0 auto', lineHeight: 1.7 } as const;
const h2 = { fontSize: '1.05rem', margin: '28px 0 8px' } as const;

const Page = () => (
        <main className='mkt-page' data-reveal>
            <p className='mkt-eyebrow'>Privacy</p>
            <h1 className='mkt-title'>Privacy — what we store and why</h1>
            <div style={section}>
                <h2 style={h2}>1. Account data</h2>
                <p>
                    We store your email address, a hashed password, your membership status and your
                    subscription period in a dedicated Smart Traders Premium database. Email addresses are
                    used for authentication and membership communication only.
                </p>
                <h2 style={h2}>2. Trading connection</h2>
                <p>
                    When you authorize Deriv, the resulting API token is stored encrypted at rest and is
                    used solely to execute and reconcile the activity you configure — never to trade on
                    any other account. You can revoke the authorization from Deriv at any time, which
                    immediately stops all trading capability.
                </p>
                <h2 style={h2}>3. Signals and outcomes</h2>
                <p>
                    Signals you follow are stored as a watchlist reference. Publisher reference outcomes
                    are editorial records; your own trade outcomes are derived from contracts on your
                    account and are visible only to you (and to the administrator for support purposes) —
                    never to other members.
                </p>
                <h2 style={h2}>4. Payments</h2>
                <p>
                    Payment claims store the reference and note you submit plus the administrator&apos;s
                    review decision. We do not store card numbers; payments are arranged directly with
                    the administrator through the published channels.
                </p>
                <h2 style={h2}>5. Security and audit</h2>
                <p>
                    Administrative actions (membership decisions, signals, contact channels, session controls) are
                    recorded in an internal audit trail. Security events and session tokens are protected
                    with row-level security and server-side entitlement checks; the browser never holds
                    service-level credentials.
                </p>
                <h2 style={h2}>6. Your choices</h2>
                <p>
                    You can unfollow signals, clear your journal, disconnect your Deriv account, or ask
                    the administrator through the published contact channels to review or delete your
                    membership record, subject to legitimate audit-retention duties.
                </p>
            </div>
        </main>
);

export default Page;
