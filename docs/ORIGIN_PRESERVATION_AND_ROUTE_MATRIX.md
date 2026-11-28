# ORIGIN_PRESERVATION_AND_ROUTE_MATRIX

**Principle:** the original Smart Traders production (`smart-traders-2` on Vercel, serving `dsmarttraders.com` + `www.dsmarttraders.com`) is untouched. Zero commits, pushes, or settings changes were made to it or to `risktaker-tz/SMART-TRADERS-COM` (never cloned this run). All Premium work landed only in `risktaker-tz/smart-trader-premium`.

## Verified origin facts (via Vercel API + DNS, this run)

| Fact | Value |
|---|---|
| Root project | `smart-traders-2` / `prj_JUzSTGTQpNakr4UvHY8vWslShRaH` |
| Root domains attached | `dsmarttraders.com` (verified=true), `www.dsmarttraders.com` (verified=true) |
| Root DNS | A `216.198.79.1`, `64.29.17.1`; www CNAME → vercel-dns-017.com — all pointing at Vercel |
| Premium bootstrap project | `smart-trader-premium` / `prj_GwTG1U0ZypvCryeVNjr1dph989HV` (currently serving `smart-trader-premium.vercel.app/premium`; migration source only) |
| Other projects observed (no changes made) | `smarttraderz`, `smart-traders`, `uhakika-sites` |

## Routing matrix (final topology, enforced at the Cloudflare zone)

| Path | Destination | Notes |
|---|---|---|
| `/` and all non-Premium paths, root deep links, root assets | Vercel `smart-traders-2` | unchanged behavior, TLS via Vercel through the proxied zone |
| `/premium`, `/premium/` (exact) | Cloudflare Premium Worker | separate route pattern so the bare path matches |
| `/premium/*` (subroutes: `/signals`, `/adminTZ`, `/callback`, `/contact`, …) | Cloudflare Premium Worker | SPA fallback serves deep links; API dispatch precedes fallback |
| `/premium/api/*` | Cloudflare Premium Worker → API dispatch | `run_worker_first` guarantees no SPA HTML response |
| `www` canonical behavior | preserved as-is | verified separately after delegation |

## Route tests to execute at cutover (from multiple external networks)

1. `https://dsmarttraders.com/` — original marketing site renders, login works.
2. `https://www.dsmarttraders.com/` — same; canonical redirect behavior unchanged.
3. Old root deep links (e.g. `/tutorials`) — still serve the original app.
4. `https://dsmarttraders.com/premium` — Premium worker serves the SPA.
5. `https://dsmarttraders.com/premium/adminTZ` — admin shell loads (auth still enforced).
6. `https://dsmarttraders.com/premium/api/premium/range?op=sessions` — JSON (401 unauthenticated), never index.html.
7. `https://dsmarttraders.com/premium/callback` — Deriv OAuth return path reachable.
8. TLS: valid certificates on both Vercel-origin hosts and the worker routes; no Cloudflare↔Vercel proxy loop (direct A/CNAME to Vercel, worker only on the two `/premium` patterns).

**Current observed state (pre-delegation):** tests 1–3 verified against the live domain (root serves Vercel app — confirmed via the captured A/CNAME records and HTTP fetch of the domain); tests 4–8 execute after zone activation + route enablement. The workers.dev staging URL is used for 4–8 rehearsal in the interim.
