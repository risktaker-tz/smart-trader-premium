# PRODUCTION_ROUTING_DECISION.md — canonical URL for /premium (M4)

Verified topology (2026-11-28, see CURRENT_STATE_AUDIT.md):

- `dsmarttraders.com` apex + `www` are served by **Vercel project `smart-traders-2`** (the ORIGINAL site). NS: Namecheap (`dns1/dns2.registrar-servers.com`).
- `https://dsmarttraders.com/premium` currently returns the **original app's SPA fallback** — the canonical URL does not work today.
- The owner's Cloudflare account (token verified active) contains **no zones**; a Worker route on `dsmarttraders.com` is impossible without first moving DNS to Cloudflare.

## Options assessed

| Option | What it needs | Risk | Verdict |
|---|---|---|---|
| **A. Cloudflare zone + Worker route** | Add zone + change NS at Namecheap + replicate all DNS records | Highest: any DNS mistake affects the live root site; propagation delays | Capable long-term (edge scheduling/DO alarms) but violates the no-disruption priority **today** |
| **B. Vercel path rewrite on the root project** | One `vercel.json` rewrite on `smart-traders-2`: `/premium` + `/premium/*` → premium deployment | Minimal: no DNS changes, reversible by removing the rewrite and redeploying (~1 min) | **Chosen — pending explicit owner approval** because it touches root-project routing (master-spec hard boundary) |

## Chosen: Option B, gated on owner approval

- Browser URL stays canonical (`dsmarttraders.com/premium`, `…/premium/services`, `…/premium/callback`, `…/premium/adminTZ`).
- Root homepage and every existing route keep their current behavior — the rewrite matches **only** `/premium` and `/premium/*`.
- Rollback: delete the rewrite entry from the root project and redeploy; DNS untouched throughout.
- Deriv OAuth callback `https://dsmarttraders.com/premium/callback` requires **no Deriv-side change** (it is registered exactly as this path).

## Option A remains documented (not executed)

If the owner later wants Cloudflare-managed DNS (edge scheduling, R2 binding, Worker cron), the owner performs the NS change personally per OWNER_ACTIONS_DOMAIN_CUTOVER.md; the premium app needs no code change either way.

## What was NOT done without approval

No zone was created in Cloudflare, no nameserver change was requested or performed, no rewrite was added to the root project. The premium application is fully ready to serve the canonical URL the moment Option B (or A) is approved.
