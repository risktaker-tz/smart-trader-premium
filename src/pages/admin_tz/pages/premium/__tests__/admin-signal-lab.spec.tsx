import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { premiumAdminAction } from '@/utils/premium/api';
import AdminSignalLabPage from '../AdminSignalLabPage';

jest.mock('@/utils/premium/api', () => ({ premiumAdminAction: jest.fn() }));

const call = premiumAdminAction as jest.Mock;
const future = { entry_at: '2090-12-04T10:30:00Z', closes_at: '2090-12-04T12:00:00Z' };

beforeEach(() => {
    call.mockReset();
    call.mockImplementation(async action => {
        if (action === 'catalog') return { ok: true, data: { markets: [
            { symbol: 'frxEURUSD', label: 'EUR/USD' }, { symbol: 'frxGBPUSD', label: 'GBP/USD' },
        ], draft_defaults: { baseStake: 1, tradeLimit: 4, resetStakeEnabled: true, resetStakeTrigger: 'win', resetStakeCount: 1 } } };
        if (action === 'list_sections') return { ok: true, data: {
            published: { signals: [], has_more: false }, expired: { signals: [], has_more: false }, server_time: '2090-12-04T09:00:00Z',
        } };
        if (action === 'suggest_schedule') return { ok: true, data: future };
        if (action === 'publish') return { ok: true, data: { signal: { id: 'one' } } };
        return { ok: false, data: null, error: 'Unexpected action' };
    });
});

