# FIRST_ACCESS_UI_UX_GUIDELINES.md — Layer-1 presentation system (M1)

Status: implemented and deployed (screenshots 11–15 in the release evidence).

## Scene

Layer 1 is the public face at `/premium`: Home, Premium Services, How It Works, Contact, Apply, Terms, Privacy. The member workspace (Layer 2) keeps the source-authentic Deriv shell; this document governs only the marketing layer.

## Scroll behavior (fix shipped 2026-11-28)

The global shell locks `body { overflow-y: hidden }` for the workspace. `MarketingLayout` opts into the repo's established `landing-page-active` body class on mount (removed on unmount), so Layer 1 scrolls exactly like the Smart Traders login page. Verified: desktop 1440×900 (page 1558px, max scroll 658) and mobile 375×812 (page 2081px, max scroll 1269).

## Premium visual system (theme v2 "obsidian vault" — owner checkpoint 2026-11-28)

- **Brand primacy:** "Smart Traders Premium" is the identity. The nav carries a two-line wordmark (SMART TRADERS + gold letterspaced PREMIUM) beside the glowing rounded ds mark; the hero H1 is the brand name itself — monumental uppercase Fraunces with a gold-gradient italic "PREMIUM" — and the previous value-proposition sentence remains as the serif-italic tagline beneath it.
- **Signature details:** gold corner ticks on the hero panel, cards and form card; red-edged stat tiles; an approved-tools ticker strip (the six real tools, gold letterspaced caps with red diamonds; slow marquee ≥861px honoring prefers-reduced-motion, wrapped chips on mobile); gold hairline rules under section headings; gold focus rings.
- **Palette:** deeper obsidian base (`#05070d → #0a0e1a`) with layered red+gold vault glows and a faint masked vault grid; glass surfaces 4–7% white; gold `#e3c27c/#f4dfae`; brand red `#ff444f`.
- **Type:** Fraunces (variable optical sizing, 500–700, italic for tagline/tier accents) replaces Playfair Display for all display headings; IBM Plex Sans stays the body face. `.mkt-title` clamp(2.5rem→4.6rem) uppercase.
- **Components:** cards are glass with desktop-only hover lift + border glow; primary CTA is a red gradient with soft glow; ghost/secondary buttons are glass; form fields are dark glass with red focus rings; risk notice is amber glass; alerts red/green glass. WCAG AA contrast maintained on dark (muted `#a7adc2` on navy).
- **Motion:** transitions limited to color/box-shadow/transform (≤3px lift), 150–200ms; `prefers-reduced-motion` disables them; no scroll hijacking; touch gets no hover-only affordances.
- **Logo:** the authentic red `ds` mark ships as a derived rounded-corner asset (`custom-logos/ds-mark-rounded.png`, 64px variant for the app header) — the harsh square boundary is gone while the trademark geometry is preserved; source files untouched.
- **IA rules:** Home stays a teaser (hero + 2 cards + footer); full catalogues live on Services/How-It-Works/Contact; footer carries Terms/Privacy + trading-risk notice on every page.
- **Responsive:** single column <860px, drawer nav, 44px targets, no horizontal overflow at 375px (verified).
