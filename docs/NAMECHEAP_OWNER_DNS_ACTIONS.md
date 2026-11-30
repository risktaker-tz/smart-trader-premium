# NAMECHEAP OWNER DNS ACTIONS — dsmarttraders.com cutover to Cloudflare

**Registrar stays Namecheap.** No domain purchase. This sheet contains the **actual values captured this run**; the two Cloudflare-assigned nameservers can only be produced **after the zone is added in the Cloudflare account** — that is the single missing step (see "Owner action 1").

## Status update — 2026-11-30 (run 5)

- **The zone ALREADY EXISTS in the Cloudflare account** — no zone creation needed. Verified via `GET /zones?name=dsmarttraders.com`: zone id `103e8d48ec83c1ee1e01c8e080bc0e7a`, status `pending`, plan Free, not paused.
- **Exact assigned nameservers (from the API for THIS zone — never inferred):**
  - `algin.ns.cloudflare.com`
  - `jo.ns.cloudflare.com`
- **Remaining Cloudflare-side gaps are dashboard actions**, because the account-owned Workers Builds token (`cfat_…`) used for automation is deliberately scoped: it reads workers/zones and deploys via Workers Builds, but is rejected on zone-scoped and secret writes — verified this run: worker secrets `10405 Method not allowed for this authentication scheme`; DNS records `10000 Authentication error`; worker routes `No access to the specified resource`; SSL settings `9109 Unauthorized`.
- **Worker secret gap (must be closed before any Demo run through the Worker):** the deployed `smart-traders-premium` Worker carries `SUPABASE_SERVICE_ROLE_KEY` but is **missing `PREMIUM_ENCRYPTION_KEY`** (Deriv token encryption throws `crypto.ts:14` without it) and `COORDINATOR_SECRET` (external wake gate, `index.ts:76` — scheduler alarm path is internal and unaffected). Set both in the dashboard: Workers & Pages → smart-traders-premium → Settings → Variables and Secrets. `PREMIUM_ENCRYPTION_KEY` **must equal the value used by the Vercel deployment** (existing encrypted rows in Supabase must stay decryptable across runtimes); `COORDINATOR_SECRET` should be a fresh random 64-hex value.
- **Worker routes for the production zone** (add in dashboard after delegation is approved, or via a user-scoped token): exactly `dsmarttraders.com/premium` and `dsmarttraders.com/premium/*` → worker `smart-traders-premium`. The wildcard `premium*` must NOT be used (lookalike paths such as `/premium-example` must keep hitting the Vercel origin; commit `877a50c8` documents this in `worker/wrangler.toml`).
- **R2 S3 keys:** object-storage credentials, verified as a separate scheme from the API token. The Premium Worker has no R2 binding (`worker/wrangler.toml`), so they are out of the cutover critical path; validation from this sandbox was blocked by network TLS policy (handshake failure to `*.r2.cloudflarestorage.com` while `api.cloudflare.com` succeeds).
- **Rollout state recorded this run:** active deployment `d9c2cae7`, version `2335b422-fc79-46b5-9634-292a210785a1` at 100% (revision `639e5265`); rollback versions `4a0d026f…` (`877a50c8`) and `5f4b8907…` (`1cfdcb2d`).

## Captured current DNS state (before any change)

| Record | Value (captured via DNS queries, 2026-11-28) | Purpose — MUST be preserved |
|---|---|---|
| NS | `dns1.registrar-servers.com`, `dns2.registrar-servers.com` | Namecheap default nameservers (BasicDNS) |
| A `@` | `216.198.79.1`, `64.29.17.1` | Vercel anycast — root site (smart-traders-2) |
| CNAME `www` | `b3ae3630f1f9aad2.vercel-dns-017.com.` → A `64.29.17.1`, `216.198.79.1` | www → Vercel |
| MX ×5 | `eforward1–5.registrar-servers.com` (10/10/10/15/20) | **Namecheap email forwarding — will break if lost** |
| TXT | `v=spf1 include:spf.efwd.registrar-servers.com ~all` | SPF for the forwarding service |
| TXT | `deriv-site-verification=5df387df…685b42` | Deriv site verification — keep |
| DNSSEC | **Not enabled** (no DS record) | No DS migration needed; keep disabled unless owner wants Cloudflare DNSSEC later |

## Owner action 1 — ~~add the zone~~ **DONE — zone exists (pending); close the two secret gaps instead**

~~Dashboard path: dash.cloudflare.com → Add a domain…~~ **Superseded:** the zone was already added in this account (`103e8d48ec83c1ee1e01c8e080bc0e7a`, pending). The nameserver pair above is final. What remains before delegation:

1. Dashboard: Workers & Pages → smart-traders-premium → Settings → Variables and Secrets → add `PREMIUM_ENCRYPTION_KEY` (same value as the Vercel deployment) and `COORDINATOR_SECRET` (fresh random). Both are currently absent (verified via `GET /workers/scripts/smart-traders-premium/settings`).
2. Dashboard: dsmarttraders.com zone → DNS → confirm the record set matches the table below (the automation token cannot read/write DNS records, so this is a manual review): A `@` ×2 (proxied), CNAME `www` (proxied), MX ×5, SPF TXT, deriv TXT (DNS-only).
3. After the Demo acceptance evidence passes (master brief §5): Workers routes `dsmarttraders.com/premium` + `dsmarttraders.com/premium/*`.

## Owner action 2 — change nameservers at Namecheap (after action 1 produces the values)

1. Namecheap → Domain List → `dsmarttraders.com` → **Nameservers** section → **Custom DNS**.
2. Replace the current `dns1/dns2.registrar-servers.com` with the two Cloudflare nameservers from action 1 (exactly two entries).
3. Save. Note: Namecheap may take minutes to hours to publish; Cloudflare zone activation follows (`GET /zones/<id>` → `status: active`). Do not judge propagation from one resolver/location.

## What Cloudflare must contain BEFORE delegation (dashboard review — automation token cannot write DNS)

- A records `@` → `216.198.79.1`, `64.29.17.1` (proxied) — Vercel origin for root.
- CNAME `www` → Vercel target (proxied), preserving the existing www behavior.
- MX ×5 + SPF TXT + Deriv verification TXT (DNS-only) — email/verification intact.
- The Premium Worker routes `dsmarttraders.com/premium` and `dsmarttraders.com/premium/*` enabled only **after** the Demo acceptance evidence (§5) and owner confirmation.

## Pre/post validation

- Before: archive the record table above (this file is the archive).
- After delegation: `dig NS/SOA/A/AAAA/CNAME/TXT/MX` from multiple networks; confirm (a) root and www still render the original Smart Traders site, (b) email forwarding still resolves, (c) `https://dsmarttraders.com/premium` serves the Premium worker, (d) TLS certificates valid on both origins, (e) `/premium/callback` reachable.
- Rollback: see PREMIUM_CLOUDFLARE_ROLLBACK_RUNBOOK.md (restore the two registrar-servers nameservers at Namecheap — records unchanged; propagation governed by TTLs, realistically well under an hour for NS on BasicDNS, never "1 minute").

## Pause point

Per the operating directive, delegation waits for explicit owner confirmation after this sheet is updated with the real assigned nameservers.
