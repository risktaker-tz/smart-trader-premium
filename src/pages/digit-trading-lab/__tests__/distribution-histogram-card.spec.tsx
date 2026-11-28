import { fireEvent, render, screen, within } from '@testing-library/react';
import {
    BarrierSelect,
    EvenOddHistogramCard,
    MatchDiffersHistogramCard,
    OverUnderHistogramCard,
    RiseFallHistogramCard,
} from '../distribution-histogram-card';

jest.mock('@/components/shared_ui/icon/icon', () => ({
    __esModule: true,
    default: ({ className }: { className?: string }) => <span data-testid='select-chevron' className={className} />,
}));

const mockUseDigitAnalysisContext = jest.fn();

jest.mock('@/components/shared_ui/digit-analyzer/digit-analysis-context', () => ({
    useDigitAnalysisContext: () => mockUseDigitAnalysisContext(),
}));

// Confidential admin histogram defaults — resolved in-memory only.
// Tests control the resolved values per scenario (admin-configured
// default, changed value, unresolvable configuration).
const mockHistogramDefaults = {
    status: 'ready' as 'idle' | 'loading' | 'ready' | 'error',
    values: {
        ouMajor: 30,
        ouMinor: 30,
        evenOddConfirmation: 30,
        riseFallConfirmation: 30,
    } as Record<string, number | null | undefined>,
};

jest.mock('@/utils/trading-lab-histogram-defaults', () => ({
    HISTOGRAM_WINDOW_MIN: 1,
    HISTOGRAM_WINDOW_MAX: 20000,
    HISTOGRAM_CUSTOM_DEFAULT_TICKS: 200,
    useTradingLabHistogramDefaults: () => ({
        status: mockHistogramDefaults.status,
        getValue: (key: string) => mockHistogramDefaults.values[key] ?? null,
    }),
}));

const RISE_FALL_KEY = 'digit_trading_lab_histogram_open.rise_fall';
const RISE_FALL_TOOL_KEY = 'digit_trading_lab_histogram_open.rise_fall_tool';
const EVEN_ODD_KEY = 'digit_trading_lab_histogram_open.even_odd';
const MATCHES_DIFFERS_KEY = 'digit_trading_lab_histogram_open.matches_differs';
const OVER_UNDER_KEY = 'digit_trading_lab_histogram_open.over_under';
const RISE_FALL_CONFIRMATION_KEY = 'digit_trading_lab_histogram_confirmation.rise_fall';
const RISE_FALL_TOOL_CONFIRMATION_KEY = 'digit_trading_lab_histogram_confirmation.rise_fall_tool';
const EVEN_ODD_CONFIRMATION_KEY = 'digit_trading_lab_histogram_confirmation.even_odd';
const RISE_FALL_PRIMARY_KEY = 'digit_trading_lab_histogram_primary.rise_fall';
const OVER_UNDER_MAJOR_KEY = 'digit_trading_lab_histogram_ou_major.over_under';
const OVER_UNDER_MIRROR_KEY = 'digit_trading_lab_histogram_ou_mirror.over_under';

const expandCard = (title: string) => {
    // The CollapsibleCard remembers its open state per persistenceKey, so a
    // remounted card may already be open — expand only when collapsed.
    const button = screen.queryByRole('button', { name: `Expand ${title}` });
    if (button) fireEvent.click(button);
};

const getSections = (container: HTMLElement) => container.querySelectorAll('.dtl__histogram-dual-section');

const setMockDefaults = (overrides: Partial<Record<string, number | null>>) => {
    mockHistogramDefaults.status = 'ready';
    mockHistogramDefaults.values = { ...mockHistogramDefaults.values, ...overrides } as Record<string, number | null | undefined>;
};

