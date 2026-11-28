# LIVE_SIGNALS_DATA_MODEL.md

Migration: `supabase/migrations/premium/0005_live_signals.sql` (additive, executed live 2026-11-28, HTTP 201).

## Tables

| Table | Purpose | Key constraints |
|---|---|---|
| `signals` | One advisory signal (title, market, contract, schedule, risk guidance, lifecycle) | `status` enum (draft/scheduled/live/paused/revoked/expired_pending_settlement/archived), `contract_category` enum (6 broker shapes), `direction` enum, duration envelopes validated app-side, `entry_window_end > entry_window_start`, `signal_expires_at > entry_window_start`, soft delete via `deleted_at`, optimistic locking via `version` |
| `signal_revisions` | Immutable audit of every content change | `payload` JSONB snapshot + `change_reason`; `UNIQUE (signal_id, revision)`; rows are never updated or deleted by the API |
| `signal_entry_windows` | Explicit entry/recovery slots | `UNIQUE (signal_id, slot_index)`, window ordering enforced |
| `signal_follows` | Member watchlist ("Follow") | `UNIQUE (signal_id, user_id)`; follow never places an order |
| `signal_attempts` | Outcome evidence rows | `kind` = `reference` (publisher, editorial) or `member` (verified, per-user); `UNIQUE (signal_id, kind, user_id, contract_id)`; `outcome_source` enum (`broker_settlement`/`editorial_reference`/`model_simulation`); member rows must carry `user_id` |
| `signal_performance_snapshots` | Frozen performance computations | `UNIQUE (signal_id, basis, computed_at)` |

## Access model

RLS is **deny-all** on every signals table. The serverless API (service role, which bypasses RLS) is the single access path and enforces:

- **Member reads/follows**: valid Supabase JWT **and** active membership (profile `approved` + unexpired subscription) — the identical gate as `/me`.
- **Admin commands**: admin session token, audited via `admin_audit_events`.
- **Server-time semantics**: `effectiveStatus()` (server clock) overrides stored status — an expired signal is never reported live/actionable regardless of scheduler health.

## Safe DTOs

`toMemberDto()` exposes only: identity, market, contract shape, schedule, risk guidance (advice note embedded), effective status, revision, follow state. It never exposes `created_by`, revision payloads, internal notes, or other members' attempt rows. Member detail responses filter attempts to `kind='reference'` **plus** the requesting user's own rows, and strip `user_id`.
