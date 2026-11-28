import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { CONNECTION_STATUS, setConnectionStatus } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));
jest.mock('@/services/copy-trading-service', () => ({
    notifyCopyTradingPurchase: jest.fn(),
    makeCopySourceTransactionId: () => 'mock-automation-source',
}));
const mockObserver = { emit: jest.fn(), register: jest.fn(), unregister: jest.fn() };
jest.mock('@/external/bot-skeleton/utils', () => ({ observer: mockObserver }));
jest.mock('@/external/bot-skeleton/utils/observer', () => ({ observer: mockObserver }));
jest.mock('@/components/bot-notification/bot-notification', () => ({ botNotification: jest.fn() }));
const mockContractEvent = jest.fn();
jest.mock('@/hooks/useStore', () => {
    const store = {
        client: { currency: 'USD', balance: '1000', loginid: 'VRTC_TEST', is_virtual: true },
        transactions: { onBotContractEvent: mockContractEvent },
    };
    return { useStore: () => store };
});
jest.mock('@/components/shared_ui/digit-analyzer/digit-analysis-context', () => {
    const context = { quotes: [], digits: [], isLoading: false, symbol: 'R_10', decimalPlaces: 2 };
    return {
        DigitAnalysisProvider: ({ children }: { children: React.ReactNode }) => children,
        useDigitAnalysisContext: () => context,
    };
});
jest.mock('@/components/shared_ui/market-selector', () => () => null);
jest.mock('@/components/shared_ui/icon/icon', () => () => null);
jest.mock('@/utils/supabase/adminGuides', () => ({
    fetchAdminGuides: async () => [],
    getPublishedStrategyRecommendations: () => [],
    hasQueuedRecommendedStrategy: () => false,
    RECOMMENDED_STRATEGY_QUEUED_EVENT: 'mock-guide',
}));

import {
    appendOuaDigit,
    buildOuaMonitorRows,
    buildOuaScannerResult,
    clampOuaOverBarrier,
    clampOuaUnderBarrier,
    computeOuaHistogramSeries,
    createOuaDistributionFromCounts,
    deriveOuaLosingDigits,
    describeOuaPhase,
    describeOuaStrategy,
    evaluateOuaSideQualification,
    getOuaTradePredictionPercent,
    normalizeOuaEqualityTolerance,
    normalizeOuaThreshold,
    ouaBonusDigit,
    OuaDistributionSnapshot,
    ouaLaneKey,
    ouaRetryDelay,
    OuaSignalStateMachine,
    readOuaHistory,
    readOuaOwnedTick,
    resolveOuaBothConflict,
    sortOuaScannerResults,
} from '../over-under-automation-engine';

// ───────────── Fixtures ─────────────
// Integer counts on a 1,000-tick sample (0.1% granularity): every
// requested percentage is exact, so the strict < 9.8% threshold and the
// integer-count equality comparisons are exact too. Every fixture sums
// to exactly 1,000 so the samples are complete (ready).
const SAMPLE = 1000;

const snapshotFromCounts = (
    countsByDigit: number[],
    opts: { ready?: boolean; revision?: number } = {},
): OuaDistributionSnapshot => {
    const counts = Array.from({ length: 10 }, (_, digit) => Math.max(0, Math.round(countsByDigit[digit] || 0)));
    return createOuaDistributionFromCounts(
        counts,
        counts.reduce((sum, count) => sum + count, 0),
        SAMPLE,
        opts.revision ?? 1,
        Date.now(),
        opts.ready ?? true,
    );
};

// Over gate passes WITH its bonus digit 4 (0-4 all below 9.8%); the
// Under gate passes without its bonus (digit 5 absorbs the remainder —
// all ten digits cannot sit below 9.8% on a complete sample).
//   digits 0–4 = 97, 96, 97, 97, 95 · digit 5 = 134 · digits 6–9 = 96, 97, 95, 96
const OVER_ELIGIBLE = [97, 96, 97, 97, 95, 134, 96, 97, 95, 96];

// Mirror fixture — Under gate passes WITH its bonus digit 5.
const UNDER_ELIGIBLE = [97, 96, 97, 97, 134, 95, 96, 97, 95, 96];

// A failing-Over variant: digit 0 at exactly 9.8% (98/1000).
const OVER_FAIL_AT_THRESHOLD = [98, 96, 97, 97, 95, 133, 96, 97, 95, 96];

// Observation helper — counts of the Over/Under DATA series.
const observe = (
    machine: OuaSignalStateMachine,
    params: {
        qualified: boolean;
        ready?: boolean;
        primaryCount: number;
        oppositeCount: number;
        tickId: number;
        tolerance?: number;
        pullbacks?: 1 | 2;
    },
) => machine.observe({
    tickId: params.tickId,
    qualified: params.qualified,
    ready: params.ready ?? true,
    primaryCount: params.primaryCount,
    oppositeCount: params.oppositeCount,
    sampleSize: SAMPLE,
    tolerancePercent: params.tolerance ?? 0,
    pullbacks: params.pullbacks,
});

describe.each(['over', 'under'] as const)('November stabilization — %s', side => {
    const actions = (counts: number[], pullbacks: 1 | 2, tolerancePercent = 0) => {
        const machine = new OuaSignalStateMachine(side);
        return counts.flatMap((primaryCount, index) =>
            machine.observe({
                tickId: index + 1, qualified: true, ready: true, primaryCount,
                oppositeCount: 8, sampleSize: 30, tolerancePercent, pullbacks,
            }).action === 'buy' ? [index] : []);
    };
    it('accepts rising equality and skipped equality once per fresh crossing', () => {
        expect(actions([8, 8, 7, 8, 8, 9, 7, 9], 1)).toEqual([3, 7]);
        expect(actions([7, 9, 9, 10], 1, 5)).toEqual([1]);
    });
    it('requires a rebound into strict dominance after a decline into equality', () => {
        expect(actions([10, 8, 8, 9], 1)).toEqual([3]);
        expect(actions([11, 10, 8, 9], 1)).toEqual([]);
        expect(actions([11, 10, 8, 9], 2)).toEqual([3]);
        expect(actions([12, 11, 10, 8, 9, 8, 9], 2)).toEqual([6]);
    });
    it('applies an inclusive pullback limit and treats a flat tick as neutral', () => {
        expect(actions([15, 14, 14, 15], 1)).toEqual([3]);
        expect(actions([15, 14, 15], 2)).toEqual([2]);
        expect(actions([15, 14, 13, 14], 1)).toEqual([]);
        expect(actions([15, 14, 13, 14], 2)).toEqual([3]);
        expect(actions([14, 15, 16], 2)).toEqual([]);
    });
    it('recovers only after a gain and a new complete setup following 3+ declines', () => {
        expect(actions([16, 15, 14, 13, 12, 13, 14, 13, 14], 1)).toEqual([8]);
        expect(actions([16, 15, 14, 13, 14, 13, 12, 11, 12, 11, 10, 11], 2)).toEqual([11]);
    });
});

describe('Automation tick ownership', () => {
    it('uses each symbol’s precision and counts only valid, distinct history ticks in timestamp order', () => {
        expect(readOuaHistory(
            ['1.09', '1.23', '9.99', '', 1.2, Infinity], [2, 1, 2, 3, 4, 5], 3,
            quote => Number.isFinite(Number(quote)) ? Number(Number(quote).toFixed(2).slice(-1)) : null,
        )).toEqual({ digits: [3, 9, 0], lastEpoch: 4 });
    });
    it('rejects another owner, symbol, repeated epoch, or missing timestamp', () => {
        const message = { subscription: { id: 'owned' }, tick: { symbol: 'R_10', quote: '1.02', epoch: 12 } };
        expect(readOuaOwnedTick(message, 'R_10', 'owned', 11)).toEqual({ quote: '1.02', epoch: 12 });
        expect(readOuaOwnedTick(message, 'R_10', 'old', 11)).toBeNull();
        expect(readOuaOwnedTick(message, 'R_20', 'owned', 11)).toBeNull();
        expect(readOuaOwnedTick(message, 'R_10', 'owned', 12)).toBeNull();
        expect(readOuaOwnedTick({ ...message, tick: { ...message.tick, epoch: undefined } }, 'R_10', 'owned', 11)).toBeNull();
    });
    it('backs off retries with a cap, jitter, and a provider-supplied delay floor', () => {
        expect(ouaRetryDelay(1, 0.5)).toBe(2250);
        expect(ouaRetryDelay(2, 0)).toBe(4000);
        expect(ouaRetryDelay(100, 0.5)).toBe(60250);
        expect(ouaRetryDelay(2, 0, 90000)).toBe(90000);
    });
});