describe('Trading Lab histogram cards — Rise/Fall primary + confirmation', () => {
    beforeEach(() => {
        window.localStorage.clear();
        mockHistogramDefaults.status = 'ready';
        mockHistogramDefaults.values = {
            ouMajor: 30,
            ouMinor: 30,
            evenOddConfirmation: 30,
            riseFallConfirmation: 30,
        };
    });

    // 6 quotes → 5 movements: R, R, R, F, F (60% rise / 40% fall / 0% equal)
    const quotes = [100, 101, 102, 103, 102, 101];

    it('renders the primary distribution from the general window and keeps the confirmation DEFAULT numeric-free', () => {
        const { container } = render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');

        const sections = getSections(container);
        expect(sections).toHaveLength(2);
        expect(screen.getByText('PRIMARY / MAJOR DISTRIBUTION')).toBeInTheDocument();
        expect(screen.getByText('CONFIRMATION DISTRIBUTION')).toBeInTheDocument();

        const primary = within(sections[0] as HTMLElement);
        expect(primary.getByText('RISE')).toBeInTheDocument();
        expect(primary.getByText('FALL')).toBeInTheDocument();
        expect(primary.getByText('60.0%')).toBeInTheDocument();
        expect(primary.getByText('40.0%')).toBeInTheDocument();
        expect(primary.getByText('0.0%')).toBeInTheDocument();

        // DEFAULT mode: the subtitle shows only the literal DEFAULT — the
        // confidential admin value is never disclosed numerically.
        expect(screen.getByText('Primary 5 of 1000 · Confirmation DEFAULT')).toBeInTheDocument();
        expect(screen.queryByText(/of 30 ticks/)).toBeNull();
        expect(screen.queryByText('30 ticks')).toBeNull();

        // Both window selectors start in DEFAULT and render no inputs.
        expect((screen.getByLabelText('Primary tick source') as HTMLSelectElement).value).toBe('default');
        expect((screen.getByLabelText('Confirmation tick source') as HTMLSelectElement).value).toBe('default');
        expect(screen.queryByLabelText('Custom primary ticks (1 – 20,000)')).toBeNull();
        expect(screen.queryByLabelText('Custom confirmation ticks (0 – 20,000)')).toBeNull();

        // Nothing is persisted for a DEFAULT-mode window.
        expect(window.localStorage.getItem(RISE_FALL_CONFIRMATION_KEY)).toBeNull();
        expect(window.localStorage.getItem(RISE_FALL_PRIMARY_KEY)).toBeNull();
    });

    it('resolves the confirmation DEFAULT window from the admin-configured value', () => {
        // Admin default 2 → confirmation analyses the latest 2 movements
        // (F, F → 100% fall) while the primary keeps the full window.
        setMockDefaults({ riseFallConfirmation: 2 });
        const { container } = render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');

        const sections = getSections(container);
        const confirmation = within(sections[1] as HTMLElement);
        expect(confirmation.getByText('100.0%')).toBeInTheDocument();
        const primary = within(sections[0] as HTMLElement);
        expect(primary.getByText('60.0%')).toBeInTheDocument();

        // The resolved admin value is still never displayed.
        expect(screen.getByText('Primary 5 of 1000 · Confirmation DEFAULT')).toBeInTheDocument();
        expect(screen.queryByText(/of 2 ticks/)).toBeNull();
    });

    it('applies a changed admin default the next time the card mounts', () => {
        const first = render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');
        expect(screen.getByText('Primary 5 of 1000 · Confirmation DEFAULT')).toBeInTheDocument();
        first.unmount();

        // The administrator changes the confidential default (30 → 2).
        setMockDefaults({ riseFallConfirmation: 2 });
        const { container } = render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');

        const sections = getSections(container);
        const confirmation = within(sections[1] as HTMLElement);
        expect(confirmation.getByText('100.0%')).toBeInTheDocument();
        expect(screen.getByText('Primary 5 of 1000 · Confirmation DEFAULT')).toBeInTheDocument();
    });

    it('CUSTOM confirmation analyses the user value, displays it and persists it', () => {
        const { container } = render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');

        fireEvent.change(screen.getByLabelText('Confirmation tick source'), { target: { value: 'custom' } });

        // The first CUSTOM switch seeds the neutral public 200-tick value —
        // never the confidential admin default — pre-filling the input and
        // analysing it immediately (5 movements available of the 200 window).
        expect((screen.getByLabelText('Custom confirmation ticks (0 – 20,000)') as HTMLInputElement).value).toBe('200');
        expect(screen.queryByText('Enter a custom tick value.')).toBeNull();
        expect(screen.getByText('Primary 5 of 1000 · Confirmation 5 of 200 ticks')).toBeInTheDocument();
        expect(window.localStorage.getItem(RISE_FALL_CONFIRMATION_KEY)).toBe('{"mode":"custom","ticks":200}');

        fireEvent.change(screen.getByLabelText('Custom confirmation ticks (0 – 20,000)'), { target: { value: '2' } });

        // Confirmation over the latest 2 movements: F, F → 100% fall.
        const sections = getSections(container);
        const confirmation = within(sections[1] as HTMLElement);
        expect(confirmation.getByText('100.0%')).toBeInTheDocument();
        expect(confirmation.getAllByText('0.0%')).toHaveLength(2);
        expect(screen.getByText('Primary 5 of 1000 · Confirmation 2 of 2 ticks')).toBeInTheDocument();

        // The custom value persists under its own key — mode + quantity only.
        expect(window.localStorage.getItem(RISE_FALL_CONFIRMATION_KEY)).toBe('{"mode":"custom","ticks":2}');
    });

    it('re-seeds the neutral 200-tick CUSTOM start after a DEFAULT detour', () => {
        render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');

        fireEvent.change(screen.getByLabelText('Confirmation tick source'), { target: { value: 'custom' } });
        fireEvent.change(screen.getByLabelText('Custom confirmation ticks (0 – 20,000)'), { target: { value: '2' } });
        expect(window.localStorage.getItem(RISE_FALL_CONFIRMATION_KEY)).toBe('{"mode":"custom","ticks":2}');

        // DEFAULT persists the mode only — the previous quantity is dropped…
        fireEvent.change(screen.getByLabelText('Confirmation tick source'), { target: { value: 'default' } });
        expect(window.localStorage.getItem(RISE_FALL_CONFIRMATION_KEY)).toBe('{"mode":"default"}');

        // …so the next CUSTOM switch starts fresh from the neutral seed.
        fireEvent.change(screen.getByLabelText('Confirmation tick source'), { target: { value: 'custom' } });
        expect((screen.getByLabelText('Custom confirmation ticks (0 – 20,000)') as HTMLInputElement).value).toBe('200');
        expect(window.localStorage.getItem(RISE_FALL_CONFIRMATION_KEY)).toBe('{"mode":"custom","ticks":200}');
    });

    it('keeps the primary and confirmation windows fully independent in CUSTOM mode', () => {
        const { container } = render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');

        fireEvent.change(screen.getByLabelText('Confirmation tick source'), { target: { value: 'custom' } });
        fireEvent.change(screen.getByLabelText('Custom confirmation ticks (0 – 20,000)'), { target: { value: '2' } });
        fireEvent.change(screen.getByLabelText('Primary tick source'), { target: { value: 'custom' } });
        fireEvent.change(screen.getByLabelText('Custom primary ticks (1 – 20,000)'), { target: { value: '3' } });

        // Primary analyses the latest 3 movements (R, F, F → 33.3/66.7/0);
        // confirmation keeps its own 2-movement window (100% fall).
        const sections = getSections(container);
        const primary = within(sections[0] as HTMLElement);
        expect(primary.getByText('33.3%')).toBeInTheDocument();
        expect(primary.getByText('66.7%')).toBeInTheDocument();
        const confirmation = within(sections[1] as HTMLElement);
        expect(confirmation.getByText('100.0%')).toBeInTheDocument();

        expect(screen.getByText('Primary 3 of 3 · Confirmation 2 of 2 ticks')).toBeInTheDocument();
        expect(window.localStorage.getItem(RISE_FALL_PRIMARY_KEY)).toBe('{"mode":"custom","ticks":3}');
    });

    it('changing the general tick configuration never resets a custom confirmation window', () => {
        const { rerender } = render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');
        fireEvent.change(screen.getByLabelText('Confirmation tick source'), { target: { value: 'custom' } });
        fireEvent.change(screen.getByLabelText('Custom confirmation ticks (0 – 20,000)'), { target: { value: '3' } });

        rerender(<RiseFallHistogramCard quotes={quotes} tickCount={2} persistenceKey={RISE_FALL_KEY} />);

        expect((screen.getByLabelText('Custom confirmation ticks (0 – 20,000)') as HTMLInputElement).value).toBe('3');
        expect(window.localStorage.getItem(RISE_FALL_CONFIRMATION_KEY)).toBe('{"mode":"custom","ticks":3}');
        // Primary (DEFAULT) now follows the changed general window (2
        // movements, 100% fall) — the confirmation custom stays untouched.
        expect(screen.getByText('Primary 2 of 2 · Confirmation 3 of 3 ticks')).toBeInTheDocument();
    });

    it('clamps the custom confirmation window to the 0 – 20,000 range', () => {
        render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');

        fireEvent.change(screen.getByLabelText('Confirmation tick source'), { target: { value: 'custom' } });
        const input = screen.getByLabelText('Custom confirmation ticks (0 – 20,000)') as HTMLInputElement;
        fireEvent.change(input, { target: { value: '99999' } });
        expect(window.localStorage.getItem(RISE_FALL_CONFIRMATION_KEY)).toBe('{"mode":"custom","ticks":20000}');

        fireEvent.change(input, { target: { value: '-5' } });
        expect(window.localStorage.getItem(RISE_FALL_CONFIRMATION_KEY)).toBe('{"mode":"custom","ticks":0}');
        expect(screen.getByText('Confirmation window is 0 ticks.')).toBeInTheDocument();
    });

    it('keeps each card view confirmation window fully independent and restores it after remount', () => {
        window.localStorage.setItem(RISE_FALL_TOOL_CONFIRMATION_KEY, '{"mode":"custom","ticks":4}');
        const { unmount } = render(
            <RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_TOOL_KEY} />
        );
        expandCard('Rise/Fall Histogram');
        unmount();

        // A different view (rise_fall vs rise_fall_tool) never shares the value…
        const basic = render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');
        expect((screen.getByLabelText('Confirmation tick source') as HTMLSelectElement).value).toBe('default');
        expect(window.localStorage.getItem(RISE_FALL_CONFIRMATION_KEY)).toBeNull();
        basic.unmount();

        // …and the same view restores its stored custom value after a remount.
        render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_TOOL_KEY} />);
        expandCard('Rise/Fall Histogram');
        expect((screen.getByLabelText('Confirmation tick source') as HTMLSelectElement).value).toBe('custom');
        expect((screen.getByLabelText('Custom confirmation ticks (0 – 20,000)') as HTMLInputElement).value).toBe('4');
    });

    it('migrates the legacy stored confirmation number as the user\u2019s explicit CUSTOM choice', () => {
        window.localStorage.setItem(RISE_FALL_CONFIRMATION_KEY, '2');
        const { container } = render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');

        expect((screen.getByLabelText('Confirmation tick source') as HTMLSelectElement).value).toBe('custom');
        expect((screen.getByLabelText('Custom confirmation ticks (0 – 20,000)') as HTMLInputElement).value).toBe('2');

        const sections = getSections(container);
        const confirmation = within(sections[1] as HTMLElement);
        expect(confirmation.getByText('100.0%')).toBeInTheDocument();
        expect(screen.getByText('Primary 5 of 1000 · Confirmation 2 of 2 ticks')).toBeInTheDocument();
    });

    it('shows the configuration-unavailable state when the admin default cannot be resolved', () => {
        setMockDefaults({ riseFallConfirmation: null });
        render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');

        expect(screen.getByText('Default configuration unavailable.')).toBeInTheDocument();
        expect(screen.queryByText(/Confirmation \d+ of/)).toBeNull();
    });

    it('shows the loading state while the confidential defaults resolve', () => {
        mockHistogramDefaults.status = 'loading';
        mockHistogramDefaults.values = { ouMajor: null, ouMinor: null, evenOddConfirmation: null, riseFallConfirmation: null };
        render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');

        expect(screen.getByText('Loading configuration...')).toBeInTheDocument();
    });

    it('survives card folds without losing a custom confirmation window', () => {
        render(<RiseFallHistogramCard quotes={quotes} tickCount={1000} persistenceKey={RISE_FALL_KEY} />);
        expandCard('Rise/Fall Histogram');
        fireEvent.change(screen.getByLabelText('Confirmation tick source'), { target: { value: 'custom' } });
        fireEvent.change(screen.getByLabelText('Custom confirmation ticks (0 – 20,000)'), { target: { value: '2' } });

        fireEvent.click(screen.getByRole('button', { name: 'Collapse Rise/Fall Histogram' }));
        expandCard('Rise/Fall Histogram');

        expect((screen.getByLabelText('Custom confirmation ticks (0 – 20,000)') as HTMLInputElement).value).toBe('2');
        expect(screen.getByText('Primary 5 of 1000 · Confirmation 2 of 2 ticks')).toBeInTheDocument();
    });
});

