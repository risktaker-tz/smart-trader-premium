const section = { maxWidth: 760, margin: '0 auto', lineHeight: 1.7 } as const;
const h2 = { fontSize: '1.05rem', margin: '28px 0 8px' } as const;

const Page = () => (
        <main className='mkt-page' data-reveal>
            <p className='mkt-eyebrow'>Terms</p>
            <h1 className='mkt-title'>Terms of use — Smart Traders Premium</h1>
            <div style={section}>
                <h2 style={h2}>1. What this service is</h2>
                <p>
                    Smart Traders Premium is a software membership that provides automated and supervised
                    trading tools for your own Deriv account, a trading journal, and an optional advisory
                    feed called Live Signals. The service is operated by the site administrator.
                </p>
                <h2 style={h2}>2. Not financial advice</h2>
                <p>
                    Nothing in the workspace — including Live Signals, money-management figures and
                    publisher reference outcomes — is financial advice or a recommendation to buy any
                    specific instrument. Signals are time-bounded ideas with explicit windows and caps;
                    they can lose money. All execution happens on your own Deriv account under your own
                    control.
                </p>
                <h2 style={h2}>3. Membership and access</h2>
                <p>
                    Access requires email registration, verification, an independently verified payment,
                    redemption of a one-time code and explicit administrator approval for the agreed
                    period. Active Premium membership includes trading access. Demo and Live trading require
                    authorization from your own Deriv account. We may suspend access that breaches
                    these terms or the platform&apos;s security controls.
                </p>
                <h2 style={h2}>4. Your responsibilities</h2>
                <p>
                    You are responsible for the accuracy of your payment claims, for the security of your
                    credentials, for the orders placed on your Deriv account, and for checking that
                    automated or signal-based activity matches your configured limits before you enable
                    it. Never trade with funds you cannot afford to lose.
                </p>
                <h2 style={h2}>5. No outcome guarantees</h2>
                <p>
                    We do not guarantee profits, recovery, uptime or broker availability. Historical or
                    reference performance — clearly labeled in the product — never predicts future
                    results. Where a signal&apos;s outcome evidence is marked as editorial reference, it is
                    not a settled broker trade.
                </p>
                <h2 style={h2}>6. Termination and changes</h2>
                <p>
                    These terms may be updated; material changes will be reflected in the workspace. The
                    administrator may pause or revoke access for security, payment or misuse reasons.
                    Contact the administrator through the published channels for questions or
                    termination of your membership.
                </p>
            </div>
        </main>
);

export default Page;
