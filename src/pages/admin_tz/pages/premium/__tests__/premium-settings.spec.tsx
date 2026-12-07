import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { premiumAdminAction } from '@/utils/premium/api';
import PremiumSettingsPage from '../PremiumSettingsPage';

jest.mock('@/utils/premium/api', () => ({
    premiumAdminAction: jest.fn(),
}));

const action = premiumAdminAction as jest.Mock;
const KEY = 'premium_global_new_buys_enabled';
const LABEL = 'Global new purchases enabled (release gate)';

function mockSettings(initialValue: string) {
    let value = initialValue;
    action.mockImplementation(async (name, args) => {
        if (name === 'get_settings') {
            return {
                ok: true,
                data: {
                    settings: [
                        { key: 'premium_unclassified', value: 'kept', description: null },
                        { key: 'premium_gold_min_autonomous_seconds', value: '300', description: null },
                        { key: KEY, value, description: null },
                        { key: 'premium_autonomous_enabled', value: 'true', description: null },
                    ],
                },
            };
        }
        if (name === 'admin_set_setting' && args.key === KEY) {
            value = args.value;
            return { ok: true };
        }
        throw new Error('Unexpected action in test');
    });
}

describe('Premium Settings — Global new purchases', () => {
    beforeEach(() => action.mockReset());

    it('loads true, persists false and true as exact values, and restores the saved value after refresh', async () => {
        mockSettings('true');
        render(<PremiumSettingsPage />);
        const select = await screen.findByRole('combobox', { name: LABEL });
        expect(select).toHaveValue('true');
        expect(within(select).getByRole('option', { name: 'Enabled' })).toBeInTheDocument();
        expect(within(select).getByRole('option', { name: 'Disabled' })).toBeInTheDocument();

        fireEvent.change(select, { target: { value: 'false' } });
        await waitFor(() => expect(select).toHaveValue('false'));
        expect(action).toHaveBeenCalledWith('admin_set_setting', {
            key: KEY,
            value: 'false',
            reason: 'premium settings edit',
        });
        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
        await waitFor(() => expect(select).not.toBeDisabled());
        expect(select).toHaveValue('false');

        fireEvent.change(select, { target: { value: 'true' } });
        await waitFor(() => expect(select).toHaveValue('true'));
        expect(action).toHaveBeenLastCalledWith('admin_set_setting', {
            key: KEY,
            value: 'true',
            reason: 'premium settings edit',
        });
    });

    it('retains the saved state if saving fails', async () => {
        mockSettings('false');
        render(<PremiumSettingsPage />);
        const select = await screen.findByRole('combobox', { name: LABEL });
        action.mockResolvedValueOnce({ ok: false, error: 'Save failed' });

        fireEvent.change(select, { target: { value: 'true' } });
        expect(await screen.findByRole('alert')).toHaveTextContent('Save failed');
        expect(select).toHaveValue('false');
    });

    it('does not represent malformed legacy values as enabled or write during load', async () => {
        mockSettings('unexpected');
        render(<PremiumSettingsPage />);
        const select = await screen.findByRole('combobox', { name: LABEL });

        expect(select).toHaveValue('');
        expect(within(select).getByRole('option', { name: 'Invalid setting (new purchases disabled)' })).toBeDisabled();
        expect(action).toHaveBeenCalledTimes(1);
        expect(action).toHaveBeenCalledWith('get_settings');
    });

    it('groups the trading switches and risk limits while preserving other settings', async () => {
        mockSettings('false');
        render(<PremiumSettingsPage />);

        const switches = await screen.findByRole('region', { name: 'Trading switches' });
        const riskLimits = screen.getByRole('region', { name: 'Duration and risk limits' });
        const other = screen.getByRole('region', { name: 'Other Premium settings' });
        expect(within(switches).getByRole('combobox', { name: LABEL })).toBeInTheDocument();
        expect(within(riskLimits).getByRole('spinbutton')).toHaveValue(300);
        expect(within(other).getByRole('textbox', { name: 'premium_unclassified' })).toHaveValue('kept');
    });
});