describe('Trading Lab histogram cards — Even/Odd primary + confirmation', () => {
    beforeEach(() => {
        window.localStorage.clear();
        mockHistogramDefaults.status = 'ready';
        mockHistogramDefaults.values = {
            ouMajor: 30,
            ouMinor: 30,
            evenOddConfirmation: 30,
            riseFallConfirmation: 30,
        };
        mockUseDigitAnalysisContext.mockReturnValue({ quotes: [], decimalPlaces: null, isLoading: false, error: null });
    });

    // digits at dp=2: 2,3,4,5,6 → 3 even / 2 odd
    const quotes = [1.02, 1.03, 1.04, 1.05, 1.06];

    it('renders the primary even/odd distribution over the general window with a numeric-free DEFAULT confirmation', () => {
        mockUseDigitAnalysisContext.mockReturnValue({ quotes, decimalPlaces: 2, isLoading: false, error: null });
        const { container } = render(<EvenOddHistogramCard tickCount={1000} persistenceKey={EVEN_ODD_KEY} />);
        expandCard('Even/Odd Histogram');

        const sections = getSections(container);
        expect(sections).toHaveLength(2);
        const primary = within(sections[0] as HTMLElement);
        expect(primary.getByText('EVEN')).toBeInTheDocument();
        expect(primary.getByText('ODD')).toBeInTheDocument();
        expect(primary.getByText('60.0%')).toBeInTheDocument();
        expect(primary.getByText('40.0%')).toBeInTheDocument();

        expect(screen.getByText('Primary 5 of 1000 · Confirmation DEFAULT')).toBeInTheDocument();
        expect(screen.queryByText(/of 30 ticks/)).toBeNull();
        expect((screen.getByLabelText('Confirmation tick source') as HTMLSelectElement).value).toBe('default');
    });

    it('resolves the confirmation DEFAULT from the admin-configured value without displaying it', () => {
        // Admin default 2 → latest 2 digits 5, 6 → 1 even / 1 odd → 50/50.
        setMockDefaults({ evenOddConfirmation: 2 });
        mockUseDigitAnalysisContext.mockReturnValue({ quotes, decimalPlaces: 2, isLoading: false, error: null });
        const { container } = render(<EvenOddHistogramCard tickCount={1000} persistenceKey={EVEN_ODD_KEY} />);
        expandCard('Even/Odd Histogram');

        const sections = getSections(container);
        const confirmation = within(sections[1] as HTMLElement);
        expect(confirmation.getAllByText('50.0%')).toHaveLength(2);

        // Primary unchanged (60/40 over the full window).
        const primary = within(sections[0] as HTMLElement);
        expect(primary.getByText('60.0%')).toBeInTheDocument();
        expect(primary.queryByText('50.0%')).toBeNull();

        expect(screen.getByText('Primary 5 of 1000 · Confirmation DEFAULT')).toBeInTheDocument();
    });

    it('CUSTOM confirmation analyses the user value and stays independent of the primary window', () => {
        mockUseDigitAnalysisContext.mockReturnValue({ quotes, decimalPlaces: 2, isLoading: false, error: null });
        const { container } = render(<EvenOddHistogramCard tickCount={1000} persistenceKey={EVEN_ODD_KEY} />);
        expandCard('Even/Odd Histogram');

        fireEvent.change(screen.getByLabelText('Confirmation tick source'), { target: { value: 'custom' } });
        fireEvent.change(screen.getByLabelText('Custom confirmation ticks (0 – 20,000)'), { target: { value: '2' } });

        // Latest 2 digits: 5, 6 → 1 even / 1 odd → 50% / 50%.
        const sections = getSections(container);
        const confirmation = within(sections[1] as HTMLElement);
        expect(confirmation.getAllByText('50.0%')).toHaveLength(2);

        // Primary unchanged (60/40 over the full window).
        const primary = within(sections[0] as HTMLElement);
        expect(primary.getByText('60.0%')).toBeInTheDocument();
        expect(primary.queryByText('50.0%')).toBeNull();

        expect(window.localStorage.getItem(EVEN_ODD_CONFIRMATION_KEY)).toBe('{"mode":"custom","ticks":2}');
        expect(screen.getByText('Primary 5 of 1000 · Confirmation 2 of 2 ticks')).toBeInTheDocument();
    });

    it('CUSTOM primary analyses its own quantity without touching the confirmation window', () => {
        mockUseDigitAnalysisContext.mockReturnValue({ quotes, decimalPlaces: 2, isLoading: false, error: null });
        const { container } = render(<EvenOddHistogramCard tickCount={1000} persistenceKey={EVEN_ODD_KEY} />);
        expandCard('Even/Odd Histogram');

        fireEvent.change(screen.getByLabelText('Primary tick source'), { target: { value: 'custom' } });
        fireEvent.change(screen.getByLabelText('Custom primary ticks (1 – 20,000)'), { target: { value: '3' } });

        // Latest 3 digits: 4, 5, 6 → 2 even / 1 odd → 66.7 / 33.3.
        const sections = getSections(container);
        const primary = within(sections[0] as HTMLElement);
        expect(primary.getByText('66.7%')).toBeInTheDocument();
        expect(primary.getByText('33.3%')).toBeInTheDocument();

        // Confirmation stays on its DEFAULT source.
        expect((screen.getByLabelText('Confirmation tick source') as HTMLSelectElement).value).toBe('default');
        expect(screen.getByText('Primary 3 of 3 · Confirmation DEFAULT')).toBeInTheDocument();
    });

    it('migrates the legacy stored confirmation number as the user\u2019s explicit CUSTOM choice', () => {
        window.localStorage.setItem(EVEN_ODD_CONFIRMATION_KEY, '2');
        mockUseDigitAnalysisContext.mockReturnValue({ quotes, decimalPlaces: 2, isLoading: false, error: null });
        render(<EvenOddHistogramCard tickCount={1000} persistenceKey={EVEN_ODD_KEY} />);
        expandCard('Even/Odd Histogram');

        expect((screen.getByLabelText('Confirmation tick source') as HTMLSelectElement).value).toBe('custom');
        expect((screen.getByLabelText('Custom confirmation ticks (0 – 20,000)') as HTMLInputElement).value).toBe('2');
    });

    it('shows the configuration-unavailable state when the admin default cannot be resolved', () => {
        setMockDefaults({ evenOddConfirmation: null });
        mockUseDigitAnalysisContext.mockReturnValue({ quotes, decimalPlaces: 2, isLoading: false, error: null });
        render(<EvenOddHistogramCard tickCount={1000} persistenceKey={EVEN_ODD_KEY} />);
        expandCard('Even/Odd Histogram');

        expect(screen.getByText('Default configuration unavailable.')).toBeInTheDocument();
    });

    it('shows the loading state while the shared tick stream loads', () => {
        mockUseDigitAnalysisContext.mockReturnValue({ quotes: [], decimalPlaces: null, isLoading: true, error: null });
        render(<EvenOddHistogramCard tickCount={1000} persistenceKey={EVEN_ODD_KEY} />);
        expandCard('Even/Odd Histogram');

        expect(screen.getAllByText('Loading...').length).toBeGreaterThan(0);
    });
});

