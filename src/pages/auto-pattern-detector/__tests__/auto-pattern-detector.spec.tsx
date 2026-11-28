import { contract_stages } from '@/constants/contract-stage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AutoPatternDetector from '../auto-pattern-detector';
import { APD_STORAGE_KEY, DEFAULT_APD_CONFIG } from '../configuration';

const mockJournalError = jest.fn();
const mockRuntimeDependencies = jest.fn();
const mockRuntimeStop = jest.fn();
const mockRuntimeStart = jest.fn();
const mockRuntimeSetTrend = jest.fn((_enabled: boolean) => true);
const mockToggleDrawer = jest.fn();
const mockApi = { send: jest.fn() };
const mockClient = {
    balance: 10000,
    currency: 'USD',
    loginid: 'VRTC1',
};
const mockJournal = { onError: mockJournalError };
const mockRunPanel = {
    is_running: false,
    contract_stage: contract_stages.NOT_RUNNING,
    setIsRunning: jest.fn(),
    setHasOpenContract: jest.fn(),
    setContractStage: jest.fn(),
    setActiveTabIndex: jest.fn(),
    toggleDrawer: mockToggleDrawer,
};

const renderDetector = async () => {
    const view = render(<AutoPatternDetector />);
    fireEvent.click(screen.getByRole('button', { name: /Manual Mode/ }));
    await screen.findByRole('heading', { name: 'Trade Settings' });
    return view;
};

jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({
        client: mockClient,
        journal: mockJournal,
        run_panel: mockRunPanel,
        summary_card: undefined,
        transactions: undefined,
    }),
}));

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: { api: mockApi } }));

jest.mock('@/external/bot-skeleton/utils', () => ({
    observer: {
        emit: jest.fn(),
        register: jest.fn(),
        unregister: jest.fn(),
    },
}));

jest.mock('../apd-runtime', () => ({
    APDRuntime: class {
        constructor(dependencies: unknown) {
            mockRuntimeDependencies(dependencies);
        }
        dispose() {}
        stop(reason: string) {
            mockRuntimeStop(reason);
        }
        setTrendFilterEnabled(enabled: boolean) {
            return mockRuntimeSetTrend(enabled);
        }
        getSummary() {
            return {
                runState: 'stopped',
                sessionId: null,
                startedAt: null,
                stoppedAt: Date.now(),
                stopReason: 'Stopped by user.',
                markets: [],
                activeTrades: 0,
                totalTrades: 0,
                wins: 0,
                losses: 0,
                sessionPnl: 0,
            };
        }
        start(config: unknown) {
            mockRuntimeStart(config);
            const dependencies = mockRuntimeDependencies.mock.calls.at(-1)?.[0];
            dependencies?.onSummary?.({
                runState: 'scanning',
                sessionId: 'apd-test-session',
                startedAt: Date.now(),
                stoppedAt: null,
                stopReason: null,
                markets: [],
                activeTrades: 0,
                totalTrades: 0,
                wins: 0,
                losses: 0,
                sessionPnl: 0,
            });
            return Promise.resolve();
        }
    },
}));

