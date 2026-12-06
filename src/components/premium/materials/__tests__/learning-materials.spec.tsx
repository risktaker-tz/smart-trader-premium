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
