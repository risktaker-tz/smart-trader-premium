# Premium operations and rollback

## Stop execution

For a user, issue STOP through Range Trader to fence the session generation and cancel pending entry and bridge events. Monitor open-contract settlement separately. For an incident, disable the Worker environment gates `RANGE_COORDINATOR_ENABLED` and `LEGACY_MONITOR_ENABLED`, plus the application purchase control, then check deployed configuration. Keep `PRODUCTION_TRADING_ENABLED` absent until the separate real-trading release gate passes. Watch the durable queue for outstanding settlements and unknown outcomes.

## Worker

Select the previous verified deployment in Cloudflare Workers & Pages and verify the health, config, member UI, and route boundary. The first successful staging version was `90fc05d5-e42e-438a-911d-1d6250a2cb61`. Before rollback, verify that the candidate version has the required encrypted runtime bindings. Keep Namecheap and the root Vercel origin in place while staging.

## Database

Supabase migration `20261128224917` installed Range Trader schema 0006. The PostgreSQL-owner-only recovery schema `premium_recovery_20261129` contains snapshots of profiles, subscriptions and signals. Post-migration comparison reported zero differences. This is a database-local recovery point for the application migration. If transactional rows exist, preserve them and fix forward. Avoid applying an empty-schema rollback to a live ledger.

## DNS and secrets

If a later cutover affects the original site or mail, remove the Premium route if the defect is confined to routing. For zone-level incidents, restore the pre-cutover Namecheap BasicDNS delegation and verify apex, www, email and TLS after propagation. Keep secrets in encrypted Worker bindings. Rotate them through their issuing providers and verify existing account connections with a practice account before introducing real trading.