describe('Mounted Automation with a mock broker', () => {
    type Message = Record<string, unknown>;
    const symbols = ['R_10', 'R_25'];
    const tick = (symbol: string, epoch: number, digit: number) => ({
        msg_type: 'tick', subscription: { id: `feed-${symbol}` },
        tick: { symbol, quote: `100.0${digit}`, epoch },
    });

    async function setup(
        overrides: Record<string, unknown> = {},
        intercept?: (request: Message) => Promise<Message> | undefined,
        markets = symbols,
    ) {
        const Lab = (await import('../digit-trading-lab')).default;
        const listeners = new Set<(event: { data: Message }) => void>();
        let contractId = 987653;
        const send = jest.fn(async (request: Message): Promise<Message> => {
            const deferred = intercept?.(request);
            if (deferred) return deferred;
            if (request.contracts_for) {
                return { contracts_for: { available: ['DIGITMATCH', 'DIGITDIFF', 'DIGITOVER', 'DIGITUNDER'].map(contract_type => ({ contract_type })) } };
            }
            if (request.ticks_history) {
                // A: only Over qualifies. B: only Under qualifies.
                const prices = Array.from({ length: 40 }, (_, index) => {
                    const overDigit = [11, 20, 21].includes(index) ? 8 : [25, 26, 27].includes(index) ? 1 : 6;
                    const digit = request.ticks_history === 'R_10' ? overDigit
                        : request.ticks_history === 'R_25' ? 9 - overDigit : index % 2 ? 9 : 0;
                    return `100.0${digit}`;
                });
                return { pip_size: 2, history: {
                    prices,
                    times: Array.from({ length: 40 }, (_, index) => index + 1),
                } };
            }
            if (request.ticks) return tick(String(request.ticks), 41, request.ticks === 'R_10' ? 6 : 3);
            if (request.proposal) return { proposal: { id: 'mock-proposal', ask_price: 0.35 } };
            if (request.buy) return { buy: { contract_id: ++contractId, buy_price: 0.35, payout: 0.78 } };
            return {};
        });
        Object.assign(api_base, {
            active_symbols: markets.map(symbol => ({
                symbol, display_name: `Fixture ${symbol}`, market: 'synthetic_index', submarket: 'random_index',
            })),
            api: { send, onMessage: () => ({ subscribe: (listener: (event: { data: Message }) => void) => {
                listeners.add(listener);
                return { unsubscribe: () => listeners.delete(listener) };
            } }) },
        });
        localStorage.setItem('digit_trading_lab_config', JSON.stringify({
            contractType: 'over_under_automation', tickCount: 40,
            over_under_automation: { prediction: 'over', ouAutomationBothEnabled: true, ...overrides },
        }));
        localStorage.setItem('digit_trading_lab_oua_automation_open', '1');
        const view = render(React.createElement(Lab));
        await act(async () => { await jest.advanceTimersByTimeAsync(200); });
        return { ...view, send, listeners, push: (data: Message) => listeners.forEach(listener => listener({ data })) };
    }

    beforeEach(() => { jest.useFakeTimers(); localStorage.clear(); mockContractEvent.mockClear(); mockObserver.emit.mockClear(); });
    afterEach(() => { jest.useRealTimers(); localStorage.clear(); });

    it('discovers and binds different markets before START, with one stream each and zero buy requests', async () => {
        const { send, unmount, container } = await setup();
        expect(send.mock.calls.filter(([req]) => req.ticks_history).map(([req]) => req.ticks_history)).toEqual(symbols);
        expect(send.mock.calls.filter(([req]) => req.ticks).map(([req]) => req.ticks)).toEqual(symbols);
        expect(send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
        const sections = container.querySelectorAll('.dtl__oua-digit-section');
        expect(sections).toHaveLength(2);
        expect(sections[0].textContent).toContain('Fixture R_10');
        expect(sections[1].textContent).toContain('Fixture R_25');
        unmount();
        expect(send.mock.calls.filter(([req]) => req.forget).map(([req]) => req.forget)).toEqual(['feed-R_10', 'feed-R_25']);
    });

    const advance = async (ms = 200) => {
        await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
    };
    const emitTick = async (view: Awaited<ReturnType<typeof setup>>, symbol: string, epoch: number, digit: number) => {
        act(() => view.push(tick(symbol, epoch, digit)));
        await advance();
    };
    const prepareFirstEntry = async (view: Awaited<ReturnType<typeof setup>>, analysisBarrier = 6) => {
        await emitTick(view, 'R_10', 42, analysisBarrier); // Below, live baseline before START
        expect(view.container.querySelector('.dtl__oua-signal-row')?.textContent).toContain('Below the opposite series');
        const start = screen.getByRole('button', { name: /^start$/i });
        expect(start).toBeEnabled();
        fireEvent.click(start);
        await advance();
        expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument();
        expect(view.container.querySelector('.dtl__oua-signal-row')?.textContent).toContain('6.67% vs');
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
        await emitTick(view, 'R_10', 43, 8); // Upward crossing into, first genuine equality
    };
    const finalize = async (view: Awaited<ReturnType<typeof setup>>, contractId = 987654) => {
        act(() => view.push({
            msg_type: 'proposal_open_contract',
            proposal_open_contract: { contract_id: contractId, is_sold: 1, status: 'won', profit: '0.43' },
        }));
        await advance();
    };

    it('buys the correct target on first equality, never repeats persistent equality, and keeps scanning after STOP', async () => {
        const view = await setup({ executionMode: 'conditions' });
        await prepareFirstEntry(view);
        expect(view.container.querySelector('.dtl__oua-signal-row')?.textContent).toContain('Exact equality — entry signal');
        expect(view.send.mock.calls.find(([req]) => req.proposal)?.[0]).toMatchObject({
            contract_type: 'DIGITOVER', barrier: '3', amount: 0.35,
        });
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        await finalize(view);
        await emitTick(view, 'R_10', 44, 6);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        fireEvent.click(screen.getByRole('button', { name: /^stop$/i }));
        await emitTick(view, 'R_10', 45, 2);
        await emitTick(view, 'R_10', 46, 8);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        expect(view.send.mock.calls.filter(([req]) => req.forget && String(req.forget).startsWith('feed-'))).toHaveLength(0);
        view.unmount();
    });

    it('invalidates active selections on a category, side and qualification-window change while scanning', async () => {
        const view = await setup();
        const sections = () => Array.from(view.container.querySelectorAll('.dtl__oua-digit-section'));
        const histories = () => view.send.mock.calls.filter(([request]) => request.ticks_history).map(([request]) => request);

        fireEvent.click(screen.getByRole('button', { name: /expand auto market monitor/i }));
        const continuous = screen.getByRole('checkbox', { name: /continuous indices/i });
        fireEvent.click(continuous);
        await advance();
        expect(view.send.mock.calls.filter(([request]) => request.forget).map(([request]) => request.forget))
            .toEqual(['feed-R_10', 'feed-R_25']);
        await emitTick(view, 'R_25', 42, 1);
        expect(sections().map(section => section.textContent).join(' ')).not.toContain('Fixture R_25');

        fireEvent.click(screen.getByRole('checkbox', { name: /^both$/i }));
        fireEvent.click(screen.getByRole('button', { name: /^under$/i }));
        const window = view.container.querySelector('input[max="20000"]');
        expect(window).not.toBeNull();
        fireEvent.change(window as HTMLInputElement, { target: { value: '35' } });
        await advance();
        expect(histories()).toHaveLength(2);

        fireEvent.click(continuous);
        await advance();
        expect(histories().slice(2)).toHaveLength(2);
        expect(histories().slice(2).map(request => request.ticks_history)).toEqual(symbols);
        expect(sections().map(section => section.textContent).join(' ')).toContain('Fixture R_25');
        expect(sections().map(section => section.textContent).join(' ')).not.toContain('Fixture R_10');
        expect(view.send.mock.calls.filter(([request]) => request.proposal || request.buy)).toHaveLength(0);
        view.unmount();
    });

    it('does not buy on equality produced only by the other side’s analysis barrier', async () => {
        const view = await setup({ executionMode: 'conditions', ouAutomationBothEnabled: false }, request =>
            request.ticks_history === 'R_10' ? Promise.resolve({
                pip_size: 2,
                history: {
                    prices: Array.from({ length: 40 }, (_, i) =>
                        [11, 12, 20, 21].includes(i) ? '100.08'
                            : [25, 26, 27].includes(i) ? '100.01'
                            : [22, 23].includes(i) ? '100.05' : '100.06'),
                    times: Array.from({ length: 40 }, (_, i) => i + 1),
                },
            }) : undefined, ['R_10']);
        await emitTick(view, 'R_10', 42, 8); // 4 vs 5 on Over 6
        fireEvent.click(screen.getByRole('button', { name: /^start$/i }));
        await advance();
        await emitTick(view, 'R_10', 43, 6); // 3 vs 5 on Over 6, 3 vs 3 with the wrong barrier
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
        view.unmount();
    });

    it('blocks an otherwise valid entry below the configured trade prediction minimum', async () => {
        const view = await setup({ executionMode: 'conditions', ouAutomationPredictionMinimum: 100 });
        await prepareFirstEntry(view);
        expect(view.container.querySelector('.dtl__oua-signal-row')?.textContent).toContain('Exact equality');
        expect(view.send.mock.calls.filter(([request]) => request.proposal || request.buy)).toHaveLength(0);
        view.unmount();
    });

    it('counts winning digits on the edited prediction barrier and excludes equality', () => {
        const counts = [0, 0, 0, 0, 6, 18, 6, 0, 0, 0];
        expect(getOuaTradePredictionPercent('over', 5, counts, 30)).toBe(20);
        expect(getOuaTradePredictionPercent('under', 6, counts, 30)).toBe(80);
        expect(getOuaTradePredictionPercent('over', 4, counts, 30)).toBe(80);
        expect(getOuaTradePredictionPercent('under', 5, counts, 30)).toBe(20);
    });

    it('does not replay an equality observed before START', async () => {
        const view = await setup({ executionMode: 'conditions' });
        await emitTick(view, 'R_10', 42, 6);
        await emitTick(view, 'R_10', 43, 8);
        expect(view.send.mock.calls.filter(([req]) => req.proposal || req.buy)).toHaveLength(0);
        fireEvent.click(screen.getByRole('button', { name: /^start$/i }));
        await emitTick(view, 'R_10', 44, 6);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
        await emitTick(view, 'R_10', 45, 2);
        await emitTick(view, 'R_10', 46, 8);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        await finalize(view);
        view.unmount();
    });

    it('watches a disqualified market and replaces it without interrupting the opposite side', async () => {
        const view = await setup({}, undefined, [...symbols, 'R_50']);
        for (let i = 42; i <= 45; i += 1) act(() => view.push(tick('R_10', i, 0)));
        await advance();
        let sections = view.container.querySelectorAll('.dtl__oua-digit-section');
        expect(sections[0].textContent).toContain('Watching');
        expect(sections[1].textContent).toContain('Fixture R_25');
        for (let i = 42; i <= 82; i += 1) act(() => view.push(tick('R_50', i, 6)));
        await advance(400);
        sections = view.container.querySelectorAll('.dtl__oua-digit-section');
        expect(sections[0].textContent).toContain('Fixture R_50');
        expect(sections[1].textContent).toContain('Fixture R_25');
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
        expect(view.send.mock.calls.filter(([req]) => req.ticks)).toHaveLength(3);
        view.unmount();
    });

    it('routes simultaneous Over and Under entries to their own markets and barriers, without duplicate buys', async () => {
        const view = await setup({ executionMode: 'conditions', tickSpeed: 'normal' });
        act(() => { view.push(tick('R_10', 42, 6)); view.push(tick('R_25', 42, 3)); });
        await advance();
        fireEvent.click(screen.getByRole('button', { name: /^start$/i }));
        await advance();
        act(() => { view.push(tick('R_10', 43, 8)); view.push(tick('R_25', 43, 1)); });
        await advance();
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        await finalize(view);
        await advance(1500);
        const quotes = view.send.mock.calls.map(([req]) => req).filter(req => req.proposal && !req.subscribe);
        expect(quotes).toHaveLength(2);
        expect(quotes[0]).toMatchObject({ symbol: 'R_10', contract_type: 'DIGITOVER', barrier: '3' });
        expect(quotes[1]).toMatchObject({ symbol: 'R_25', contract_type: 'DIGITUNDER', barrier: '6' });
        await finalize(view, 987655);
        await advance(1500);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(2);
        view.unmount();
    });

    it.each([[1, 1], [2, 1], [2, 2]] as const)('submits one buy with a limit of %i after %i pullback(s)', async (maxPullbacks, pullbacks) => {
        const view = await setup({
            prediction: 'over', ouAutomationBothEnabled: false, executionMode: 'conditions',
            ouAutomationPullbacks: maxPullbacks, ouAutomationUnderDataBarrier: 1,
        }, request => request.ticks_history === 'R_10' ? Promise.resolve({
            pip_size: 2,
            history: {
                prices: Array.from({ length: 40 }, (_, i) =>
                    [11, 12, 20, 21, ...(pullbacks === 2 ? [13] : [])].includes(i) ? '100.08' : '100.06'),
                times: Array.from({ length: 40 }, (_, i) => i + 1),
            },
        }) : undefined, ['R_10']);
        await emitTick(view, 'R_10', 42, 8);
        fireEvent.click(screen.getByRole('button', { name: /^start$/i }));
        await advance();
        await emitTick(view, 'R_10', 43, 6);
        if (pullbacks === 2) await emitTick(view, 'R_10', 44, 6);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
        await emitTick(view, 'R_10', 43 + pullbacks, 8);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        await finalize(view);
        view.unmount();
    });

    it('uses edited Major selectors to enter on the Over 7 signal and purchase Over 4', async () => {
        const view = await setup({
            executionMode: 'conditions',
        }, request => request.ticks_history === 'R_10' ? Promise.resolve({
            pip_size: 2,
            history: {
                prices: Array.from({ length: 40 }, (_, i) =>
                    [19, 20].includes(i) ? '100.08'
                        : [12, 25, 26].includes(i) ? '100.01' : '100.07'),
                times: Array.from({ length: 40 }, (_, i) => i + 1),
            },
        }) : undefined);
        fireEvent.change(screen.getByLabelText('Over — Major Histogram display prediction'), {
            target: { value: 'over:4' },
        });
        fireEvent.change(screen.getByLabelText('Over — Major Histogram displayed data series'), {
            target: { value: 'over:7' },
        });
        await prepareFirstEntry(view, 7);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        expect(view.send.mock.calls.find(([req]) => req.proposal)?.[0]).toMatchObject({
            symbol: 'R_10', contract_type: 'DIGITOVER', barrier: '4',
        });
        await finalize(view);
        view.unmount();
    });

    it('uses edited trade predictions and analysis barriers on both sides instead of their defaults', async () => {
        const view = await setup({ executionMode: 'conditions', tickSpeed: 'normal' }, request => {
            if (request.ticks_history !== 'R_10' && request.ticks_history !== 'R_25') return undefined;
            return Promise.resolve({
                pip_size: 2,
                history: {
                    prices: Array.from({ length: 40 }, (_, index) => {
                        const digit = [19, 20].includes(index) ? 8
                            : [12, 25, 26].includes(index) ? 1 : 7;
                        return `100.0${request.ticks_history === 'R_10' ? digit : 9 - digit}`;
                    }),
                    times: Array.from({ length: 40 }, (_, index) => index + 1),
                },
            });
        });
        fireEvent.change(screen.getByLabelText('Over Prediction'), { target: { value: '4' } });
        fireEvent.change(screen.getByLabelText('Under Prediction'), { target: { value: '5' } });
        fireEvent.change(screen.getByLabelText('Over signal data barrier'), { target: { value: '7' } });
        fireEvent.change(screen.getByLabelText('Under signal data barrier'), { target: { value: '2' } });
        expect(screen.getByLabelText('Under — Major Histogram display prediction')).toHaveValue('under:5');
        expect(screen.getByLabelText('Under — Major Histogram displayed data series')).toHaveValue('under:2');
        const saved = JSON.parse(localStorage.getItem('digit_trading_lab_config')!).over_under_automation;
        expect(saved).toMatchObject({
            ouAutomationOverPrediction: 4, ouAutomationUnderPrediction: 5,
            ouAutomationOverDataBarrier: 7, ouAutomationUnderDataBarrier: 2,
        });
        act(() => { view.push(tick('R_10', 42, 7)); view.push(tick('R_25', 42, 2)); });
        await advance();
        fireEvent.click(screen.getByRole('button', { name: /^start$/i }));
        await advance();
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
        act(() => { view.push(tick('R_10', 43, 8)); view.push(tick('R_25', 43, 1)); });
        await advance();
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        await finalize(view);
        await advance(1500);
        const proposals = view.send.mock.calls.map(([req]) => req).filter(req => req.proposal && !req.subscribe);
        expect(proposals).toHaveLength(2);
        expect(proposals[0]).toMatchObject({ symbol: 'R_10', contract_type: 'DIGITOVER', barrier: '4' });
        expect(proposals[1]).toMatchObject({ symbol: 'R_25', contract_type: 'DIGITUNDER', barrier: '5' });
        await finalize(view, 987655);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(2);
        view.unmount();
    });

    it.each(['stop', 'disqualification', 'major window', 'trade prediction', 'analysis barrier', 'Shadow minimum', 'lost histogram setup', 'expired entry'] as const)(
        'rejects a pending proposal after %s without submitting a buy',
        async invalidation => {
            let quote: (message: Message) => void = () => undefined;
            const view = await setup({
                executionMode: 'conditions', ouAutomationPredictionMinimum: invalidation === 'Shadow minimum' ? 90 : 60,
            }, request => request.proposal ? new Promise(resolve => { quote = resolve; }) : undefined,
            );
            await prepareFirstEntry(view);
            expect(view.send.mock.calls.filter(([req]) => req.proposal)).toHaveLength(1);
            if (invalidation === 'stop') fireEvent.click(screen.getByRole('button', { name: /^stop$/i }));
            else if (invalidation === 'disqualification') {
                for (let i = 44; i <= 47; i += 1) act(() => view.push(tick('R_10', i, 0)));
            } else if (invalidation === 'Shadow minimum') {
                await emitTick(view, 'R_10', 44, 2);
            } else if (invalidation === 'lost histogram setup') {
                await emitTick(view, 'R_10', 44, 2); // Break equality while digits and Shadow still pass.
            } else if (invalidation === 'expired entry') {
                await advance(31_000);
            } else if (invalidation === 'major window') {
                fireEvent.change(screen.getByLabelText('Over — Major Histogram sampling window mode'), {
                    target: { value: 'custom' },
                });
            } else {
                const field = invalidation === 'trade prediction' ? 'Over Prediction' : 'Over signal data barrier';
                fireEvent.change(screen.getByLabelText(field), {
                    target: { value: invalidation === 'trade prediction' ? '4' : '7' },
                });
            }
            await act(async () => { quote({ proposal: { id: 'obsolete-quote', ask_price: 0.35 } }); });
            await advance();
            expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
            view.unmount();
        },
    );

    it('reconciles a buy acknowledged after STOP and ignores the provisional expiry result', async () => {
        let acknowledge: (message: Message) => void = () => undefined;
        const view = await setup({ executionMode: 'conditions' }, request =>
            request.buy ? new Promise(resolve => { acknowledge = resolve; }) : undefined,
        );
        await prepareFirstEntry(view);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        fireEvent.click(screen.getByRole('button', { name: /^stop$/i }));
        await act(async () => { acknowledge({ buy: { contract_id: 987654, buy_price: 0.35, payout: 0.78 } }); });
        await advance();
        act(() => view.push({
            msg_type: 'proposal_open_contract',
            proposal_open_contract: { contract_id: 987654, is_expired: 1, is_sold: 0, profit: '0.43' },
        }));
        await advance();
        const finalRows = () => mockObserver.emit.mock.calls.filter(([name, data]) =>
            name === 'bot.contract' && data?.is_completed === true);
        expect(finalRows()).toHaveLength(0);
        await finalize(view);
        expect(finalRows()).toHaveLength(1);
        expect(finalRows()[0][1]).toMatchObject({ id: 987654, profit: 0.43, is_sold: true });
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        expect(screen.getByRole('button', { name: /^start$/i })).toBeInTheDocument();
        view.unmount();
    });

    it('does not retry an ambiguous buy or let START bypass the safety hold', async () => {
        const view = await setup({ executionMode: 'continuous' }, request =>
            request.buy ? Promise.resolve({}) : undefined,
        );
        await prepareFirstEntry(view);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        await advance(5000);
        fireEvent.click(screen.getByRole('button', { name: /^start$/i }));
        await emitTick(view, 'R_10', 44, 6);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        expect(screen.getByRole('button', { name: /^start$/i })).toBeInTheDocument();
        view.unmount();
    });

    const sameOverMarkets = (request: Message) => {
        if (request.ticks_history !== 'R_25' && request.ticks !== 'R_25') return undefined;
        if (request.ticks) return Promise.resolve(tick('R_25', 41, 6));
        return Promise.resolve({ pip_size: 2, history: {
            prices: Array.from({ length: 40 }, (_, index) =>
                [11, 20, 21].includes(index) ? '100.08' : [25, 26, 27].includes(index) ? '100.01' : '100.06'),
            times: Array.from({ length: 40 }, (_, index) => index + 1),
        } });
    };

    it('routes the first complete signal to a later-armed market and pins it until a fresh next-cycle entry', async () => {
        const view = await setup({ executionMode: 'continuous', ouAutomationBothEnabled: false, tickSpeed: 'normal', tradeLimit: 2 }, request => {
            if (request.ticks === 'R_25') return Promise.resolve({ subscription: { id: 'feed-R_25' } });
            return sameOverMarkets(request);
        });
        const symbolsBought = () => view.send.mock.calls
            .filter(([req]) => req.proposal && !req.subscribe).map(([req]) => req.symbol);
        await emitTick(view, 'R_10', 42, 6);
        await emitTick(view, 'R_25', 41, 6);
        await emitTick(view, 'R_25', 42, 6);
        expect(view.container.querySelector('.dtl__oua-digit-section')?.textContent).toContain('Fixture R_10');
        fireEvent.click(screen.getByRole('button', { name: /^start$/i }));
        await advance();
        expect(symbolsBought()).toEqual([]);
        await emitTick(view, 'R_25', 43, 8);
        expect(symbolsBought()).toEqual(['R_25']);
        expect(view.container.querySelector('.dtl__oua-digit-section')?.textContent).toContain('Fixture R_25');
        await emitTick(view, 'R_10', 43, 8); // A competing signal while R_25 is authorized.
        await finalize(view);
        await advance(1500);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(2);
        expect(view.container.querySelector('.dtl__oua-digit-section')?.textContent).toContain('Fixture R_25');
        await finalize(view, 987655);
        await emitTick(view, 'R_10', 43, 8); // Replay and persistent equality cannot reauthorize.
        await emitTick(view, 'R_10', 44, 6);
        await advance(1500);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(2);
        await emitTick(view, 'R_10', 45, 2);
        await emitTick(view, 'R_10', 46, 8);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(3);
        expect(symbolsBought().slice(-1)[0]).toBe('R_10');
        view.unmount();
    });

    it('resolves simultaneous market signals by accepted tick order and dispatches only one serial buy', async () => {
        const view = await setup({ executionMode: 'conditions', ouAutomationBothEnabled: false, tickSpeed: 'normal' }, sameOverMarkets);
        await emitTick(view, 'R_10', 42, 6);
        await emitTick(view, 'R_25', 42, 6);
        fireEvent.click(screen.getByRole('button', { name: /^start$/i }));
        await advance();
        act(() => {
            view.push(tick('R_25', 43, 8));
            view.push(tick('R_10', 43, 8));
            view.push(tick('R_25', 43, 8));
        });
        await advance();
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        expect(view.send.mock.calls.find(([req]) => req.proposal && !req.subscribe)?.[0].symbol).toBe('R_25');
        await finalize(view);
        await advance(1500);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(2);
        expect(view.container.querySelector('.dtl__oua-digit-section')?.textContent).toContain('Fixture R_10');
        view.unmount();
    });

    it('drops a queued market after disqualification and rejects delayed replays before the next fresh entry', async () => {
        const view = await setup({ executionMode: 'conditions', ouAutomationBothEnabled: false, tickSpeed: 'normal' }, sameOverMarkets);
        const buys = () => view.send.mock.calls.filter(([req]) => req.buy);
        await emitTick(view, 'R_25', 42, 6);
        await prepareFirstEntry(view);
        expect(buys()).toHaveLength(1);
        await emitTick(view, 'R_25', 43, 8); // Queued behind R_10 settlement.
        for (let epoch = 44; epoch <= 47; epoch += 1) await emitTick(view, 'R_25', epoch, 0);
        await emitTick(view, 'R_25', 43, 8); // Same-stream replay.
        await emitTick(view, 'R_25', 42, 6); // Out-of-order delivery.
        await finalize(view);
        await advance(1500);
        expect(buys()).toHaveLength(1);
        await emitTick(view, 'R_10', 44, 6);
        await emitTick(view, 'R_10', 45, 2);
        await emitTick(view, 'R_10', 46, 8);
        expect(buys()).toHaveLength(2);
        expect(view.container.querySelector('.dtl__oua-digit-section')?.textContent).toContain('Fixture R_10');
        view.unmount();
    });

    it('honors Back-to-Back without a new signal and waits for a fresh entry after its trade-limit cycle', async () => {
        const view = await setup({ executionMode: 'continuous', tradeLimit: 2, tickSpeed: 'normal' });
        await prepareFirstEntry(view);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        // finalize flushes only 200 ms. The old Normal-mode timer waited 1000 ms.
        await finalize(view);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(2);
        await finalize(view, 987655);
        await advance(1600);
        await emitTick(view, 'R_10', 44, 6); // still equal; no new cycle from the same event
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(2);
        expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument();
        await emitTick(view, 'R_10', 45, 2); // below
        await emitTick(view, 'R_10', 46, 8); // fresh equality
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(3);
        await finalize(view, 987656);
        view.unmount();
    });

    it('retains an accepted first buy through a qualification reset before acknowledgement', async () => {
        let acknowledge: (message: Message) => void = () => undefined;
        let firstBuy = true;
        const view = await setup({
            executionMode: 'continuous', ouAutomationBothEnabled: false,
            tickSpeed: 'normal', tradeLimit: 3,
        }, request => {
            if (!request.buy || !firstBuy) return undefined;
            firstBuy = false;
            return new Promise(resolve => { acknowledge = resolve; });
        }, ['R_10']);
        const buys = () => view.send.mock.calls.filter(([req]) => req.buy);
        await prepareFirstEntry(view);
        expect(buys()).toHaveLength(1);
        for (let epoch = 44; epoch <= 47; epoch += 1) await emitTick(view, 'R_10', epoch, 0);
        await act(async () => {
            acknowledge({ buy: { contract_id: 987653, buy_price: 0.35, payout: 0.78 } });
        });
        await advance();
        await finalize(view, 987653);
        expect(buys()).toHaveLength(1);

        for (let epoch = 48; epoch <= 88 && buys().length === 1; epoch += 1) {
            await emitTick(view, 'R_10', epoch, 5);
        }
        expect(buys()).toHaveLength(2);
        await finalize(view);
        expect(buys()).toHaveLength(3);
        await finalize(view, 987655);
        await emitTick(view, 'R_10', 89, 5);
        expect(buys()).toHaveLength(3);
        fireEvent.click(screen.getByRole('button', { name: /^stop$/i }));
        await emitTick(view, 'R_10', 90, 8);
        expect(buys()).toHaveLength(3);
        view.unmount();
    });

    it('keeps a continuation quote valid when an incidental fresh entry signal is invalidated', async () => {
        let quote: ((message: Message) => void) | undefined;
        let quoteCount = 0;
        const view = await setup({
            executionMode: 'continuous', ouAutomationBothEnabled: false,
            tickSpeed: 'normal', tradeLimit: 2,
        }, request => {
            if (!request.proposal) return undefined;
            if (request.subscribe) return Promise.resolve({});
            if (++quoteCount === 2) return new Promise(resolve => { quote = resolve; });
            return undefined;
        }, ['R_10']);
        const buys = () => view.send.mock.calls.filter(([req]) => req.buy);
        await prepareFirstEntry(view);
        expect(buys()).toHaveLength(1);
        await emitTick(view, 'R_10', 44, 6);
        await emitTick(view, 'R_10', 45, 2); // Establish a lead while the first contract is open.
        await emitTick(view, 'R_10', 46, 8); // A fresh equality is incidental to this active cycle.
        await finalize(view);
        await advance(1500);
        expect(quote).toBeDefined();
        expect(buys()).toHaveLength(1);
        await emitTick(view, 'R_10', 47, 5); // Invalidate the incidental signal, but keep the lane eligible.
        await act(async () => { quote?.({ proposal: { id: 'continuation-quote', ask_price: 0.35 } }); });
        expect(buys()).toHaveLength(2);
        expect(buys()[1][0].buy).toBe('continuation-quote');
        view.unmount();
    });

    it('keeps the same Back-to-Back cycle through a lost histogram lead and an eligibility pause', async () => {
        const view = await setup({
            executionMode: 'continuous', ouAutomationBothEnabled: false,
            tickSpeed: 'normal', tradeLimit: 3,
        }, undefined, ['R_10']);
        const buys = () => view.send.mock.calls.filter(([req]) => req.buy);
        await prepareFirstEntry(view);
        expect(buys()).toHaveLength(1);

        await emitTick(view, 'R_10', 44, 5); // Major Histogram falls below its opponent.
        await finalize(view);
        await advance(1500);
        expect(buys()).toHaveLength(2);

        for (let epoch = 45; epoch <= 48; epoch += 1) await emitTick(view, 'R_10', epoch, 0);
        await finalize(view, 987655);
        await advance(1500);
        expect(buys()).toHaveLength(2); // Four zeroes fail the strict digit gate.

        for (let epoch = 49; epoch <= 88; epoch += 1) await emitTick(view, 'R_10', epoch, 5);
        await advance(1500);
        expect(buys()).toHaveLength(3); // Same market qualifies again; no new histogram entry occurred.
        await finalize(view, 987656);
        await emitTick(view, 'R_10', 89, 5);
        await advance(1500);
        expect(buys()).toHaveLength(3); // Trade limit closed the cycle.
        fireEvent.click(screen.getByRole('button', { name: /^stop$/i }));
        await emitTick(view, 'R_10', 90, 8);
        expect(buys()).toHaveLength(3);
        view.unmount();
    });

    it('drains overlapping Fast contracts before accepting an entry for the next cycle', async () => {
        const view = await setup({
            executionMode: 'continuous', ouAutomationBothEnabled: false,
            tickSpeed: 'fast', takeProfit: 0.4, stopLoss: 0, tradeLimit: 0,
        });
        const buys = () => view.send.mock.calls.filter(([req]) => req.buy);
        await prepareFirstEntry(view);
        expect(buys()).toHaveLength(1);
        await emitTick(view, 'R_10', 44, 6);
        expect(buys()).toHaveLength(2);

        await finalize(view); // Take Profit, with the second contract still open
        await emitTick(view, 'R_10', 45, 2);
        await emitTick(view, 'R_10', 46, 8); // New equality while draining
        expect(buys()).toHaveLength(2);
        await finalize(view, 987655);
        expect(buys()).toHaveLength(2);
        expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument();

        await emitTick(view, 'R_10', 47, 0);
        await emitTick(view, 'R_10', 48, 8); // Fresh upward equality after rearm
        expect(buys()).toHaveLength(3);
        await finalize(view, 987656);
        view.unmount();
    });

    it('blocks Back-to-Back purchases when the actual prediction drops below the minimum', async () => {
        const view = await setup({
            executionMode: 'continuous', ouAutomationBothEnabled: false,
            tickSpeed: 'normal', ouAutomationPredictionMinimum: 90,
        });
        await prepareFirstEntry(view);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        // A fourth losing tick drops the Shadow to 26/30. Each losing
        // digit still occurs fewer than 9.8% of the qualification sample.
        await emitTick(view, 'R_10', 44, 2);
        await finalize(view);
        await advance(1500);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        expect(screen.getByRole('button', { name: /^stop$/i })).toBeInTheDocument();
        view.unmount();
    });

    it('returns the recovery-analysis mode to fresh entry after its configured MM reset', async () => {
        const view = await setup({
            executionMode: 'continuous_recovery_analysis', tickSpeed: 'normal',
            tradeLimit: 0, takeProfit: 0, stopLoss: 0, resetStakeEnabled: true,
            resetStakeTrigger: 'profit_gte', resetStakeProfitMode: 'custom', resetStakeProfitThreshold: 0.01,
        });
        await prepareFirstEntry(view);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        await finalize(view);
        await advance(1500);
        await emitTick(view, 'R_10', 44, 6);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(1);
        await emitTick(view, 'R_10', 45, 2);
        await emitTick(view, 'R_10', 46, 8);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(2);
        await finalize(view, 987655);
        view.unmount();
    });

    it('uses one stream for a shared symbol, and a loss of one side’s qualification does not forget it', async () => {
        const view = await setup({}, request => request.ticks_history ? Promise.resolve({
            pip_size: 2, history: { prices: Array(40).fill('100.05'), times: Array.from({ length: 40 }, (_, i) => i + 1) },
        }) : undefined, ['R_10']);
        const sections = () => [...view.container.querySelectorAll('.dtl__oua-digit-section')];
        expect(sections().map(section => section.textContent?.includes('Fixture R_10'))).toEqual([true, true]);
        expect(view.send.mock.calls.filter(([req]) => req.ticks)).toHaveLength(1);
        for (let i = 42; i <= 45; i += 1) act(() => view.push(tick('R_10', i, 9)));
        await advance();
        expect(sections()[0].textContent).toContain('Qualified');
        expect(sections()[1].textContent).toContain('Watching');
        expect(view.send.mock.calls.filter(([req]) => req.forget)).toHaveLength(0);
        view.unmount();
        expect(view.send.mock.calls.filter(([req]) => req.forget)).toHaveLength(1);
    });

    it('backs off a throttled bootstrap and discovers it later while the other market stays subscribed', async () => {
        let callsToA = 0;
        const view = await setup({}, request => request.ticks_history === 'R_10' && ++callsToA === 1
            ? Promise.resolve({ error: { code: 'RateLimit', retry_after: 6 } })
            : undefined,
        );
        expect(view.send.mock.calls.filter(([req]) => req.ticks).map(([req]) => req.ticks)).toEqual(['R_25']);
        await advance(5000);
        expect(callsToA).toBe(1);
        await advance(5200);
        expect(callsToA).toBe(2);
        expect(view.send.mock.calls.filter(([req]) => req.ticks).map(([req]) => req.ticks)).toEqual(['R_25', 'R_10']);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
        view.unmount();
    });

    it('ignores a history response after unmount and releases a late subscription acknowledgment', async () => {
        let lateHistory: (value: Message) => void = () => undefined;
        let lateSubscribe: (value: Message) => void = () => undefined;
        const view = await setup({}, request => {
            if (request.ticks_history === 'R_10') return new Promise(resolve => { lateHistory = resolve; });
            if (request.ticks === 'R_25') return new Promise(resolve => { lateSubscribe = resolve; });
            return undefined;
        });
        view.unmount();
        await act(async () => {
            lateHistory({ pip_size: 2, history: { prices: ['100.01'], times: [40] } });
            lateSubscribe(tick('R_25', 41, 1));
        });
        expect(view.send.mock.calls.filter(([req]) => req.ticks).map(([req]) => req.ticks)).toEqual(['R_25']);
        expect(view.send.mock.calls.filter(([req]) => req.forget).map(([req]) => req.forget)).toEqual(['feed-R_25']);
        expect(view.listeners.size).toBe(0);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
    });

    it('reconnects exactly once after a rapid close/open pair and never auto-arms', async () => {
        const view = await setup();
        act(() => {
            setConnectionStatus(CONNECTION_STATUS.CLOSED);
            setConnectionStatus(CONNECTION_STATUS.OPENED);
            setConnectionStatus(CONNECTION_STATUS.OPENED);
        });
        await advance(450);
        expect(view.send.mock.calls.filter(([req]) => req.ticks)).toHaveLength(4);
        expect(view.send.mock.calls.filter(([req]) => req.forget)).toHaveLength(2);
        expect(view.container.querySelectorAll('.dtl__oua-digit-section')).toHaveLength(2);
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
        expect(screen.getByRole('button', { name: /^start$/i })).toBeInTheDocument();
        view.unmount();
        expect(view.listeners.size).toBe(0);
    });

    it('recovers only the silent symbol without restarting its healthy peer', async () => {
        const view = await setup();
        for (let i = 42; i < 48; i += 1) {
            await emitTick(view, 'R_25', i, 3);
            await advance(4800);
        }
        const streams = () => view.send.mock.calls.filter(([req]) => req.ticks).map(([req]) => req.ticks);
        expect(streams()).toEqual(['R_10', 'R_25']);
        await emitTick(view, 'R_25', 48, 3);
        await advance(4800);
        expect(streams()).toEqual(['R_10', 'R_25', 'R_10']);
        expect(view.send.mock.calls.filter(([req]) => req.forget).map(([req]) => req.forget)).toEqual(['feed-R_10']);
        expect(view.container.querySelectorAll('.dtl__oua-digit-section')[1].textContent).toContain('Qualified');
        expect(view.send.mock.calls.filter(([req]) => req.buy)).toHaveLength(0);
        view.unmount();
    });
});

describe('Over & Under Automation — barriers and gates', () => {
    it('clamps purchase/data barriers to the DIGITOVER 0–8 / DIGITUNDER 1–9 ranges', () => {
        expect(clampOuaOverBarrier(-3)).toBe(0);
        expect(clampOuaOverBarrier(11)).toBe(8);
        expect(clampOuaUnderBarrier(0)).toBe(1);
        expect(clampOuaUnderBarrier(14)).toBe(9);
    });

    it('derives losing digits from the purchased prediction (Over B: 0…B, Under B: B…9)', () => {
        expect(deriveOuaLosingDigits('over', 3)).toEqual([0, 1, 2, 3]);
        expect(deriveOuaLosingDigits('under', 6)).toEqual([6, 7, 8, 9]);
        expect(deriveOuaLosingDigits('over', 5)).toEqual([0, 1, 2, 3, 4, 5]);
        expect(deriveOuaLosingDigits('under', 2)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
        expect(ouaBonusDigit('over', 3)).toBe(4);
        expect(ouaBonusDigit('under', 6)).toBe(5);
        expect(ouaBonusDigit('under', 0)).toBeNull();
    });

    it('normalizes the threshold and equality tolerance with safe bounds', () => {
        expect(normalizeOuaThreshold(undefined)).toBe(9.8);
        expect(normalizeOuaThreshold(0)).toBe(1);
        expect(normalizeOuaThreshold(99)).toBe(25);
        expect(normalizeOuaThreshold('9.85')).toBe(9.85);
        expect(normalizeOuaEqualityTolerance(undefined)).toBe(0);
        expect(normalizeOuaEqualityTolerance(-2)).toBe(0);
        expect(normalizeOuaEqualityTolerance(12)).toBe(5);
    });

    it('Example A — Over 3 gate passes when each of 0,1,2,3 is strictly below 9.8%', () => {
        const snapshot = snapshotFromCounts(OVER_ELIGIBLE);
        const qualification = evaluateOuaSideQualification('over', 3, snapshot, 9.8);
        expect(qualification.qualified).toBe(true);
        expect(qualification.digits).toEqual([0, 1, 2, 3]);
        // Digit 4 also below threshold → optional bonus active.
        expect(qualification.bonusDigit).toBe(4);
        expect(qualification.bonus).toBe(true);
    });

    it('Example B — a digit at exactly 9.8% FAILS the strict threshold (never <=)', () => {
        const snapshot = snapshotFromCounts(OVER_FAIL_AT_THRESHOLD);
        const qualification = evaluateOuaSideQualification('over', 3, snapshot, 9.8);
        expect(qualification.qualified).toBe(false);
        // The Under side still passes on the same sample.
        expect(evaluateOuaSideQualification('under', 6, snapshot, 9.8).qualified).toBe(true);
    });

    it('Example D — Under 6 gate passes when each of 6,7,8,9 is strictly below 9.8%', () => {
        const snapshot = snapshotFromCounts(UNDER_ELIGIBLE);
        const qualification = evaluateOuaSideQualification('under', 6, snapshot, 9.8);
        expect(qualification.qualified).toBe(true);
        expect(qualification.digits).toEqual([6, 7, 8, 9]);
        expect(qualification.bonusDigit).toBe(5);
        expect(qualification.bonus).toBe(true);
    });

    it('never qualifies on an incomplete or stale sample', () => {
        const snapshot = snapshotFromCounts(OVER_ELIGIBLE, { ready: false });
        expect(evaluateOuaSideQualification('over', 3, snapshot, 9.8).qualified).toBe(false);
        expect(evaluateOuaSideQualification('under', 6, snapshot, 9.8).qualified).toBe(false);
    });

    it('changed predictions derive their own losing-digit sets (never silently 0–3 / 6–9)', () => {
        const snapshot = snapshotFromCounts(OVER_ELIGIBLE);
        // Over 5 requires digits 0..5 < threshold; digit 5 (13.4%) fails.
        expect(evaluateOuaSideQualification('over', 5, snapshot, 9.8).qualified).toBe(false);
        // Under 3 requires digits 3..9 < threshold; digits 4,5 fail.
        expect(evaluateOuaSideQualification('under', 3, snapshot, 9.8).qualified).toBe(false);
    });
});

describe('Over & Under Automation — histogram series', () => {
    it('maps defaults exactly: Over 6 data = share of digits 7,8,9; Under 3 data = share of digits 0,1,2', () => {
        const snapshot = snapshotFromCounts(OVER_ELIGIBLE);
        const series = computeOuaHistogramSeries(snapshot, 6, 3);
        expect(series).not.toBeNull();
        // digits 7,8,9 = 97 + 95 + 96 = 288 → 28.8%
        expect(series!.overCount).toBe(288);
        expect(series!.overPercent).toBeCloseTo(28.8, 10);
        // digits 0,1,2 = 97 + 96 + 97 = 290 → 29.0%
        expect(series!.underCount).toBe(290);
        expect(series!.underPercent).toBeCloseTo(29.0, 10);
        // Same sample, same denominator.
        expect(series!.sampleSize).toBe(SAMPLE);
    });

    it('returns null for an empty sample (no misleading percentages)', () => {
        const empty = createOuaDistributionFromCounts(new Array(10).fill(0), 0, SAMPLE);
        expect(computeOuaHistogramSeries(empty, 6, 3)).toBeNull();
    });

    it('maintains the rolling window with O(1) appends', () => {
        const digits: number[] = [];
        const counts = new Array(10).fill(0) as number[];
        for (let index = 0; index < SAMPLE + 25; index += 1) {
            appendOuaDigit(digits, counts, index % 10, SAMPLE);
        }
        expect(digits.length).toBe(SAMPLE);
        expect(counts.reduce((sum, count) => sum + count, 0)).toBe(SAMPLE);
    });
});

describe('Over & Under Automation — signal state machine (Examples A, C, D, G)', () => {
    it('Example A — first entry: a rise from below into equality buys exactly once', () => {
        const machine = new OuaSignalStateMachine('over');
        // Qualified but below: no action.
        expect(observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 1 }).action).toBe('none');
        // Rises into equality (previous relation was below) → FIRST ENTRY.
        const decision = observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 });
        expect(decision.action).toBe('buy');
        expect(decision.phase).toBe('EQUALITY_READY');
        // A later observation of the same equality is not another entry.
        const followOn = observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 3 });
        expect(followOn.action).toBe('none');
        // Duplicate tick never re-acts.
        const duplicate = observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 3 });
        expect(duplicate.action).toBe('none');
        expect(duplicate.reason).toBe('Duplicate or old tick ignored');
    });

    it('Example C — leading does not chase; one decline + rebound buys; two declines + rebound buys', () => {
        const machine = new OuaSignalStateMachine('over');
        // From below into equality (first entry consumed).
        observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 1 });
        observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 });
        // Now leading — no purchase on the higher reading.
        let decision = observe(machine, { qualified: true, primaryCount: 330, oppositeCount: 300, tickId: 3 });
        expect(decision.action).toBe('none');
        expect(decision.phase).toBe('LEADING_WAIT_RETEST');
        // One decline while still >= opposite → RETEST_DECLINE_1.
        decision = observe(machine, { qualified: true, primaryCount: 325, oppositeCount: 300, tickId: 4 });
        expect(decision.action).toBe('none');
        expect(decision.phase).toBe('RETEST_DECLINE_1');
        // Renewed rise → exactly ONE eligible purchase.
        decision = observe(machine, { qualified: true, primaryCount: 328, oppositeCount: 300, tickId: 5 });
        expect(decision.action).toBe('buy');
        // Same path with TWO declines also qualifies.
        const second = new OuaSignalStateMachine('over');
        observe(second, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 1 });
        observe(second, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 });
        observe(second, { qualified: true, primaryCount: 340, oppositeCount: 300, tickId: 3 });
        observe(second, { qualified: true, primaryCount: 335, oppositeCount: 300, tickId: 4 });
        let next = observe(second, { qualified: true, primaryCount: 330, oppositeCount: 300, tickId: 5 });
        expect(next.phase).toBe('RETEST_DECLINE_2');
        next = observe(second, { qualified: true, primaryCount: 333, oppositeCount: 300, tickId: 6, pullbacks: 2 });
        expect(next.action).toBe('buy');
    });

    it('Example C — dropping below the opposite resets with zero orders', () => {
        const machine = new OuaSignalStateMachine('over');
        observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 1 });
        observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 });
        observe(machine, { qualified: true, primaryCount: 340, oppositeCount: 300, tickId: 3 });
        // Declines BELOW the opposite series → reset, no purchase.
        const decision = observe(machine, { qualified: true, primaryCount: 280, oppositeCount: 300, tickId: 4 });
        expect(decision.action).toBe('none');
        expect(decision.phase).toBe('WAIT_EQUALITY_CROSS');
        // A later rebound alone is not a trade while below.
        const rebound = observe(machine, { qualified: true, primaryCount: 295, oppositeCount: 300, tickId: 5 });
        expect(rebound.action).toBe('none');
        // A NEW rise into equality is required before the next purchase.
        const freshCross = observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 6 });
        expect(freshCross.action).toBe('buy');
    });

    it('a THIRD decline before the rebound invalidates the retest attempt', () => {
        const machine = new OuaSignalStateMachine('over');
        observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 1 });
        observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 });
        observe(machine, { qualified: true, primaryCount: 340, oppositeCount: 300, tickId: 3 });
        observe(machine, { qualified: true, primaryCount: 335, oppositeCount: 300, tickId: 4 });
        observe(machine, { qualified: true, primaryCount: 330, oppositeCount: 300, tickId: 5 });
        // Third decline → invalidated, waiting for a brand-new setup.
        const decision = observe(machine, { qualified: true, primaryCount: 325, oppositeCount: 300, tickId: 6 });
        expect(decision.action).toBe('none');
        expect(decision.phase).toBe('RETEST_INVALIDATED');
        // A rebound from the stale retest state is NOT a trade.
        const staleRebound = observe(machine, { qualified: true, primaryCount: 340, oppositeCount: 300, tickId: 7 });
        expect(staleRebound.action).toBe('none');
        expect(staleRebound.phase).toBe('LEADING_WAIT_RETEST');
    });

    it('startup already-equal establishes a baseline without authorizing a purchase', () => {
        const machine = new OuaSignalStateMachine('over');
        const decision = observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 1 });
        expect(decision.action).toBe('none');
        expect(decision.phase).toBe('EQUALITY_READY');
        expect(observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 }).action).toBe('none');
        // Rising while equal becomes LEADING → retest gate enforced (no chase-buy).
        const leading = observe(machine, { qualified: true, primaryCount: 301, oppositeCount: 300, tickId: 3 });
        expect(leading.action).toBe('none');
        expect(leading.phase).toBe('LEADING_WAIT_RETEST');
    });

    it('startup already-leading enforces the retest gate (no chase-buy)', () => {
        const machine = new OuaSignalStateMachine('over');
        const decision = observe(machine, { qualified: true, primaryCount: 340, oppositeCount: 300, tickId: 1 });
        expect(decision.action).toBe('none');
        expect(decision.phase).toBe('LEADING_WAIT_RETEST');
        // Decline + rebound while still leading → valid entry.
        observe(machine, { qualified: true, primaryCount: 330, oppositeCount: 300, tickId: 2 });
        const rebound = observe(machine, { qualified: true, primaryCount: 335, oppositeCount: 300, tickId: 3 });
        expect(rebound.action).toBe('buy');
    });

    it('a jump from below straight past equality authorizes only the crossing', () => {
        const machine = new OuaSignalStateMachine('over');
        observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 1 });
        const decision = observe(machine, { qualified: true, primaryCount: 360, oppositeCount: 300, tickId: 2 });
        expect(decision.action).toBe('buy');
        // Subsequent leading ticks require retests.
        const next = observe(machine, { qualified: true, primaryCount: 370, oppositeCount: 300, tickId: 3 });
        expect(next.action).toBe('none');
        expect(next.phase).toBe('LEADING_WAIT_RETEST');
    });

    it('Example D — the Under side mirrors every Over rule', () => {
        const machine = new OuaSignalStateMachine('under');
        observe(machine, { qualified: true, primaryCount: 260, oppositeCount: 300, tickId: 1 });
        const entry = observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 });
        expect(entry.action).toBe('buy');
        observe(machine, { qualified: true, primaryCount: 350, oppositeCount: 300, tickId: 3 });
        let decision = observe(machine, { qualified: true, primaryCount: 340, oppositeCount: 300, tickId: 4 });
        expect(decision.phase).toBe('RETEST_DECLINE_1');
        decision = observe(machine, { qualified: true, primaryCount: 330, oppositeCount: 300, tickId: 5 });
        expect(decision.phase).toBe('RETEST_DECLINE_2');
        decision = observe(machine, { qualified: true, primaryCount: 322, oppositeCount: 300, tickId: 6 });
        expect(decision.phase).toBe('RETEST_INVALIDATED'); // third decline invalidated
        decision = observe(machine, { qualified: true, primaryCount: 280, oppositeCount: 300, tickId: 7 });
        expect(decision.action).toBe('none'); // lost dominance
        decision = observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 8 });
        expect(decision.action).toBe('buy');  // new valid crossing
    });

    it('distribution-gate loss blocks everything and fully re-arms the side', () => {
        const machine = new OuaSignalStateMachine('over');
        observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 1 });
        observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 });
        // Gate fails → WAIT_DISTRIBUTION, no stale setup survives.
        const blocked = observe(machine, { qualified: false, primaryCount: 300, oppositeCount: 300, tickId: 3 });
        expect(blocked.action).toBe('none');
        expect(blocked.phase).toBe('WAIT_DISTRIBUTION');
        // Requalification establishes a new valid baseline, not an order.
        const requalified = observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 4 });
        expect(requalified.action).toBe('none');
        expect(requalified.phase).toBe('EQUALITY_READY');
    });

    it('Example G — no-change samples never manufacture a rise or decline', () => {
        const machine = new OuaSignalStateMachine('over');
        observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 1 });
        observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 });
        observe(machine, { qualified: true, primaryCount: 340, oppositeCount: 300, tickId: 3 });
        // No change in count while leading → still LEADING_WAIT_RETEST.
        const decision = observe(machine, { qualified: true, primaryCount: 340, oppositeCount: 300, tickId: 4 });
        expect(decision.phase).toBe('LEADING_WAIT_RETEST');
        expect(decision.declines).toBe(0);
    });

    it('equality tolerance cannot widen the executable equality band', () => {
        const machine = new OuaSignalStateMachine('over');
        observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 1 });
        // 5 counts apart on 1000 = 0.5pp > 0.05 tolerance → still below.
        expect(observe(machine, { qualified: true, primaryCount: 295, oppositeCount: 300, tickId: 2, tolerance: 0.05 }).action).toBe('none');
        expect(observe(machine, { qualified: true, primaryCount: 298, oppositeCount: 300, tickId: 3, tolerance: 0.25 }).action).toBe('none');
        expect(machine.status().relation).toBe('below');
    });

    it('reset forces a new valid setup and keeps the one-action-per-tick guard', () => {
        const machine = new OuaSignalStateMachine('over');
        observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 1 });
        observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 });
        machine.reset('Configuration changed');
        expect(machine.status().phase).toBe('WAIT_DISTRIBUTION');
        // After the reset the relation is BELOW (not at equality): no
        // action until a fresh transition forms.
        const decision = observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 3 });
        expect(decision.action).toBe('none');
        expect(decision.phase).toBe('WAIT_EQUALITY_CROSS');
        // The fresh rise into equality is the new setup → entry.
        const fresh = observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 4 });
        expect(fresh.action).toBe('buy');
    });

    it('reset during persistent equality cannot replay the old equality event', () => {
        const machine = new OuaSignalStateMachine('over');
        observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 1 });
        machine.reset('Market switched — a new valid setup must form');
        const recovered = observe(machine, { qualified: true, primaryCount: 300, oppositeCount: 300, tickId: 2 });
        expect(recovered.action).toBe('none');
        expect(recovered.phase).toBe('EQUALITY_READY');
    });
});

