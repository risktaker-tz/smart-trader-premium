# OPEN DECISIONS — status at implementation time

Owner instruction for this engagement: proceed end-to-end and report blockers at the end; nobody is available mid-task. Blueprint defaults were therefore applied where safe, and every applied default is listed here for owner ratification.

| ID | Decision | Status | Applied default / note |
|---|---|---|---|
| D01 | Source URL + SHA | RESOLVED | `SMART-TRADERS-COM` @ `2f803fc872ec6b6c7db1c61800f6464cd6f99a4c` (owner-provided repo; HEAD used) |
| D02 | Destination repo | RESOLVED | `risktaker-tz/smart-trader-premium` (owner-created, was empty) |
| D03 | Admin path | RESOLVED | `/premium/adminTZ` (owner instruction, casing kept); app also serves `/admin_tz` alias for continuity |
| D04 | Chats vs Charts | RESOLVED | No chat feature exists in source; **Charts** + **Trading View** retained |
| D05 | Payment verification method | OPEN (non-blocking) | Manual admin-reviewed claims; nothing is auto-verified; no payment processor integrated |
| D06 | Prices/currency | OPEN (non-blocking) | Plan catalog built configurable, amounts left unset until owner supplies them |
| D07 | Subscription start | DEFAULT APPLIED | Starts at admin approval (configurable future start supported) |
| D08 | Approval vs trading | RESOLVED per blueprint | Approval grants dashboard only; trading is a separate toggle, OFF by default |
| D09 | Bootstrap admin password | DEFAULT APPLIED | Owner did not supply one in this engagement; generated 20-char CSPRNG password, delivered **once** in the final report through the private channel; no Git/log exposure |
| D10 | MFA / extra roles | OPEN (recommended) | Owner-admin only; MFA documented as follow-up |
| D11 | Supabase project | RESOLVED | Dedicated project `udbvdzrjufeiftyzngea` (owner-provided); existing Smart Traders DB untouched |
| D12 | Cloudflare zone/token | **BLOCKED** | Provided Cloudflare API token fails verification ("Invalid API Token"); R2 S3 credentials provided but R2 endpoint unreachable from this sandbox (TLS egress block) and R2 cannot manage zones anyway |
| D13 | Vercel plan/commercial terms | OPEN (flagged) | Root site stays on existing Vercel project untouched; Hobby commercial-use review flagged for owner |
| D14 | Deriv App ID / OAuth lifecycle | PARTIALLY RESOLVED | Owner-provided App ID `3558zVCzEQFe4ptsXiUHR` configured; demo-first; OAuth-no-refresh-token risk documented; autonomous mode uses owner-supplied per-user API tokens (PAT) pending Deriv-policy confirmation |
| D15 | Risk caps | DEFAULT APPLIED | Server-side ceilings enforced (max recovery rounds, max stake, max trades, max session duration); owner can change in settings |
| D16 | Early sell | RESOLVED per blueprint | User-authorized only; admin cannot sell |
| D17 | Retention | DEFAULT APPLIED | Audit/broker evidence retained; journal deletable by user on confirmation |
| D18 | Provisioning approvals | PARTIAL | Repo/Supabase/Vercel provided → used; production DNS change NOT applied (needs explicit approval) |
| D19 | Exact-second entries | RESOLVED | Never promised; best-effort documented |
| D20 | Live trading | RESOLVED | OFF by default; demo-only gate |
| D21 | Bubble Lab persistence | RESOLVED | Keep-alive mount preserved untouched |
| D22 | Admin analytics scope | RESOLVED | Prune matrix documents keep/remove per admin feature |
