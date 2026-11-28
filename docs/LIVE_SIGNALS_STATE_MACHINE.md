# LIVE_SIGNALS_STATE_MACHINE.md

## Statuses and allowed transitions (enforced server-side)

```
draft ──publish(now)──────────────► live ──pause──► paused ──resume──► live
  │      ──publish(future)──► scheduled ──(publish_at reached)──► live      │
  │                                 │                                       │
  └── any non-terminal status ──► revoked (final, immutable)                │
                                    any status with signal_expires_at <= now
                                    ──► expired_pending_settlement (server-clock sweep or read)
expired_pending_settlement ──archive (future work)──► archived
soft delete: sets deleted_at; hides from all surfaces; evidence retained
```

- **publish**: allowed from `draft`, `paused`, `scheduled`. `publish_at` in the future → `scheduled`; otherwise → `live` (immediate). First publish stamps `published_at` (re-publishing does not reset the original publication date).
- **pause/resume**: `resume` refuses if validity already passed (server clock).
- **revoke**: allowed from any non-terminal status; final — subsequent edits/lifecycle commands return **409**.
- **edit** (`signal_update`): forbidden on `revoked`/`archived`; bumps `current_revision` + `version`, writes an immutable `signal_revisions` row; client must pass `expected_version` or the write fails **409** (optimistic concurrency).
- **delete**: soft only (evidence retention requirement). No hard delete exists in the API.

## Server-clock guarantee

Every read and command recomputes `effectiveStatus(row, Date.now())`:
`deleted_at` → `soft_deleted`; stored `revoked/archived/expired_pending_settlement` stay; `signal_expires_at <= now` → `expired_pending_settlement`; `scheduled` with `publish_at <= now` → reported `live` (late scheduler is cosmetic, never blocking).

The admin **Reconcile expiry** action (`signal_reconcile`) materializes expiry transitions in bulk and audits each one as actor `system`, so archived states do not depend on a cron being alive. Verified in production E2E Case 8 (17/17 pass, 2026-11-28).