// ───────────── User-reported no-trade scenarios (end-to-end) ─────────────
// The FULL production pipeline per observation: raw digit counts →
// snapshot (ready gate) → computeOuaSideComparison (Over 6 Major
// defaults) → evaluateOuaSideQualification (Over 3, 9.8%) →
// OuaSignalStateMachine.observe. Fixtures sum to EXACTLY 1,000 with
// digits 0–3 strictly below 9.8% so both gates pass.

const e2eWindow = 1000;
const e2eCountsToDigits = (counts: number[]): number[] => {
    const digits: number[] = [];
    counts.forEach((count, digit) => {
        for (let i = 0; i < count; i++) digits.push(digit);
    });
    return digits;
};

// Put the unused share at digit 6 so it stays in the denominator but
// does not count in either series of the Over 6 Major Histogram.
const e2eCounts = (overTotal: number, underEach: number, digit3: number): number[] => {
    const under = underEach * 3;
    const low = under - digit3;
    const digit0 = Math.floor(low / 3);
    const digit7 = Math.floor(overTotal / 3);
    return [
        digit0, digit0, low - digit0 * 2, digit3, 0, 0,
        e2eWindow - under - overTotal, digit7, digit7, overTotal - digit7 * 2,
    ];
};

describe('Over & Under Automation — user-reported no-trade scenarios (end-to-end)', () => {
    const observeMarket = (machine: OuaSignalStateMachine, digits: number[], revision: number, pullbacks: 1 | 2 = 1) => {
        const snapshot = snapshotFromCounts(
            new Array(10).fill(0).map((_, digit) => digits.filter(d => d === digit).length),
            { revision },
        );
        const comparison = computeOuaSideComparison('over', snapshot, 6, 3)!;
        const qualification = evaluateOuaSideQualification('over', 3, snapshot, 9.8);
        return {
            decision: machine.observe({
                tickId: revision,
                qualified: qualification.qualified,
                ready: snapshot.ready,
                primaryCount: comparison.primaryCount,
                oppositeCount: comparison.oppositeCount,
                sampleSize: comparison.sampleSize,
                tolerancePercent: 0,
                pullbacks,
            }),
            qualified: qualification.qualified,
            overCount: comparison.primaryCount,
            underCount: comparison.oppositeCount,
        };
    };

    it('EQUALITY visible on the Major Histogram → entry fires (equality IS the entry condition)', () => {
        // over=267 (digits 7,8,9), under=267 (digits below 6), digit 3 = 9.4%.
        const equal = e2eCountsToDigits(e2eCounts(267, 89, 94));
        const machine = new OuaSignalStateMachine('over');
        observeMarket(machine, e2eCountsToDigits(e2eCounts(237, 89, 94)), 1);
        const first = observeMarket(machine, equal, 2);
        expect(first.qualified).toBe(true);
        expect(first.overCount).toBe(first.underCount);
        expect(first.decision.action).toBe('buy');
        expect(observeMarket(machine, equal.slice(), 3).decision.action).toBe('none');
    });

    it('SURPASS after one decline + rebound → entry fires; two declines + rebound → entry fires', () => {
        // over=336 leads under=267 from the first tick (startup-leading).
        const leading = e2eCountsToDigits(e2eCounts(336, 89, 94));
        const shift = (digits: number[], out: number, inc: number) => {
            digits.splice(digits.indexOf(out), 1);
            digits.push(inc);
        };
        // ONE decline then rebound.
        const machine1 = new OuaSignalStateMachine('over');
        expect(observeMarket(machine1, leading.slice(), 1).decision.phase).toBe('LEADING_WAIT_RETEST');
        const declined1 = leading.slice(); shift(declined1, 7, 4);   // 336 → 335
        expect(observeMarket(machine1, declined1, 2).decision.phase).toBe('RETEST_DECLINE_1');
        const rebound1 = declined1.slice(); shift(rebound1, 4, 9);   // 335 → 336
        expect(observeMarket(machine1, rebound1, 3).decision.action).toBe('buy');
        // TWO declines then rebound.
        const machine2 = new OuaSignalStateMachine('over');
        observeMarket(machine2, leading.slice(), 1);
        const d1 = leading.slice(); shift(d1, 7, 4);
        observeMarket(machine2, d1, 2);
        const d2 = d1.slice(); shift(d2, 8, 4);                      // 335 → 334
        expect(observeMarket(machine2, d2, 3).decision.phase).toBe('RETEST_DECLINE_2');
        const rebound2 = d2.slice(); shift(rebound2, 4, 9);          // 334 → 335
        expect(observeMarket(machine2, rebound2, 4, 2).decision.action).toBe('buy');
    });

    it('SURPASS after retests performed at equality (below → equal → decline → gain) → entry fires', () => {
        const below = e2eCountsToDigits(e2eCounts(237, 89, 94));     // over=237 < under=267
        const equal = e2eCountsToDigits(e2eCounts(267, 89, 94));     // rise into equality
        const machine = new OuaSignalStateMachine('over');
        expect(observeMarket(machine, below, 1).decision.phase).toBe('WAIT_EQUALITY_CROSS');
        expect(observeMarket(machine, equal, 2).decision.action).toBe('buy'); // equality entry
        const shift = (digits: number[], out: number, inc: number) => {
            digits.splice(digits.indexOf(out), 1);
            digits.push(inc);
        };
        const decline1 = equal.slice(); shift(decline1, 7, 4);       // 267 → 266 (below)
        expect(observeMarket(machine, decline1, 3).decision.phase).toBe('WAIT_EQUALITY_CROSS');
        const gain = decline1.slice(); shift(gain, 4, 9);            // 266 → 267 (back to equality)
        expect(observeMarket(machine, gain, 4).decision.action).toBe('buy');  // observed crossing
    });
});

