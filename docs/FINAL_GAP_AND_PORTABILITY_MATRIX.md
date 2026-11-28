# Premium Cloudflare cutover assessment

Baseline: Premium main at `cff6562b9e55bd678c23dfbe0e6689cb9c8029c5`, assessed 2026-11-29 (Africa/Dar_es_Salaam).

| Route or workflow | Source baseline | Current verification and remaining work |
| --- | --- | --- |
| `/premium`, `/premium/*` | Worker assets binding and SPA fallback | Local request tests cover the exact boundary, query strings, and deep links. Verify actual Worker assets after deployment. |
| Root and prefix lookalikes | Production Vercel project `smart-traders-2` | Worker forwards out-of-boundary requests on apex/www with the request intact. Verify edge routing and existing www redirect before delegation. |
| `me`, `connections`, `config`, `claim`, `redeem` | Vercel handlers | Shared Vercel handler runs in the Worker request adapter. Local OPTIONS and routing checks passed. Provider-backed acceptance pending. |
| `admin`, `signals`, `contacts`, `journal`, `sessions` | Vercel handlers | Shared handler runs through the Worker request adapter. Provider-backed acceptance pending. |
| `positions` | Vercel broker handler | Shared handler wired. Real provider acceptance pending. |
| `monitor`, Worker cron, Durable Object alarm | Vercel monitor and a Worker sweep | Range coordinator now reads the persisted Supabase event queue; local alarm tests cover arming, idle, and restart. The legacy Trading Lab monitor uses the shared handler and a Cloudflare cron with an explicit deployment gate. Deployed scheduler and practice acceptance remain open. |
| `range` sessions, pump, STOP | Vercel Range Trader; partial Worker handler | Local request checks cover entitlement and ownership. STOP invokes the fenced database RPC. Shared Range commands are wired, with asynchronous scheduling handoff. Cloudflare staging and provider-backed checks are pending. |
| `/premium/api/range-coordinator/:sessionId` | Worker internal wakeup | Requires POST, coordinator secret, and a valid session UUID. Cloudflare authorization and alarm recovery still need deployed proof. |
| Premium database migration 0006 | Production database lacked all Range Trader tables | PostgreSQL rehearsal under rollback verified creation, STOP ownership, duplicate STOP, and command audit. Verified the original counts of profiles (3), subscriptions (7), and signals (9) afterward. Applied as Supabase migration `20261128224917`. Verified 10 Range tables with RLS and zero row differences for profiles, subscriptions, and signals against the protected recovery copy. |
| OAuth, Guides, Trading Lab, membership, Live Signals, admin, journal and Deriv practice | Existing Premium app | Full Cloudflare staging and final-domain acceptance pending. |
| `/premium/api/admin`, `/premium/api/deriv-token`, `/premium/api/trading-lab-config`, `/premium/api/user-activity` | Separate Vercel handlers | Worker adapter preserves each handler. Guest smoke and authenticated OAuth acceptance required. |
| DNS, mail and TLS | Namecheap BasicDNS baseline | Preserve root/Vercel, www behavior and mail forwarding before DNS delegation. No production cutover performed during this checkpoint. |

The pre-existing `session_commands` table has a foreign key to legacy `bot_sessions`. Range STOP now uses the dedicated `range_command_audit` table, and Range Trader records use UUIDs compatible with the database schema. The production route is still commented out in Wrangler configuration.
