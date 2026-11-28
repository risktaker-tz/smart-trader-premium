# APPROVAL REQUESTS — items requiring explicit owner action

Nothing below was executed. Each item is prepared and reversible.

## AR-1 — Production path routing for `https://dsmarttraders.com/premium`  (REQUIRED for public URL)

Current state (verified 2026-11-28):
- `dsmarttraders.com` + `www` → Vercel anycast IPs (`64.29.17.1`, `216.198.79.1`), nameservers `dns1/dns2.registrar-servers.com` (Namecheap), **not proxied by Cloudflare**.
- Root site = Vercel project `smart-traders-2` (repo `SMART-TRADERS-COM`) — untouched.

The Premium app is deployed (standalone) at its own Vercel URL with base path `/premium` and works there. To serve it at `dsmarttraders.com/premium` **without touching the root project**, one of:

- **Option A (blueprint-preferred):** Move DNS for `dsmarttraders.com` to Cloudflare (proxy ON), then add Worker routes `dsmarttraders.com/premium` + `dsmarttraders.com/premium/*` → Premium Worker (rewrites to the Premium Vercel origin, preserving the path). All other paths forward to the existing Vercel origin unchanged.
  - **Blocker:** the provided Cloudflare API token fails verification (`Invalid API Token`); a valid, zone-scoped token (Zone.DNS Edit + Workers Routes Edit) is required. R2 credentials alone cannot manage DNS/Workers.
  - Impact: nameserver change at the registrar; TLS reissued by Cloudflare; rollback = restore Namecheap NS records (documented before cutover).
- **Option B (fallback):** Owner-approved, narrowly-scoped exception to add a single rewrite (`/premium/:path*`) to the **root** Vercel project (`smart-traders-2`) pointing at the Premium deployment. Conflicts with the source read-only principle, hence requires explicit approval; rollback = remove the rewrite.

Prepared artifacts: `cloudflare/worker.mjs` (routing Worker), `cloudflare/WRANGLER_NOTES.md`, DNS snapshot of current records, rollback commands.

## AR-2 — Live (real-money) trading enable

Remains **OFF** (`PRODUCTION_TRADING_ENABLED=false`). Requires: successful demo-account end-to-end runs, owner sign-off on risk ceilings, and explicit approval per the blueprint release gate.

## AR-3 — Owner inputs still open

1. Payment verification policy (who reviews evidence, accepted methods) — currently manual admin review only.
2. Plan prices/currency for the subscription catalog (left unset).
3. Bootstrap admin password if the owner prefers their own (a generated one was provisioned and delivered once in the final report; changeable from Admin → Settings).
4. A working Cloudflare API token (if Option A) — the provided one is invalid.