describe('Over & Under Automation — Both-mode conflict resolution (Example E)', () => {
    it('returns the single side with the strongest normalized lead', () => {
        expect(resolveOuaBothConflict([
            { side: 'over', primaryCount: 330, oppositeCount: 300, sampleSize: SAMPLE },
            { side: 'under', primaryCount: 310, oppositeCount: 300, sampleSize: SAMPLE },
        ])).toBe('over');
        expect(resolveOuaBothConflict([
            { side: 'over', primaryCount: 305, oppositeCount: 300, sampleSize: SAMPLE },
            { side: 'under', primaryCount: 350, oppositeCount: 300, sampleSize: SAMPLE },
        ])).toBe('under');
    });

    it('resolves an exact tie to the Over side (documented stable tie-break)', () => {
        expect(resolveOuaBothConflict([
            { side: 'over', primaryCount: 330, oppositeCount: 300, sampleSize: SAMPLE },
            { side: 'under', primaryCount: 330, oppositeCount: 300, sampleSize: SAMPLE },
        ])).toBe('over');
    });

    it('returns null for no candidates and the only candidate otherwise', () => {
        expect(resolveOuaBothConflict([])).toBeNull();
        expect(resolveOuaBothConflict([
            { side: 'under', primaryCount: 300, oppositeCount: 300, sampleSize: SAMPLE },
        ])).toBe('under');
    });
});