describe('Trading Lab histogram cards — Over/Under major + mirror windows', () => {
    beforeEach(() => {
        window.localStorage.clear();
        mockHistogramDefaults.status = 'ready';
        mockHistogramDefaults.values = {
            ouMajor: 30,
            ouMinor: 30,
            evenOddConfirmation: 30,
            riseFallConfirmation: 30,
        };
        mockUseDigitAnalysisContext.mockReturnValue({ quotes: [], decimalPlaces: null, isLoading: false, error: null });
    });

    // digits at dp=2: 1,2,3,4,5,6 — barrier 3 (prediction OVER 3, mirror UNDER 6):
    //   MAJOR (barrier 3): over {4,5,6}=3, under {1,2}=2, equal {3}=1 → 50/33.3/16.7
    //   MIRROR (barrier 6): over {}=0, under {1..5}=5, equal {6}=1 → 0/83.3/16.7
    const quotes = [1.01, 1.02, 1.03, 1.04, 1.05, 1.06];

    const renderCard = () => {
        mockUseDigitAnalysisContext.mockReturnValue({ quotes, decimalPlaces: 2, isLoading: false, error: null });
        const rendered = render(
            <OverUnderHistogramCard
                tickCount={1000}
                barrier={3}
                barrierMode='manual'
                barrierRank='most_1'
                prediction='over'
                persistenceKey={OVER_UNDER_KEY}
            />
        );
        expandCard('Over/Under Histogram');
        return rendered;
    };

    it('renders MAJOR and MIRROR sections with independent DEFAULT windows and no numeric disclosure', () => {
        const { container } = renderCard();

        const sections = getSections(container);
        expect(sections).toHaveLength(2);
        expect(sections[0]).toHaveClass('dtl__histogram-dual-section--major');
        expect(sections[1]).toHaveClass('dtl__histogram-dual-section--mirror');

        // Both sides analyse their own DEFAULT windows over the real stream.
        const major = within(sections[0] as HTMLElement);
        expect(major.getByText('OVER')).toBeInTheDocument();
        expect(major.getByText('50.0%')).toBeInTheDocument();
        expect(major.getByText('33.3%')).toBeInTheDocument();
        const mirror = within(sections[1] as HTMLElement);
        expect(mirror.getByText('83.3%')).toBeInTheDocument();

        // DEFAULT mode — the confidential admin values are never shown.
        expect(screen.getByText(/Major DEFAULT/)).toBeInTheDocument();
        expect(screen.getByText(/Mirror DEFAULT/)).toBeInTheDocument();
        expect(screen.queryByText(/of 30 ticks/)).toBeNull();
        expect(screen.queryByText('30 ticks')).toBeNull();
        expect((screen.getByLabelText('Major histogram tick source') as HTMLSelectElement).value).toBe('default');
        expect((screen.getByLabelText('Mirror histogram tick source') as HTMLSelectElement).value).toBe('default');
        expect(window.localStorage.getItem(OVER_UNDER_MAJOR_KEY)).toBeNull();
        expect(window.localStorage.getItem(OVER_UNDER_MIRROR_KEY)).toBeNull();
    });

    it('CUSTOM major analyses its own quantity while the mirror stays on its DEFAULT', () => {
        const { container } = renderCard();

        fireEvent.change(screen.getByLabelText('Major histogram tick source'), { target: { value: 'custom' } });
        // The first CUSTOM switch seeds the neutral 200-tick value (all 6
        // available digits analysed) — never the confidential admin default.
        expect((screen.getByLabelText('Custom major histogram ticks (1 – 20,000)') as HTMLInputElement).value).toBe('200');
        expect(screen.queryByText('Enter a custom tick value.')).toBeNull();
        expect(screen.getByText(/Major 6 of 200 ticks/)).toBeInTheDocument();
        expect(window.localStorage.getItem(OVER_UNDER_MAJOR_KEY)).toBe('{"mode":"custom","ticks":200}');
        fireEvent.change(screen.getByLabelText('Custom major histogram ticks (1 – 20,000)'), { target: { value: '3' } });

        // Latest 3 digits: 4, 5, 6 — all over barrier 3 → OVER 100%.
        const sections = getSections(container);
        const major = within(sections[0] as HTMLElement);
        expect(major.getByText('100.0%')).toBeInTheDocument();
        expect(major.getAllByText('0.0%')).toHaveLength(2);

        // The mirror keeps analysing its DEFAULT window (unchanged 83.3%).
        const mirror = within(sections[1] as HTMLElement);
        expect(mirror.getByText('83.3%')).toBeInTheDocument();

        expect(screen.getByText(/Major 3 of 3 ticks/)).toBeInTheDocument();
        expect(screen.getByText(/Mirror DEFAULT/)).toBeInTheDocument();
        expect(window.localStorage.getItem(OVER_UNDER_MAJOR_KEY)).toBe('{"mode":"custom","ticks":3}');
        expect(window.localStorage.getItem(OVER_UNDER_MIRROR_KEY)).toBeNull();
    });

    it('CUSTOM mirror is fully independent from a CUSTOM major', () => {
        const { container } = renderCard();

        fireEvent.change(screen.getByLabelText('Major histogram tick source'), { target: { value: 'custom' } });
        fireEvent.change(screen.getByLabelText('Custom major histogram ticks (1 – 20,000)'), { target: { value: '6' } });
        fireEvent.change(screen.getByLabelText('Mirror histogram tick source'), { target: { value: 'custom' } });
        fireEvent.change(screen.getByLabelText('Custom mirror histogram ticks (1 – 20,000)'), { target: { value: '2' } });

        // Major over all 6 digits (50% over barrier 3); mirror over the
        // latest 2 digits (5, 6 — barrier 6: under {5}=1, equal {6}=1 →
        // 50% under / 50% equal).
        const sections = getSections(container);
        const major = within(sections[0] as HTMLElement);
        expect(major.getByText('50.0%')).toBeInTheDocument();
        const mirror = within(sections[1] as HTMLElement);
        expect(mirror.getAllByText('50.0%')).toHaveLength(2);

        expect(screen.getByText(/Major 6 of 6 ticks/)).toBeInTheDocument();
        expect(screen.getByText(/Mirror 2 of 2 ticks/)).toBeInTheDocument();
        expect(window.localStorage.getItem(OVER_UNDER_MAJOR_KEY)).toBe('{"mode":"custom","ticks":6}');
        expect(window.localStorage.getItem(OVER_UNDER_MIRROR_KEY)).toBe('{"mode":"custom","ticks":2}');
    });

    it('shows the configuration-unavailable state when an admin default cannot be resolved', () => {
        setMockDefaults({ ouMajor: null, ouMinor: null });
        mockUseDigitAnalysisContext.mockReturnValue({ quotes, decimalPlaces: 2, isLoading: false, error: null });
        render(
            <OverUnderHistogramCard
                tickCount={1000}
                barrier={3}
                barrierMode='manual'
                barrierRank='most_1'
                prediction='over'
                persistenceKey={OVER_UNDER_KEY}
            />
        );
        expandCard('Over/Under Histogram');

        expect(screen.getByText('Default configuration unavailable.')).toBeInTheDocument();
        expect(screen.queryByText(/Major \d+ of/)).toBeNull();
        expect(screen.queryByText(/Mirror \d+ of/)).toBeNull();
    });

    it('applies changed admin defaults the next time the card mounts', () => {
        const first = renderCard();
        expect(screen.getByText(/Major DEFAULT/)).toBeInTheDocument();
        first.unmount();

        // Administrator changes the confidential defaults (30 → 2).
        setMockDefaults({ ouMajor: 2, ouMinor: 4 });
        const { container } = renderCard();

        // Major over the latest 2 digits (5, 6 — barrier 3: 100% over);
        // mirror over the latest 4 digits (3, 4, 5, 6 — barrier 6:
        // under {3,4,5}=3, equal {6}=1 → 75% under / 25% equal).
        const sections = getSections(container);
        const major = within(sections[0] as HTMLElement);
        expect(major.getByText('100.0%')).toBeInTheDocument();
        const mirror = within(sections[1] as HTMLElement);
        expect(mirror.getByText('75.0%')).toBeInTheDocument();
        expect(mirror.getByText('25.0%')).toBeInTheDocument();

        expect(screen.getByText(/Major DEFAULT/)).toBeInTheDocument();
        expect(screen.getByText(/Mirror DEFAULT/)).toBeInTheDocument();
        expect(screen.queryByText(/of 2 ticks/)).toBeNull();
        expect(screen.queryByText(/of 4 ticks/)).toBeNull();
    });
});

