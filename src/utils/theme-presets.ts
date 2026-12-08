export type TThemeMode = 'light' | 'dark';

export type TThemePreset = {
    accent: string;
    accent2: string;
    bg: string;
    category: string;
    glow: string;
    id: string;
    mode: TThemeMode;
    name: string;
    panel: string;
    text: string;
};

export const THEME_PRESET_STORAGE_KEY = 'theme_preset';

export const DEFAULT_THEME_PRESETS: TThemePreset[] = [
    {
        id: 'default-light',
        name: 'Default Light',
        category: 'Default',
        mode: 'light',
        bg: '#ffffff',
        panel: '#edf1f6',
        accent: '#344254',
        accent2: '#637087',
        glow: 'rgba(100, 116, 139, 0.10)',
        text: '#202630',
    },
    {
        id: 'default-dark',
        name: 'Default Dark',
        category: 'Default',
        mode: 'dark',
        bg: '#0e0e0e',
        panel: '#151717',
        accent: '#ff444f',
        accent2: '#2bbade',
        glow: 'rgba(255, 68, 79, 0.18)',
        text: '#ffffff',
    },
];

export const PREMIUM_GOLD_ID = 'premium-gold';

export const THEME_PRESETS: TThemePreset[] = [
    ...DEFAULT_THEME_PRESETS,
    {
        id: PREMIUM_GOLD_ID, name: 'Premium Gold', category: 'Default', mode: 'light',
        bg: '#f6f4f0', panel: '#fffdf9', accent: '#704812', accent2: '#a77b43',
        glow: 'rgba(213,165,92,.18)', text: '#292420',
    },
    { id: 'ice-ruby', name: 'Ice Ruby', category: 'Neon Glass Light', mode: 'light', bg: '#ffffff', panel: '#f5f8ff', accent: '#ff2d55', accent2: '#00d4ff', glow: 'rgba(255,45,85,.18)', text: '#111827' },
    { id: 'crystal-mint', name: 'Crystal Mint', category: 'Neon Glass Light', mode: 'light', bg: '#fbfffd', panel: '#effaf6', accent: '#00e5a8', accent2: '#0066ff', glow: 'rgba(0,229,168,.18)', text: '#102018' },
    { id: 'solar-cyan', name: 'Solar Cyan', category: 'Neon Glass Light', mode: 'light', bg: '#fffdf7', panel: '#f2fbff', accent: '#00c8ff', accent2: '#ffb000', glow: 'rgba(0,200,255,.2)', text: '#111827' },
    { id: 'pearl-violet', name: 'Pearl Violet', category: 'Neon Glass Light', mode: 'light', bg: '#ffffff', panel: '#f7f3ff', accent: '#8b5cf6', accent2: '#ff2d8d', glow: 'rgba(139,92,246,.18)', text: '#171026' },
    { id: 'frost-lime', name: 'Frost Lime', category: 'Neon Glass Light', mode: 'light', bg: '#fcfffb', panel: '#f2fff1', accent: '#5acf00', accent2: '#00a3ff', glow: 'rgba(124,255,0,.16)', text: '#13200f' },
    { id: 'aurora-rose', name: 'Aurora Rose', category: 'Neon Glass Light', mode: 'light', bg: '#fffafa', panel: '#fff1f6', accent: '#ff3b7f', accent2: '#00f0ff', glow: 'rgba(255,59,127,.18)', text: '#1f1117' },
    { id: 'diamond-blue', name: 'Diamond Blue', category: 'Neon Glass Light', mode: 'light', bg: '#ffffff', panel: '#eef7ff', accent: '#147cff', accent2: '#00ffd1', glow: 'rgba(20,124,255,.18)', text: '#0f172a' },
    { id: 'champagne-neon', name: 'Champagne Neon', category: 'Neon Glass Light', mode: 'light', bg: '#fffdf8', panel: '#fff5df', accent: '#c99a00', accent2: '#ff3355', glow: 'rgba(255,204,0,.2)', text: '#1f2937' },
    { id: 'opal-green', name: 'Opal Green', category: 'Neon Glass Light', mode: 'light', bg: '#fbfffc', panel: '#edfdf5', accent: '#00c878', accent2: '#7b61ff', glow: 'rgba(0,200,120,.18)', text: '#10201d' },
    { id: 'cloud-magenta', name: 'Cloud Magenta', category: 'Neon Glass Light', mode: 'light', bg: '#ffffff', panel: '#f8f4ff', accent: '#d946ef', accent2: '#00eaff', glow: 'rgba(217,70,239,.16)', text: '#160d1f' },
    { id: 'quantum-lilac', name: 'Quantum Lilac', category: 'Neon Glass Light', mode: 'light', bg: '#ffffff', panel: '#f6f2ff', accent: '#a855f7', accent2: '#0891b2', glow: 'rgba(168,85,247,.18)', text: '#191024' },
    { id: 'volt-tangerine', name: 'Volt Tangerine', category: 'Neon Glass Light', mode: 'light', bg: '#fffdf9', panel: '#fff1e4', accent: '#e35d00', accent2: '#b249f8', glow: 'rgba(255,122,0,.18)', text: '#241305' },
    { id: 'hyper-jade', name: 'Hyper Jade', category: 'Neon Glass Light', mode: 'light', bg: '#fcfffe', panel: '#e9fbf4', accent: '#00a86b', accent2: '#ff5ca8', glow: 'rgba(16,224,140,.18)', text: '#0a2318' },
    { id: 'citrus-pulse', name: 'Citrus Pulse', category: 'Neon Glass Light', mode: 'light', bg: '#fbfff0', panel: '#f2fcd9', accent: '#629900', accent2: '#0087c8', glow: 'rgba(163,230,0,.18)', text: '#1c230a' },
    { id: 'carbon-ruby', name: 'Carbon Ruby', category: 'Neon Glass Dark', mode: 'dark', bg: '#07080c', panel: '#11131a', accent: '#ff2d55', accent2: '#00d4ff', glow: 'rgba(255,45,85,.22)', text: '#f8fafc' },
    { id: 'midnight-mint', name: 'Midnight Mint', category: 'Neon Glass Dark', mode: 'dark', bg: '#050b0a', panel: '#0e1715', accent: '#00ffb3', accent2: '#1f8bff', glow: 'rgba(0,255,179,.2)', text: '#ecfdf5' },
    { id: 'deep-cyan', name: 'Deep Cyan', category: 'Neon Glass Dark', mode: 'dark', bg: '#050914', panel: '#0b1324', accent: '#00d9ff', accent2: '#ffb000', glow: 'rgba(0,217,255,.22)', text: '#e0faff' },
    { id: 'royal-violet', name: 'Royal Violet', category: 'Neon Glass Dark', mode: 'dark', bg: '#090713', panel: '#151026', accent: '#9b5cff', accent2: '#ff2dc4', glow: 'rgba(155,92,255,.22)', text: '#eef2ff' },
    { id: 'black-lime', name: 'Black Lime', category: 'Neon Glass Dark', mode: 'dark', bg: '#070a07', panel: '#101710', accent: '#8dff00', accent2: '#00b7ff', glow: 'rgba(141,255,0,.18)', text: '#ecfdf5' },
    { id: 'neon-rose', name: 'Neon Rose', category: 'Neon Glass Dark', mode: 'dark', bg: '#0c0508', panel: '#1a0d13', accent: '#ff3b7f', accent2: '#00f0ff', glow: 'rgba(255,59,127,.22)', text: '#fff1f2' },
    { id: 'trader-blue', name: 'Trader Blue', category: 'Neon Glass Dark', mode: 'dark', bg: '#05070d', panel: '#0d1320', accent: '#248bff', accent2: '#00ffd1', glow: 'rgba(36,139,255,.22)', text: '#eef7ff' },
    { id: 'gold-circuit', name: 'Gold Circuit', category: 'Neon Glass Dark', mode: 'dark', bg: '#0b0904', panel: '#181306', accent: '#ffd000', accent2: '#ff3b55', glow: 'rgba(255,208,0,.2)', text: '#fff8e1' },
    { id: 'emerald-night', name: 'Emerald Night', category: 'Neon Glass Dark', mode: 'dark', bg: '#040a07', panel: '#0c1811', accent: '#00d47e', accent2: '#8b5cff', glow: 'rgba(0,212,126,.2)', text: '#ecfdf5' },
    { id: 'plasma-magenta', name: 'Plasma Magenta', category: 'Neon Glass Dark', mode: 'dark', bg: '#09050d', panel: '#160d1f', accent: '#e044ff', accent2: '#00eaff', glow: 'rgba(224,68,255,.2)', text: '#f8f4ff' },
    { id: 'ultraviolet-pulse', name: 'Ultraviolet Pulse', category: 'Neon Glass Dark', mode: 'dark', bg: '#060312', panel: '#120a24', accent: '#b026ff', accent2: '#00e5ff', glow: 'rgba(176,38,255,.22)', text: '#f3ebff' },
    { id: 'titanium-cyan', name: 'Titanium Cyan', category: 'Neon Glass Dark', mode: 'dark', bg: '#04090c', panel: '#0b151a', accent: '#22d3ee', accent2: '#a3e635', glow: 'rgba(34,211,238,.22)', text: '#e8fbff' },
    { id: 'infra-orange', name: 'Infrared Orange', category: 'Neon Glass Dark', mode: 'dark', bg: '#0b0503', panel: '#1c0d06', accent: '#ff5e00', accent2: '#ffd166', glow: 'rgba(255,94,0,.22)', text: '#fff3e8' },
    { id: 'chrome-violet', name: 'Chrome Violet', category: 'Neon Glass Dark', mode: 'dark', bg: '#08040d', panel: '#150b1e', accent: '#c084fc', accent2: '#2dd4bf', glow: 'rgba(192,132,252,.2)', text: '#f5efff' },
    { id: 'lagoon-breeze', name: 'Lagoon Breeze', category: 'Water Light', mode: 'light', bg: '#f7fdfd', panel: '#e9f7f8', accent: '#0091b8', accent2: '#0077b6', glow: 'rgba(0,180,216,.18)', text: '#0b2e33' },
    { id: 'coral-reef', name: 'Coral Reef', category: 'Water Light', mode: 'light', bg: '#fffdfb', panel: '#fff0ea', accent: '#e8503f', accent2: '#00b4d8', glow: 'rgba(255,111,97,.18)', text: '#2b1a16' },
    { id: 'glacier-mist', name: 'Glacier Mist', category: 'Water Light', mode: 'light', bg: '#fbfeff', panel: '#ecf6fa', accent: '#0e93b8', accent2: '#2a9d8f', glow: 'rgba(72,202,228,.18)', text: '#0f2a33' },
    { id: 'aqua-pearl', name: 'Aqua Pearl', category: 'Water Light', mode: 'light', bg: '#fdfffe', panel: '#e8faf4', accent: '#00a378', accent2: '#118ab2', glow: 'rgba(6,214,160,.18)', text: '#0c2b24' },
    { id: 'tide-pool', name: 'Tide Pool', category: 'Water Light', mode: 'light', bg: '#f9fcfd', panel: '#e4f1f5', accent: '#0096c7', accent2: '#d97a2a', glow: 'rgba(0,150,199,.16)', text: '#102a32' },
    { id: 'rainfall-mint', name: 'Rainfall Mint', category: 'Water Light', mode: 'light', bg: '#fbfdfc', panel: '#eaf4ef', accent: '#2a9d8f', accent2: '#264653', glow: 'rgba(42,157,143,.16)', text: '#132620' },
    { id: 'abyss-blue', name: 'Abyss Blue', category: 'Water Dark', mode: 'dark', bg: '#020a12', panel: '#061826', accent: '#00e5ff', accent2: '#48cae4', glow: 'rgba(0,229,255,.22)', text: '#e5faff' },
    { id: 'midnight-lagoon', name: 'Midnight Lagoon', category: 'Water Dark', mode: 'dark', bg: '#02100e', panel: '#06201c', accent: '#00ffd0', accent2: '#90e0ef', glow: 'rgba(0,255,208,.2)', text: '#eafff9' },
    { id: 'deep-sea-glow', name: 'Deep Sea Glow', category: 'Water Dark', mode: 'dark', bg: '#010b10', panel: '#05202a', accent: '#00f5d4', accent2: '#00bbf9', glow: 'rgba(0,245,212,.22)', text: '#e6fffb' },
    { id: 'twilight-tide', name: 'Twilight Tide', category: 'Water Dark', mode: 'dark', bg: '#050d18', panel: '#0a1b2e', accent: '#4cc9f0', accent2: '#7ee8fa', glow: 'rgba(76,201,240,.2)', text: '#eaf6ff' },
    { id: 'navy-current', name: 'Navy Current', category: 'Water Dark', mode: 'dark', bg: '#040e16', panel: '#0a1c2a', accent: '#2ec4b6', accent2: '#cbf3f0', glow: 'rgba(46,196,182,.2)', text: '#e8fbf8' },
    { id: 'moonlit-ocean', name: 'Moonlit Ocean', category: 'Water Dark', mode: 'dark', bg: '#030a12', panel: '#0a1826', accent: '#38bdf8', accent2: '#a5f3fc', glow: 'rgba(56,189,248,.2)', text: '#eff9ff' },
    { id: 'clean-deriv-red', name: 'Clean Deriv Red', category: 'Premium Light', mode: 'light', bg: '#ffffff', panel: '#f7f8fa', accent: '#ff444f', accent2: '#111827', glow: 'rgba(255,68,79,.14)', text: '#111827' },
    { id: 'fintech-blue', name: 'Fintech Blue', category: 'Premium Light', mode: 'light', bg: '#ffffff', panel: '#eef6ff', accent: '#2563eb', accent2: '#0f172a', glow: 'rgba(37,99,235,.14)', text: '#0f172a' },
    { id: 'success-green', name: 'Success Green', category: 'Premium Light', mode: 'light', bg: '#ffffff', panel: '#effaf4', accent: '#00a86b', accent2: '#102018', glow: 'rgba(0,168,107,.14)', text: '#102018' },
    { id: 'platinum-slate', name: 'Platinum Slate', category: 'Premium Light', mode: 'light', bg: '#ffffff', panel: '#f2f4f7', accent: '#475569', accent2: '#0f172a', glow: 'rgba(71,85,105,.14)', text: '#0f172a' },
    { id: 'executive-gold', name: 'Executive Gold', category: 'Premium Light', mode: 'light', bg: '#fffdf7', panel: '#f8f1df', accent: '#c28b00', accent2: '#1f2937', glow: 'rgba(194,139,0,.16)', text: '#1f2937' },
    { id: 'signal-cyan', name: 'Signal Cyan', category: 'Premium Light', mode: 'light', bg: '#ffffff', panel: '#eefcff', accent: '#0891b2', accent2: '#111827', glow: 'rgba(8,145,178,.14)', text: '#111827' },
    { id: 'soft-rose', name: 'Soft Rose', category: 'Premium Light', mode: 'light', bg: '#fffafa', panel: '#fff1f3', accent: '#e11d48', accent2: '#1f2937', glow: 'rgba(225,29,72,.14)', text: '#1f2937' },
    { id: 'trust-indigo', name: 'Trust Indigo', category: 'Premium Light', mode: 'light', bg: '#ffffff', panel: '#f3f4ff', accent: '#4f46e5', accent2: '#111827', glow: 'rgba(79,70,229,.14)', text: '#111827' },
    { id: 'market-teal', name: 'Market Teal', category: 'Premium Light', mode: 'light', bg: '#ffffff', panel: '#eefcf8', accent: '#0f766e', accent2: '#10201d', glow: 'rgba(15,118,110,.14)', text: '#10201d' },
    { id: 'minimal-red-black', name: 'Minimal Red Black', category: 'Premium Light', mode: 'light', bg: '#ffffff', panel: '#f5f5f5', accent: '#e31b2f', accent2: '#111111', glow: 'rgba(227,27,47,.14)', text: '#111111' },
    { id: 'ivory-royale', name: 'Ivory Royale', category: 'Premium Light', mode: 'light', bg: '#fffef9', panel: '#f6f1e4', accent: '#a67c2e', accent2: '#1f2a44', glow: 'rgba(166,124,46,.16)', text: '#241d10' },
    { id: 'marble-sky', name: 'Marble Sky', category: 'Premium Light', mode: 'light', bg: '#ffffff', panel: '#eef3f9', accent: '#2f6fdf', accent2: '#0f2a52', glow: 'rgba(47,111,223,.14)', text: '#101c2c' },
    { id: 'champagne-cream', name: 'Champagne Cream', category: 'Premium Light', mode: 'light', bg: '#fffcf5', panel: '#f7eedd', accent: '#a07f18', accent2: '#3f4a5a', glow: 'rgba(201,162,39,.16)', text: '#2c2415' },
    { id: 'nautical-light', name: 'Nautical Light', category: 'Premium Light', mode: 'light', bg: '#ffffff', panel: '#edf2f7', accent: '#1d5b8c', accent2: '#e07a5f', glow: 'rgba(29,91,140,.14)', text: '#12212e' },
    { id: 'deriv-dark-red', name: 'Deriv Dark Red', category: 'Premium Dark', mode: 'dark', bg: '#08090b', panel: '#121417', accent: '#ff444f', accent2: '#f8fafc', glow: 'rgba(255,68,79,.18)', text: '#f8fafc' },
    { id: 'graphite-blue', name: 'Graphite Blue', category: 'Premium Dark', mode: 'dark', bg: '#070b12', panel: '#101827', accent: '#3b82f6', accent2: '#e5e7eb', glow: 'rgba(59,130,246,.18)', text: '#e5e7eb' },
    { id: 'wealth-green', name: 'Wealth Green', category: 'Premium Dark', mode: 'dark', bg: '#050b08', panel: '#101812', accent: '#10b981', accent2: '#ecfdf5', glow: 'rgba(16,185,129,.18)', text: '#ecfdf5' },
    { id: 'black-platinum', name: 'Black Platinum', category: 'Premium Dark', mode: 'dark', bg: '#070707', panel: '#141414', accent: '#94a3b8', accent2: '#f8fafc', glow: 'rgba(148,163,184,.18)', text: '#f8fafc' },
    { id: 'dark-gold', name: 'Dark Gold', category: 'Premium Dark', mode: 'dark', bg: '#0b0905', panel: '#171308', accent: '#f5b700', accent2: '#fff8e1', glow: 'rgba(245,183,0,.18)', text: '#fff8e1' },
    { id: 'cyber-teal', name: 'Cyber Teal', category: 'Premium Dark', mode: 'dark', bg: '#050b0c', panel: '#0d181a', accent: '#06b6d4', accent2: '#e0faff', glow: 'rgba(6,182,212,.18)', text: '#e0faff' },
    { id: 'red-velvet', name: 'Red Velvet', category: 'Premium Dark', mode: 'dark', bg: '#0c0507', panel: '#190c10', accent: '#e11d48', accent2: '#fff1f2', glow: 'rgba(225,29,72,.18)', text: '#fff1f2' },
    { id: 'indigo-pro', name: 'Indigo Pro', category: 'Premium Dark', mode: 'dark', bg: '#080713', panel: '#121026', accent: '#6366f1', accent2: '#eef2ff', glow: 'rgba(99,102,241,.18)', text: '#eef2ff' },
    { id: 'emerald-pro', name: 'Emerald Pro', category: 'Premium Dark', mode: 'dark', bg: '#050907', panel: '#0e1712', accent: '#059669', accent2: '#ecfdf5', glow: 'rgba(5,150,105,.18)', text: '#ecfdf5' },
    { id: 'black-red-elite', name: 'Black Red Elite', category: 'Premium Dark', mode: 'dark', bg: '#050505', panel: '#111111', accent: '#dc2626', accent2: '#f5f5f5', glow: 'rgba(220,38,38,.18)', text: '#f5f5f5' },
    { id: 'obsidian-gold', name: 'Obsidian Gold', category: 'Premium Dark', mode: 'dark', bg: '#0a0906', panel: '#161309', accent: '#d4af37', accent2: '#f2e8c9', glow: 'rgba(212,175,55,.18)', text: '#f7f1e1' },
    { id: 'noir-emerald', name: 'Noir Emerald', category: 'Premium Dark', mode: 'dark', bg: '#050a08', panel: '#0e1a14', accent: '#34d399', accent2: '#d1fae5', glow: 'rgba(52,211,153,.18)', text: '#ecfdf5' },
    { id: 'royal-sapphire', name: 'Royal Sapphire', category: 'Premium Dark', mode: 'dark', bg: '#060a14', panel: '#0d1628', accent: '#4f7cff', accent2: '#dbe4ff', glow: 'rgba(79,124,255,.2)', text: '#eef2ff' },
    { id: 'velvet-noir', name: 'Velvet Noir', category: 'Premium Dark', mode: 'dark', bg: '#0a0608', panel: '#1a1014', accent: '#b76e79', accent2: '#f4dcd8', glow: 'rgba(183,110,121,.2)', text: '#f9edef' },
    // --- Ultra-realistic material catalogue (research-backed, opt-in) ---
    // Liquid Glass: the Apple "Liquid Glass" language — surfaces read as real
    // glass: cool translucent-feeling tints over bright air (light) or smoked
    // panes with chromatic rim light (dark).
    { id: 'clear-pane', name: 'Clear Pane', category: 'Liquid Glass Light', mode: 'light', bg: '#fbfcfe', panel: '#eef1f8', accent: '#4f6bff', accent2: '#00b7d4', glow: 'rgba(79,107,255,.16)', text: '#10141f' },
    { id: 'prismatic-ice', name: 'Prismatic Ice', category: 'Liquid Glass Light', mode: 'light', bg: '#f9fbff', panel: '#ebf2fa', accent: '#7c5cff', accent2: '#0092c9', glow: 'rgba(124,92,255,.15)', text: '#12101f' },
    { id: 'frosted-linen', name: 'Frosted Linen', category: 'Liquid Glass Light', mode: 'light', bg: '#fafbfd', panel: '#eff2f6', accent: '#3b6fe0', accent2: '#8a5cf6', glow: 'rgba(59,111,224,.14)', text: '#131720' },
    { id: 'glasshouse', name: 'Glasshouse', category: 'Liquid Glass Light', mode: 'light', bg: '#f8fcfb', panel: '#e9f4f2', accent: '#0ea5a4', accent2: '#6366f1', glow: 'rgba(14,165,164,.15)', text: '#0f1d1c' },
    { id: 'crystal-bloom', name: 'Crystal Bloom', category: 'Liquid Glass Light', mode: 'light', bg: '#fdfbff', panel: '#f3edfa', accent: '#a24bd8', accent2: '#e0418f', glow: 'rgba(162,75,216,.15)', text: '#1b1024' },
    { id: 'aero-white', name: 'Aero White', category: 'Liquid Glass Light', mode: 'light', bg: '#ffffff', panel: '#f0f3f7', accent: '#2563eb', accent2: '#06b6d4', glow: 'rgba(37,99,235,.13)', text: '#0f172a' },
    { id: 'smoked-glass', name: 'Smoked Glass', category: 'Liquid Glass Dark', mode: 'dark', bg: '#0b0d12', panel: '#161a22', accent: '#5b8cff', accent2: '#22d3ee', glow: 'rgba(91,140,255,.2)', text: '#eef2fa' },
    { id: 'liquid-obsidian', name: 'Liquid Obsidian', category: 'Liquid Glass Dark', mode: 'dark', bg: '#08090c', panel: '#14161b', accent: '#7ba0ff', accent2: '#e2e8f0', glow: 'rgba(123,160,255,.16)', text: '#eef1f6' },
    { id: 'shadow-frost', name: 'Shadow Frost', category: 'Liquid Glass Dark', mode: 'dark', bg: '#0a0e13', panel: '#151c24', accent: '#38bdf8', accent2: '#a5f3fc', glow: 'rgba(56,189,248,.18)', text: '#e8f4fb' },
    { id: 'graphite-glass', name: 'Graphite Glass', category: 'Liquid Glass Dark', mode: 'dark', bg: '#0d0d0f', panel: '#191a1e', accent: '#2dd4bf', accent2: '#818cf8', glow: 'rgba(45,212,191,.16)', text: '#eef2f1' },
    { id: 'noir-crystal', name: 'Noir Crystal', category: 'Liquid Glass Dark', mode: 'dark', bg: '#09080d', panel: '#15131c', accent: '#a78bfa', accent2: '#f0abfc', glow: 'rgba(167,139,250,.18)', text: '#f2eefa' },
    { id: 'eclipse-glass', name: 'Eclipse Glass', category: 'Liquid Glass Dark', mode: 'dark', bg: '#0c0a09', panel: '#1a1715', accent: '#fbbf24', accent2: '#fb923c', glow: 'rgba(251,191,36,.16)', text: '#f7f1e8' },
    // Crystal Water: the see-through water family — bright sand-under-water
    // clarity in light mode, bioluminescent depth in dark mode.
    { id: 'crystal-lagoon', name: 'Crystal Lagoon', category: 'Crystal Water Light', mode: 'light', bg: '#f4fbfd', panel: '#e3f5f9', accent: '#07a0c3', accent2: '#00b398', glow: 'rgba(7,160,195,.18)', text: '#0b2f36' },
    { id: 'mountain-spring', name: 'Mountain Spring', category: 'Crystal Water Light', mode: 'light', bg: '#f7fcfd', panel: '#e6f4f7', accent: '#0b8fae', accent2: '#3ec9a7', glow: 'rgba(11,143,174,.17)', text: '#0c2b31' },
    { id: 'turquoise-shallows', name: 'Turquoise Shallows', category: 'Crystal Water Light', mode: 'light', bg: '#f5fdfc', panel: '#e2f7f4', accent: '#0aa793', accent2: '#0e86c0', glow: 'rgba(10,167,147,.17)', text: '#0c2e29' },
    { id: 'rain-window', name: 'Rain Window', category: 'Crystal Water Light', mode: 'light', bg: '#f8fafb', panel: '#e9eff3', accent: '#46749f', accent2: '#7fb6d9', glow: 'rgba(70,116,159,.16)', text: '#1a2530' },
    { id: 'freshwater-pearl', name: 'Freshwater Pearl', category: 'Crystal Water Light', mode: 'light', bg: '#fbfdfc', panel: '#edf7f2', accent: '#109c8a', accent2: '#5ea9dd', glow: 'rgba(16,156,138,.16)', text: '#0d2620' },
    { id: 'bahama-clear', name: 'Bahama Clear', category: 'Crystal Water Light', mode: 'light', bg: '#f6fcfe', panel: '#e4f6fa', accent: '#00a0cc', accent2: '#0aa88f', glow: 'rgba(0,160,204,.18)', text: '#0b2b33' },
    { id: 'bioluminescent-bay', name: 'Bioluminescent Bay', category: 'Crystal Water Dark', mode: 'dark', bg: '#02090d', panel: '#06181f', accent: '#2ff3d0', accent2: '#58c7f3', glow: 'rgba(47,243,208,.2)', text: '#e6fbf7' },
    { id: 'marianas-deep', name: 'Marianas Deep', category: 'Crystal Water Dark', mode: 'dark', bg: '#01060b', panel: '#041320', accent: '#00b4e6', accent2: '#7dd3fc', glow: 'rgba(0,180,230,.2)', text: '#e4f7ff' },
    { id: 'black-lagoon', name: 'Black Lagoon', category: 'Crystal Water Dark', mode: 'dark', bg: '#040a08', panel: '#0a1a15', accent: '#19d3a2', accent2: '#9ae66e', glow: 'rgba(25,211,162,.2)', text: '#e8fdf5' },
    { id: 'deep-current', name: 'Deep Current', category: 'Crystal Water Dark', mode: 'dark', bg: '#020b12', panel: '#06192a', accent: '#3b82f6', accent2: '#22d3ee', glow: 'rgba(59,130,246,.2)', text: '#e8f2fc' },
    { id: 'midnight-well', name: 'Midnight Well', category: 'Crystal Water Dark', mode: 'dark', bg: '#030711', panel: '#0a1220', accent: '#5eead4', accent2: '#94a3b8', glow: 'rgba(94,234,212,.18)', text: '#ecf7f5' },
    { id: 'blue-hole', name: 'Blue Hole', category: 'Crystal Water Dark', mode: 'dark', bg: '#010a14', panel: '#031527', accent: '#0ea5e9', accent2: '#67e8f9', glow: 'rgba(14,165,233,.2)', text: '#e6f6ff' },
    // Aurora: borealis realism — mint/teal core light with violet edge glow,
    // pastel daylight curtains in light mode, full night-sky displays in dark.
    { id: 'polar-dawn', name: 'Polar Dawn', category: 'Aurora Light', mode: 'light', bg: '#f8fbfd', panel: '#e9f3f6', accent: '#0f9b8e', accent2: '#7c6ff0', glow: 'rgba(15,155,142,.16)', text: '#10262b' },
    { id: 'pastel-aurora', name: 'Pastel Aurora', category: 'Aurora Light', mode: 'light', bg: '#fbfbfe', panel: '#eef0fa', accent: '#6d67e4', accent2: '#0d9488', glow: 'rgba(109,103,228,.15)', text: '#191627' },
    { id: 'morning-borealis', name: 'Morning Borealis', category: 'Aurora Light', mode: 'light', bg: '#f9fcfc', panel: '#eaf5f1', accent: '#0ea47f', accent2: '#818cf8', glow: 'rgba(14,164,127,.16)', text: '#0f2a22' },
    { id: 'arctic-prism', name: 'Arctic Prism', category: 'Aurora Light', mode: 'light', bg: '#f8fbff', panel: '#e9f1fa', accent: '#7c3aed', accent2: '#06b6d4', glow: 'rgba(124,58,237,.14)', text: '#131c2e' },
    { id: 'spring-aurora', name: 'Spring Aurora', category: 'Aurora Light', mode: 'light', bg: '#fafdfa', panel: '#ecf8ee', accent: '#18a35c', accent2: '#a855f7', glow: 'rgba(24,163,92,.15)', text: '#10261a' },
    { id: 'dawn-veil', name: 'Dawn Veil', category: 'Aurora Light', mode: 'light', bg: '#fdfbf9', panel: '#f6ecf3', accent: '#d94f8c', accent2: '#0ea5a4', glow: 'rgba(217,79,140,.15)', text: '#2b1522' },
    { id: 'northern-lights', name: 'Northern Lights', category: 'Aurora Dark', mode: 'dark', bg: '#04070d', panel: '#0b1420', accent: '#2fe6a8', accent2: '#8b7cf6', glow: 'rgba(47,230,168,.2)', text: '#e8fff5' },
    { id: 'aurora-green', name: 'Aurora Green', category: 'Aurora Dark', mode: 'dark', bg: '#030907', panel: '#0a1a12', accent: '#4ade80', accent2: '#22d3ee', glow: 'rgba(74,222,128,.18)', text: '#ecfdf3' },
    { id: 'crimson-aurora', name: 'Crimson Aurora', category: 'Aurora Dark', mode: 'dark', bg: '#0a0409', panel: '#1a0b16', accent: '#fb4570', accent2: '#c084fc', glow: 'rgba(251,69,112,.2)', text: '#ffeef4' },
    { id: 'icelandic-night', name: 'Icelandic Night', category: 'Aurora Dark', mode: 'dark', bg: '#050810', panel: '#0d1526', accent: '#38bdf8', accent2: '#34d399', glow: 'rgba(56,189,248,.18)', text: '#e9f4ff' },
    { id: 'solar-storm', name: 'Solar Storm', category: 'Aurora Dark', mode: 'dark', bg: '#0b0603', panel: '#1c0f06', accent: '#fb923c', accent2: '#facc15', glow: 'rgba(251,146,60,.2)', text: '#fff3e6' },
    { id: 'polar-night', name: 'Polar Night', category: 'Aurora Dark', mode: 'dark', bg: '#03060c', panel: '#0a101c', accent: '#8ab4e8', accent2: '#cbd5e1', glow: 'rgba(138,180,232,.16)', text: '#e9eef7' },
    // Cosmic: space realism — nebula dawns and stardust pearls in light mode,
    // deep-space voids, event horizons and galaxy roses in dark mode.
    { id: 'nebula-dawn', name: 'Nebula Dawn', category: 'Cosmic Light', mode: 'light', bg: '#fbf9fe', panel: '#f1eafb', accent: '#9333ea', accent2: '#ec4899', glow: 'rgba(147,51,234,.14)', text: '#241432' },
    { id: 'stardust-pearl', name: 'Stardust Pearl', category: 'Cosmic Light', mode: 'light', bg: '#fcfcfd', panel: '#f0f1f5', accent: '#6366f1', accent2: '#94a3b8', glow: 'rgba(99,102,241,.13)', text: '#171a24' },
    { id: 'comet-trail', name: 'Comet Trail', category: 'Cosmic Light', mode: 'light', bg: '#f9fbff', panel: '#eaf1fc', accent: '#2563eb', accent2: '#0891b2', glow: 'rgba(37,99,235,.14)', text: '#101b2e' },
    { id: 'lunar-halo', name: 'Lunar Halo', category: 'Cosmic Light', mode: 'light', bg: '#fbfbfc', panel: '#eef0f2', accent: '#5c6f96', accent2: '#f59e0b', glow: 'rgba(100,116,139,.15)', text: '#16181d' },
    { id: 'solaris', name: 'Solaris', category: 'Cosmic Light', mode: 'light', bg: '#fffdf7', panel: '#fdf3dc', accent: '#d97706', accent2: '#dc2626', glow: 'rgba(217,119,6,.16)', text: '#2b1d07' },
    { id: 'orbit-silver', name: 'Orbit Silver', category: 'Cosmic Light', mode: 'light', bg: '#fafbfc', panel: '#edf0f3', accent: '#0e7490', accent2: '#64748b', glow: 'rgba(14,116,144,.14)', text: '#131c1f' },
    { id: 'deep-space', name: 'Deep Space', category: 'Cosmic Dark', mode: 'dark', bg: '#05060a', panel: '#0d0f16', accent: '#818cf8', accent2: '#22d3ee', glow: 'rgba(129,140,248,.18)', text: '#eef0fb' },
    { id: 'nebula-core', name: 'Nebula Core', category: 'Cosmic Dark', mode: 'dark', bg: '#0a0512', panel: '#170b28', accent: '#c026d3', accent2: '#8b5cf6', glow: 'rgba(192,38,211,.2)', text: '#f9ecff' },
    { id: 'event-horizon', name: 'Event Horizon', category: 'Cosmic Dark', mode: 'dark', bg: '#030304', panel: '#0c0c10', accent: '#f59e0b', accent2: '#ef4444', glow: 'rgba(245,158,11,.18)', text: '#f7f3ea' },
    { id: 'galaxy-rose', name: 'Galaxy Rose', category: 'Cosmic Dark', mode: 'dark', bg: '#0b0508', panel: '#190d13', accent: '#fb7185', accent2: '#c084fc', glow: 'rgba(251,113,133,.2)', text: '#ffeef2' },
    { id: 'pulsar-violet', name: 'Pulsar Violet', category: 'Cosmic Dark', mode: 'dark', bg: '#06040f', panel: '#100b22', accent: '#a78bfa', accent2: '#22d3ee', glow: 'rgba(167,139,250,.2)', text: '#f1ecff' },
    { id: 'dark-matter', name: 'Dark Matter', category: 'Cosmic Dark', mode: 'dark', bg: '#07080a', panel: '#101318', accent: '#34d399', accent2: '#818cf8', glow: 'rgba(52,211,153,.16)', text: '#ecf2f0' },
    // City Lights: metropolis realism — clean daylight skylines in light mode,
    // Tokyo-night neon districts and owl-dark towers in dark mode.
    { id: 'morning-metropolis', name: 'Morning Metropolis', category: 'City Lights Light', mode: 'light', bg: '#fafbfc', panel: '#edf0f4', accent: '#e11d48', accent2: '#0ea5e9', glow: 'rgba(225,29,72,.14)', text: '#16191f' },
    { id: 'skyline-day', name: 'Skyline Day', category: 'City Lights Light', mode: 'light', bg: '#f9fcfe', panel: '#e9f2f8', accent: '#0369a1', accent2: '#f59e0b', glow: 'rgba(3,105,161,.15)', text: '#0e2233' },
    { id: 'urban-marble', name: 'Urban Marble', category: 'City Lights Light', mode: 'light', bg: '#fbfbfa', panel: '#f0f0ec', accent: '#3f3f46', accent2: '#ca8a04', glow: 'rgba(63,63,70,.12)', text: '#1a1a1e' },
    { id: 'city-park', name: 'City Park', category: 'City Lights Light', mode: 'light', bg: '#fafcf9', panel: '#ecf4e8', accent: '#16a34a', accent2: '#0ea5e9', glow: 'rgba(22,163,74,.14)', text: '#122616' },
    { id: 'boulevard-light', name: 'Boulevard Light', category: 'City Lights Light', mode: 'light', bg: '#fcfbf9', panel: '#f2eee8', accent: '#b45309', accent2: '#1d4ed8', glow: 'rgba(180,83,9,.14)', text: '#241c12' },
    { id: 'harbor-light', name: 'Harbor Light', category: 'City Lights Light', mode: 'light', bg: '#f9fbfc', panel: '#e8f0f4', accent: '#0e7490', accent2: '#dc2626', glow: 'rgba(14,116,144,.15)', text: '#0e2129' },
    { id: 'tokyo-night', name: 'Tokyo Night', category: 'City Lights Dark', mode: 'dark', bg: '#0d0f17', panel: '#171a26', accent: '#7aa2f7', accent2: '#bb9af7', glow: 'rgba(122,162,247,.2)', text: '#dfe4ff' },
    { id: 'neon-district', name: 'Neon District', category: 'City Lights Dark', mode: 'dark', bg: '#0b0710', panel: '#170e20', accent: '#e879f9', accent2: '#22d3ee', glow: 'rgba(232,121,249,.2)', text: '#f6ecff' },
    { id: 'shibuya-glow', name: 'Shibuya Glow', category: 'City Lights Dark', mode: 'dark', bg: '#0d0a12', panel: '#181223', accent: '#c026d3', accent2: '#38bdf8', glow: 'rgba(192,38,211,.2)', text: '#f4ebff' },
    { id: 'downtown-dusk', name: 'Downtown Dusk', category: 'City Lights Dark', mode: 'dark', bg: '#0e0b09', panel: '#1c1613', accent: '#fb923c', accent2: '#fbbf24', glow: 'rgba(251,146,60,.18)', text: '#fdf1e3' },
    { id: 'midnight-metropolis', name: 'Midnight Metropolis', category: 'City Lights Dark', mode: 'dark', bg: '#07080c', panel: '#101219', accent: '#60a5fa', accent2: '#f472b6', glow: 'rgba(96,165,250,.18)', text: '#e8ecf8' },
    { id: 'night-owl', name: 'Night Owl', category: 'City Lights Dark', mode: 'dark', bg: '#061426', panel: '#0d2033', accent: '#82aaff', accent2: '#7fdbca', glow: 'rgba(130,170,255,.18)', text: '#d6deeb' },
    // Arctic: nordic frost realism — glacier daylight in light mode, polar
    // night, blue hour and frozen fjords in dark mode.
    { id: 'polar-day', name: 'Polar Day', category: 'Arctic Light', mode: 'light', bg: '#f9fbfd', panel: '#e9eff5', accent: '#3a6ea5', accent2: '#14b8a6', glow: 'rgba(58,110,165,.15)', text: '#1c2a38' },
    { id: 'glacier-white', name: 'Glacier White', category: 'Arctic Light', mode: 'light', bg: '#fcfdfe', panel: '#eff4f8', accent: '#3f86bb', accent2: '#2aa5a5', glow: 'rgba(63,134,187,.14)', text: '#14293a' },
    { id: 'snowfall', name: 'Snowfall', category: 'Arctic Light', mode: 'light', bg: '#fcfcfd', panel: '#f1f3f6', accent: '#566a94', accent2: '#0ea5e9', glow: 'rgba(86,106,148,.13)', text: '#1a2029' },
    { id: 'ice-shelf', name: 'Ice Shelf', category: 'Arctic Light', mode: 'light', bg: '#f8fcfd', panel: '#e6f2f6', accent: '#0891b2', accent2: '#14b8a6', glow: 'rgba(8,145,178,.15)', text: '#0e2833' },
    { id: 'winter-frost', name: 'Winter Frost', category: 'Arctic Light', mode: 'light', bg: '#fafcfe', panel: '#ecf3f9', accent: '#5273cf', accent2: '#0ea5e9', glow: 'rgba(82,115,207,.14)', text: '#17233a' },
    { id: 'alpine-air', name: 'Alpine Air', category: 'Arctic Light', mode: 'light', bg: '#f9fcfa', panel: '#eaf3ee', accent: '#0d9488', accent2: '#64748b', glow: 'rgba(13,148,136,.15)', text: '#12261f' },
    { id: 'nordic-night', name: 'Nordic Night', category: 'Arctic Dark', mode: 'dark', bg: '#10141b', panel: '#1a2029', accent: '#88c0d0', accent2: '#a3be8c', glow: 'rgba(136,192,208,.18)', text: '#e8edf4' },
    { id: 'polar-dark', name: 'Polar Dark', category: 'Arctic Dark', mode: 'dark', bg: '#05080c', panel: '#0d141c', accent: '#6cb6e8', accent2: '#94a3b8', glow: 'rgba(108,182,232,.18)', text: '#e6f0f8' },
    { id: 'blue-hour', name: 'Blue Hour', category: 'Arctic Dark', mode: 'dark', bg: '#080d18', panel: '#101827', accent: '#5c7cfa', accent2: '#7dd3fc', glow: 'rgba(92,124,250,.2)', text: '#e7ecfb' },
    { id: 'frozen-fjord', name: 'Frozen Fjord', category: 'Arctic Dark', mode: 'dark', bg: '#071013', panel: '#0e1c21', accent: '#2fb5aa', accent2: '#93c5fd', glow: 'rgba(47,181,170,.18)', text: '#e6f4f2' },
    { id: 'arctic-storm', name: 'Arctic Storm', category: 'Arctic Dark', mode: 'dark', bg: '#0a0c0f', panel: '#14171c', accent: '#8ba7c7', accent2: '#e2e8f0', glow: 'rgba(139,167,199,.16)', text: '#eaeff5' },
    { id: 'iceberg-night', name: 'Iceberg Night', category: 'Arctic Dark', mode: 'dark', bg: '#04090e', panel: '#0a1620', accent: '#5fd4e8', accent2: '#a5b4fc', glow: 'rgba(95,212,232,.18)', text: '#e6f7fb' },
    // Pastel: milky softness — macaron and cream tints in light mode, latte
    // and plum velvets in dark mode; always gentle, never washed out.
    { id: 'macaron-mint', name: 'Macaron Mint', category: 'Pastel Light', mode: 'light', bg: '#f6fcf9', panel: '#e6f6ee', accent: '#2fa48b', accent2: '#9d6fe0', glow: 'rgba(47,164,139,.15)', text: '#1c2b26' },
    { id: 'peach-cream', name: 'Peach Cream', category: 'Pastel Light', mode: 'light', bg: '#fffaf5', panel: '#ffeede', accent: '#e06537', accent2: '#6f94dd', glow: 'rgba(224,101,55,.15)', text: '#2f1d15' },
    { id: 'lavender-milk', name: 'Lavender Milk', category: 'Pastel Light', mode: 'light', bg: '#fbfaff', panel: '#f0eafa', accent: '#7f63d4', accent2: '#de6f9e', glow: 'rgba(127,99,212,.14)', text: '#251c33' },
    { id: 'sky-chiffon', name: 'Sky Chiffon', category: 'Pastel Light', mode: 'light', bg: '#f7fbfe', panel: '#e6f2fb', accent: '#3a8ecf', accent2: '#e08f3f', glow: 'rgba(58,142,207,.14)', text: '#142433' },
    { id: 'butter-cream', name: 'Butter Cream', category: 'Pastel Light', mode: 'light', bg: '#fefdf5', panel: '#faf3da', accent: '#b3862a', accent2: '#7c9a43', glow: 'rgba(179,134,42,.15)', text: '#292211' },
    { id: 'rose-quartz', name: 'Rose Quartz', category: 'Pastel Light', mode: 'light', bg: '#fefafa', panel: '#f9ebf0', accent: '#cf4a77', accent2: '#8b6fd8', glow: 'rgba(207,74,119,.15)', text: '#2e1620' },
    { id: 'latte-noir', name: 'Latte Noir', category: 'Pastel Dark', mode: 'dark', bg: '#131009', panel: '#1e1913', accent: '#d69a54', accent2: '#8fb573', glow: 'rgba(214,154,84,.18)', text: '#f3ead9' },
    { id: 'midnight-macaron', name: 'Midnight Macaron', category: 'Pastel Dark', mode: 'dark', bg: '#10121f', panel: '#191c2e', accent: '#9182e8', accent2: '#efa9c4', glow: 'rgba(145,130,232,.18)', text: '#e9ebfa' },
    { id: 'mocha-cloud', name: 'Mocha Cloud', category: 'Pastel Dark', mode: 'dark', bg: '#131110', panel: '#1d1a18', accent: '#c09a72', accent2: '#d9c9b8', glow: 'rgba(192,154,114,.16)', text: '#f2ebe4' },
    { id: 'plum-velvet', name: 'Plum Velvet', category: 'Pastel Dark', mode: 'dark', bg: '#130b16', panel: '#1f1224', accent: '#bd6fc4', accent2: '#df9fb6', glow: 'rgba(189,111,196,.18)', text: '#f6ecf5' },
    { id: 'dreamy-slate', name: 'Dreamy Slate', category: 'Pastel Dark', mode: 'dark', bg: '#0f1216', panel: '#181c22', accent: '#7ba0d0', accent2: '#c5a0e0', glow: 'rgba(123,160,208,.16)', text: '#e7ecf3' },
    { id: 'candy-fog', name: 'Candy Fog', category: 'Pastel Dark', mode: 'dark', bg: '#121019', panel: '#1b1824', accent: '#dd7fa0', accent2: '#7ccfd4', glow: 'rgba(221,127,160,.16)', text: '#f4eef4' },
    // Golden Hour: sun realism — apricot dawns and honey light in light mode,
    // dusk ambers, campfire embers and bronze horizons in dark mode.
    { id: 'sunrise-glow', name: 'Sunrise Glow', category: 'Golden Hour Light', mode: 'light', bg: '#fffbf5', panel: '#ffefdb', accent: '#e0632b', accent2: '#c22a63', glow: 'rgba(224,99,43,.16)', text: '#2d1a0e' },
    { id: 'apricot-dawn', name: 'Apricot Dawn', category: 'Golden Hour Light', mode: 'light', bg: '#fffcf6', panel: '#ffedd6', accent: '#d5811f', accent2: '#8a5fc0', glow: 'rgba(213,129,31,.16)', text: '#2a1d0d' },
    { id: 'amber-morning', name: 'Amber Morning', category: 'Golden Hour Light', mode: 'light', bg: '#fffcf2', panel: '#fdf0d1', accent: '#b3861b', accent2: '#d05243', glow: 'rgba(179,134,27,.15)', text: '#281f0a' },
    { id: 'honey-light', name: 'Honey Light', category: 'Golden Hour Light', mode: 'light', bg: '#fffdf4', panel: '#fbf2d7', accent: '#9c741c', accent2: '#2f7f6d', glow: 'rgba(156,116,28,.15)', text: '#25200e' },
    { id: 'peach-sunset', name: 'Peach Sunset', category: 'Golden Hour Light', mode: 'light', bg: '#fffaf7', panel: '#ffeadf', accent: '#df5676', accent2: '#7f66d4', glow: 'rgba(223,86,118,.15)', text: '#2e1813' },
    { id: 'golden-meadow', name: 'Golden Meadow', category: 'Golden Hour Light', mode: 'light', bg: '#fcfdf4', panel: '#eff4d8', accent: '#5f8a1a', accent2: '#b7791f', glow: 'rgba(95,138,26,.15)', text: '#1f250d' },
    { id: 'dusk-amber', name: 'Dusk Amber', category: 'Golden Hour Dark', mode: 'dark', bg: '#0f0b07', panel: '#1d150c', accent: '#f2a33c', accent2: '#ffd98a', glow: 'rgba(242,163,60,.18)', text: '#fdf0dd' },
    { id: 'sunset-boulevard', name: 'Sunset Boulevard', category: 'Golden Hour Dark', mode: 'dark', bg: '#110a0f', panel: '#20141b', accent: '#ee5f88', accent2: '#f5b96a', glow: 'rgba(238,95,136,.18)', text: '#fdeef3' },
    { id: 'campfire-ember', name: 'Campfire Ember', category: 'Golden Hour Dark', mode: 'dark', bg: '#0d0806', panel: '#1a100b', accent: '#fc7a38', accent2: '#ffc46b', glow: 'rgba(252,122,56,.2)', text: '#fff0e4' },
    { id: 'savanna-dusk', name: 'Savanna Dusk', category: 'Golden Hour Dark', mode: 'dark', bg: '#0e0c07', panel: '#1b1710', accent: '#d5a03e', accent2: '#e0865c', glow: 'rgba(213,160,62,.18)', text: '#f8f0dc' },
    { id: 'bronze-horizon', name: 'Bronze Horizon', category: 'Golden Hour Dark', mode: 'dark', bg: '#0e0906', panel: '#1c130c', accent: '#c98a4e', accent2: '#f2c894', glow: 'rgba(201,138,78,.18)', text: '#f8efe2' },
    { id: 'twilight-gold', name: 'Twilight Gold', category: 'Golden Hour Dark', mode: 'dark', bg: '#0c0a13', panel: '#171422', accent: '#deb14e', accent2: '#9c8cf0', glow: 'rgba(222,177,78,.18)', text: '#f6f0da' },
    // Forest: botanical realism — moss, ferns and eucalyptus mornings in light
    // mode, deep woods, redwood nights and jungle canopies in dark mode.
    { id: 'morning-moss', name: 'Morning Moss', category: 'Forest Light', mode: 'light', bg: '#f9fcf7', panel: '#eaf2e0', accent: '#527d28', accent2: '#2e7f6e', glow: 'rgba(82,125,40,.15)', text: '#1a2411' },
    { id: 'eucalyptus', name: 'Eucalyptus', category: 'Forest Light', mode: 'light', bg: '#f8fbfa', panel: '#e6f0ec', accent: '#37886c', accent2: '#5f93ae', glow: 'rgba(55,136,108,.15)', text: '#12241d' },
    { id: 'fern-valley', name: 'Fern Valley', category: 'Forest Light', mode: 'light', bg: '#fafcf8', panel: '#ebf3e4', accent: '#3d7c39', accent2: '#b0893f', glow: 'rgba(61,124,57,.15)', text: '#16220f' },
    { id: 'pine-grove', name: 'Pine Grove', category: 'Forest Light', mode: 'light', bg: '#f7faf9', panel: '#e4eeea', accent: '#1e6e58', accent2: '#7e9cae', glow: 'rgba(30,110,88,.15)', text: '#0f2019' },
    { id: 'bamboo-grove', name: 'Bamboo Grove', category: 'Forest Light', mode: 'light', bg: '#fbfdf6', panel: '#eef4dc', accent: '#6d8d20', accent2: '#c39a26', glow: 'rgba(109,141,32,.15)', text: '#21260c' },
    { id: 'greenhouse', name: 'Greenhouse', category: 'Forest Light', mode: 'light', bg: '#fafcf9', panel: '#ecf4ea', accent: '#2c8b56', accent2: '#d07f38', glow: 'rgba(44,139,86,.15)', text: '#10231a' },
    { id: 'deep-woods', name: 'Deep Woods', category: 'Forest Dark', mode: 'dark', bg: '#060a07', panel: '#0d1710', accent: '#45bd77', accent2: '#9db884', glow: 'rgba(69,189,119,.18)', text: '#e9f4ec' },
    { id: 'redwood-night', name: 'Redwood Night', category: 'Forest Dark', mode: 'dark', bg: '#0a0705', panel: '#170f0b', accent: '#d47442', accent2: '#7cb069', glow: 'rgba(212,116,66,.18)', text: '#f8ede2' },
    { id: 'jungle-canopy', name: 'Jungle Canopy', category: 'Forest Dark', mode: 'dark', bg: '#040a06', panel: '#0a1810', accent: '#25c560', accent2: '#e3b21f', glow: 'rgba(37,197,96,.2)', text: '#e9f9ee' },
    { id: 'mossy-stone', name: 'Mossy Stone', category: 'Forest Dark', mode: 'dark', bg: '#090b08', panel: '#131712', accent: '#93b183', accent2: '#c6c0a6', glow: 'rgba(147,177,131,.16)', text: '#eef2ea' },
    { id: 'forest-mist', name: 'Forest Mist', category: 'Forest Dark', mode: 'dark', bg: '#080d0b', panel: '#101a16', accent: '#6cc5aa', accent2: '#a5c3b6', glow: 'rgba(108,197,170,.16)', text: '#e9f5f0' },
    { id: 'evergreen-noir', name: 'Evergreen Noir', category: 'Forest Dark', mode: 'dark', bg: '#05080a', panel: '#0c1418', accent: '#2fa392', accent2: '#8db1c7', glow: 'rgba(47,163,146,.18)', text: '#e8f2f4' },
    // Sakura: blossom realism — cherry, wisteria and peony gardens in light
    // mode, midnight sakura and yozakura lantern nights in dark mode.
    { id: 'cherry-blossom', name: 'Cherry Blossom', category: 'Sakura Light', mode: 'light', bg: '#fffbfc', panel: '#ffecf2', accent: '#dd4478', accent2: '#5868d4', glow: 'rgba(221,68,120,.15)', text: '#2b1220' },
    { id: 'wisteria', name: 'Wisteria', category: 'Sakura Light', mode: 'light', bg: '#fbfaff', panel: '#efe9fb', accent: '#8563d0', accent2: '#cf5f90', glow: 'rgba(133,99,208,.15)', text: '#221733' },
    { id: 'peony-garden', name: 'Peony Garden', category: 'Sakura Light', mode: 'light', bg: '#fffbfa', panel: '#ffebe8', accent: '#d54d5a', accent2: '#986fd0', glow: 'rgba(213,77,90,.15)', text: '#2c1214' },
    { id: 'plum-wine', name: 'Plum Wine', category: 'Sakura Light', mode: 'light', bg: '#fdf9fb', panel: '#f5e6ef', accent: '#a23f78', accent2: '#d68a3f', glow: 'rgba(162,63,120,.15)', text: '#271019' },
    { id: 'blush-petal', name: 'Blush Petal', category: 'Sakura Light', mode: 'light', bg: '#fffcfb', panel: '#ffeee9', accent: '#dd6757', accent2: '#889fd6', glow: 'rgba(221,103,87,.15)', text: '#2e1a14' },
    { id: 'orchid-mist', name: 'Orchid Mist', category: 'Sakura Light', mode: 'light', bg: '#fdfbff', panel: '#f4ecfa', accent: '#aa5bd0', accent2: '#5cb6d2', glow: 'rgba(170,91,208,.15)', text: '#241229' },
    { id: 'midnight-sakura', name: 'Midnight Sakura', category: 'Sakura Dark', mode: 'dark', bg: '#0d060c', panel: '#180c16', accent: '#f087b6', accent2: '#9d8cf0', glow: 'rgba(240,135,182,.18)', text: '#fbe9f2' },
    { id: 'yozakura', name: 'Yozakura', category: 'Sakura Dark', mode: 'dark', bg: '#080a12', panel: '#111524', accent: '#e69ec6', accent2: '#7caee6', glow: 'rgba(230,156,198,.18)', text: '#ece9f5' },
    { id: 'moon-blossom', name: 'Moon Blossom', category: 'Sakura Dark', mode: 'dark', bg: '#0a0a0d', panel: '#14141a', accent: '#d69dbe', accent2: '#a5bee0', glow: 'rgba(214,157,190,.16)', text: '#f2ecf2' },
    { id: 'velvet-plum', name: 'Velvet Plum', category: 'Sakura Dark', mode: 'dark', bg: '#0e060d', panel: '#190d18', accent: '#c062a4', accent2: '#dea24f', glow: 'rgba(192,98,164,.18)', text: '#f8e9f3' },
    { id: 'night-peony', name: 'Night Peony', category: 'Sakura Dark', mode: 'dark', bg: '#0d0508', panel: '#180c11', accent: '#dc587a', accent2: '#988cf0', glow: 'rgba(220,88,122,.18)', text: '#fbe9ee' },
    { id: 'kyoto-dusk', name: 'Kyoto Dusk', category: 'Sakura Dark', mode: 'dark', bg: '#0b0710', panel: '#161020', accent: '#ad83de', accent2: '#e58a5a', glow: 'rgba(173,131,222,.18)', text: '#f2eaf8' },
    // Desert: arid realism — dune sands, canyon clays and palm-springs teal in
    // light mode, mirage dusks and mojave moons in dark mode.
    { id: 'dune-sand', name: 'Dune Sand', category: 'Desert Light', mode: 'light', bg: '#fdfaf3', panel: '#f4ead6', accent: '#b07228', accent2: '#2e7e8e', glow: 'rgba(176,114,40,.15)', text: '#2b1f0e' },
    { id: 'desert-oasis', name: 'Desert Oasis', category: 'Desert Light', mode: 'light', bg: '#f9fcfa', panel: '#e4f0ea', accent: '#2c8870', accent2: '#c68a3a', glow: 'rgba(44,136,112,.15)', text: '#0f251c' },
    { id: 'canyon-clay', name: 'Canyon Clay', category: 'Desert Light', mode: 'light', bg: '#fdf9f5', panel: '#f6e8dc', accent: '#bc5a3a', accent2: '#6f7fd8', glow: 'rgba(188,90,58,.15)', text: '#2b180e' },
    { id: 'saffron-dunes', name: 'Saffron Dunes', category: 'Desert Light', mode: 'light', bg: '#fffbf0', panel: '#f9efd2', accent: '#c4871f', accent2: '#2f7e6c', glow: 'rgba(196,135,31,.16)', text: '#2b2008' },
    { id: 'terracotta-sun', name: 'Terracotta Sun', category: 'Desert Light', mode: 'light', bg: '#fdf8f4', panel: '#f7e9de', accent: '#c96a4e', accent2: '#4d8dae', glow: 'rgba(201,106,78,.15)', text: '#2c1a10' },
    { id: 'palm-springs', name: 'Palm Springs', category: 'Desert Light', mode: 'light', bg: '#fcfaf4', panel: '#f1ecd9', accent: '#289b8d', accent2: '#e56f51', glow: 'rgba(40,155,141,.15)', text: '#262218' },
    { id: 'desert-night', name: 'Desert Night', category: 'Desert Dark', mode: 'dark', bg: '#0b0806', panel: '#171009', accent: '#dda256', accent2: '#7cc2c2', glow: 'rgba(221,162,86,.18)', text: '#f8efe0' },
    { id: 'mirage-dusk', name: 'Mirage Dusk', category: 'Desert Dark', mode: 'dark', bg: '#0c0709', panel: '#180e12', accent: '#d5789a', accent2: '#e5a45a', glow: 'rgba(213,120,154,.18)', text: '#f9ecf0' },
    { id: 'amber-dunes', name: 'Amber Dunes', category: 'Desert Dark', mode: 'dark', bg: '#0d0906', panel: '#191209', accent: '#d58a3a', accent2: '#a5c2ae', glow: 'rgba(213,138,58,.18)', text: '#f9f0e0' },
    { id: 'bedouin-night', name: 'Bedouin Night', category: 'Desert Dark', mode: 'dark', bg: '#080907', panel: '#121511', accent: '#b3a348', accent2: '#7da6b6', glow: 'rgba(179,163,72,.16)', text: '#f2f0e4' },
    { id: 'mojave-moon', name: 'Mojave Moon', category: 'Desert Dark', mode: 'dark', bg: '#07090c', panel: '#101519', accent: '#8badd0', accent2: '#d6c6a6', glow: 'rgba(139,173,208,.16)', text: '#eaeff4' },
    { id: 'canyon-dusk', name: 'Canyon Dusk', category: 'Desert Dark', mode: 'dark', bg: '#0c0705', panel: '#170e0a', accent: '#c86f4a', accent2: '#8b7fd6', glow: 'rgba(200,111,74,.18)', text: '#f9ece2' },
    // Royal Luxe: interior-design realism — rose gold silk and burgundy velvet
    // in light mode, obsidian rose, bronze noir and midnight leather in dark.
    { id: 'rose-gold-silk', name: 'Rose Gold Silk', category: 'Royal Luxe Light', mode: 'light', bg: '#fffbf9', panel: '#f9ebe4', accent: '#b56e56', accent2: '#3f5c8e', glow: 'rgba(181,110,86,.15)', text: '#2b1712' },
    { id: 'champagne-silk', name: 'Champagne Silk', category: 'Royal Luxe Light', mode: 'light', bg: '#fffdf6', panel: '#f7eeda', accent: '#a4842c', accent2: '#2f5d8a', glow: 'rgba(164,132,44,.15)', text: '#29200c' },
    { id: 'silk-platinum', name: 'Silk Platinum', category: 'Royal Luxe Light', mode: 'light', bg: '#fbfcfd', panel: '#eef1f4', accent: '#56687c', accent2: '#ad8a55', glow: 'rgba(86,104,124,.14)', text: '#161b22' },
    { id: 'burgundy-blush', name: 'Burgundy Blush', category: 'Royal Luxe Light', mode: 'light', bg: '#fffbfa', panel: '#f7e8e8', accent: '#9e2d44', accent2: '#c39a26', glow: 'rgba(158,45,68,.15)', text: '#261012' },
    { id: 'bronze-leather', name: 'Bronze Leather', category: 'Royal Luxe Light', mode: 'light', bg: '#fcfaf6', panel: '#f0e9dc', accent: '#87592a', accent2: '#2e6f66', glow: 'rgba(135,89,42,.15)', text: '#221a0e' },
    { id: 'marble-ivory', name: 'Marble Ivory', category: 'Royal Luxe Light', mode: 'light', bg: '#fdfdfb', panel: '#f2f2ec', accent: '#2e5d88', accent2: '#b0862a', glow: 'rgba(46,93,136,.14)', text: '#16181a' },
    { id: 'obsidian-rose', name: 'Obsidian Rose', category: 'Royal Luxe Dark', mode: 'dark', bg: '#0b0708', panel: '#161011', accent: '#dc8a9a', accent2: '#d2ae6a', glow: 'rgba(220,138,154,.18)', text: '#f9ecef' },
    { id: 'royal-burgundy', name: 'Royal Burgundy', category: 'Royal Luxe Dark', mode: 'dark', bg: '#0d0508', panel: '#180b10', accent: '#bf4564', accent2: '#d2ae6a', glow: 'rgba(191,69,100,.2)', text: '#f9e9ee' },
    { id: 'bronze-noir', name: 'Bronze Noir', category: 'Royal Luxe Dark', mode: 'dark', bg: '#0a0806', panel: '#15100b', accent: '#c9985a', accent2: '#7daea6', glow: 'rgba(201,152,90,.18)', text: '#f7f0e2' },
    { id: 'midnight-leather', name: 'Midnight Leather', category: 'Royal Luxe Dark', mode: 'dark', bg: '#090807', panel: '#12100e', accent: '#a5804e', accent2: '#8da6b6', glow: 'rgba(165,128,78,.16)', text: '#f2ede4' },
    { id: 'emerald-champagne', name: 'Emerald Champagne', category: 'Royal Luxe Dark', mode: 'dark', bg: '#050a08', panel: '#0c1613', accent: '#3cab8a', accent2: '#d2ae6a', glow: 'rgba(60,171,138,.18)', text: '#e8f5ef' },
    { id: 'onyx-rose-gold', name: 'Onyx Rose Gold', category: 'Royal Luxe Dark', mode: 'dark', bg: '#0a0809', panel: '#141112', accent: '#d0988a', accent2: '#cdccd6', glow: 'rgba(208,152,138,.18)', text: '#f7efec' },
];

