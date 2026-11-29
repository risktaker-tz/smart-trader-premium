# Smart Traders Premium owner handover

- Staging: https://smart-traders-premium.zachariafx.workers.dev/premium
- Production target: https://dsmarttraders.com/premium
- Source: `codex/premium-cloudflare-cutover` in `risktaker-tz/smart-trader-premium`.
- Supabase Range migration 0006 is applied and verified. The database-local recovery snapshot is restricted to the database owner.
- The staging landing page, corrected logo link, Worker health and database-backed guest configuration passed. No active Deriv practice connection exists.
- Launch status: blocked. Cloudflare access was restored through the signed-in built-in browser. The pending zone, strict origin TLS, and Premium route are configured. Assigned nameservers: `algin.ns.cloudflare.com` and `jo.ns.cloudflare.com`. Authenticated member/admin testing and a connected Deriv demo account are required for the acceptance gates. Nameserver changes, public route and TLS checks, and real trading remain pending. Namecheap showed no configured email redirects.
- Cloudflare staging used the existing Worker account without a paid upgrade. Final production quotas and any recurring costs require confirmation from the account dashboard.