describe('Over & Under Automation — scanner ranking (Example F)', () => {
    it('ranks qualified markets first, then bonus, then strength, then symbol', () => {
        // Strong Over: digits 0-3 at 9.0-9.3% (worst 9.3%).
        const strongCounts = [90, 91, 92, 93, 111, 110, 103, 104, 103, 103];
        // Weak Over: digits 0-3 at 9.6-9.7% (worst 9.7%).
        const weakCounts = [97, 96, 97, 97, 100, 100, 103, 104, 103, 103];
        const strong = buildOuaScannerResult('RDBEAR', 'Strong', snapshotFromCounts(strongCounts), 3, 6, 9.8, ['over', 'under']);
        const weak = buildOuaScannerResult('RDBULL', 'Weak', snapshotFromCounts(weakCounts), 3, 6, 9.8, ['over', 'under']);
        // Fails BOTH sides: digit 0 at exactly 9.8% (Over) and digit 6 at
        // exactly 9.8% (Under).
        const failing = buildOuaScannerResult('AAAFAIL', 'Failing', snapshotFromCounts([98, 96, 97, 97, 95, 134, 98, 96, 95, 94]), 3, 6, 9.8, ['over', 'under']);
        const ranked = sortOuaScannerResults([failing, weak, strong]);
        expect(ranked[0].symbol).toBe('RDBEAR');
        expect(ranked[1].symbol).toBe('RDBULL');
        expect(ranked[2].qualifies).toBe(false);
    });

    it('single-side mode evaluates only the selected side; Both qualifies on at least one', () => {
        // Over passes (digits 0-3 below 9.8%), Under fails (digits 6-9 far above).
        const overOnlyCounts = [97, 96, 97, 97, 100, 100, 103, 104, 103, 103];
        const snapshot = snapshotFromCounts(overOnlyCounts);
        const overOnly = buildOuaScannerResult('SYMA', 'A', snapshot, 3, 6, 9.8, ['over']);
        expect(overOnly.qualifies).toBe(true);
        expect(overOnly.under).toBeNull();
        const both = buildOuaScannerResult('SYMB', 'B', snapshot, 3, 6, 9.8, ['over', 'under']);
        expect(both.qualifies).toBe(true); // at least one side passes
    });

    it('carries the purchase barriers it gated on', () => {
        const snapshot = snapshotFromCounts(OVER_ELIGIBLE);
        const result = buildOuaScannerResult('SYM', 'Sym', snapshot, 3, 6, 9.8, ['over', 'under']);
        expect(result.over?.purchaseBarrier).toBe(3);
        expect(result.under?.purchaseBarrier).toBe(6);
        expect(result.over?.digits).toEqual([0, 1, 2, 3]);
        expect(result.under?.digits).toEqual([6, 7, 8, 9]);
    });
});

