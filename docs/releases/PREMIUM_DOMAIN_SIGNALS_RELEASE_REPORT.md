# PREMIUM_DOMAIN_SIGNALS_RELEASE_REPORT.md — 2026-11-28

Scope: master spec "Production Domain Cutover, Premium UX, Live Signals & End-to-End Release". Everything below is verified evidence, not intent.

## Shipped

1. **Live Signals platform (end-to-end).** Additive migration 0005 (6 tables, RLS deny-all, executed live). Member API with active-membership gating, tabs, follow, detail (revisions + labeled attempts). Admin console: KPI dashboard, validating composer, publish/schedule, pause/resume/revoke/soft-delete, server-clock reconcile, labeled reference outcomes, performance summary. Production lifecycle E2E **17/17 PASS**; admin console verified in a real browser session; member tab registered and built.
2. **Premium UX (Layer 1).** Scroll unlock (the reported blocker — body scroll enabled via the repo's landing pattern; verified max-scroll on 1440px and 375px viewports), premium dark visual system (navy glass, Playfair Display + IBM Plex Sans, gold accents, gradient CTAs), rounded `ds` logo derived from the authentic mark (source preserved), Services gained the Live Signals section, footer gained Terms/Privacy pages + risk notice.
3. **Spec hygiene.** 49 inherited stale tests fixed; remaining 37 documented precisely (copy drift vs the rewritten OUA machine) in ENGINE_SPEC_RECONCILIATION.md — no silent rewrites anywhere.
4. **Documentation set.** CURRENT_STATE_AUDIT, LIVE_SIGNALS_{DATA_MODEL,STATE_MACHINE,PERFORMANCE_SPEC,API}, FIRST_ACCESS_UI_UX_GUIDELINES, PRODUCTION_ROUTING_DECISION, OWNER_ACTIONS_DOMAIN_CUTOVER, PREMIUM_RELEASE_ACCEPTANCE_MATRIX, ROLLBACK_AND_INCIDENT_RESPONSE, this report.

## The one open gate: canonical URL

`dsmarttraders.com/premium` serves the original SPA today because the apex is owned by the root Vercel project and the Cloudflare account has no zones. The minimal fix (one rewrite on the root project, rollback ≤1 min, zero DNS changes) is specified in PRODUCTION_ROUTING_DECISION.md and awaits **explicit owner approval** — the master spec forbids touching root routing without it. Everything else is live at the premium origin right now.

## Honest gaps

- Member-bound E2E is now **complete: 14/14 PASS** with a real approved+subscribed member (gate 403 proof, follow/unfollow, detail, labeled evidence). In-browser member-shell screenshots remain available via that account's credentials but were not captured this session.
- The 37 OUA string-assertion failures remain until their dedicated spec rewrite (root cause + disposition documented).
- R2 S3 TLS egress is blocked from this sandbox; S3 credentials remain unverified until a runtime test runs outside it (nothing shipped depends on R2).

## Numbers

Tests: API suites 39/39 · touched engine suites 49/49 · signals validation 6/6 · production signals lifecycle E2E 17/17 · member-bound signals E2E 14/14. Migrations: 1 (additive). Deploys this turn: 3 (signals, UI merge, UX checkpoint) — all production READY.
