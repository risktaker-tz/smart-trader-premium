# LIVE_SIGNALS_API.md

Base: `https://smart-trader-premium.vercel.app/premium/api/premium`

## Member endpoints — `/signals` (Supabase JWT required; active membership enforced)

| Call | Body/Query | Returns | Errors |
|---|---|---|---|
| `GET /signals?tab=live\|upcoming\|paused\|history\|mine` | — | `{ signals: TSignal[], server_time }` — server-time filtered safe DTOs | 401 anonymous · 403 not-an-active-member · 429 rate-limited (240/min) |
| `GET /signals?id=<uuid>` | — | `{ signal, revisions[], attempts[] }` — revision timeline (metadata only), attempts = reference rows + own rows | 404 unknown/draft/soft-deleted |
| `POST /signals` | `{ signal_id, action: 'follow' \| 'unfollow' }` | `{ following: bool }` | 400 missing fields · 404 · 429 (30/min) |

`TSignal.status` is the **effective** server-clock status — a stale cached row can never look actionable.

## Admin actions — `POST /admin` (admin session token; every command audited)

| Action | Args | Notes |
|---|---|---|
| `signal_list` | — | All signals + `counts` KPI map + effective statuses |
| `signal_create` | full payload + `reason` | Validates (broker envelopes); initial status draft/scheduled; writes revision 1 |
| `signal_update` | `id`, `expected_version`, patch, `reason` | New revision; 409 on version conflict or revoked/archived |
| `signal_publish` | `id`, optional `publish_at` | Future → scheduled, now → live |
| `signal_pause` / `signal_resume` / `signal_revoke` / `signal_delete` | `id`, `reason` | State-machine guards; delete is soft |
| `signal_reconcile` | — | Server-clock expiry sweep, audits as actor `system` |
| `signal_record_reference_outcome` | `id`, `status` won/lost/void, optional entry/settled/stake/pnl/notes | Editorial evidence, auto-numbered |
| `signal_performance` | `id` | Labeled summary (see PERFORMANCE_SPEC) |
| `signal_preview` | payload | Validation only — persists nothing |

## Validation rules (member of the payload contract)

Symbol `^[A-Z0-9_]{3,32}$`; direction must be legal for the contract category; duration must fit the broker envelope (rise_fall/higher_lower ≥15 s … ≤365 d; tick contracts 1–10 ticks; multiplier/accumulator minute bounds); schedule ISO-8601 with `entry_window_end > entry_window_start`, `signal_expires_at > entry_window_start`, preferred entry inside the window; stakes 0–100 000 with suggested ≤ max; recovery 0–20; progression none|martingale.

## Rate limits & security

Anonymous access 401; non-member 403; per-IP token buckets on reads (240/min) and follows (30/min); admin commands ride the existing admin rate limit and audit trail; CORS mirrors the other premium endpoints.
