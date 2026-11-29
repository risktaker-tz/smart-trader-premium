# Production acceptance matrix

Checked November 29, 2026, Africa/Dar_es_Salaam. The staging code includes commit `0c0d607`. Cloudflare previously published version `90fc05d5-e42e-438a-911d-1d6250a2cb61`; its later runtime secret deployment and navigation fix are verified by behavior. The current Cloudflare version ID requires an authenticated dashboard check.

| Gate | Staging | Production |
| --- | --- | --- |
| Guest Premium home and corrected brand link | PASS, /premium renders and the logo links to /premium | FAIL, original app returns 404 at /premium |
| Worker health and public configuration backed by Premium Supabase | PASS | Pending |
| Anonymous Range sessions denied | PASS, responds Authentication required | Pending |
| Range migration and user data preservation | PASS, migration 20261128224917; 10 RLS tables; zero differences in protected snapshots | PASS, same Premium database |
| Membership login, member/admin permissions, Live Signals, Guides, Journal and admin statistics | Not verified with authenticated sessions | Pending |
| Range engine, UTC grid, Force Sync, STOP and restart | 36/36 local cases passed; deployed broker timing pending | Pending |
| Deriv practice quote, buy, settle, sell and unattended execution | Blocked, database has zero active practice connections | Pending |
| Real-money execution | No real-money orders placed | Pending release authorization and provider checks |
| Apex/www routing, certificate, and email forwarding | Cloudflare Free zone, DNS import, Premium route and Full (Strict) saved; Namecheap shows no active forwarding aliases | Registrar delegation and public edge/TLS checks pending |