// The display order of theme categories in the Color Modes & Themes menu.
// Every preset category MUST appear here or it would never render; new
// ultra-realistic families are appended after the original groups so the
// menu order existing users know stays stable.
export const THEME_CATEGORY_ORDER = [
    'Default',
    'Neon Glass Light',
    'Neon Glass Dark',
    'Water Light',
    'Water Dark',
    'Premium Light',
    'Premium Dark',
    'Liquid Glass Light',
    'Liquid Glass Dark',
    'Crystal Water Light',
    'Crystal Water Dark',
    'Aurora Light',
    'Aurora Dark',
    'Cosmic Light',
    'Cosmic Dark',
    'City Lights Light',
    'City Lights Dark',
    'Arctic Light',
    'Arctic Dark',
    'Pastel Light',
    'Pastel Dark',
    'Golden Hour Light',
    'Golden Hour Dark',
    'Forest Light',
    'Forest Dark',
    'Sakura Light',
    'Sakura Dark',
    'Desert Light',
    'Desert Dark',
    'Royal Luxe Light',
    'Royal Luxe Dark',
];

const CUSTOM_THEME_VARIABLES = [
    '--brand-primary',
    '--brand-secondary',
    '--brand-red-coral',
    '--button-primary-default',
    '--button-primary-hover',
    '--button-primary-light-default',
    '--button-primary-light-hover',
    '--button-tertiary-hover',
    '--border-active',
    '--fill-active',
    '--text-profit-success',
    '--general-main-1',
    '--general-main-2',
    '--general-main-3',
    '--general-section-1',
    '--general-section-2',
    '--general-section-3',
    '--general-hover',
    '--state-hover',
    '--border-normal',
    '--border-divider',
    '--text-general',
    '--text-prominent',
    '--text-less-prominent',
    '--theme-premium-glow',
];

