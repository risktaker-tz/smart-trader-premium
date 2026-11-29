# Smart Traders Premium owner handover

- Staging: https://smart-traders-premium.zachariafx.workers.dev/premium
- Production target: https://dsmarttraders.com/premium
- Source: `codex/premium-cloudflare-cutover` in `risktaker-tz/smart-trader-premium`.
- Supabase Range migration 0006 is applied and verified. The database-local recovery snapshot is restricted to the database owner.
- The staging landing page, corrected logo link, Worker health and database-backed guest configuration passed. No active Deriv practice connection exists.
- Launch status: blocked. The current cloud browser needs Cloudflare sign-in for DNS preparation. Authenticated member/admin testing and a connected Deriv demo account are required for the acceptance gates. Nameserver changes, production route activation, mail verification and real trading remain pending.
- Cloudflare staging used the existing Worker account without a paid upgrade. Final production quotas and any recurring costs require confirmation from the account dashboard.
