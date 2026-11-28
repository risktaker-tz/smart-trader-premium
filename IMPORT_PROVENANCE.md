# IMPORT PROVENANCE

| Field | Value |
|---|---|
| Destination repository | `risktaker-tz/smart-trader-premium` (independent; single squashed initial commit) |
| Source repository | `risktaker-tz/SMART-TRADERS-COM` (**READ-ONLY** — never modified, committed, or pushed by this project) |
| Source revision imported | `2f803fc872ec6b6c7db1c61800f6464cd6f99a4c` (2026-11-27 23:14:25 +0000) |
| Source HEAD subject | `fix(trading-lab): Digit Trading Automation V2 — Auto Market Monitor survives lifecycle churn (no per-Start feed burst, ownership rescue)` |
| Import method | Local clone → working-tree copy **without** `.git` history → fresh `git init` → one initial commit |
| History | Source history intentionally **not** imported. Attribution preserved via LICENSE and this file. |
| Secret scan | No `.env` present; no service-role keys, passwords, or private keys in source. One hardcoded **publishable (anon)** Supabase JWT (`src/utils/supabase/client.ts`) and Deriv OAuth **client id** (`33Iv4avyjrjcCHpv0zWZi`, not a secret) retained in the snapshot for provenance fidelity; Premium re-points all Supabase/Deriv configuration to owner-supplied Premium values in follow-up commits. |
| Node modules / build artifacts | Not committed (`.gitignore` covers `node_modules/`, `dist/`, `coverage/`). |

## Verification performed

- `git rev-list --count HEAD == 1` on the destination before any implementation commit.
- Destination remote is `https://github.com/risktaker-tz/smart-trader-premium.git` only; the source remote is **not** configured anywhere in this repository.
- Source repository refs/HEAD re-verified unchanged after import (`2f803fc…`).
