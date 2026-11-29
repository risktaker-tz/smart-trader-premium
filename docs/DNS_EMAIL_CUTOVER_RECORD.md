# DNS and email cutover record

## Before cutover

Registrar: Namecheap. The last authenticated registrar inspection showed BasicDNS with DNSSEC disabled. The existing nameservers were recorded as `dns1.registrar-servers.com` and `dns2.registrar-servers.com`.

| Record | Name | Value | Registrar TTL |
| --- | --- | --- | --- |
| A | Apex | 216.198.79.1 | 30 minutes |
| A | Apex | 64.29.17.1 | Automatic |
| CNAME | www | b3ae3630f1f9aad2.vercel-dns-017.com. | 30 minutes |
| TXT | Apex | Deriv verification record | Automatic |
| TXT | Apex | v=spf1 include:spf.efwd.registrar-servers.com ~all | Automatic |
| MX | Apex | Namecheap Email Forwarding MX 1–5, priorities 10/10/10/15/20 | Recheck before delegation |

## Prepared and outstanding

The Cloudflare staging Worker serves Premium at `smart-traders-premium.zachariafx.workers.dev`. The production `/premium` path still returned the original site's 404 at 07:40 EAT on November 29, 2026. Nameserver changes and Worker route activation have not been applied.

Before delegation, export the complete Cloudflare zone and compare it to Namecheap. Preserve Vercel’s apex and www targets, the verification TXT, and effective mail service. Verify whether Namecheap forwarding has active aliases or a catch-all. If active, verify the replacement recipient and test delivery before switching nameservers. Confirm real assigned Cloudflare nameservers through the dashboard, protect the non-Premium route boundary, and record apex/www TLS and redirect checks. Record actual post-cutover NS, MX, web routing, TLS and mail test results here.
