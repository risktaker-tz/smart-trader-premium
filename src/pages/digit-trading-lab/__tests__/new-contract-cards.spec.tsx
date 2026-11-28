// ═══════════════════════════════════════════════════════════════════
// Live Barrier Updates card — rendering and interaction tests.
// ═══════════════════════════════════════════════════════════════════

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));
jest.mock('@/components/shared_ui/icon/icon', () => ({
    __esModule: true,
    default: () => <span data-testid='mock-icon' />,
}));

import { fireEvent, render, screen } from '@testing-library/react';
import {
    familyHasBarrierCard,
    NewContractFamily,
} from '../deriv-contract-catalog';
import { ContractTypeConfig } from '../digit-trading-engine';
import {
    LiveBarrierUpdatesCard,
    resolveNewContractPurchasePlan,
} from '../new-contract-cards';

jest.mock('../digit-trading-engine', () => {
    const actual = jest.requireActual('../digit-trading-engine');
    return { ...actual, getMarketContractTypes: jest.fn().mockResolvedValue([]) };
});

const makeConfig = (overrides: Partial<ContractTypeConfig> = {}): ContractTypeConfig => ({
    ...((jest.requireActual('../digit-trading-engine') as typeof import('../digit-trading-engine')).DEFAULT_CONFIG),
    ...overrides,
});

const renderBarrierCard = (overrides: {
    family?: NewContractFamily;
    config?: ContractTypeConfig;
    spot?: number | null;
    selectedSide?: Parameters<typeof LiveBarrierUpdatesCard>[0]['selectedSide'];
    availableDerivTypes?: Set<string> | null;
} = {}) => {
    const family = overrides.family ?? 'between_contracts';
    const config = overrides.config ?? makeConfig();
    const updateConfig = jest.fn();
    const utils = render(
        <LiveBarrierUpdatesCard
            contractType={family}
            config={config}
            updateConfig={updateConfig}
            spot={overrides.spot === undefined ? 613.5 : overrides.spot}
            decimalPlaces={2}
            symbol='R_100'
            symbolDisplayName='Random 100 Index'
            currency='USD'
            availableDerivTypes={overrides.availableDerivTypes === undefined ? null : overrides.availableDerivTypes}
            selectedSide={overrides.selectedSide ?? 'ends_between'}
        />,
    );
    // The card is folded by default (matching the lab's layout
    // conventions) — expand it before asserting on its contents.
    fireEvent.click(screen.getByRole('button', { name: /expand live barrier updates/i }));
    return { ...utils, updateConfig };
};

describe('Live Barrier Updates card — identity rows', () => {
    it('shows the selected market, selected contract and live update status', () => {
        renderBarrierCard();
        expect(screen.getByText('Selected Market')).toBeInTheDocument();
        expect(screen.getByText('Random 100 Index (R_100)')).toBeInTheDocument();
        expect(screen.getByText('Selected Contract')).toBeInTheDocument();
        expect(screen.getByText('Ends Between · EXPIRYRANGE')).toBeInTheDocument();
        expect(screen.getByText('Live Update Status')).toBeInTheDocument();
    });

    it('marks the status Unavailable when no live spot exists for the market', () => {
        renderBarrierCard({ spot: null });
        // Two "Unavailable" nodes: the chip and its dot container text — the chip carries the label.
        expect(screen.getAllByText('Unavailable').length).toBeGreaterThan(0);
    });

    it('shows no misleading barrier card content for contracts without barriers', () => {
        expect(familyHasBarrierCard('multipliers')).toBe(false);
        expect(familyHasBarrierCard('asian_options')).toBe(false);
        // The card itself renders an explanatory note when mounted for a
        // barrier-less family (defensive) — but the lab never mounts it.
        // Hint cleanliness: the explanation lives behind the card's "?"
        // icon and is only revealed on click.
        renderBarrierCard({
            family: 'multipliers',
            selectedSide: 'multup',
            config: makeConfig(),
        });
        expect(screen.queryByText('Positive Barrier')).not.toBeInTheDocument();
        expect(
            screen.queryByText('This contract is priced without price barriers — no barrier applies.')
        ).not.toBeInTheDocument();
        // The "?" icon carries the explanation — clicking it reveals it.
        fireEvent.click(screen.getByRole('button', { name: /what is "barrier" for\?/i }));
        expect(screen.getByText('This contract is priced without price barriers — no barrier applies.')).toBeInTheDocument();
    });
});