export const getThemePresetById = (id?: string | null) =>
    THEME_PRESETS.find(preset => preset.id === id) || DEFAULT_THEME_PRESETS[0];

// ---------------------------------------------------------------------------
// Scoped themes (navigation bar / Home tab)
//
// The navigation bar (.dc-tabs--main__tabs) and the Home tab (.smart-home)
// carry their own color definitions and therefore need their own dedicated
// theme selection in the Color Modes & Themes menu. Each scope resolves its
// own target element and stores its preset id under its own localStorage key;
// when no preset is stored for a scope, the target simply inherits the
// app-wide theme from <body> exactly as before.
// ---------------------------------------------------------------------------

export type TThemeScope = 'app' | 'navbar' | 'home';
export type TScopedThemeTarget = Exclude<TThemeScope, 'app'>;

export const THEME_SCOPE_STORAGE_KEYS: Record<TThemeScope, string> = {
    app: THEME_PRESET_STORAGE_KEY,
    navbar: 'theme_preset_navbar',
    home: 'theme_preset_home',
};

export const THEME_SCOPE_TARGET_SELECTORS: Record<TScopedThemeTarget, string> = {
    navbar: '.dc-tabs--main__tabs',
    home: '.smart-home',
};

export const getScopedThemePresetId = (scope: TScopedThemeTarget) => {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(THEME_SCOPE_STORAGE_KEYS[scope]);
};

