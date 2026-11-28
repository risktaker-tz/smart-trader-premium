// ═══════════════════════════════════════════════════════════════════════
// Signal Seeker surgical correction — Market Category card (spec §3).
// Verifies the SCOPED presentation mode on the shared AutoMarketMonitor-
// Card: within Signal Seeker the card is titled "Market Category" and
// renders ONLY the four category selectors with their individual market
// circles — rankings, monitoring toggles and thresholds stay visible for
// every other tool (REG-01).
// ═══════════════════════════════════════════════════════════════════════

import { fireEvent, render, screen } from '@testing-library/react';

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import AutoMarketMonitorCard from '../auto-market-monitor-card';
import type { AutoMarketMonitorSettings } from '../auto-market-monitor-engine';

// The card persists its fold state in localStorage — isolate every test.
afterEach(() => {
    localStorage.clear();
});

const makeSettings = (): AutoMarketMonitorSettings => ({
    enabled: false,
    sideFilter: 'both',
    threshold: 9.9,
    marketGroups: {},
    markets: {},
    announceBuffer: 0.1,
    soundAlerts: true,
    foundSound: 'announcement',
    disqualifiedSound: 'severe-error',
    voiceFound: true,
    voiceDisqualified: true,
});

const MARKETS = [
    { symbol: 'R_10', display_name: 'Volatility 10 Index' },
    { symbol: 'R_25', display_name: 'Volatility 25 Index' },
    { symbol: 'JD9', display_name: 'Jump 9 Index' },
];

/** The card ships collapsed (defaultOpen=false) — unfold it before querying the body. */
const expandCard = (title: RegExp) => {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`expand ${title.source}`, 'i') }));
};

describe('AutoMarketMonitorCard — Signal Seeker category-selection mode', () => {
    it('UI-07: renders the "Market Category" title when a Signal Seeker title is provided', () => {
        render(
            <AutoMarketMonitorCard
                mode='category-selection'
                title='Market Category'
                settings={makeSettings()}
                onSettingsChange={() => undefined}
                markets={MARKETS}
                tickCount={1000}
                selectedMarketSymbol=''
                onSelectMarket={() => undefined}
            />
        );
        expect(screen.getByText('Market Category')).toBeInTheDocument();
    });

    it('UI-09: hides rankings, monitoring toggle, signal side and threshold from this card', () => {
        render(
            <AutoMarketMonitorCard
                mode='category-selection'
                title='Market Category'
                settings={makeSettings()}
                onSettingsChange={() => undefined}
                markets={MARKETS}
                tickCount={1000}
                selectedMarketSymbol=''
                onSelectMarket={() => undefined}
            />
        );
        expandCard(/market category/);
        expect(screen.queryByText('Live Ranking')).not.toBeInTheDocument();
        expect(screen.queryByText('Enable Monitoring')).not.toBeInTheDocument();
        expect(screen.queryByText('Signal Side')).not.toBeInTheDocument();
        expect(screen.queryByText('Qualification Threshold (%)')).not.toBeInTheDocument();
        expect(screen.queryByText('Voice — market found')).not.toBeInTheDocument();
    });

    it('UI-08: shows the four category selectors with their existing checkboxes', () => {
        render(
            <AutoMarketMonitorCard
                mode='category-selection'
                title='Market Category'
                settings={makeSettings()}
                onSettingsChange={() => undefined}
                markets={MARKETS}
                tickCount={1000}
                selectedMarketSymbol=''
                onSelectMarket={() => undefined}
            />
        );
        expandCard(/market category/);
        expect(screen.getByRole('checkbox', { name: /continuous indices/i })).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: /1-second indices/i })).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: /daily reset indices/i })).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: /jump indices/i })).toBeInTheDocument();
    });

    it('SEL-02: an individual market circle keeps toggling that market only', () => {
        const onSettingsChange = jest.fn();
        render(
            <AutoMarketMonitorCard
                mode='category-selection'
                title='Market Category'
                settings={makeSettings()}
                onSettingsChange={onSettingsChange}
                markets={MARKETS}
                tickCount={1000}
                selectedMarketSymbol=''
                onSelectMarket={() => undefined}
            />
        );
        expandCard(/market category/);
        // Open the Continuous Indices disclosure, then toggle one market.
        fireEvent.click(screen.getByRole('button', { name: /expand continuous indices/i }));
        const marketCheckbox = screen.getByRole('checkbox', { name: /volatility 10 index/i });
        fireEvent.click(marketCheckbox);
        expect(onSettingsChange).toHaveBeenCalledWith({ markets: { R_10: false } });
    });

    it('SEL-01: a whole-category checkbox keeps toggling that category only', () => {
        const onSettingsChange = jest.fn();
        render(
            <AutoMarketMonitorCard
                mode='category-selection'
                title='Market Category'
                settings={makeSettings()}
                onSettingsChange={onSettingsChange}
                markets={MARKETS}
                tickCount={1000}
                selectedMarketSymbol=''
                onSelectMarket={() => undefined}
            />
        );
        expandCard(/market category/);
        fireEvent.click(screen.getByRole('checkbox', { name: /jump indices/i }));
        expect(onSettingsChange).toHaveBeenCalledWith({ marketGroups: { jump_indices: false } });
    });

    it('REG-01: the default monitor mode keeps its full monitoring UI for other tools', () => {
        render(
            <AutoMarketMonitorCard
                settings={makeSettings()}
                onSettingsChange={() => undefined}
                markets={MARKETS}
                tickCount={1000}
                selectedMarketSymbol=''
                onSelectMarket={() => undefined}
            />
        );
        expandCard(/auto market monitor/);
        expect(screen.getByText('Auto Market Monitor')).toBeInTheDocument();
        expect(screen.getByText('Enable Monitoring')).toBeInTheDocument();
        expect(screen.getByText('Live Ranking')).toBeInTheDocument();
        expect(screen.getByText('Signal Side')).toBeInTheDocument();
    });
});