describe('Over & Under Automation — presentation helpers', () => {
    it('describes every phase in human words', () => {
        expect(describeOuaPhase('WAIT_DISTRIBUTION')).toBe('Waiting for eligible distribution');
        expect(describeOuaPhase('WAIT_EQUALITY_CROSS')).toBe('Waiting for rising equality');
        expect(describeOuaPhase('EQUALITY_READY')).toBe('Equal');
        expect(describeOuaPhase('LEADING_WAIT_RETEST')).toBe('Leading — waiting for retest');
        expect(describeOuaPhase('RETEST_DECLINE_1')).toBe('Retest decline 1');
        expect(describeOuaPhase('RETEST_DECLINE_2')).toBe('Retest decline 2');
    });

    it('exposes a serializable status for the Automation card', () => {
        const machine = new OuaSignalStateMachine('under');
        observe(machine, { qualified: true, primaryCount: 250, oppositeCount: 300, tickId: 7 });
        const status = machine.status();
        expect(status.side).toBe('under');
        expect(status.phase).toBe('WAIT_EQUALITY_CROSS');
        expect(status.primaryPercent).toBeCloseTo(25, 10);
        expect(status.oppositePercent).toBeCloseTo(30, 10);
        expect(status.lastActionTickId).toBeNull();
    });
});