// Pure color helpers: every THEME_PRESETS color is a #rgb/#rrggbb literal, but
// non-hex inputs (rgb()/rgba()/named colors from future presets) pass through
// untouched so a malformed value can never blank a surface.
const parseHexColor = (color: string) => {
    const hex = color.trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(hex)) return null;
    const channels =
        hex.length === 3
            ? hex.split('').map(channel => parseInt(channel + channel, 16))
            : [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
    return channels;
};

export const hexToRgba = (color: string, alpha: number) => {
    const channels = parseHexColor(color);
    if (!channels) return color;
    return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${alpha})`;
};

export const mixHex = (base: string, tint: string, weight: number) => {
    const baseChannels = parseHexColor(base);
    const tintChannels = parseHexColor(tint);
    if (!baseChannels || !tintChannels) return base;
    const mixed = baseChannels.map(
        (channel, index) => Math.round(channel * (1 - weight) + tintChannels[index] * weight)
    );
    return `#${mixed.map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
};

// The navigation bar reads the --primary-navigation-* custom properties that
// main.scss defines with the original navy palette; the derived values below
// override them inline on the live element for the chosen preset.
export const deriveNavbarThemeVariables = (preset: TThemePreset): Record<string, string> => ({
    '--primary-navigation-background': preset.bg,
    '--primary-navigation-active': preset.panel,
    '--primary-navigation-icon': preset.accent,
    '--primary-navigation-text': preset.text,
    '--primary-navigation-hover': hexToRgba(preset.accent, 0.09),
    '--primary-navigation-divider': hexToRgba(preset.accent, 0.16),
});

