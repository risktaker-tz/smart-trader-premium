import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { premiumRequest } from '@/utils/premium/api';
import SignalsPage from '../index';

jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({ client: { is_virtual: true, getCurrency: () => 'USD' } }),
}));
jest.mock('@/utils/premium/api', () => ({ premiumRequest: jest.fn() }));

const signal = (id: string, status: string) => ({
    id, title: id, status, symbol: 'JD100', contract_category: 'rise_fall', direction: 'put',
    duration: { value: 5, unit: 'm' },
    schedule: {
        entry_window_start: '2026-12-03T19:20:00.000Z',
        expires_at: '2026-12-03T19:35:00.000Z',
    },
});

it('shows all signal statuses on entry and appends older pages without replacing the first page', async () => {
    const request = jest.mocked(premiumRequest);
    request.mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { signals: [signal('Upcoming signal', 'scheduled'), signal('Live signal', 'live')], next_page: 2 },
    }).mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { signals: [signal('Live signal', 'live'), signal('Expired signal', 'expired_pending_settlement')], next_page: null },
    });
    render(<MemoryRouter><SignalsPage /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: 'Upcoming signal' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Live signal' })).toBeInTheDocument();
    expect(request).toHaveBeenNthCalledWith(1, '/signals', { query: { tab: 'all', page: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load more signals' }));
    expect(await screen.findByRole('heading', { name: 'Expired signal' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Upcoming signal' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'Live signal' })).toHaveLength(1);
    expect(request).toHaveBeenNthCalledWith(2, '/signals', { query: { tab: 'all', page: '2' } });
    expect(screen.queryByRole('button', { name: 'Load more signals' })).toBeNull();
});