test('chooses a duration explicitly and publishes only the selected preview', async () => {
    render(<AdminSignalLabPage />);
    fireEvent.click(screen.getByRole('button', { name: 'New Signal' }));
    const picker = await screen.findByRole('button', { name: 'Choose market' });
    expect(picker.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(picker);
    const search = screen.getByRole('searchbox', { name: 'Search markets' });
    const duration = screen.getByRole('spinbutton', { name: 'Purchase duration' }) as HTMLInputElement;
    expect((screen.getByRole('spinbutton', { name: 'Purchase duration' }) as HTMLInputElement).value).toBe('');
    fireEvent.change(search, { target: { value: 'no match' } });
    expect(screen.getByText('No markets match your search.')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'EUR' } });
    fireEvent.click(screen.getByRole('button', { name: /EUR\/USD/ }));
    const chosen = screen.getByRole('button', { name: 'EUR/USD' });
    expect(chosen.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('searchbox')).toBeNull();
    fireEvent.click(chosen);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search markets' }), { target: { value: 'gbp' } });
    fireEvent.click(screen.getByRole('button', { name: /GBP\/USD/ }));
    expect(screen.getByRole('button', { name: 'GBP/USD' }).getAttribute('aria-expanded')).toBe('false');
    expect(duration.min).toBe('5');
    fireEvent.change(duration, { target: { value: '4' } });
    expect(call.mock.calls.some(([action, args]) => action === 'suggest_schedule' && args.duration_value === 4)).toBe(false);
    fireEvent.change(duration, { target: { value: '5' } });
    await waitFor(() => expect(call).toHaveBeenCalledWith('suggest_schedule', { duration_value: 5, duration_unit: 'm' }, 'signal-lab'));
    fireEvent.change(duration, { target: { value: '30' } });
    await waitFor(() => expect(call).toHaveBeenCalledWith('suggest_schedule', { duration_value: 30, duration_unit: 'm' }, 'signal-lab'));
    const first = await screen.findByRole('button', { name: 'Publish this signal' });
    await waitFor(() => expect((first as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(first);
    fireEvent.click(first);
    await screen.findByText('Published one signal for frxGBPUSD.');
    const writes = call.mock.calls.filter(([action]) => action === 'publish');
    expect(writes).toHaveLength(1);
    expect(writes[0][1]).toMatchObject({
        market_symbol: 'frxGBPUSD', direction: 'CALL', duration_value: 30, duration_unit: 'm',
        suggested_settings: { baseStake: 1, tradeLimit: 4 },
    });
    fireEvent.click(screen.getByRole('button', { name: 'New Signal' }));
    expect(screen.getByRole('button', { name: 'Choose market' }).getAttribute('aria-expanded')).toBe('false');
    expect((screen.getByRole('spinbutton', { name: 'Purchase duration' }) as HTMLInputElement).value).toBe('');
});

test('keeps timing, stake, recovery and reset controls reachable', async () => {
    render(<AdminSignalLabPage />);
    fireEvent.click(screen.getByRole('button', { name: 'New Signal' }));
    await screen.findByRole('button', { name: 'Choose market' });
    expect(screen.getByRole('heading', { name: 'Market & contract' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Duration & schedule' })).toBeTruthy();
    expect(screen.getByLabelText(/First synchronized entry/)).toBeTruthy();
    expect(screen.getByLabelText(/Enrollment closes/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Trade settings' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'Trade limit' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Stake & limits' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Stake reset' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Stake mode'), { target: { value: 'percentage' } });
    expect(screen.getByRole('spinbutton', { name: 'Balance percentage' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Money management'), { target: { value: 'cwr' } });
    expect(screen.getByRole('combobox', { name: 'Recovery method' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Reset trigger'), { target: { value: 'profit_gte' } });
    fireEvent.change(screen.getByLabelText('Threshold basis'), { target: { value: 'custom' } });
    expect(screen.getByRole('spinbutton', { name: 'Reset threshold' })).toBeTruthy();
});

test('starts with only New Signal when the admin has no signals', async () => {
    render(<AdminSignalLabPage />);
    await waitFor(() => expect(call).toHaveBeenCalledWith('list_sections', { published_page: 0, expired_page: 0, archived_page: 0 }, 'signal-lab'));
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['New Signal']);
    expect(screen.queryByRole('heading', { name: 'Trade settings' })).toBeNull();
    expect(call.mock.calls.some(([action]) => action === 'catalog')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'New Signal' }));
    await waitFor(() => expect(call).toHaveBeenCalledWith('catalog', {}, 'signal-lab'));
    expect(screen.getByRole('heading', { name: 'Trade settings' })).toBeTruthy();
});

test('lists published and expired cards separately and archives only the selected expired signal', async () => {
    let archived = false;
    const published = { id: 'current', market_symbol: 'R_100', direction: 'CALL', closes_at: '2090-12-04T12:00:00Z' };
    const expired = { id: 'expired', market_symbol: 'R_50', direction: 'PUT', closes_at: '2090-12-04T08:00:00Z' };
    call.mockImplementation(async (action, args) => {
        if (action === 'list_sections') return { ok: true, data: {
            published: { signals: [published], has_more: false }, expired: { signals: archived ? [] : [expired], has_more: false },
            server_time: '2090-12-04T09:00:00Z',
        } };
        if (action === 'archive' && args.id === 'expired') { archived = true; return { ok: true, data: { archived: true } }; }
        return { ok: false, error: 'Unexpected action' };
    });
    render(<AdminSignalLabPage />);
    const active = await screen.findByRole('region', { name: 'Published signals' });
    const old = screen.getByRole('region', { name: 'Expired signals' });
    expect(within(active).getByRole('button', { name: 'Edit signal' })).toBeTruthy();
    expect(within(active).queryByRole('button', { name: 'Archive signal' })).toBeNull();
    expect(within(old).queryByRole('button', { name: 'Edit signal' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Trade settings' })).toBeNull();
    fireEvent.click(within(old).getByRole('button', { name: 'Archive signal' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Expired signals' })).toBeNull());
    expect(call).toHaveBeenCalledWith('archive', { id: 'expired' }, 'signal-lab');
    expect(screen.getByRole('region', { name: 'Published signals' })).toBeTruthy();
});

test('shows an archived signal and permanently deletes it only after confirmation', async () => {
    const archived = { id: 'archived', market_symbol: 'R_50', direction: 'PUT', closes_at: '2020-12-04T08:00:00Z' };
    let removed = false;
    call.mockImplementation(async (action, args) => {
        if (action === 'list_sections') return { ok: true, data: {
            published: { signals: [], has_more: false }, expired: { signals: [], has_more: false },
            archived: { signals: removed ? [] : [archived], has_more: false }, server_time: '2020-12-04T09:00:00Z',
        } };
        if (action === 'delete_expired' && args.id === archived.id && args.confirmed === true) {
            removed = true;
            return { ok: true, data: { deleted: true } };
        }
        return { ok: false, error: 'Unexpected action' };
    });
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
        render(<AdminSignalLabPage />);
        const section = await screen.findByRole('region', { name: 'Archived signals' });
        const remove = within(section).getByRole('button', { name: 'Delete permanently' });
        fireEvent.click(remove);
        expect(call.mock.calls.some(([action]) => action === 'delete_expired')).toBe(false);
        fireEvent.click(remove);
        expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/cannot be undone/));
        await waitFor(() => expect(screen.queryByRole('region', { name: 'Archived signals' })).toBeNull());
        expect(call).toHaveBeenCalledWith('delete_expired', { id: archived.id, confirmed: true }, 'signal-lab');
    } finally {
        confirm.mockRestore();
    }
});

test('shows one reset count field and preserves Win, Loss, Profit threshold and Off', async () => {
    render(<AdminSignalLabPage />);
    fireEvent.click(screen.getByRole('button', { name: 'New Signal' }));
    await screen.findByRole('button', { name: 'Choose market' });
    const count = screen.getByRole('spinbutton', { name: 'Reset to base stake after' });
    const trigger = screen.getByRole('combobox', { name: 'Reset trigger' });
    expect(count).toHaveValue(1);
    expect(trigger).toHaveValue('win');
    expect(screen.queryByRole('checkbox', { name: 'Reset to base stake' })).toBeNull();
    expect(within(trigger).getAllByRole('option').map(option => option.textContent)).toEqual([
        'Win', 'Loss', 'Profit threshold', 'Off',
    ]);
    fireEvent.change(trigger, { target: { value: 'profit_gte' } });
    expect(screen.getByRole('combobox', { name: 'Threshold basis' })).toBeVisible();
    fireEvent.change(count, { target: { value: '3' } });
    fireEvent.change(trigger, { target: { value: 'off' } });
    expect(screen.queryByRole('combobox', { name: 'Threshold basis' })).toBeNull();
    expect(count).toHaveValue(3);
    fireEvent.change(trigger, { target: { value: 'loss' } });
    expect(trigger).toHaveValue('loss');
    expect(count).toHaveValue(3);
    fireEvent.change(trigger, { target: { value: 'off' } });
    fireEvent.click(screen.getByRole('button', { name: 'Choose market' }));
    fireEvent.click(screen.getByRole('button', { name: /EUR\/USD/ }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Purchase duration' }), { target: { value: '30' } });
    const publish = await screen.findByRole('button', { name: 'Publish this signal' });
    await waitFor(() => expect(publish).not.toBeDisabled());
    fireEvent.click(publish);
    await waitFor(() => expect(call).toHaveBeenCalledWith('publish', expect.objectContaining({
        suggested_settings: expect.objectContaining({
            resetStakeEnabled: false, resetStakeTrigger: 'loss', resetStakeCount: 3,
        }),
    }), 'signal-lab'));
});