// The Home tab reads the --smart-home-* custom properties that dashboard.scss
// defines with the original light-pink/blue literals as fallbacks, so the
// default (no dedicated Home theme) look is byte-identical to before.
export const deriveSmartHomeThemeVariables = (preset: TThemePreset): Record<string, string> => ({
    '--smart-home-bg-1': mixHex(preset.bg, preset.accent, 0.04),
    '--smart-home-bg-2': preset.bg,
    '--smart-home-bg-3': mixHex(preset.bg, preset.accent2, 0.05),
    '--smart-home-glow-1': hexToRgba(preset.accent, 0.2),
    '--smart-home-glow-2': hexToRgba(preset.accent2, 0.2),
    '--smart-home-text': preset.text,
    '--smart-home-muted': hexToRgba(preset.text, 0.66),
    '--smart-home-bell-bg': hexToRgba(preset.bg, 0.82),
    '--smart-home-bell-border': hexToRgba(preset.text, 0.08),
    '--smart-home-bell-shadow': hexToRgba(preset.accent2, 0.12),
    '--smart-home-bell-count-bg': preset.accent,
    '--smart-home-balance': preset.accent2,
    '--smart-home-notifications-bg': hexToRgba(preset.bg, 0.96),
    '--smart-home-notifications-border': hexToRgba(preset.text, 0.1),
    '--smart-home-notifications-shadow': hexToRgba(preset.text, 0.18),
    '--smart-home-link': preset.accent2,
    '--smart-home-notification-card-bg': preset.bg,
    '--smart-home-unread-border': hexToRgba(preset.accent, 0.45),
    '--smart-home-unread-inset': preset.accent,
    '--smart-home-logo-shadow': hexToRgba(preset.accent, 0.22),
    '--smart-home-eyebrow': preset.accent,
    '--smart-home-card-bg': hexToRgba(preset.bg, 0.78),
    '--smart-home-status-card-bg': preset.panel,
    '--smart-home-card-border': hexToRgba(preset.text, 0.09),
    '--smart-home-card-shadow': hexToRgba(preset.accent2, 0.11),
    '--smart-home-card-caption': hexToRgba(preset.text, 0.62),
    '--smart-home-card-hover-border': hexToRgba(preset.accent, 0.28),
    '--smart-home-card-hover-shadow': hexToRgba(preset.accent2, 0.16),
    '--smart-home-comp-border': hexToRgba(preset.accent2, 0.32),
    '--smart-home-comp-badge': preset.accent2,
    '--smart-home-comp-active-bg': `linear-gradient(135deg, ${hexToRgba(preset.text, 0.96)}, ${hexToRgba(preset.accent2, 0.9)})`,
    '--smart-home-comp-active-border': hexToRgba(preset.accent2, 0.6),
    '--smart-home-comp-active-shadow': hexToRgba(preset.accent2, 0.18),
});

