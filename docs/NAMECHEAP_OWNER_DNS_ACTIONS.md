# NAMECHEAP OWNER DNS ACTIONS — dsmarttraders.com cutover to Cloudflare

**Registrar stays Namecheap.** No domain purchase. This sheet contains the **actual values captured this run**; the two Cloudflare-assigned nameservers can only be produced **after the zone is added in the Cloudflare account** — that is the single missing step (see "Owner action 1").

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

## Owner action 1 — add the zone (needs the Cloudflare API token, or 5 clicks in the dashboard)

**Dashboard path:** dash.cloudflare.com → Add a domain → enter `dsmarttraders.com` → Free plan → Cloudflare scans and imports records.
**API path (what I will run the moment a token with Zone:Edit is provided):** `POST /zones {"name":"dsmarttraders.com","account_id":"<id>","type":"full"}` → then export all records, correct omissions (the MX×5, both TXT lines, the www CNAME, and the two A records pointing at Vercel), and read the **assigned** nameservers from `GET /zones/<id>`.

> The two nameserver values must come from Cloudflare's response for THIS account/zone. They are account-specific (e.g. `<name>.ns.cloudflare.com`) and must never be invented. After the zone exists, this file is updated with the real pair.

## Owner action 2 — change nameservers at Namecheap (after action 1 produces the values)

1. Namecheap → Domain List → `dsmarttraders.com` → **Nameservers** section → **Custom DNS**.
2. Replace the current `dns1/dns2.registrar-servers.com` with the two Cloudflare nameservers from action 1 (exactly two entries).
3. Save. Note: Namecheap may take minutes to hours to publish; Cloudflare zone activation follows (`GET /zones/<id>` → `status: active`). Do not judge propagation from one resolver/location.

## What Cloudflare must contain BEFORE delegation (agent-executed once token exists)

- A records `@` → `216.198.79.1`, `64.29.17.1` (proxied) — Vercel origin for root.
- CNAME `www` → Vercel target (proxied), preserving the existing www behavior.
- MX ×5 + SPF TXT + Deriv verification TXT (DNS-only) — email/verification intact.
- The Premium Worker routes `dsmarttraders.com/premium` and `dsmarttraders.com/premium/*` enabled only **after** the worker passes staging smoke on workers.dev.

## Pre/post validation

- Before: archive the record table above (this file is the archive).
- After delegation: `dig NS/SOA/A/AAAA/CNAME/TXT/MX` from multiple networks; confirm (a) root and www still render the original Smart Traders site, (b) email forwarding still resolves, (c) `https://dsmarttraders.com/premium` serves the Premium worker, (d) TLS certificates valid on both origins, (e) `/premium/callback` reachable.
- Rollback: see PREMIUM_CLOUDFLARE_ROLLBACK_RUNBOOK.md (restore the two registrar-servers nameservers at Namecheap — records unchanged; propagation governed by TTLs, realistically well under an hour for NS on BasicDNS, never "1 minute").

## Pause point

Per the operating directive, delegation waits for explicit owner confirmation after this sheet is updated with the real assigned nameservers.
