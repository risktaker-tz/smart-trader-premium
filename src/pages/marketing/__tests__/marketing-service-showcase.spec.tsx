import { act, fireEvent, render, screen, within } from '@testing-library/react';
import MarketingHome from '../MarketingHome';
import MarketingServiceShowcase from '../MarketingServiceShowcase';

jest.mock('../MarketingLayout', () => ({ RiskNotice: () => null }));
jest.mock('@/utils/premium/api', () => ({ fetchPublishedStrategies: async () => [] }));

let motionReduced = false;
const originalMatch = window.matchMedia;
const originalFetch = globalThis.fetch;
beforeEach(() => {
    motionReduced = false;
    jest.useFakeTimers();
    globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    window.matchMedia = jest.fn(query => ({
        matches: motionReduced && query.includes('reduced-motion'),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
    })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
    window.matchMedia = originalMatch;
    globalThis.fetch = originalFetch;
    jest.useRealTimers();
});

const active = (container: HTMLElement) => container.querySelector('[data-service-slide]:not([data-leaving])');
const advance = () => act(() => jest.advanceTimersByTime(5500));

it('starts with the Premium logo, loops in the original artwork order and never offers workspace navigation', () => {
    const { container } = render(<MarketingServiceShowcase />);
    expect(active(container)).toHaveAttribute('data-service-slide', 'premium');
    for (const id of ['bot-builder', 'trading-lab', 'signal-lab', 'tradingview', 'guides', 'materials', 'trading-journal', 'premium']) {
        advance();
        const card = active(container)!;
        expect(card).toHaveAttribute('data-service-slide', id);
        expect(card.querySelector('a, button, [tabindex], [role=button]')).toBeNull();
    }
    const region = screen.getByRole('region', { name: 'Premium tools and services' });
    expect(within(region).queryByRole('link')).not.toBeInTheDocument();
    const stage = within(region).getByRole('button', { name: 'Pause icon animation' });
    expect(stage).toHaveClass('mkt-service-motion__stage--interactive');
    expect(region.querySelector('.mkt-service-motion__pause')).toBeNull();
    expect(region.querySelector('[class*=arrow], [class*=chevron]')).toBeNull();
    expect(within(region).getAllByRole('button')).toHaveLength(1);
});

it('renders only the isolated icon per service and keeps its label outside the image', () => {
    const width = jest.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(288);
    const complete = jest.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    try {
        const { container } = render(<MarketingServiceShowcase />);
        expect(active(container)?.querySelector('img')).toHaveAttribute(
            'src',
            '/premium/custom-logos/gilded-porcelain-gold-rim.png'
        );
        for (const [id, label] of [
            ['bot-builder', 'Bot Builder'],
            ['trading-lab', 'Trading Lab'],
            ['signal-lab', 'Signal Lab'],
            ['tradingview', 'TradingView'],
            ['guides', 'Guides'],
        ]) {
            advance();
            const card = active(container)!;
            const art = card.querySelector('.mkt-service-motion__art')!;
            expect(art).not.toHaveAttribute('style');
            expect(art.querySelector('img')).toHaveAttribute('src', `/premium/static/premium-home-icons/${id}.webp`);
            expect(card.querySelector('strong')).toHaveTextContent(label);
            expect(art).not.toHaveTextContent(label);
        }
        advance(); // Extra Learning Materials
        advance(); // Trading Journal
        const journal = active(container)!;
        expect(journal.querySelector('img')).toHaveAttribute('src', '/premium/static/premium-home-icons/trading-journal.svg');
        expect(journal.querySelector('strong')).toHaveTextContent('Trading Journal');
        const path = window.location.href;
        fireEvent.click(journal);
        expect(window.location.href).toBe(path);
        expect(screen.getByRole('button', { name: 'Pause icon animation' })).toHaveAttribute('aria-pressed', 'true');
    } finally {
        width.mockRestore();
        complete.mockRestore();
    }
});

it('pauses without changing the slide, and keeps the logo static for reduced motion', () => {
    const { container, unmount } = render(<MarketingServiceShowcase />);
    advance();
    const stage = screen.getByRole('button', { name: 'Pause icon animation', pressed: false });
    const path = window.location.href;
    fireEvent.click(active(container)!);
    expect(window.location.href).toBe(path);
    expect(stage).toHaveAttribute('aria-pressed', 'true');
    advance();
    expect(active(container)).toHaveAttribute('data-service-slide', 'bot-builder');
    fireEvent.click(stage);
    expect(stage).toHaveAttribute('aria-pressed', 'false');
    advance();
    expect(active(container)).toHaveAttribute('data-service-slide', 'trading-lab');
    unmount();
    motionReduced = true;
    const still = render(<MarketingServiceShowcase />);
    advance();
    expect(active(still.container)).toHaveAttribute('data-service-slide', 'premium');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('swipes in both directions, wraps, and never mistakes a swipe for a pause tap', () => {
    const { container } = render(<MarketingServiceShowcase />);
    const stage = screen.getByRole('button', { name: 'Pause icon animation' });
    const point = (type: string, x: number, y = 45) => {
        const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
        Object.defineProperties(event, {
            pointerId: { value: 1 },
            isPrimary: { value: true },
            pointerType: { value: 'touch' },
        });
        fireEvent(stage, event);
    };
    const swipe = (start: number, end: number) => {
        point('pointerdown', start);
        point('pointerup', end);
        fireEvent.click(stage, { detail: 1 });
    };
    swipe(40, 130);
    expect(active(container)).toHaveAttribute('data-service-slide', 'trading-journal');
    swipe(130, 40);
    expect(active(container)).toHaveAttribute('data-service-slide', 'premium');
    expect(stage).toHaveAttribute('aria-pressed', 'false');
    advance();
    expect(active(container)).toHaveAttribute('data-service-slide', 'bot-builder');
    point('pointerdown', 50);
    point('pointerup', 52, 145);
    fireEvent.click(stage, { detail: 1 });
    expect(stage).toHaveAttribute('aria-pressed', 'false');
    point('pointerdown', 50);
    point('pointerup', 51);
    fireEvent.click(stage, { detail: 1 });
    swipe(100, 25);
    expect(active(container)).toHaveAttribute('data-service-slide', 'trading-lab');
    advance();
    expect(active(container)).toHaveAttribute('data-service-slide', 'trading-lab');
    expect(stage).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(stage, { key: 'ArrowLeft' });
    expect(active(container)).toHaveAttribute('data-service-slide', 'bot-builder');
});

it('replaces the highlighted hero text and preserves all copy in a card above Trading Lab', async () => {
    const result = render(<MarketingHome />);
    const { container } = result;
    await act(async () => {});
    const stage = screen.getByRole('region', { name: 'Premium tools and services' });
    const lead = stage.previousElementSibling;
    expect(lead).toHaveTextContent('Automated Deriv trading · Administrator-verified');
    expect(lead?.classList.contains('mkt-eyebrow')).toBe(true);
    const intro = within(container).getByRole('article', { name: 'Smart Traders Premium' });
    expect(within(intro).getByRole('heading', { level: 1, name: 'Smart Traders Premium' })).toBeVisible();
    expect(within(intro).getByText('A focused trading workspace, run on your rules.')).toBeVisible();
    expect(within(intro).getByText(/immediate trading eligibility for active members/)).toBeVisible();
    expect(intro.nextElementSibling).toContainElement(
        screen.getByRole('heading', { name: 'The Trading Lab, scoped to what works' })
    );
    expect(container.querySelector('.mkt-hero__panel-id')).toHaveTextContent('Members-only trading workspace');
    const ctas = stage.nextElementSibling as HTMLElement;
    expect(within(ctas).getByRole('link', { name: 'Apply for Access' })).toHaveAttribute('href', '/premium/apply');
    expect(within(ctas).getByRole('link', { name: 'Explore Services' })).toHaveAttribute('href', '/premium/services');
});

it('keeps the full Members mark, distinctive badges and four concise icon-led benefits', async () => {
    render(<MarketingHome />);
    await act(async () => {});
    const card = screen.getByRole('article', { name: 'Smart Traders Premium membership benefits' });
    expect(card.querySelector('img.mkt-cinema__logo')).toHaveAttribute(
        'src',
        '/premium/custom-logos/gilded-porcelain-full-transparent.png'
    );
    expect(within(card).getByText('Members')).toHaveClass('mkt-cinema__seal');
    const benefits = within(card).getAllByRole('listitem');
    expect(benefits.map(item => item.textContent)).toEqual([
        'Approved strategy tools',
        'Offline-capable automation on eligible long-duration contracts',
        'Administrator-verified access codes on every account',
        'Members trade through their own authorized Deriv account.',
    ]);
    expect(card.querySelectorAll('.mkt-cinema__benefit-icon svg')).toHaveLength(4);
    expect(screen.getByText('Automated Deriv trading · Administrator-verified').parentElement).toHaveClass(
        'mkt-cinema--verification'
    );
    expect(card).toHaveAttribute('data-cinema-started', 'true');
    expect(
        screen.getByRole('region', { name: 'Membership at a glance' }).querySelectorAll('.mkt-statsband__card')
    ).toHaveLength(4);
});