// Presentation tokens only. Trading gains, losses and warnings retain
// their semantic colors and do not depend on the decorative palette.
export const derivePremiumPresentationVariables = (preset: TThemePreset): Record<string, string> => {
    const light = preset.id === 'default-light';
    const gold = preset.id === PREMIUM_GOLD_ID;
    const dark = preset.mode === 'dark';
    const canvas = light ? '#f2f5f8' : preset.bg;
    const surface = light ? '#ffffff' : preset.panel;
    const accent = light ? '#344254' : gold ? '#704812' : mixHex(preset.text, preset.accent, 0.35);
    const line = light ? '#d4dde8' : gold ? '#d7cfc4' : mixHex(surface, preset.text, dark ? 0.25 : 0.18);
    const strongLine = light ? '#8492a4' : gold ? '#a77b43' : mixHex(surface, accent, 0.63);
    const tint = gold ? 'rgba(213,165,92,.18)' : hexToRgba(light ? '#64748b' : preset.accent, dark ? 0.17 : 0.10);
    const button = light ? '#37475c' : gold ? '#704812' : preset.accent;
    const channels = parseHexColor(button) ?? [55, 71, 92];
    const luminance = channels
        .map(v => v / 255)
        .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, idx) => sum + v * [0.2126, 0.7152, 0.0722][idx], 0);
    return {
        '--premium-ui-canvas': canvas,
        '--premium-ui-surface': surface,
        '--premium-ui-raised': light ? '#edf1f6' : mixHex(surface, preset.text, dark ? 0.10 : 0.05),
        '--premium-ui-text': light ? '#202630' : preset.text,
        '--premium-ui-muted': light ? '#4b5869' : mixHex(preset.text, surface, dark ? 0.26 : 0.27),
        '--premium-ui-accent': accent,
        '--premium-ui-line': line,
        '--premium-ui-line-strong': strongLine,
        '--premium-ui-tint': tint,
        '--premium-ui-action': button,
        '--premium-ui-action-text': luminance > 0.179 ? '#000000' : '#ffffff',
        '--premium-ui-shadow': dark ? '0 6px 18px rgba(0,0,0,.24)' : '0 5px 15px rgba(30,40,52,.09)',
    };
};

