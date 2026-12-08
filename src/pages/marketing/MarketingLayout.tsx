import { SMART_TRADERS_MARK_SRC } from '@/utils/premium/brand';
import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Menu, Palette, X } from 'lucide-react';
import ThemeSelector, { getActiveThemePresetId } from '@/components/layout/footer/ThemeSelector';
import useThemeSwitcher from '@/hooks/useThemeSwitcher';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import './marketing.scss';

export type TMarketingHeader = { accountSlot: HTMLElement | null };

const BASE = process.env.PREMIUM_BASE_PATH || '/premium';
// Derived Premium asset: rounded-corner version of the authentic red ds mark
// (source file preserved; see docs/design/FIRST_ACCESS_UI_UX_GUIDELINES.md).

const NAV_LINKS = [
    { to: BASE, path: '/', label: 'Home' },
    { to: `${BASE}/services`, path: '/services', label: 'Premium Services' },
    { to: `${BASE}/how-it-works`, path: '/how-it-works', label: 'How It Works' },
    { to: `${BASE}/contact`, path: '/contact', label: 'Contact' },
];

/**
 * Public marketing shell: sticky navigation, audited Smart Traders logo,
 * mobile drawer, risk notice and footer. All marketing routes render inside
 * this layout; the member application shell remains separate.
 */
const MarketingLayout = () => {
    const [accountSlot, setAccountSlot] = useState<HTMLDivElement | null>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const [themesOpen, setThemesOpen] = useState(false);
    const themeTrigger = useRef<HTMLButtonElement>(null);
    const [activeTheme, setActiveTheme] = useState(getActiveThemePresetId);
    const { setThemePreset } = useThemeSwitcher();
    const { flags } = usePublicFeatureFlags();
    const { pathname } = useLocation();

    useEffect(() => {
        setMenuOpen(false);
        setThemesOpen(false);
    }, [pathname]);

    const closeThemes = () => {
        setThemesOpen(false);
        themeTrigger.current?.focus();
    };

    useEffect(() => {
        if (!themesOpen) return;
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') closeThemes();
        };
        window.addEventListener('keydown', handleEscape);
        return () => window.removeEventListener('keydown', handleEscape);
    }, [themesOpen]);

    // Landing-page-style scroll reveal: fade each page up once when it enters
    // the viewport. Falls back to instantly visible when reduced motion is set.
    useEffect(() => {
        const els = Array.from(document.querySelectorAll<HTMLElement>('.mkt [data-reveal]'));
        if (!els.length) return;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduce || !('IntersectionObserver' in window)) {
            els.forEach(el => el.classList.add('is-visible'));
            return;
        }
        const observer = new IntersectionObserver(
            entries => {
                entries.forEach(entry => {
                    if (entry.isIntersecting) {
                        entry.target.classList.add('is-visible');
                        observer.unobserve(entry.target);
                    }
                });
            },
            { threshold: 0.15 }
        );
        els.forEach(el => observer.observe(el));
        return () => observer.disconnect();
    }, [pathname]);

    // The global shell locks body scroll for the member workspace; the
    // marketing branch opts into the established landing-page pattern so
    // Layer 1 scrolls like the Smart Traders login page.
    useEffect(() => {
        document.body.classList.add('landing-page-active');
        return () => document.body.classList.remove('landing-page-active');
    }, []);

    return (
        <div className='mkt'>
            <nav className='mkt-nav' aria-label='Primary'>
                <div className='mkt-nav__account-slot' ref={setAccountSlot} />
                <div className='mkt-nav__inner'>
                    <a className='mkt-nav__brand' href='/home' aria-label='Smart Traders app home'>
                        <img src={SMART_TRADERS_MARK_SRC} alt='' />
                        <span className='mkt-brand' aria-hidden='false'>
                            <span className='mkt-brand__name'>Smart Traders</span>
                            <span className='mkt-brand__tier'>Premium</span>
                        </span>
                    </a>
                    <div className={`mkt-nav__links ${menuOpen ? 'is-open' : ''}`} id='mkt-primary-links'>
                        {NAV_LINKS.map(link => (
                            <a
                                key={link.to}
                                href={link.to}
                                aria-current={(pathname.replace(/\/+$/, '') || '/') === link.path ? 'page' : undefined}
                            >
                                {link.label}
                            </a>
                        ))}
                        <a href={`${BASE}/apply`} className='mkt-nav__login'>
                            Member Login
                        </a>
                    </div>
                    {flags.theme_selector_enabled && (
                        <button type='button' className='mkt-theme-trigger' ref={themeTrigger} aria-haspopup='dialog' aria-expanded={themesOpen}
                            aria-label='Colors & Themes'
                            onClick={() => { setActiveTheme(getActiveThemePresetId()); setThemesOpen(true); }}>
                            <Palette size={19} aria-hidden='true' />
                            <span>Theme</span>
                        </button>
                    )}
                    <button
                        type='button'
                        className='mkt-nav__toggle'
                        aria-expanded={menuOpen}
                        aria-controls='mkt-primary-links'
                        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                        onClick={() => setMenuOpen(open => !open)}
                    >
                        {menuOpen ? <X size={20} /> : <Menu size={20} />}
                    </button>
                </div>
            </nav>

            {flags.theme_selector_enabled && themesOpen && (
                <ThemeSelector wholeAppOnly activePresetId={activeTheme} onClose={closeThemes}
                    onSelect={id => { setThemePreset(id); setActiveTheme(id); }} />
            )}

            <Outlet context={{ accountSlot } satisfies TMarketingHeader} />

            <footer className='mkt-footer'>
                <div className='mkt-footer__inner'>
                    <span>© {new Date().getFullYear()} Smart Traders Premium. All rights reserved.</span>
                    <div className='mkt-footer__links'>
                        <a href={`${BASE}/services`}>Premium Services</a>
                        <a href={`${BASE}/how-it-works`}>How It Works</a>
                        <a href={`${BASE}/contact`}>Contact</a>
                        <a href={`${BASE}/terms`}>Terms</a>
                        <a href={`${BASE}/privacy`}>Privacy</a>
                        <a href={`${BASE}/apply`}>Member Login</a>
                    </div>
                    <p style={{ margin: '10px 0 0', fontSize: '0.8rem', lineHeight: 1.55, color: 'var(--mkt-muted)', flexBasis: '100%' }}>
                        Trading involves substantial risk of loss. Smart Traders Premium provides software and
                        trading tools. It is not financial advice, does not guarantee outcomes, and
                        members remain responsible for their own Deriv accounts and orders.
                    </p>
                </div>
            </footer>
        </div>
    );
};

export const RiskNotice = () => (
    <div className='mkt-risk' role='note'>
        <strong>Risk notice:</strong> Trading involves substantial risk of loss and is not suitable for every
        investor. Automated tools follow your configured rules — they cannot guarantee profit or prevent losses.
        Never trade with funds you cannot afford to lose. Past performance of any strategy does not predict
        future results.
    </div>
);

export default MarketingLayout;
