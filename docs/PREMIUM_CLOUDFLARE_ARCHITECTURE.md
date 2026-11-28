# Premium Cloudflare architecture

## Staging deployment

The Cloudflare Worker `smart-traders-premium` is linked to the Premium GitHub repository only. The staging deployment uses the `codex/premium-cloudflare-cutover` branch, repository root, and `npm ci && npm run build`. Set `SKIP_DEPENDENCY_INSTALL=1` as a **build variable** so Workers Builds uses the npm lockfile rather than trying the inherited Bun lockfile. The deploy command is `npx wrangler deploy --config worker/wrangler.toml`.

The Wrangler configuration keeps the public-domain route commented out and Range execution disabled during staging. Guest and authenticated API smoke checks must pass before production routing. Ordinary web traffic falls through to the existing origin outside the exact `/premium` path boundary.

## Runtime

```mermaid
flowchart TD
    Client["Premium browser"] --> Worker["Premium Worker"]
    Worker --> Assets["Static assets"]
    Worker --> API["Shared Premium API handlers"]
    API --> DB["Premium Supabase"]
    API --> DO["Per-session Durable Object"]
    DO --> DB
    DO --> Broker["Deriv Options API"]
```

The Worker uses the existing service-role API helpers and application entitlement checks. Runtime credentials are scoped Cloudflare secrets. The browser receives public settings and its own authenticated responses. The source repository contains no service-role, broker, or coordinator secrets.

Supabase is the source of truth for Range sessions, events, trade intents, contracts, settlements, and command audit. The Durable Object retains the session ID and alarm state so wakeups survive instance restarts. One alarm per session tracks the earliest pending database event. The five-minute sweep recovers missed handoffs. The legacy Trading Lab monitor, real Deriv practice checks, and production cutover remain open.