const premiumHomeColors = (preset: TThemePreset) => {
    const tokens = derivePremiumPresentationVariables(preset);
    return {
        ...deriveSmartHomeThemeVariables(preset),
        '--smart-home-bg-1': tokens['--premium-ui-canvas'],
        '--smart-home-bg-3': tokens['--premium-ui-canvas'],
        '--smart-home-glow-1': tokens['--premium-ui-tint'],
        '--smart-home-glow-2': 'transparent',
        '--smart-home-eyebrow': tokens['--premium-ui-accent'],
        '--smart-home-bell-count-bg': '#c92e42',
        '--smart-home-card-bg': tokens['--premium-ui-surface'],
        '--smart-home-status-card-bg': tokens['--premium-ui-surface'],
        '--smart-home-card-border': tokens['--premium-ui-line'],
        '--smart-home-card-hover-border': tokens['--premium-ui-line-strong'],
        '--smart-home-card-caption': tokens['--premium-ui-muted'],
        '--smart-home-card-shadow': 'rgba(30,40,52,.09)',
        '--smart-home-card-hover-shadow': 'rgba(30,40,52,.14)',
    };
};

export const deriveScopedThemeVariables = (scope: TScopedThemeTarget, preset: TThemePreset) =>
    ({
        ...derivePremiumPresentationVariables(preset),
        ...(scope === 'navbar' ? deriveNavbarThemeVariables(preset) : premiumHomeColors(preset)),
    });