describe('Over & Under Automation — per-lane identity and monitor rows (repair round)', () => {
    it('keys an execution lane by side and symbol', () => {
        expect(ouaLaneKey('over', 'R_100')).toBe('over:R_100');
        expect(ouaLaneKey('under', '1HZ100V')).toBe('under:1HZ100V');
        // Different sides/markets never collide — the lane identity is
        // the immutable (side, symbol) pair money management routes to.
        expect(ouaLaneKey('over', 'R_100')).not.toBe(ouaLaneKey('under', 'R_100'));
        expect(ouaLaneKey('over', 'R_100')).not.toBe(ouaLaneKey('over', 'R_50'));
    });

    it('exposes the ranking side’s bonus percentage on every scanner result', () => {
        // OVER_ELIGIBLE: digits 0–4 all below 9.8% — the Over side also
        // passes its bonus digit 4 (9.5%).
        const result = buildOuaScannerResult('R_100', 'Volatility 100 Index', snapshotFromCounts(OVER_ELIGIBLE), 3, 6, 9.8, ['over', 'under']);
        expect(result.rankBasisBonus).toBe(true);
        expect(result.rankBasisBonusPercentage).toBeCloseTo(9.5, 10);
    });

    it('maps scanner results into the monitor row shape with the DERIVED digit sides', () => {
        // Over passes (0–3 below threshold), Under fails (6–9 above).
        const overOnlyCounts = [97, 96, 97, 97, 100, 100, 103, 104, 103, 103];
        const snapshot = snapshotFromCounts(overOnlyCounts);
        const result = buildOuaScannerResult('R_100', 'Volatility 100 Index', snapshot, 3, 6, 9.8, ['over', 'under']);
        const [row] = buildOuaMonitorRows([result], { over: null, under: null }, {
            R_100: { group: 'continuous_indices', groupName: 'Continuous Indices' },
        });
        expect(row.symbol).toBe('R_100');
        expect(row.displayName).toBe('Volatility 100 Index');
        expect(row.group).toBe('continuous_indices');
        expect(row.groupName).toBe('Continuous Indices');
        expect(row.qualifies).toBe(true);
        expect(row.side).toBe('over'); // the derived losing-digit side, not the monitor’s fixed 0-3/6-9 sets
        expect(row.rank).toBe(1);
        expect(row.sampleSize).toBe(SAMPLE);
        expect(row.requiredSampleSize).toBe(SAMPLE);
        expect(row.automationAssignment).toBeUndefined(); // assigned to neither side
    });

    it('marks each side’s assignment — over, under, both and none', () => {
        const overRow = buildOuaScannerResult('SYM_O', 'Over Market', snapshotFromCounts(OVER_ELIGIBLE), 3, 6, 9.8, ['over', 'under']);
        const underRow = buildOuaScannerResult('SYM_U', 'Under Market', snapshotFromCounts(UNDER_ELIGIBLE), 3, 6, 9.8, ['over', 'under']);
        const sharedRow = buildOuaScannerResult('SYM_S', 'Shared Market', snapshotFromCounts(UNDER_ELIGIBLE), 3, 6, 9.8, ['over', 'under']);
        const rows = buildOuaMonitorRows(
            [overRow, underRow, sharedRow],
            { over: 'SYM_O', under: 'SYM_U' },
            {},
        );
        expect(rows[0].automationAssignment).toBe('over');
        expect(rows[1].automationAssignment).toBe('under');
        // A market assigned to BOTH sides carries the shared assignment.
        const shared = buildOuaMonitorRows([sharedRow], { over: 'SYM_S', under: 'SYM_S' }, {});
        expect(shared[0].automationAssignment).toBe('both');
    });

    it('keeps the scanner’s deterministic order as the monitor rank', () => {
        const strongCounts = [90, 91, 92, 93, 111, 110, 103, 104, 103, 103];
        const weakCounts = [97, 96, 97, 97, 100, 100, 103, 104, 103, 103];
        const strong = buildOuaScannerResult('RDBEAR', 'Strong', snapshotFromCounts(strongCounts), 3, 6, 9.8, ['over', 'under']);
        const weak = buildOuaScannerResult('RDBULL', 'Weak', snapshotFromCounts(weakCounts), 3, 6, 9.8, ['over', 'under']);
        const rows = buildOuaMonitorRows(sortOuaScannerResults([weak, strong]), { over: null, under: null }, {});
        expect(rows.map(row => row.symbol)).toEqual(['RDBEAR', 'RDBULL']);
        expect(rows.map(row => row.rank)).toEqual([1, 2]);
        // The numeric ranking basis travels with the row (rankBasisAdditional
        // is the ranking side’s bonus-digit percentage — a number).
        expect(typeof rows[0].rankBasisAdditional).toBe('number');
    });

    it('describes Both mode as independent per-side market lanes with a shared-market tiebreak', () => {
        const both = describeOuaStrategy({
            bothEnabled: true,
            overPrediction: 3,
            underPrediction: 6,
            overDataBarrier: 6,
            underDataBarrier: 3,
            threshold: 9.8,
            tolerancePercent: 0,
            singleSide: 'over',
        });
        expect(both).toContain('own market assignment');
        expect(both).toContain('stake progression');
        expect(both).toContain('own qualifying markets');
        expect(both).toContain('shared market');

        const single = describeOuaStrategy({
            bothEnabled: false,
            overPrediction: 3,
            underPrediction: 6,
            overDataBarrier: 6,
            underDataBarrier: 3,
            threshold: 9.8,
            tolerancePercent: 0,
            singleSide: 'under',
        });
        expect(single).toContain('Single-side mode');
        expect(single).toContain('Under side');
    });
});

// ═══════════════════════════════════════════════════════════════════════
// ADDENDUM — INDEPENDENT INTRA-HISTOGRAM COMPARISON
//
// The signal comparison ALWAYS happens between the internal Over and
// Under series of the SAME relevant Major Histogram section (same
// market, same tick window, same valid observations). It NEVER compares
// the Over Major against the Under Major, Major against Confirmation,
// different markets, or different tick samples — and equality is exact
// integer-count equality over the shared denominator.
// ═══════════════════════════════════════════════════════════════════════
import {
    computeOuaSideComparison,
    computeOuaWindowedCounts,
    isOuaLaneExecutionValid,
    isOuaLaneSwitchDeferred,
    resolveOuaManualClickSides,
    resolveOuaSideMarketTarget,
    normalizeOuaHistogramOption,
    normalizeOuaPanelSettings,
    OUA_HISTOGRAM_DEFAULT_TICKS,
    OUA_PANEL_BUFFER_TICKS,
    resolveOuaPanelWindow,
} from '../over-under-automation-engine';

describe('Major Histogram execution comparison', () => {
    const MARKET_X = [100, 95, 95, 100, 100, 30, 130, 120, 130, 100];
    const MARKET_Y = [150, 150, 150, 100, 100, 90, 100, 60, 60, 40];

    it('uses the Over 6 barrier for both series and only the Over market', () => {
        const comparison = computeOuaSideComparison('over', snapshotFromCounts(MARKET_X), 6, 3);
        expect(comparison).toMatchObject({
            primaryCount: 350, oppositeCount: 520, sampleSize: 1000,
            primaryDirection: 'over', oppositeDirection: 'under', primaryBarrier: 6, oppositeBarrier: 6,
        });
    });

    it('uses the Under 3 barrier for both series and only the Under market', () => {
        const comparison = computeOuaSideComparison('under', snapshotFromCounts(MARKET_Y), 6, 3);
        expect(comparison).toMatchObject({
            primaryCount: 450, oppositeCount: 450, sampleSize: 1000,
            primaryDirection: 'under', oppositeDirection: 'over', primaryBarrier: 3, oppositeBarrier: 3,
        });
    });

    it('checks exact count equality at the selected barrier', () => {
        const counts = [100, 100, 100, 0, 0, 0, 400, 100, 100, 100];
        const snapshot = snapshotFromCounts(counts);
        expect(computeOuaSideComparison('over', snapshot, 6, 3)).toMatchObject({
            primaryCount: 300, oppositeCount: 300, primaryPercent: 30, oppositePercent: 30,
        });
        expect(computeOuaSideComparison('over', snapshot, 7, 3)).toMatchObject({
            primaryCount: 200, oppositeCount: 700,
        });
    });

    it('rejects incomplete samples', () => {
        const incomplete = snapshotFromCounts(MARKET_X, { ready: false });
        expect(computeOuaSideComparison('over', incomplete, 6, 3)).toBeNull();
        expect(computeOuaSideComparison('under', incomplete, 6, 3)).toBeNull();
    });

    it('uses the same clamped barrier for both series at the ends of the range', () => {
        const snapshot = snapshotFromCounts(MARKET_X);
        expect(computeOuaSideComparison('over', snapshot, 99, 3)).toMatchObject({
            primaryBarrier: 8, oppositeBarrier: 8,
        });
        expect(computeOuaSideComparison('under', snapshot, 6, -4)).toMatchObject({
            primaryBarrier: 1, oppositeBarrier: 1,
        });
    });
});