describe('Trading Lab histogram cards — Match/Differs rank comparison', () => {
    beforeEach(() => {
        window.localStorage.clear();
        mockHistogramDefaults.status = 'ready';
        mockHistogramDefaults.values = {
            ouMajor: 30,
            ouMinor: 30,
            evenOddConfirmation: 30,
            riseFallConfirmation: 30,
        };
        mockUseDigitAnalysisContext.mockReturnValue({ quotes: [], decimalPlaces: null, isLoading: false, error: null });
    });

    // digits at dp=2: 7,3,7,9,7,3,1 → counts: 7→3, 3→2, 1→1, 9→1, others 0.
    // Most order (count desc, digit asc): 7, 3, 1, 9, 0, 2, 4, 5, 6, 8.
    // Least order (count asc, digit asc): 0, 2, 4, 5, 6, 8, 1, 9, 3, 7.
    const quotes = [1.07, 1.03, 1.07, 1.09, 1.07, 1.03, 1.01];

    const renderCard = (tickCount = 1000, quoteList = quotes) => {
        mockUseDigitAnalysisContext.mockReturnValue({
            quotes: quoteList,
            decimalPlaces: 2,
            isLoading: false,
            error: null,
        });
        const rendered = render(<MatchDiffersHistogramCard tickCount={tickCount} persistenceKey={MATCHES_DIFFERS_KEY} />);
        expandCard('Match/Differs Histogram');
        return rendered;
    };

    it('renders ONE card with TWO comparison sections in the Over/Under dual-split format — never a primary/confirmation split', () => {
        const { container } = renderCard();

        expect(screen.getByText('MOST-APPEARING DIGIT COMPARISON')).toBeInTheDocument();
        expect(screen.getByText('LEAST-APPEARING DIGIT COMPARISON')).toBeInTheDocument();
        expect(screen.queryByText('PRIMARY / MAJOR DISTRIBUTION')).toBeNull();
        expect(screen.queryByText('CONFIRMATION DISTRIBUTION')).toBeNull();
        expect(screen.queryByLabelText('Confirmation tick source')).toBeNull();
        expect(screen.getByText('7 of 1000 ticks')).toBeInTheDocument();

        // The Over/Under one-card dual-split format: the shared
        // dtl__histogram-dual grid holds exactly TWO equal side-by-side
        // boxed halves — MOST-APPEARING left, LEAST-APPEARING right.
        const dualWrapper = container.querySelector('.dtl__histogram-dual');
        expect(dualWrapper).not.toBeNull();
        const halves = Array.from(dualWrapper?.querySelectorAll('.dtl__histogram-dual-section') ?? []);
        expect(halves).toHaveLength(2);
        expect(halves[0]).toHaveClass('dtl__histogram-dual-section--most');
        expect(halves[1]).toHaveClass('dtl__histogram-dual-section--least');
        // Equal-weight halves — deliberately NO major/minor (or
        // primary/confirmation) hierarchy modifiers.
        halves.forEach(half => {
            expect(half).not.toHaveClass('dtl__histogram-dual-section--major');
            expect(half).not.toHaveClass('dtl__histogram-dual-section--mirror');
            expect(half).not.toHaveClass('dtl__histogram-dual-section--primary');
            expect(half).not.toHaveClass('dtl__histogram-dual-section--confirmation');
        });
        expect(screen.getByText('MOST')).toBeInTheDocument();
        expect(screen.getByText('LEAST')).toBeInTheDocument();
        // The legacy stacked-section layout is gone.
        expect(container.querySelector('.dtl__histogram-comparison')).toBeNull();
        expect(container.querySelector('.dtl__histogram-comparison-section')).toBeNull();
    });

    it('defaults to 1st vs 2nd Most and 1st vs 2nd Least with the actual digits resolved', () => {
        renderCard();

        const mostFirst = screen.getByLabelText('MOST-APPEARING DIGIT COMPARISON first rank') as HTMLSelectElement;
        const mostSecond = screen.getByLabelText('MOST-APPEARING DIGIT COMPARISON second rank') as HTMLSelectElement;
        const leastFirst = screen.getByLabelText('LEAST-APPEARING DIGIT COMPARISON first rank') as HTMLSelectElement;
        const leastSecond = screen.getByLabelText('LEAST-APPEARING DIGIT COMPARISON second rank') as HTMLSelectElement;

        expect(mostFirst.value).toBe('most_1');
        expect(mostSecond.value).toBe('most_2');
        expect(leastFirst.value).toBe('least_1');
        expect(leastSecond.value).toBe('least_2');

        // 1st Most = 7 vs 2nd Most = 3; 1st Least = 0 vs 2nd Least = 2.
        expect(screen.getByText('Actual: Digit 7 vs Digit 3')).toBeInTheDocument();
        expect(screen.getByText('Actual: Digit 0 vs Digit 2')).toBeInTheDocument();
    });

    it('counts digit frequencies correctly and renders both compared digits as bars', () => {
        renderCard();

        // 7 → 3/7 = 42.9%, 3 → 2/7 = 28.6%.
        expect(screen.getByText('DIGIT 7')).toBeInTheDocument();
        expect(screen.getByText('DIGIT 3')).toBeInTheDocument();
        expect(screen.getByText('42.9%')).toBeInTheDocument();
        expect(screen.getByText('28.6%')).toBeInTheDocument();
    });

    it('offers 1st–10th ranks on every selector and re-resolves immediately on change', () => {
        const { container } = renderCard();

        const mostSecond = screen.getByLabelText('MOST-APPEARING DIGIT COMPARISON second rank') as HTMLSelectElement;
        const options = Array.from(mostSecond.options).map(option => option.value);
        expect(options).toHaveLength(10);
        expect(options).toEqual([
            'most_1', 'most_2', 'most_3', 'most_4', 'most_5',
            'most_6', 'most_7', 'most_8', 'most_9', 'most_10',
        ]);
        expect(Array.from(mostSecond.options).map(option => option.label)).toEqual([
            '1st Most Appearing', '2nd Most Appearing', '3rd Most Appearing', '4th Most Appearing',
            '5th Most Appearing', '6th Most Appearing', '7th Most Appearing', '8th Most Appearing',
            '9th Most Appearing', '10th Most Appearing',
        ]);

        // 5th Most = digit 0 (first of the zero-count tie) → 7 vs 0.
        fireEvent.change(mostSecond, { target: { value: 'most_5' } });
        expect(screen.getByText('Actual: Digit 7 vs Digit 0')).toBeInTheDocument();
        const mostSection = container.querySelectorAll('.dtl__histogram-dual-section--most')[0] as HTMLElement;
        expect(within(mostSection).getByText('DIGIT 0')).toBeInTheDocument();
        expect(within(mostSection).getByText('0.0%')).toBeInTheDocument();
        // The least section is untouched by the most section's change.
        expect(screen.getByText('Actual: Digit 0 vs Digit 2')).toBeInTheDocument();
    });

    it('supports same-rank comparisons on both sides and displays them exactly as configured', () => {
        renderCard();

        const mostSecond = screen.getByLabelText('MOST-APPEARING DIGIT COMPARISON second rank') as HTMLSelectElement;
        fireEvent.change(mostSecond, { target: { value: 'most_1' } });

        expect(screen.getByText('Actual: Digit 7 vs Digit 7')).toBeInTheDocument();
        expect(screen.getAllByText('DIGIT 7')).toHaveLength(2);
        expect(screen.getAllByText('42.9%')).toHaveLength(2);

        const leastFirst = screen.getByLabelText('LEAST-APPEARING DIGIT COMPARISON first rank') as HTMLSelectElement;
        const leastSecond = screen.getByLabelText('LEAST-APPEARING DIGIT COMPARISON second rank') as HTMLSelectElement;
        fireEvent.change(leastFirst, { target: { value: 'least_10' } });
        fireEvent.change(leastSecond, { target: { value: 'least_10' } });

        // 10th Least = 7 (the most-appearing digit).
        expect(screen.getAllByText('Actual: Digit 7 vs Digit 7')).toHaveLength(2);
    });

    it('derives both sections from the same configured tick-history window', () => {
        // Window of the last 3 ticks → digits 7, 3, 1 (one each; ties by digit
        // asc). Both sections resolve against that SAME 3-digit dataset: the
        // most ranking orders the present digits (1 vs 3) while the least
        // ranking is completed by the zero-count digits (0 vs 2).
        renderCard(3);

        expect(screen.getByText('3 of 3 ticks')).toBeInTheDocument();
        expect(screen.getByText('Actual: Digit 1 vs Digit 3')).toBeInTheDocument();
        expect(screen.getByText('Actual: Digit 0 vs Digit 2')).toBeInTheDocument();
    });

    it('follows new live ticks — rankings and histograms update without any reload', () => {
        const { rerender } = renderCard();

        expect(screen.getByText('Actual: Digit 7 vs Digit 3')).toBeInTheDocument();

        mockUseDigitAnalysisContext.mockReturnValue({
            quotes: [...quotes, 1.07, 1.07],
            decimalPlaces: 2,
            isLoading: false,
            error: null,
        });
        rerender(<MatchDiffersHistogramCard tickCount={1000} persistenceKey={MATCHES_DIFFERS_KEY} />);

        // 7 → 5/9 = 55.6% — the same rank now resolves with fresh data.
        expect(screen.getByText('Actual: Digit 7 vs Digit 3')).toBeInTheDocument();
        expect(screen.getByText('55.6%')).toBeInTheDocument();
        expect(screen.getByText('9 of 1000 ticks')).toBeInTheDocument();
    });

    it('shows the waiting state before any tick data arrives', () => {
        mockUseDigitAnalysisContext.mockReturnValue({ quotes: [], decimalPlaces: null, isLoading: true, error: null });
        render(<MatchDiffersHistogramCard tickCount={1000} persistenceKey={MATCHES_DIFFERS_KEY} />);
        expandCard('Match/Differs Histogram');

        expect(screen.getByText('Loading...')).toBeInTheDocument();
    });
});

