import { act, fireEvent, render, screen } from '@testing-library/react';
import LearningMaterials from '../LearningMaterials';
import { fetchMaterials, getAsset } from '../api';

jest.mock('react-router-dom', () => ({
    Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
}));
jest.mock('@/hooks/useThemeSwitcher', () => ({ __esModule: true, default: () => ({ is_dark_mode_on: true }) }));
jest.mock('../api', () => ({ fetchMaterials: jest.fn(), getAsset: jest.fn() }));

const topic = {
    slug: 'advanced-price-action',
    title: 'Advanced Price Action',
    description: 'Six approved charts.',
    cards: ['Normal Invalidation', 'New Invalidation', 'Hidden Invalidation'],
    readerPages: [],
};

beforeEach(() => {
    jest.useFakeTimers();
    window.matchMedia = () => ({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() } as unknown as MediaQueryList);
    window.HTMLElement.prototype.scrollTo = jest.fn();
    window.URL.createObjectURL = jest.fn(() => 'blob:private-image');
    window.URL.revokeObjectURL = jest.fn();
    (getAsset as jest.Mock).mockResolvedValue(new Blob());
    (fetchMaterials as jest.Mock).mockResolvedValue({ ok: true, data: { enabled: true, topics: [topic] } });
});

afterEach(() => jest.useRealTimers());

test('no visible arrows or count, while tap still pauses and resumes timed rotation', async () => {
    await act(async () => { render(<LearningMaterials />); });
    expect(screen.queryByRole('button', { name: /previous card|next card/i })).toBeNull();
    expect(screen.queryByText(/1 \/ 3/)).toBeNull();
    expect(document.querySelector('.learning-materials__controls')).toBeNull();
    expect(getAsset).toHaveBeenCalledWith(topic.slug, 'card', 'dark', 0, expect.any(Object));
    expect(document.querySelector('[download]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Normal Invalidation. Pause gallery' }));
    await act(async () => { jest.advanceTimersByTime(12000); });
    fireEvent.click(screen.getByRole('button', { name: 'Normal Invalidation. Resume gallery' }));
    await act(async () => { jest.advanceTimersByTime(5700); });
    expect(screen.getByRole('button', { name: 'New Invalidation. Pause gallery' })).toBeTruthy();
});

test('swipe and keyboard navigation work without visible controls', async () => {
    await act(async () => { render(<LearningMaterials />); });
    const normal = screen.getByRole('button', { name: 'Normal Invalidation. Pause gallery' });
    const pointer = (type: string, clientX: number) => {
        const event = new MouseEvent(type, { bubbles: true, clientX });
        fireEvent(normal, event);
    };
    pointer('pointerdown', 180);
    pointer('pointerup', 70);
    const next = screen.getByRole('button', { name: 'New Invalidation. Pause gallery' });
    fireEvent.keyDown(next, { key: 'End' });
    const last = screen.getByRole('button', { name: 'Hidden Invalidation. Pause gallery' });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: 'Home' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Normal Invalidation. Pause gallery' }));
});

test('published category buttons switch private slides and restart the selected slideshow', async () => {
    const candleScience = {
        slug: 'candle-science',
        title: 'Candle Science',
        description: 'Twelve illustrated lessons.',
        cards: ['Start with the level', 'Read one candle'],
        readerPages: [],
    };
    (getAsset as jest.Mock).mockClear();
    (fetchMaterials as jest.Mock).mockResolvedValue({ ok: true, data: { enabled: true, topics: [topic, candleScience] } });
    await act(async () => { render(<LearningMaterials />); });
    const original = screen.getByRole('button', { name: 'Advanced Price Action' });
    const candle = screen.getByRole('button', { name: 'Candle Science' });
    expect(original).toHaveAttribute('aria-pressed', 'true');
    await act(async () => { jest.advanceTimersByTime(5700); });
    expect(screen.getByRole('button', { name: 'New Invalidation. Pause gallery' })).toBeVisible();
    await act(async () => { fireEvent.click(candle); });
    expect(candle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Start with the level. Pause gallery' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'New Invalidation. Pause gallery' })).toBeNull();
    expect(getAsset).toHaveBeenCalledWith('candle-science', 'card', 'dark', 0, expect.any(Object));
    await act(async () => { jest.advanceTimersByTime(5700); });
    expect(screen.getByRole('button', { name: 'Read one candle. Pause gallery' })).toBeVisible();
    await act(async () => { fireEvent.click(original); });
    expect(screen.getByRole('button', { name: 'Normal Invalidation. Pause gallery' })).toBeVisible();
});

test('the category rail reveals adjacent titles in both directions without switching on browse', async () => {
    const titles = ['Understand Market Behavior', 'Advanced Price Action', 'Market Structure', 'Candle Science'];
    const categories = titles.map((title, i) => ({ ...topic, title, slug: 'topic-' + i, cards: [title + ' cover'] }));
    (fetchMaterials as jest.Mock).mockResolvedValue({ ok: true, data: { enabled: true, topics: categories } });
    await act(async () => { render(<LearningMaterials />); });
    const nav = screen.getByRole('navigation', { name: 'Learning material categories' });
    const rail = nav.querySelector('.learning-materials__categories') as HTMLElement;
    Object.defineProperties(rail, { clientWidth: { value: 230 }, scrollWidth: { value: 538 } });
    const box = (left: number, width: number) => ({ left, right: left + width, width } as DOMRect);
    jest.spyOn(rail, 'getBoundingClientRect').mockImplementation(() => box(0, 230));
    Array.from(rail.children).forEach((item, i) => {
        jest.spyOn(item, 'getBoundingClientRect').mockImplementation(() => box(6 + i * 134 - rail.scrollLeft, 126));
    });
    const scroll = jest.fn((value?: number | ScrollToOptions) => {
        const left = typeof value === 'number' ? value : value?.left;
        rail.scrollLeft = Math.max(0, Math.min(308, left ?? 0));
        fireEvent.scroll(rail);
    });
    rail.scrollTo = scroll;
    fireEvent.resize(window);
    const left = screen.getByRole('button', { name: 'Scroll categories left' });
    const right = screen.getByRole('button', { name: 'Scroll categories right' });
    const pick = (index: number) => screen.getByRole('button', { name: titles[index] });
    expect(Array.from(rail.children).map(item => item.textContent)).toEqual(titles);
    expect(left).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(right);
    expect(rail.scrollLeft).toBeGreaterThan(0);
    expect(pick(0)).toHaveAttribute('aria-pressed', 'true');

    await act(async () => fireEvent.click(pick(1)));
    expect(rail.scrollLeft).toBe(134);
    expect(pick(1)).toHaveAttribute('aria-pressed', 'true');
    await act(async () => fireEvent.click(pick(2)));
    expect(rail.scrollLeft).toBe(268);
    await act(async () => fireEvent.click(pick(3)));
    expect(right).toHaveAttribute('aria-disabled', 'true');
    expect(getAsset).toHaveBeenCalledWith('topic-3', 'card', 'dark', 0, expect.any(Object));

    await act(async () => fireEvent.click(pick(2)));
    expect(rail.scrollLeft).toBe(176);
    await act(async () => fireEvent.click(pick(1)));
    await act(async () => fireEvent.click(pick(0)));
    expect(rail.scrollLeft).toBe(0);
    expect(left).toHaveAttribute('aria-disabled', 'true');
    expect(pick(0)).toHaveAttribute('aria-pressed', 'true');
});
