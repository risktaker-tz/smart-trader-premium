# PREMIUM_CLOUDFLARE_ROLLBACK_RUNBOOK

**Trigger conditions for rollback:** root/www site broken or degraded after delegation; TLS failures on the original app; Premium path routing bypassed; email forwarding broken; unexplained auth/cookie failures.

## R1 — DNS rollback (authoritative NS)

1. Namecheap → Domain List → dsmarttraders.com → Nameservers → **restore `dns1.registrar-servers.com` + `dns2.registrar-servers.com`** (the captured before-state; the Cloudflare zone keeps the corrected records so a later retry starts clean).
2. Propagation reality: NS changes are cached per resolver — expect minutes to hours (BasicDNS TTL 60–43200 s); never claim "1 minute". Verify with `dig NS dsmarttraders.com @1.1.1.1` from multiple networks.
3. During the window the OLD records remain authoritative from Namecheap's DNS (they were never deleted there), so the root site, www, email forwarding and Deriv verification revert with the NS.
4. If a specific route misbehaves while NS are already at Cloudflare: toggle the two Worker routes OFF in the Cloudflare zone (`/premium` + `/premium/*`) — traffic for `/premium` falls back to the Vercel origin via the proxied A records (the Premium Vercel project stays warm as rollback until sign-off).

## R2 — Worker rollback (no DNS change)

1. `wrangler deployments rollback` (or redeploy the previous known-good version).
2. If the worker itself must go dark: disable the two routes; set the Premium Vercel project as the active `/premium` origin until fixed.

## R3 — Data safety

- Range Trader schedule state lives in the DO (ephemeral-safe: durable on storage) and the ledger in Supabase. Rollbacks of worker code do NOT touch Supabase; sessions re-reconcile from `range_sessions`/`range_events` on next wake (the engine is checkpoint-recoverable from the authoritative DB by design).
- The original Smart Traders Vercel project and its domains are NEVER modified — no rollback path touches them.

## Verification after any rollback

Root + www render the original site; email forwarding MX/SPF intact; Premium (whatever origin is active) serves `/premium`, `/premium/adminTZ`, `/premium/api/premium/range` with correct auth behavior; no TLS warnings; journal/ledger intact.

## Contact-point discipline

All rollback actions are executed only by the agent where API-scoped (worker deploys/routes) and by the owner where registrar-scoped (Namecheap NS). The Namecheap sheet (NAMECHEAP_OWNER_DNS_ACTIONS.md) doubles as the restore instructions for the owner.
