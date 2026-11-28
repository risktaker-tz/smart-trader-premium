# NAV AND ADMIN PRUNE MATRIX — Smart Traders Premium

Legend: **KEEP** (unchanged) · **ADAPT** (retained with Premium changes) · **REMOVE** (excluded from Premium) · **INVESTIGATE→KEEP/REMOVE** (resolved by dependency check).

## A. User navigation (`/home` hash tabs)

| Source item | Decision | Rationale / action |
|---|---|---|
| Home | KEEP | Landing + approved shortcuts |
| Dashboard | KEEP | Source-style bot management view (blueprint "Home / Dashboard") |
| Bot Builder | KEEP | Owner-approved |
| Smart Trader Pro | REMOVE | Explicitly excluded |
| Charts | KEEP | Owner-approved; source label verified (`id-charts`) |
| Analysis Tool | REMOVE | Explicitly excluded |
| Trading Lab | ADAPT | Keep page/keep-alive; prune tool registry to six approved tools |
| Trading View | KEEP | Owner-approved |
| Copy Trading | REMOVE | Explicitly excluded |
| Free Bots | REMOVE | Explicitly excluded |
| Auto Pattern Detector | REMOVE | Explicitly excluded |
| Analysis | REMOVE | Unlisted general-purpose tool |
| Competition | REMOVE | Unlisted; removes promotional home card + admin tab |
| Payments (Deripay) | REMOVE | Unlisted in Premium scope |
| **Trading Journal** | ADD | New tab (owner-approved), persistent per-user trade journal |
| **Active Trades** | ADD | New tab (owner-approved), broker-confirmed open positions + early sell |

Tab-list filter + hash-nav guard implemented in `src/pages/main/main.tsx` / `navigation-tabs.ts`; excluded components become unreachable (no route, no card, no keep-alive mount).

## B. Drawer / header / footer

| Source item | Decision |
|---|---|
| Home, Tutorials, Community (flag), Color modes & themes (flag), Bubble Lab toggle, Reports submenu, Log out | KEEP (all owner-approved/shared) |
| Header Reports menu item, account switcher, login | KEEP |
| Footer FullScreen/ChangeTheme/ServerTime/NetworkStatus/Endpoint | KEEP |
| Dead `more-dropdown.tsx` | REMOVE (dead code referencing excluded tools) |

## C. Home cards

| Source card | Decision |
|---|---|
| Dashboard, Bot Builder, Trading Lab | KEEP |
| Guides | KEEP (owner-approved "Guides / Tutorials") |
| Auto Pattern Detector, Smart Pro, Free Bots, Analysis Tool, Competition, Deposit & Withdraw | REMOVE |
| **Trading Journal, Active Trades** | ADD |
| Subscription status | ADD (Premium membership state on Home) |

## D. Trading Lab registry (26 → 6)

KEEP: `over_under`, `even_odd`, `rise_fall`, `rise_fall_boom_crash`, `high_low_tick`, `digit_trading_automation_v2` (+ their engine/card dependencies and shared cards listed in SOURCE_AUDIT.md §5).
REMOVE from registry + selection state: the other 20 values; render blocks guarded by reachable-state filter (fail-closed: unknown/excluded value falls back to `over_under`); persisted card-reorder/localStorage state sanitized on load.
INVESTIGATE→KEEP: `digit-trading-engine.ts`, `deriv-contract-catalog.ts`, histogram/monitor shared cards (used by approved tools).

## E. Admin (`/admin_tz`) inventory

| Source admin feature | Decision |
|---|---|
| Admin login/session/credential change (RPC + `/api/admin`) | KEEP (auth foundation for Premium admin) |
| Bots Management (catalog bots, categories, admin posts) | KEEP (shared admin utility for Bot Builder/Free-bot catalog used by retained features) |
| Trading Lab histogram config | KEEP (approved tool dependency) |
| Statistics (user/app) | KEEP (shared) |
| Settings: platform settings CRUD, community links, admin credentials | KEEP |
| Settings: entries exclusively for excluded modules (free-bots/apd/competition/mobile-services flags, `ai_bot_enabled`, `readonly_mode` consumers of removed pages) | REMOVE from visible settings groups where exclusively owned; shared keys untouched |
| Competitions management tab + all competition RPCs UI | REMOVE (excluded feature) |
| Strategies (recommended strategies) | KEEP (feeds Bot Builder quick strategies) |
| Mobile Payments dashboard tab | REMOVE (excluded feature) |
| **Premium additions** | ADD: Overview/Command Center, Clients, Payment Reviews, Access Codes, Subscriptions & Plans, Approvals, Trading Permissions, Bot Sessions, Open Contracts, Trading Ledger diagnostics, Infrastructure & Reliability, Audit & Security, Premium Settings |

## F. Serverless API

| Route | Decision |
|---|---|
| `/api/admin`, `/api/deriv-token`, `/api/trading-lab-config`, `/api/user-activity` | KEEP |
| `/api/copy-trading`, `/api/deripay`, `/api/competition-*` | REMOVE (excluded features and their exclusive dependencies) |
| `/api/premium/*` family | ADD (membership, codes, approvals, trading sessions, positions/sell, journal, monitor sweep) |