const getScopedThemeTarget = (scope: TScopedThemeTarget) =>
    (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>(THEME_SCOPE_TARGET_SELECTORS[scope]));

const removeScopedThemeVariables = (target: HTMLElement, scope: TScopedThemeTarget) => {
    const neutralPreset = DEFAULT_THEME_PRESETS[0];
    Object.keys(deriveScopedThemeVariables(scope, neutralPreset)).forEach(variable =>
        target.style.removeProperty(variable)
    );
    target.removeAttribute('data-theme-preset');
    target.classList.remove('theme--light', 'theme--dark');
};

// Resolves the active app-wide preset id with the same precedence the theme
// selector uses: the stored preset, else the stored light/dark mode, else the
// app default (light).
export const getActiveAppThemePresetId = () => {
    if (typeof window === 'undefined') return DEFAULT_THEME_PRESETS[0].id;
    return (
        localStorage.getItem(THEME_PRESET_STORAGE_KEY) ||
        (localStorage.getItem('theme') === 'dark' ? 'default-dark' : 'default-light')
    );
};

// The navigation bar's default theme IS the Whole App theme — which is light
// by default — so with no dedicated navbar preset chosen, the bar is painted
// with the app preset's colors instead of a hardcoded fallback. Nothing is
// persisted here; picking a dedicated navbar preset always wins.
const applyNavbarFollowTheme = () => {
    const target = getScopedThemeTarget('navbar');
    if (!target) return;

    const appPreset = getThemePresetById(getActiveAppThemePresetId());
    removeScopedThemeVariables(target, 'navbar');
    target.classList.toggle('theme--light', appPreset.mode === 'light');
    target.classList.toggle('theme--dark', appPreset.mode === 'dark');
    Object.entries(deriveNavbarThemeVariables(appPreset)).forEach(([variable, value]) =>
        target.style.setProperty(variable, value)
    );
};

// Applies the scope's stored (or explicitly passed) preset to its live target
// element. When the target is not mounted (e.g. the Home tab while the user is
// on another tab), the choice is still persisted and takes effect the moment
// the target mounts (main.tsx / home.tsx re-apply on mount).
export const applyScopedThemePreset = (scope: TScopedThemeTarget, presetId?: string | null) => {
    if (typeof document === 'undefined') return null;

    const scopeKey = THEME_SCOPE_STORAGE_KEYS[scope];
    const requestedId = presetId ?? localStorage.getItem(scopeKey);
    if (!requestedId) {
        // Without an explicit override, both scopes follow the Whole App preset.
        if (scope === 'navbar') applyNavbarFollowTheme();
        return null;
    }

    const preset = getThemePresetById(requestedId);
    localStorage.setItem(scopeKey, preset.id);

    const target = getScopedThemeTarget(scope);
    if (!target) return preset;

    removeScopedThemeVariables(target, scope);
    target.classList.toggle('theme--light', preset.mode === 'light');
    target.classList.toggle('theme--dark', preset.mode === 'dark');
    target.dataset.themePreset = preset.id;
    Object.entries(deriveScopedThemeVariables(scope, preset)).forEach(([variable, value]) =>
        target.style.setProperty(variable, value)
    );

    return preset;
};

// "Reset to app theme": drops the scope's stored preset and returns its target
// to inheriting the app-wide theme from <body>.
export const clearScopedThemePreset = (scope: TScopedThemeTarget) => {
    if (typeof window !== 'undefined') localStorage.removeItem(THEME_SCOPE_STORAGE_KEYS[scope]);
    if (typeof document === 'undefined') return;
    const target = getScopedThemeTarget(scope);
    if (target) removeScopedThemeVariables(target, scope);
    // Navigation re-resolves its own variables; Home inherits from the body.
    if (scope === 'navbar') applyNavbarFollowTheme();
};

export const getThemePresetCategories = () =>
    THEME_PRESETS.reduce<Record<string, TThemePreset[]>>((categories, preset) => {
        categories[preset.category] = categories[preset.category] || [];
        categories[preset.category].push(preset);
        return categories;
    }, {});

export const clearCustomThemeVariables = (target: HTMLElement) => {
    CUSTOM_THEME_VARIABLES.forEach(variable => target.style.removeProperty(variable));
    target.removeAttribute('data-theme-preset');
};

export const applyThemePreset = (presetId?: string | null) => {
    if (typeof document === 'undefined') return DEFAULT_THEME_PRESETS[0];

    const preset = getThemePresetById(presetId || localStorage.getItem(THEME_PRESET_STORAGE_KEY));
    const target = document.body;
    clearCustomThemeVariables(target);

    target.classList.toggle('theme--light', preset.mode === 'light');
    target.classList.toggle('theme--dark', preset.mode === 'dark');
    target.dataset.themePreset = preset.id;
    Object.entries({ ...derivePremiumPresentationVariables(preset), ...premiumHomeColors(preset) }).forEach(
        ([name, value]) => target.style.setProperty(name, value)
    );
    localStorage.setItem('theme', preset.mode);
    localStorage.setItem(THEME_PRESET_STORAGE_KEY, preset.id);

    // Keep the navigation bar locked to the Whole App theme while the user
    // has not chosen a dedicated navigation-bar theme (runs for default and
    // custom presets alike).
    if (!localStorage.getItem(THEME_SCOPE_STORAGE_KEYS.navbar)) {
        applyNavbarFollowTheme();
    }

    if (preset.id.startsWith('default-')) {
        return preset;
    }

    const mutedText = preset.mode === 'dark' ? 'rgba(248, 250, 252, 0.72)' : 'rgba(17, 24, 39, 0.72)';
    const border = preset.mode === 'dark' ? 'rgba(255, 255, 255, 0.14)' : 'rgba(17, 24, 39, 0.12)';
    const hover = preset.mode === 'dark' ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)';
    const lightAccent = preset.mode === 'dark' ? `${preset.accent}33` : `${preset.accent}1f`;

    target.style.setProperty('--brand-primary', preset.accent);
    target.style.setProperty('--brand-secondary', preset.accent2);
    target.style.setProperty('--brand-red-coral', preset.accent);
    target.style.setProperty('--button-primary-default', preset.accent);
    target.style.setProperty('--button-primary-hover', preset.accent);
    target.style.setProperty('--button-primary-light-default', lightAccent);
    target.style.setProperty('--button-primary-light-hover', lightAccent);
    target.style.setProperty('--button-tertiary-hover', lightAccent);
    target.style.setProperty('--border-active', preset.accent2);
    target.style.setProperty('--fill-active', preset.accent2);
    if (preset.id !== PREMIUM_GOLD_ID) target.style.setProperty('--text-profit-success', preset.accent2);
    target.style.setProperty('--general-main-1', preset.bg);
    target.style.setProperty('--general-main-2', preset.bg);
    target.style.setProperty('--general-main-3', preset.panel);
    target.style.setProperty('--general-section-1', preset.panel);
    target.style.setProperty('--general-section-2', preset.panel);
    target.style.setProperty('--general-section-3', preset.panel);
    target.style.setProperty('--general-hover', hover);
    target.style.setProperty('--state-hover', hover);
    target.style.setProperty('--border-normal', border);
    target.style.setProperty('--border-divider', border);
    target.style.setProperty('--text-general', preset.text);
    target.style.setProperty('--text-prominent', preset.text);
    target.style.setProperty('--text-less-prominent', mutedText);
    target.style.setProperty('--theme-premium-glow', preset.glow);

    return preset;
};
