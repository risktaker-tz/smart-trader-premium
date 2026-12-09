import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FloatingMaterialsHost, FloatingMaterialsSwitch, toggleFloatingMaterials } from './controls';
import { applyGesture, fitRect } from './geometry';
import { fetchMaterials, getAsset } from '../api';
import { usePremiumAccess } from '@/components/premium/premium-context';

jest.mock('@/components/premium/premium-context', () => ({ usePremiumAccess: jest.fn() }));
jest.mock('@/hooks/useThemeSwitcher', () => ({ __esModule: true, default: () => ({ is_dark_mode_on: true }) }));
jest.mock('../api', () => ({ fetchMaterials: jest.fn(), getAsset: jest.fn() }));
jest.mock('@deriv-com/translations', () => ({ localize: (s: string) => s }));
const topics = [
    { title: 'Understand Market Behavior', slug: 'behavior', cards: ['Market overview', 'Pullback'], readerPages: [], description: '' },
    { title: 'Advanced Price Action', slug: 'apa', cards: ['Price example'], readerPages: [], description: '' },
    { title: 'Future Topic', slug: 'future', cards: ['Future example'], readerPages: [], description: '' },
];
const setup = (route = '/home') => render(<MemoryRouter initialEntries={[route]}>
    <FloatingMaterialsSwitch /><FloatingMaterialsHost />
</MemoryRouter>);
const ensureOff = () => {
    if (localStorage.getItem('premium_floating_materials_enabled') === '1') act(toggleFloatingMaterials);
};
beforeEach(() => {
    ensureOff();
    jest.clearAllMocks();
    (usePremiumAccess as jest.Mock).mockReturnValue({ state: 'approved' });
    (fetchMaterials as jest.Mock).mockResolvedValue({ ok: true, data: { enabled: true, topics } });
    (getAsset as jest.Mock).mockResolvedValue(new Blob());
    (window.matchMedia as jest.Mock).mockImplementation(() => ({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() }));
    HTMLElement.prototype.scrollTo = jest.fn();
    URL.createObjectURL = jest.fn(() => 'blob:fake');
    URL.revokeObjectURL = jest.fn();
});
afterEach(ensureOff);

it('starts off, only shows the launcher when turned on, then uses the authorized slideshow', async () => {
    setup('/home#trading-view');
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('button', { name: 'Open Floating Materials' })).not.toBeInTheDocument();
    act(toggleFloatingMaterials);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Floating Materials' }));
    expect(await screen.findByRole('region', { name: 'Floating Materials window' })).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: 'Market overview' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Market overview.*resume/i }));
    expect(screen.getByRole('button', { name: /Market overview.*pause gallery/i })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('button', { name: /Market overview.*pause gallery/i }), { key: 'ArrowRight' });
    expect(screen.getByRole('img', { name: 'Pullback' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Future Topic' }));
    expect(await screen.findByRole('img', { name: 'Future example' })).toBeInTheDocument();
    expect(getAsset).toHaveBeenCalledWith('future', 'card', 'dark', 0, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('125%');
    const window = screen.getByRole('region', { name: 'Floating Materials window' });
    const normal = window.style.width;
    fireEvent.click(screen.getByRole('button', { name: 'Maximize Floating Materials' }));
    expect(window.style.width).not.toBe(normal);
    fireEvent.click(screen.getByRole('button', { name: 'Restore Floating Materials' }));
    expect(window.style.width).toBe(normal);
    fireEvent.click(screen.getByRole('button', { name: 'Minimize Floating Materials' }));
    expect(await screen.findByRole('button', { name: 'Open Floating Materials' })).toHaveFocus();
    expect(URL.revokeObjectURL).toHaveBeenCalled();
    act(toggleFloatingMaterials);
    expect(screen.queryByRole('button', { name: 'Open Floating Materials' })).not.toBeInTheDocument();
});

it('hides only the categories and preserves the artwork, pause and zoom through resizing', async () => {
    setup();
    act(toggleFloatingMaterials);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Floating Materials' }));
    const first = await screen.findByRole('button', { name: /Market overview.*resume/i });
    fireEvent.click(first); // Resume manually rather than inheriting reduced-motion pause.
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    const next = screen.getByRole('button', { name: /Pullback.*pause gallery/i });
    fireEvent.click(next); // Explicitly pause on the second slide.
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    const categoryBar = screen.getByRole('navigation', { name: 'Learning material categories' });
    const activeArtwork = screen.getByRole('img', { name: 'Pullback' });
    const track = activeArtwork.closest('.learning-materials__track') as HTMLElement;
    expect(track.style.transform).toBe('translateX(-100%)');
    const artworkRequests = (getAsset as jest.Mock).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Hide categories' }));
    expect(screen.queryByRole('navigation', { name: 'Learning material categories' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show categories' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Maximize Floating Materials' }));
    fireEvent(window, new Event('resize'));
    fireEvent.click(screen.getByRole('button', { name: 'Restore Floating Materials' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show categories' }));
    expect(screen.getByRole('navigation', { name: 'Learning material categories' })).toBe(categoryBar);
    expect(screen.getByRole('img', { name: 'Pullback' })).toBe(activeArtwork);
    expect(track.style.transform).toBe('translateX(-100%)');
    expect(screen.getByRole('button', { name: /Pullback.*resume gallery/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset zoom' })).toHaveTextContent('125%');
    expect(getAsset).toHaveBeenCalledTimes(artworkRequests);
    expect(HTMLElement.prototype.scrollTo).not.toHaveBeenCalled();
});

it('does not mount the launcher for an unapproved user or outside the workspace', async () => {
    (usePremiumAccess as jest.Mock).mockReturnValue({ state: 'restricted' });
    const first = setup();
    act(toggleFloatingMaterials);
    expect(screen.queryByRole('button', { name: 'Open Floating Materials' })).not.toBeInTheDocument();
    first.unmount();
    (usePremiumAccess as jest.Mock).mockReturnValue({ state: 'approved' });
    setup('/apply');
    expect(screen.queryByRole('button', { name: 'Open Floating Materials' })).not.toBeInTheDocument();
    expect(fetchMaterials).not.toHaveBeenCalled();
});

it('keeps disabled or unavailable learning materials unavailable', async () => {
    (fetchMaterials as jest.Mock).mockResolvedValue({ ok: true, data: { enabled: false, topics } });
    setup();
    act(toggleFloatingMaterials);
    const launcher = await screen.findByRole('button', { name: 'Open Floating Materials' });
    expect(fetchMaterials).not.toHaveBeenCalled();
    fireEvent.click(launcher);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Learning materials are not available.'));
    expect(getAsset).not.toHaveBeenCalled();
});

it('keeps three resize directions and drag inside the available viewport', () => {
    const rect = { x: 100, y: 80, width: 400, height: 300 };
    expect(applyGesture(rect, 57, 999, 'e', 850, 650)).toEqual({ ...rect, width: 457 });
    expect(applyGesture(rect, 999, 32, 's', 850, 650)).toEqual({ ...rect, height: 332 });
    expect(applyGesture(rect, 900, 900, 'se', 850, 650)).toEqual({ ...rect, width: 742, height: 562 });
    expect(applyGesture(rect, -900, 900, 'move', 850, 650)).toEqual({ ...rect, x: 8, y: 342 });
    expect(fitRect(rect, 300, 220)).toEqual({ x: 8, y: 8, width: 284, height: 204 });
});