describe('Addendum — histogram panel windows and visual selectors', () => {
    it('resolves the panel window: hidden 30-tick DEFAULT (never displayed) or validated CUSTOM', () => {
        expect(OUA_HISTOGRAM_DEFAULT_TICKS).toBe(30);
        expect(resolveOuaPanelWindow('default', undefined)).toBe(30);
        expect(resolveOuaPanelWindow('default', 9999)).toBe(30);
        expect(resolveOuaPanelWindow('custom', undefined)).toBe(30);
        expect(resolveOuaPanelWindow('custom', 0)).toBe(30);
        expect(resolveOuaPanelWindow('custom', 12.6)).toBe(13);
        expect(resolveOuaPanelWindow('custom', 200)).toBe(200);
    });

    it('exposes a 5000-deep per-market panel buffer (≥ any supported panel window, ≥ the qualification window)', () => {
        expect(OUA_PANEL_BUFFER_TICKS).toBe(5000);
        expect(OUA_PANEL_BUFFER_TICKS).toBeGreaterThanOrEqual(OUA_HISTOGRAM_DEFAULT_TICKS);
    });

    it('computes windowed counts from the LAST N valid digits of ONE market buffer (honest partial sample)', () => {
        const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3, 4];
        expect(computeOuaWindowedCounts(digits, 10)).toEqual({
            counts: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
            sampleSize: 10,
        });
        // Partial: fewer digits than the window → the real available count.
        expect(computeOuaWindowedCounts([7, 7, 8], 1000)).toEqual({
            counts: [0, 0, 0, 0, 0, 0, 0, 2, 1, 0],
            sampleSize: 3,
        });
        expect(computeOuaWindowedCounts([], 30)).toBeNull();
        expect(computeOuaWindowedCounts(digits, 0)).toBeNull();
        expect(computeOuaWindowedCounts(digits, -1)).toBeNull();
    });

    it('validates visual catalog options without silently normalizing them', () => {
        expect(normalizeOuaHistogramOption({ direction: 'over', barrier: 0 })).toEqual({
            direction: 'over',
            barrier: 0,
        });
        expect(normalizeOuaHistogramOption({ direction: 'under', barrier: 9 })).toEqual({
            direction: 'under',
            barrier: 9,
        });
        // Degenerate/malformed/out-of-range → null (the untouched default),
        // never a normalized different barrier.
        expect(normalizeOuaHistogramOption({ direction: 'over', barrier: 9 })).toBeNull();
        expect(normalizeOuaHistogramOption({ direction: 'under', barrier: 0 })).toBeNull();
        expect(normalizeOuaHistogramOption({ direction: 'sideways', barrier: 4 })).toBeNull();
        expect(normalizeOuaHistogramOption({ direction: 'over', barrier: 3.5 })).toBeNull();
        expect(normalizeOuaHistogramOption(null)).toBeNull();
        expect(normalizeOuaHistogramOption('over:3')).toBeNull();
    });

    it('normalizes persisted panel settings — untouched fields stay null (follow the defaults)', () => {
        expect(normalizeOuaPanelSettings(undefined)).toEqual({
            singleMajor: { displayPrediction: null, displayedData: null },
            confirmation: { displayPrediction: null, displayedData: null },
            overMajor: { displayPrediction: null, displayedData: null },
            underMajor: { displayPrediction: null, displayedData: null },
        });
        const stored = {
            singleMajor: {
                displayPrediction: { direction: 'under', barrier: 2 },
                displayedData: { direction: 'over', barrier: 5 },
            },
            confirmation: { displayPrediction: 'bogus', displayedData: { direction: 'over', barrier: 42 } },
        };
        const normalized = normalizeOuaPanelSettings(stored);
        expect(normalized.singleMajor.displayPrediction).toEqual({ direction: 'under', barrier: 2 });
        expect(normalized.singleMajor.displayedData).toEqual({ direction: 'over', barrier: 5 });
        // Invalid entries resolve to null — never to a different barrier.
        expect(normalized.confirmation.displayPrediction).toBeNull();
        expect(normalized.confirmation.displayedData).toBeNull();
    });
});

// ═══════════ Lane execution + handoff validation (subscription repair) ═══════════

describe('Lane execution + handoff validation', () => {
    const qualifiedCounts = OVER_ELIGIBLE; // every Over losing digit (0-3) strictly below 9.8%
    const unqualifiedCounts = [150, 150, 150, 150, 100, 100, 100, 100, 50, 50]; // digit 0 = 15% — fails

    describe('isOuaLaneSwitchDeferred — per-side switch deferral', () => {
        it('defers ONLY the side whose own purchase is executing', () => {
            // Over is purchasing (lastPurchasedSide = 'over') while the
            // engine is busy: Over defers, Under keeps hunting freely.
            expect(isOuaLaneSwitchDeferred('over', true, 'over')).toBe(true);
            expect(isOuaLaneSwitchDeferred('under', true, 'over')).toBe(false);
            // Mirrored: Under purchasing → Under defers, Over stays free.
            expect(isOuaLaneSwitchDeferred('under', true, 'under')).toBe(true);
            expect(isOuaLaneSwitchDeferred('over', true, 'under')).toBe(false);
        });

        it('defers nothing when the engine is free — regardless of history', () => {
            expect(isOuaLaneSwitchDeferred('over', false, 'over')).toBe(false);
            expect(isOuaLaneSwitchDeferred('under', false, 'over')).toBe(false);
            expect(isOuaLaneSwitchDeferred('over', false, null)).toBe(false);
        });

        it('defers nothing before the first purchase of the session', () => {
            expect(isOuaLaneSwitchDeferred('over', true, null)).toBe(false);
            expect(isOuaLaneSwitchDeferred('under', true, null)).toBe(false);
        });
    });

    describe('isOuaLaneExecutionValid — fire-time lane revalidation', () => {
        const NOW = 1_000_000;
        const base = {
            threshold: 9.8,
            now: NOW,
            maxTickAgeMs: 30_000,
        };

        it('accepts a lane that is ready, freshly ticking and still qualified', () => {
            expect(
                isOuaLaneExecutionValid({
                    ...base,
                    side: 'over',
                    purchaseBarrier: 3,
                    snapshot: snapshotFromCounts(qualifiedCounts),
                    lastTickAt: NOW - 1_000,
                })
            ).toBe(true);
        });

        it('rejects an unqualified lane even with a fresh feed (drifted distribution)', () => {
            expect(
                isOuaLaneExecutionValid({
                    ...base,
                    side: 'over',
                    purchaseBarrier: 3,
                    snapshot: snapshotFromCounts(unqualifiedCounts),
                    lastTickAt: NOW - 1_000,
                })
            ).toBe(false);
        });

        it('rejects a stale or disconnected feed — staleness never fabricates a purchase', () => {
            expect(
                isOuaLaneExecutionValid({
                    ...base,
                    side: 'over',
                    purchaseBarrier: 3,
                    snapshot: snapshotFromCounts(qualifiedCounts),
                    lastTickAt: NOW - 30_001,
                })
            ).toBe(false);
            expect(
                isOuaLaneExecutionValid({
                    ...base,
                    side: 'over',
                    purchaseBarrier: 3,
                    snapshot: snapshotFromCounts(qualifiedCounts),
                    lastTickAt: null,
                })
            ).toBe(false);
        });

        it('rejects an incomplete sample (not ready) even when a tick just arrived', () => {
            expect(
                isOuaLaneExecutionValid({
                    ...base,
                    side: 'under',
                    purchaseBarrier: 6,
                    snapshot: snapshotFromCounts(qualifiedCounts, { ready: false }),
                    lastTickAt: NOW,
                })
            ).toBe(false);
        });

        it('validates the Under side against its own gate (digits 6-9 below threshold)', () => {
            const UNDER_ELIGIBLE = [134, 96, 97, 95, 96, 97, 96, 97, 95, 97];
            expect(
                isOuaLaneExecutionValid({
                    ...base,
                    side: 'under',
                    purchaseBarrier: 6,
                    snapshot: snapshotFromCounts(UNDER_ELIGIBLE),
                    lastTickAt: NOW - 500,
                })
            ).toBe(true);
            // Digit 6 at 15% fails the Under gate — an Over-eligible
            // market is NOT automatically Under-eligible.
            expect(
                isOuaLaneExecutionValid({
                    ...base,
                    side: 'under',
                    purchaseBarrier: 6,
                    snapshot: snapshotFromCounts(unqualifiedCounts),
                    lastTickAt: NOW - 500,
                })
            ).toBe(false);
        });
    });
});

// ═══════════ Per-side market binding (subscription follows qualification) ═══════════

describe('resolveOuaSideMarketTarget — qualification-driven binding', () => {
    const base = {
        side: 'over' as const,
        assigned: null,
        assignedQualified: false,
        central: null,
        centralQualified: false,
        topSideQualified: null,
        switchDeferred: false,
    };

    it('STICKY — an assigned market that still qualifies is never switched away', () => {
        expect(
            resolveOuaSideMarketTarget({
                ...base,
                assigned: 'R_100',
                assignedQualified: true,
                topSideQualified: 'R_10', // a different market may rank higher — irrelevant.
            })
        ).toBeNull();
    });

    it('an unqualified assigned market is never locked over a qualifying one — idle OR running', () => {
        // The resolver has no running input by design: subscription follows
        // qualification in EVERY session state; only execution waits for Start.
        expect(
            resolveOuaSideMarketTarget({
                ...base,
                assigned: 'R_100',
                assignedQualified: false,
                topSideQualified: 'R_25',
            })
        ).toBe('R_25');
    });

    it('drifted with NO qualifying candidate → keep watching the current market', () => {
        expect(
            resolveOuaSideMarketTarget({
                ...base,
                assigned: 'R_100',
                assignedQualified: false,
                topSideQualified: null,
            })
        ).toBeNull();
    });

    it("drifted while THIS lane's own purchase is executing → deferred until settlement", () => {
        expect(
            resolveOuaSideMarketTarget({
                ...base,
                assigned: 'R_100',
                assignedQualified: false,
                topSideQualified: 'R_25',
                switchDeferred: true,
            })
        ).toBeNull();
    });

    it('drifted and the only candidate IS the assigned market → no churn', () => {
        expect(
            resolveOuaSideMarketTarget({
                ...base,
                assigned: 'R_25',
                assignedQualified: false,
                topSideQualified: 'R_25',
            })
        ).toBeNull();
    });

    it("unassigned + the user's central market QUALIFIES for the side → bind the central market", () => {
        expect(
            resolveOuaSideMarketTarget({
                ...base,
                central: 'R_100',
                centralQualified: true,
                topSideQualified: 'R_25', // central wins while it still qualifies.
            })
        ).toBe('R_100');
    });

    it('unassigned + unqualified default market + a qualified one found → bind the QUALIFIED market (the reported lock)', () => {
        expect(
            resolveOuaSideMarketTarget({
                ...base,
                central: 'R_100',
                centralQualified: false,
                topSideQualified: 'R_25',
            })
        ).toBe('R_25');
    });

    it('unassigned + nothing qualifies yet → no invented watch symbol', () => {
        expect(
            resolveOuaSideMarketTarget({
                ...base,
                central: 'R_100',
                centralQualified: false,
                topSideQualified: null,
            })
        ).toBeNull();
    });

    it('an opposite-side market is not a fallback for an unassigned side', () => {
        expect(resolveOuaSideMarketTarget({ ...base })).toBeNull();
    });

    it('Under side resolves against ITS own qualification inputs (per-side independence)', () => {
        expect(
            resolveOuaSideMarketTarget({
                ...base,
                side: 'under',
                assigned: 'R_100',
                assignedQualified: false,
                topSideQualified: 'R_10',
            })
        ).toBe('R_10');
    });
});

// ═══════════ Manual live-ranking click routing ═══════════

describe('resolveOuaManualClickSides — qualification-routed clicks', () => {
    it('Both mode: an Over-qualified click feeds ONLY the Over side', () => {
        expect(resolveOuaManualClickSides({ bothEnabled: true, singleSide: 'over', overQualified: true, underQualified: false })).toEqual(['over']);
    });

    it('Both mode: an Under-qualified click feeds ONLY the Under side', () => {
        expect(resolveOuaManualClickSides({ bothEnabled: true, singleSide: 'over', overQualified: false, underQualified: true })).toEqual(['under']);
    });

    it('Both mode: a market qualifying for both feeds both sides', () => {
        expect(resolveOuaManualClickSides({ bothEnabled: true, singleSide: 'under', overQualified: true, underQualified: true })).toEqual(['over', 'under']);
    });

    it('Both mode: a click on a market qualifying for NEITHER side is inspection-only (no side rebind)', () => {
        expect(resolveOuaManualClickSides({ bothEnabled: true, singleSide: 'over', overQualified: false, underQualified: false })).toEqual([]);
    });

    it('Single-side mode: the monitored side binds only when the clicked market qualifies for it', () => {
        expect(resolveOuaManualClickSides({ bothEnabled: false, singleSide: 'over', overQualified: true, underQualified: false })).toEqual(['over']);
        expect(resolveOuaManualClickSides({ bothEnabled: false, singleSide: 'over', overQualified: false, underQualified: true })).toEqual([]);
        expect(resolveOuaManualClickSides({ bothEnabled: false, singleSide: 'under', overQualified: false, underQualified: true })).toEqual(['under']);
        expect(resolveOuaManualClickSides({ bothEnabled: false, singleSide: 'under', overQualified: true, underQualified: false })).toEqual([]);
    });
});
