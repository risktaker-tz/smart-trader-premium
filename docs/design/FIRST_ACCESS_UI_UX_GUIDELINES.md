# FIRST_ACCESS_UI_UX_GUIDELINES.md — Layer-1 presentation system (M1)

Status: implemented and deployed (screenshots 11–15 in the release evidence).

## Scene

Layer 1 is the public face at `/premium`: Home, Premium Services, How It Works, Contact, Apply, Terms, Privacy. The member workspace (Layer 2) keeps the source-authentic Deriv shell; this document governs only the marketing layer.

## Scroll behavior (fix shipped 2026-11-28)

The global shell locks `body { overflow-y: hidden }` for the workspace. `MarketingLayout` opts into the repo's established `landing-page-active` body class on mount (removed on unmount), so Layer 1 scrolls exactly like the Smart Traders login page. Verified: desktop 1440×900 (page 1558px, max scroll 658) and mobile 375×812 (page 2081px, max scroll 1269).

## Premium visual system (theme v3 "neutral black" — owner checkpoint 2026-11-28)

- **Source of language:** UI/UX, fonts and colors follow the smart-traderz login page (commit `ae62b67`, read-only inspiration). Premium content, routes, page arrangement and all functionality are unchanged; only the skin was replaced.
- **Palette:** flat near-black neutrals — bg `#0a0b0d`, surfaces `#111214`, alt bands `#0e0f12`, borders `rgba(255 255 255 / 8%)`; single accent: Deriv red `#fa2c44` (hover `#e02439`, 8% tint `rgba(250 44 68 / 8%)`). No gold, no serif accents, no background glows or grids.
- **Type:** IBM Plex Sans only (400–700, actually loaded via Google Fonts). Headings 700 with negative tracking (`h1` clamp(40px→58px)/1.06 `-0.025em`, section `h2` clamp(28px→38px)); sentence case, no uppercase display.
- **Brand primacy (kept from v2):** nav wordmark "Smart Traders" 700 16px + red letterspaced "PREMIUM" tier line beside the 32px rounded ds mark; hero H1 remains the brand name.
- **Signature patterns:** red pill eyebrow (`999px` radius, tint bg, 35% border); hero membership panel — head row (40px mark + id + red chip), check-list with red SVG checks and hairline separators, dashed footnote box; bordered stats band with 4 honest count-up figures (easeOutQuart 1400ms, reduced-motion skips animation); scroll-reveal fade-up on every marketing page (IntersectionObserver threshold 0.15, instant-visible fallback); solid red CTAs (10px radius) and ghost buttons (white 18% border); red focus rings.
- **Legacy token aliases** `--mkt-gold` / `--mkt-accent-deep` still resolve (both → `#fa2c44`) so older inline styles keep rendering.
- **Components:** cards are glass with desktop-only hover lift + border glow; primary CTA is a red gradient with soft glow; ghost/secondary buttons are glass; form fields are dark glass with red focus rings; risk notice is amber glass; alerts red/green glass. WCAG AA contrast maintained on dark (muted `#a7adc2` on navy).
- **Motion:** transitions limited to color/box-shadow/transform (≤3px lift), 150–200ms; `prefers-reduced-motion` disables them; no scroll hijacking; touch gets no hover-only affordances.
- **Logo:** the authentic red `ds` mark ships as a derived rounded-corner asset (`custom-logos/ds-mark-rounded.png`, 64px variant for the app header) — the harsh square boundary is gone while the trademark geometry is preserved; source files untouched.
- **IA rules:** Home stays a teaser (hero + 2 cards + footer); full catalogues live on Services/How-It-Works/Contact; footer carries Terms/Privacy + trading-risk notice on every page.
- **Responsive:** single column <860px, drawer nav, 44px targets, no horizontal overflow at 375px (verified).
