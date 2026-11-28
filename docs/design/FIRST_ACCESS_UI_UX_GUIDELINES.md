# FIRST_ACCESS_UI_UX_GUIDELINES.md — Layer-1 presentation system (M1)

Status: implemented and deployed (screenshots 11–15 in the release evidence).

## Scene

Layer 1 is the public face at `/premium`: Home, Premium Services, How It Works, Contact, Apply, Terms, Privacy. The member workspace (Layer 2) keeps the source-authentic Deriv shell; this document governs only the marketing layer.

## Scroll behavior (fix shipped 2026-11-28)

The global shell locks `body { overflow-y: hidden }` for the workspace. `MarketingLayout` opts into the repo's established `landing-page-active` body class on mount (removed on unmount), so Layer 1 scrolls exactly like the Smart Traders login page. Verified: desktop 1440×900 (page 1558px, max scroll 658) and mobile 375×812 (page 2081px, max scroll 1269).

## Premium visual system

- **Palette:** deep navy base (`#0a0d17 → #0c1020`) with layered radial glows (brand red top-left, gold top-right), a faint fixed architectural grid masked to the upper viewport, glass surfaces (`rgb(255 255 255 / 4–7%)`, 1px light borders).
- **Type:** Playfair Display (500–700) for display headings — `.mkt-title` clamp(1.9rem→3rem), section h2, step numerals; IBM Plex Sans (already shipped) for body. Gold `#e3c27c` reserved for eyebrows, active nav, step numerals, hover accents.
- **Components:** cards are glass with desktop-only hover lift + border glow; primary CTA is a red gradient with soft glow; ghost/secondary buttons are glass; form fields are dark glass with red focus rings; risk notice is amber glass; alerts red/green glass. WCAG AA contrast maintained on dark (muted `#a7adc2` on navy).
- **Motion:** transitions limited to color/box-shadow/transform (≤3px lift), 150–200ms; `prefers-reduced-motion` disables them; no scroll hijacking; touch gets no hover-only affordances.
- **Logo:** the authentic red `ds` mark ships as a derived rounded-corner asset (`custom-logos/ds-mark-rounded.png`, 64px variant for the app header) — the harsh square boundary is gone while the trademark geometry is preserved; source files untouched.
- **IA rules:** Home stays a teaser (hero + 2 cards + footer); full catalogues live on Services/How-It-Works/Contact; footer carries Terms/Privacy + trading-risk notice on every page.
- **Responsive:** single column <860px, drawer nav, 44px targets, no horizontal overflow at 375px (verified).