describe('Live Barrier Updates card — barrier rows', () => {
    it('shows Positive and Negative barrier rows with live absolute values in auto mode', () => {
        renderBarrierCard({ spot: 613.5 });
        expect(screen.getByText('Positive Barrier')).toBeInTheDocument();
        expect(screen.getByText('Negative Barrier')).toBeInTheDocument();
        // 613.5 + 1.00 and 613.5 - 1.00, formatted with 2 decimals
        expect(screen.getByText('614.50')).toBeInTheDocument();
        expect(screen.getByText('612.50')).toBeInTheDocument();
    });

    it('labels the single Touch barrier by its side (positive offset)', () => {
        renderBarrierCard({
            family: 'touch_no_touch',
            selectedSide: 'touch',
            config: makeConfig({ barrierTouch: '+0.50' }),
        });
        expect(screen.getByText('Positive Barrier (above spot)')).toBeInTheDocument();
        expect(screen.getByText('614.00')).toBeInTheDocument();
        expect(screen.queryByText('Negative Barrier')).not.toBeInTheDocument();
    });

    it('shows the read-only ATM row for reset contracts and rejects custom mode', () => {
        renderBarrierCard({
            family: 'reset_call_put',
            selectedSide: 'reset_call',
            config: makeConfig(),
        });
        expect(screen.getByText('Reset Barrier (ATM — automatic)')).toBeInTheDocument();
        // Live spot is displayed as the ATM barrier value
        expect(screen.getByText('613.50')).toBeInTheDocument();
        // No custom toggle for ATM barriers
        expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    });

    it('switches an individual barrier to CUSTOM editing while the other stays auto', () => {
        const { updateConfig } = renderBarrierCard();
        const upperToggle = screen.getByLabelText('Positive Barrier custom');
        const lowerToggle = screen.getByLabelText('Negative Barrier custom');
        expect(upperToggle).not.toBeChecked();
        expect(lowerToggle).not.toBeChecked();
        // Flip only the Positive Barrier to custom
        fireEvent.click(upperToggle);
        expect(updateConfig).toHaveBeenCalledWith('between_contracts', { barrierUpperCustom: true });
        // Flip only the Negative Barrier to custom
        fireEvent.click(lowerToggle);
        expect(updateConfig).toHaveBeenCalledWith('between_contracts', { barrierLowerCustom: true });
    });

    it('edits a custom barrier offset through the per-barrier input', () => {
        const { updateConfig } = renderBarrierCard({
            config: makeConfig({ barrierUpperCustom: true }),
        });
        const input = screen.getByLabelText('Positive Barrier offset');
        fireEvent.change(input, { target: { value: '+2.5' } });
        expect(updateConfig).toHaveBeenCalledWith('between_contracts', { barrierUpper: '+2.5' });
    });

    it('flags an invalid custom offset input', () => {
        renderBarrierCard({
            config: makeConfig({ barrierUpperCustom: true, barrierUpper: 'abc' }),
        });
        const input = screen.getByLabelText('Positive Barrier offset');
        expect(input).toHaveClass('dtl__barrier-input--invalid');
    });

    it('rejects sign-constrained custom turbo barriers (long = below spot only)', () => {
        renderBarrierCard({
            family: 'turbo_options',
            selectedSide: 'turbo_long',
            config: makeConfig({ turboBarrierCustom: true, turboBarrier: '+1.00' }),
        });
        expect(screen.getByText('Turbo Long barriers must be BELOW spot — enter a negative offset.')).toBeInTheDocument();
    });
});

describe('purchase plan resolution — barrier validation before execution', () => {
    const makePlanConfig = (overrides: Partial<ContractTypeConfig> = {}) => makeConfig(overrides);

    it('builds valid extras for a two-barrier family', () => {
        const plan = resolveNewContractPurchasePlan(
            'between_contracts',
            makePlanConfig({ purchaseDuration: 5, durationUnit: 'm' }),
            'ends_between',
        );
        expect(plan.ok).toBe(true);
        if (plan.ok) {
            expect(plan.extras.barrierOffsets).toEqual({ barrier: '+1.00', barrier2: '-1.00' });
            expect(plan.duration).toBe(5);
            expect(plan.durationUnit).toBe('m');
        }
    });

    it('refuses to trade with an invalid custom barrier (never reaches the API)', () => {
        const plan = resolveNewContractPurchasePlan(
            'between_contracts',
            makePlanConfig({ barrierUpperCustom: true, barrierUpper: 'not-signed' }),
            'ends_between',
        );
        expect(plan.ok).toBe(false);
        if (!plan.ok) expect(plan.error).toContain('not a valid');
    });

    it('attaches the verified multiplier extras only for the multipliers family', () => {
        const plan = resolveNewContractPurchasePlan(
            'multipliers',
            makePlanConfig({
                multiplier: 400,
                multiplierLimitOrderEnabled: true,
                multiplierTakeProfit: 5,
                multiplierStopLoss: 5,
                multiplierCancellation: '10m',
            }),
            'multup',
        );
        expect(plan.ok).toBe(true);
        if (plan.ok) {
            expect(plan.extras.multiplier).toBe(400);
            expect(plan.extras.limitOrder).toEqual({ take_profit: 5, stop_loss: 5 });
            expect(plan.extras.cancellation).toBe('10m');
        }
    });

    it('clamps duration into the verified range for the side', () => {
        const plan = resolveNewContractPurchasePlan(
            'asian_options',
            makePlanConfig({ purchaseDuration: 99, durationUnit: 't' }),
            'asian_up',
        );
        expect(plan.ok).toBe(true);
        if (plan.ok) expect(plan.duration).toBe(10); // Asian max 10 ticks
    });
});