describe('BarrierSelect — side-scoped optgroups (Over & Under Automation panels)', () => {
    const renderSelect = (directions?: Array<'over' | 'under'>) => render(
        <BarrierSelect
            value={{ direction: 'over', barrier: 6 }}
            onChange={() => undefined}
            wrapClassName='test-wrap'
            selectClassName='test-select'
            chevronClassName='test-chevron'
            ariaLabel='data barrier'
            directions={directions}
        />,
    );

    it('renders both Over and Under optgroups by default (the original behavior)', () => {
        renderSelect();
        const select = screen.getByRole('combobox', { name: 'data barrier' });
        expect(within(select).getByRole('group', { name: 'Over' })).toBeInTheDocument();
        expect(within(select).getByRole('group', { name: 'Under' })).toBeInTheDocument();
        // The full original option lists survive untouched.
        expect(within(select).getAllByRole('option').length).toBe(18);
    });

    it('scopes an Over panel’s select to the Over optgroup only', () => {
        renderSelect(['over']);
        const select = screen.getByRole('combobox', { name: 'data barrier' });
        expect(within(select).getByRole('group', { name: 'Over' })).toBeInTheDocument();
        expect(within(select).queryByRole('group', { name: 'Under' })).not.toBeInTheDocument();
        expect(within(select).getAllByRole('option').length).toBe(9);
    });

    it('scopes an Under panel’s select to the Under optgroup only', () => {
        renderSelect(['under']);
        const select = screen.getByRole('combobox', { name: 'data barrier' });
        expect(within(select).queryByRole('group', { name: 'Over' })).not.toBeInTheDocument();
        expect(within(select).getByRole('group', { name: 'Under' })).toBeInTheDocument();
        expect(within(select).getAllByRole('option').length).toBe(9);
    });
});
