# OWNER_ACTIONS_DOMAIN_CUTOVER.md — decisions only the owner can make

## Decision 1 (required for the canonical URL): approve the Vercel rewrite (Option B)

The only change needed to make `https://dsmarttraders.com/premium` real:

```json
// vercel.json on the ROOT project "smart-traders-2" — one rewrite, nothing else touched:
{
  "rewrites": [
    { "source": "/premium", "destination": "https://smart-trader-premium.vercel.app/premium" },
    { "source": "/premium/:path*", "destination": "https://smart-trader-premium.vercel.app/premium/:path*" }
  ]
}
```

- Approved → reply "approved" and it will be applied and verified within minutes (rollback = remove + redeploy).
- The root homepage, all existing pages and SEO links are untouched; only paths under `/premium` forward.

## Decision 2 (optional, later): move DNS to Cloudflare (Option A)

Only if the owner wants edge scheduling/Worker cron on the domain. Steps performed personally by the owner, in order:

1. Cloudflare dashboard → Add a site → `dsmarttraders.com` (Free plan is sufficient).
2. Import the CURRENT records first (apex A `216.198.79.1` / `64.29.17.1`; `www` CNAME → `b3ae3630f1f9aad2.vercel-dns-017.com`; keep any MX/TXT for mail).
3. Cloudflare shows two nameservers — set them at Namecheap (Domain List → Manage → Nameservers → Custom DNS). Propagation: minutes to ~24 h.
4. **Keep the Cloudflare proxy OFF (DNS-only/grey cloud) for apex and www** so Vercel certificates keep working; a Worker route can then be attached to `/premium/*` only after the site is verified stable on CF DNS.
5. Rollback at any time: switch Namecheap back to Namecheap Basic DNS.

Nothing in this repository requires Decision 2.

## Decision 3 (optional): Deriv OAuth re-check

Registered callback (per owner): `https://dsmarttraders.com/premium/callback`. If the app also keeps `https://smart-trader-premium.vercel.app/premium/callback` as an additional allowed URL, both entry points work during and after cutover. Verify in the Deriv app manager before go-live.

## Already done by the agent (no owner action needed)

Token verification (active), Supabase migration 0005, Live Signals platform + tests, premium UX, admin/member signal surfaces, deployment, documentation.
