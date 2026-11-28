# CURRENT_STATE_AUDIT.md — M0 verified baseline (2026-11-28)

All facts below were verified against live providers this session. No assumptions.

## Repositories & deployments
| Item | Verified value |
|---|---|
| Premium repo | `risktaker-tz/smart-trader-premium`, HEAD `11e2a47` (author Zacharia <zachariafx@gmail.com>), branch `main` + `feat/landing-followup` |
| Original repo | `risktaker-tz/SMART-TRADERS-COM` — read-only clone only, zero writes ever |
| Premium Vercel project | `smart-trader-premium` (prj_GwTG1U0ZypvCryeVNjr1dph989HV), production READY, sole domain `smart-trader-premium.vercel.app` |
| Root Vercel project | `smart-traders-2` (prj_JUzSTGTQpNakr4UvHY8vWslShRaH) owns **both** `dsmarttraders.com` and `www.dsmarttraders.com` |
| Premium API | `/premium/api/premium/config` → 200, `/premium/api/premium/contacts` → 200 (SEC-01 fix verified live) |

## Domain topology (live, 2026-11-28)
- `dsmarttraders.com` apex: A → 216.198.79.1 / 64.29.17.1 (Vercel anycast), NS → `dns1/dns2.registrar-servers.com` (Namecheap default DNS; domain NOT on Cloudflare).
- `www` CNAME → `b3ae3630f1f9aad2.vercel-dns-017.com` (Vercel).
- `https://dsmarttraders.com` → 200 (original homepage), `www` → 200.
- **`https://dsmarttraders.com/premium` → 200 but serves the ORIGINAL app's SPA index, not Premium.** The canonical URL does not work today.

## Cloudflare (owner-supplied token, verified this session)
- Token **VALID / active** via `GET /accounts/456c6735911c2c35ce6ebd5fcc387dd3/tokens/verify`; account reads back as "Zachariafx@gmail.com's Account" (id matches).
- **Zones in account: NONE.** A Worker route on `dsmarttraders.com` is impossible until the zone exists (which on this account requires an owner-approved nameserver change at Namecheap). DNS-level path routing is not a thing — `/premium` path rules belong to the proxy/application layer.
- R2 S3 endpoint `https://456c6735….r2.cloudflarestorage.com` — TLS egress from this sandbox is blocked (000); S3 credentials unverified until a worker/runtime test runs outside the sandbox.

## Supabase Premium (ref `udbvdzrjufeiftyzngea`)
- 28 public tables incl. `profiles, subscriptions, payment_claims, access_codes, code_redemptions, trading_permissions, deriv_connections, bot_sessions, session_commands, trade_intents, trade_settlements, reconciliation_tasks, scheduler_checkpoints, journal_entries, ledger_events, admin_sessions, admin_audit_events, security_events, system_incidents, app_settings, premium_public_contact_methods`.
- **No signal tables yet** → Live Signals needs additive migration 0005 only.

## Working functionality to preserve (verified previously and re-checked)
Membership (email verify + claim + code + approval), admin Control Center (Command Center, Clients, Payments & Codes, Trading Desk, Contact Channels, Audit, Settings), Contact Channels CRUD + public DTO, two-layer access with separate trading permission, six approved Trading Lab tools, Journal/Active Trades, offline ≥15-min engine with reconciliation tables, marketing pages Home/Services/How-It-Works/Contact/Apply.

## Known inherited issue
39 digit-trading-lab engine spec failures predate the last commit (proven: identical failure count at prior SHA). Reconciliation of the retained-tool subset is scheduled in M5 (§11 requirement).

## Routing decision (details in PRODUCTION_ROUTING_DECISION.md)
- **Option A — Cloudflare zone + Worker route**: requires owner-approved NS change at Namecheap + full DNS replication. Most capable long-term (edge scheduling/DO alarms), highest disruption risk.
- **Option B — owner-approved Vercel rewrite on the root project** (`/premium`, `/premium/*` → premium deployment): no DNS changes, browser URL stays canonical, rollback = remove rewrite + redeploy. **Chosen as the minimal, safest verified path.** Requires explicit owner approval because it touches root-project routing.
