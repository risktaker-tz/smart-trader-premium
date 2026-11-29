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

The Cloudflare staging Worker serves Premium at `smart-traders-premium.zachariafx.workers.dev`. The production `/premium` path still returned the original site's 404 at 07:40 EAT on November 29, 2026. Namecheap still delegates to BasicDNS. On November 29, the Cloudflare Free zone imported both Vercel apex A records, the www CNAME, five mail MX records, and both TXT records. The pending zone assigns `algin.ns.cloudflare.com` and `jo.ns.cloudflare.com`. The `dsmarttraders.com/premium*` route is saved for `smart-traders-premium` in Cloudflare, and the pending zone uses Full (Strict) origin TLS. These settings do not carry public traffic while the zone is pending.

Before delegation, export the complete Cloudflare zone and compare it to Namecheap. Preserve Vercel’s apex and www targets, the verification TXT, and effective mail service. The authenticated Namecheap page showed no configured email redirects or catch-all. Retain the imported records as the baseline. This is not proof of mail delivery after delegation. Confirm real assigned Cloudflare nameservers through the dashboard, protect the non-Premium route boundary, and record apex/www TLS and redirect checks. Record actual post-cutover NS, MX, web routing, TLS and mail test results here.