describe('<AutoPatternDetector /> prediction controls', () => {
    jest.setTimeout(20_000);

    beforeAll(() => {
        Object.defineProperty(window.HTMLMediaElement.prototype, 'play', {
            configurable: true,
            value: jest.fn().mockResolvedValue(undefined),
        });
        Object.defineProperty(window.HTMLMediaElement.prototype, 'pause', {
            configurable: true,
            value: jest.fn(),
        });
    });

    beforeEach(() => {
        jest.requireMock('@/external/bot-skeleton/services/api/api-base').api_base.api = mockApi;
        localStorage.clear();
        mockJournalError.mockClear();
        mockRuntimeDependencies.mockClear();
        mockRuntimeStop.mockClear();
        mockRuntimeStart.mockClear();
        mockRuntimeSetTrend.mockClear();
        mockToggleDrawer.mockClear();
        mockApi.send.mockClear();
    });

    it('connects the protected APD runtime once', async () => {
        await renderDetector();

        expect(mockRuntimeDependencies).toHaveBeenCalledTimes(1);
    });

    it('always opens the mode gateway even when an older release stored a visible mode', () => {
        localStorage.setItem('digit_auto_pattern_detector_operating_mode_v1', 'auto');
        render(<AutoPatternDetector />);

        expect(screen.getByRole('region', { name: 'Choose APD operating mode' })).toBeVisible();
        expect(screen.queryByRole('heading', { name: 'Configure Auto Mode' })).not.toBeInTheDocument();
    });

    it('starts at the mode gateway and launches isolated Over/Under Auto Mode without opening the drawer', async () => {
        render(<AutoPatternDetector />);

        expect(screen.getByRole('region', { name: 'Choose APD operating mode' })).toBeVisible();
        expect(screen.queryByRole('heading', { name: 'Trade Settings' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Auto Mode/ }));

        expect(screen.getByRole('heading', { name: 'Configure Auto Mode' })).toBeVisible();
        expect(screen.queryByRole('heading', { name: 'Trade Settings' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Risk/ }));
        expect(screen.getByRole('checkbox', { name: 'Use Digit Trend Filter' })).not.toBeChecked();
        fireEvent.click(screen.getByRole('button', { name: /Review/ }));
        expect(screen.getByText('1,000 per market')).toBeVisible();
        expect(screen.getByText(/Continuous indices/)).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Start Auto APD' }));

        await waitFor(() => expect(mockRuntimeStart).toHaveBeenCalledTimes(1));
        expect(screen.getByRole('button', { name: 'Change mode' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Stop Auto' })).toBeVisible();
        expect(screen.queryByRole('button', { name: /^Stop$/ })).not.toBeInTheDocument();
        const runtimeConfig = mockRuntimeStart.mock.calls[0][0];
        expect(runtimeConfig.runtimeMode).toBe('auto');
        expect(runtimeConfig.maximumActiveTrades).toBe(1);
        expect(runtimeConfig.maximumNormalRounds).toBe(1);
        expect(runtimeConfig.marketGroups.daily_reset_indices).toBe(true);
        expect(
            runtimeConfig.predictions.every((target: { kind: string }) => ['over', 'under'].includes(target.kind))
        ).toBe(true);
        expect(mockToggleDrawer).not.toHaveBeenCalled();
        expect(screen.getByRole('heading', { name: 'Auto APD is active' })).toBeVisible();
        const scanningAudio = screen.getByLabelText('Auto Mode scanning audio') as HTMLAudioElement;
        expect(scanningAudio.loop).toBe(false);
        expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalled();
        const liveTrend = screen.getByRole('checkbox', { name: 'Use Digit Trend Filter' });
        expect(screen.getByText('Off', { selector: '.apd-auto__trend-state' })).toBeVisible();
        fireEvent.click(liveTrend);
        expect(mockRuntimeSetTrend).toHaveBeenCalledWith(true);
        expect(liveTrend).toBeChecked();
        expect(screen.getByText('Active', { selector: '.apd-auto__trend-state' })).toBeVisible();
        const liveMarketsSummary = screen.getByText('Live Markets').closest('summary');
        expect(liveMarketsSummary?.closest('details')).not.toHaveAttribute('open');

        const dependencies = mockRuntimeDependencies.mock.calls[0][0];
        act(() => {
            dependencies.onEvent({
                name: 'APD_EXECUTION_REQUESTED',
                timestamp: Date.now(),
                message: 'Requesting an Auto purchase.',
            });
        });
        expect(screen.getByText('Submitting trade')).toBeVisible();
        expect(mockToggleDrawer).not.toHaveBeenCalled();
        act(() => {
            dependencies.onEvent({
                name: 'APD_EXECUTION_PURCHASED',
                timestamp: Date.now(),
                message: 'Auto purchase accepted.',
                details: { contractId: '123' },
            });
        });
        expect(mockToggleDrawer).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Waiting for settlement')).toBeVisible();
        expect(window.HTMLMediaElement.prototype.pause).toHaveBeenCalled();
        expect(screen.getByText('Scanning sound paused for execution')).toBeVisible();

        act(() => {
            dependencies.onEvent({
                name: 'APD_TRADE_SETTLED',
                timestamp: Date.now(),
                message: 'Auto trade settled.',
                details: { profit: 1 },
            });
        });
        expect(mockToggleDrawer).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Scanning sound active')).toBeVisible();
    });

    it('lets users move backward, forward and re-enter Auto setup without losing edits', () => {
        render(<AutoPatternDetector />);
        fireEvent.click(screen.getByRole('button', { name: /Auto Mode/ }));

        const stake = screen.getByRole('spinbutton', { name: 'Base stake' });
        fireEvent.change(stake, { target: { value: '2.5' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        expect(screen.getByRole('group', { name: 'Money management' })).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Back' }));
        expect(screen.getByRole('spinbutton', { name: 'Base stake' })).toHaveValue(2.5);

        fireEvent.click(screen.getByRole('button', { name: 'Change mode' }));
        expect(screen.getByRole('region', { name: 'Choose APD operating mode' })).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: /Auto Mode/ }));
        expect(screen.getByRole('spinbutton', { name: 'Base stake' })).toHaveValue(2.5);
    });

    it('enables Even and Odd without crashing or blanking the workspace', async () => {
        const legacyConfig = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        delete legacyConfig.marketGroups;
        localStorage.setItem(APD_STORAGE_KEY, JSON.stringify(legacyConfig));
        await renderDetector();

        const evenToggle = screen.getByRole('checkbox', { name: 'Enable Even' });
        fireEvent.click(evenToggle);
        const oddToggle = screen.getByRole('checkbox', { name: 'Enable Odd' });
        fireEvent.click(oddToggle);

        expect(evenToggle).toBeChecked();
        expect(oddToggle).toBeChecked();
        expect(screen.getByRole('heading', { name: 'Auto Pattern Detector' })).toBeVisible();
        expect(screen.getByText('Even', { selector: 'strong' })).toBeVisible();
        expect(screen.getByText('Odd', { selector: 'strong' })).toBeVisible();
    });

    it.each(['even', 'odd'])('selects and adds a new %s contract without blanking the workspace', async kind => {
        await renderDetector();

        fireEvent.click(screen.getByRole('button', { name: 'Add contract' }));
        fireEvent.change(screen.getByRole('combobox', { name: 'Contract type' }), { target: { value: kind } });
        fireEvent.click(screen.getByRole('button', { name: 'Add selected contract' }));

        expect(screen.getByRole('heading', { name: 'Auto Pattern Detector' })).toBeVisible();
        expect(screen.getByRole('checkbox', { name: `Disable ${kind === 'even' ? 'Even' : 'Odd'}` })).toBeChecked();
        expect(screen.queryByRole('group', { name: 'Add contract configuration' })).not.toBeInTheDocument();
    });

    it('submits a new barrier contract through the contract chooser', async () => {
        await renderDetector();

        fireEvent.click(screen.getByRole('button', { name: 'Add contract' }));
        fireEvent.change(screen.getByRole('spinbutton', { name: 'New barrier' }), { target: { value: '4' } });
        fireEvent.submit(screen.getByRole('group', { name: 'Add contract configuration' }));

        expect(screen.getByRole('checkbox', { name: 'Disable Over 4' })).toBeChecked();
        expect(screen.queryByRole('group', { name: 'Add contract configuration' })).not.toBeInTheDocument();
    });

    it('enables and disables the signal quality filter from a legacy configuration', async () => {
        const legacyConfig = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        delete legacyConfig.signalQualityFilterEnabled;
        delete legacyConfig.signalQualityMinimumPercent;
        delete legacyConfig.signalQualityMaximumPercent;
        localStorage.setItem(APD_STORAGE_KEY, JSON.stringify(legacyConfig));
        await renderDetector();

        const qualityToggle = screen.getByRole('checkbox', { name: 'Signal quality filter' });
        fireEvent.click(qualityToggle);

        expect(qualityToggle).toBeChecked();
        expect(screen.getByLabelText('Minimum quality (%)')).toBeVisible();
        expect(screen.getByLabelText('Maximum quality (%)')).toBeVisible();

        fireEvent.click(qualityToggle);
        expect(qualityToggle).not.toBeChecked();
        expect(screen.getByRole('heading', { name: 'Auto Pattern Detector' })).toBeVisible();
    });

    it('keeps digit trend filtering off by default and lets the user opt in', async () => {
        const legacyConfig = JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG));
        delete legacyConfig.trendFilterEnabled;
        localStorage.setItem(APD_STORAGE_KEY, JSON.stringify(legacyConfig));
        await renderDetector();

        const trendToggle = screen.getByRole('checkbox', { name: 'Use Digit Trend Filter' });
        expect(trendToggle).not.toBeChecked();

        fireEvent.click(trendToggle);
        expect(trendToggle).toBeChecked();
        await waitFor(() =>
            expect(JSON.parse(localStorage.getItem(APD_STORAGE_KEY) || '{}').trendFilterEnabled).toBe(true)
        );
    });

    it('shows only digit-compatible market controls as enabled toggles by default', async () => {
        await renderDetector();

        expect(screen.queryByRole('checkbox', { name: 'Forex basket' })).not.toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: 'Commodity basket' })).not.toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'Continuous indices' })).toBeChecked();
        expect(screen.getByRole('checkbox', { name: 'Include 1-second indices' })).toBeChecked();
    });

    it('keeps money management in the compact type, value, trigger, and count format', async () => {
        await renderDetector();

        const mmTypes = screen.getAllByRole('combobox', { name: 'MM type' }) as HTMLSelectElement[];
        expect(mmTypes).toHaveLength(DEFAULT_APD_CONFIG.predictions.length);
        expect(mmTypes.every(select => select.value === 'none')).toBe(true);
        expect(screen.queryByRole('checkbox', { name: 'Apply money management' })).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Multiplier (X)')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Apply')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Activation count')).not.toBeInTheDocument();

        fireEvent.change(mmTypes[0], { target: { value: 'martingale' } });

        expect(screen.getByLabelText('Multiplier (X)')).toBeVisible();
        expect(screen.getByLabelText('Apply')).toBeVisible();
        expect(screen.getByLabelText('Activation count')).toBeVisible();

        fireEvent.change(mmTypes[0], { target: { value: 'none' } });

        expect(screen.queryByLabelText('Multiplier (X)')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Apply')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Activation count')).not.toBeInTheDocument();
    });

    it('stops the APD immediately from its header control', async () => {
        await renderDetector();

        fireEvent.click(screen.getByRole('button', { name: 'Start APD' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));

        expect(mockRuntimeStop).toHaveBeenCalledWith('Stopped by user.');
        expect(await screen.findByRole('button', { name: 'Start APD' })).toBeEnabled();
    });

    it('renders the Live Markets Trend Type directly from the runtime summary projection', async () => {
        localStorage.setItem(APD_STORAGE_KEY, JSON.stringify({ ...DEFAULT_APD_CONFIG, trendFilterEnabled: true }));
        await renderDetector();
        const dependencies = mockRuntimeDependencies.mock.calls[0][0];

        act(() => {
            dependencies.onSummary({
                runState: 'scanning',
                sessionId: 'apd-trend-session',
                startedAt: Date.now(),
                stoppedAt: null,
                stopReason: null,
                markets: [
                    {
                        symbol: 'R_10',
                        displayName: 'Volatility 10 Index',
                        tickCount: 100,
                        latestDigit: 8,
                        state: 'scanning',
                        patterns: [],
                        trend: {
                            family: 'over_under',
                            direction: 'over',
                            strength: 'strong',
                            confidence: 0.87,
                            phase: 'stable',
                            sampleSize: 100,
                            analysisWindow: 100,
                            evaluatedWindows: [40, 100],
                            horizonAgreement: 1,
                            hierarchy: {
                                regimeWindow: 100,
                                strengthWindow: 50,
                                patternWindow: 25,
                                entryScopeWindow: 13,
                                entryWindow: 13,
                                confirmationWindow: 7,
                                regimeDirection: 'over',
                                strengthDirection: 'over',
                                patternDirection: 'over',
                                entryDirection: 'over',
                                entryConfidence: 0.87,
                                entryAgreement: 1,
                                entryReady: true,
                                neutralReason: null,
                                confirmationScopeWindow: 7,
                            },
                            trendStateVersion: 'apd-digit-trend-v3',
                            trendChangedAt: 5_000,
                            evidence: {
                                upperZoneRun: 12,
                                lowerZoneRun: 0,
                                recentInterruptionLength: 0,
                                upperResidenceRatio: 0.8,
                                lowerResidenceRatio: 0.2,
                                transitionRate: 0.1,
                                stability: 0.9,
                            },
                        },
                        lastUpdatedAt: 5_000,
                    },
                ],
                activeTrades: 0,
                totalTrades: 0,
                wins: 0,
                losses: 0,
                sessionPnl: 0,
            });
        });

        expect(screen.getByText('Trend Type')).toBeVisible();
        expect(screen.getByText('Volatility 10 Index')).toBeVisible();
        expect(screen.getByText('OVER · STRONG · 87%')).toBeVisible();
    });
});
