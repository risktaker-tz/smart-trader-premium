import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { premiumRequest } from '@/utils/premium/api';
import { SettlementActivity } from '../settlement-activity';

jest.mock('@/utils/premium/api', () => ({ premiumRequest: jest.fn() }));
jest.mock('../premium-context', () => ({ usePremiumAccess: () => ({ state: 'approved', me: { profile: { id: 'member' } } }) }));
const request = premiumRequest as jest.Mock;
const settled = {
    id: 'record-one', layer: 'layer123', settledAt: '2026-12-08T21:00:00Z', stake: 3.5, profit: -3.5, layerProfit: 2,
    currency: 'USD', symbol: 'R_50', contractType: 'CALL', sold: false, action: 'Next trade bought', nextEntry: null,
};

beforeEach(() => {
    request.mockReset();
    localStorage.clear();
});

test('realized loss, layer total and verified next action render and dismissal survives remount without deleting the record', async () => {
    request.mockResolvedValue({ ok: true, data: { settlements: [settled] } });
    const props = { lab: 'trading', loginid: 'VRT12345' } as const;
    const view = render(<SettlementActivity {...props} />);
    await screen.findByText('Next trade bought');
    expect(screen.getByText('3.50 USD')).toBeVisible();
    expect(screen.getByText('-3.50 USD')).toBeVisible();
    expect(screen.getByText('+2.00 USD')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /remove settlement/i }));
    expect(screen.queryByRole('region', { name: 'Recent settlements' })).not.toBeInTheDocument();
    view.unmount();
    render(<SettlementActivity {...props} />);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Next trade bought')).not.toBeInTheDocument();
    expect(request.mock.calls.every(([, options]) => !options.method)).toBe(true);
});

test('an account switch never shows the previous account’s settlement', async () => {
    request.mockResolvedValueOnce({ ok: true, data: { settlements: [settled] } })
        .mockResolvedValueOnce({ ok: true, data: { settlements: [{ ...settled, profit: 1, symbol: 'R_100', id: 'record-two' }] } });
    const view = render(<SettlementActivity lab='signal' loginid='VRT12345' />);
    await screen.findByText('R_50 · Rise');
    view.rerender(<SettlementActivity lab='signal' loginid='CR12345' />);
    expect(screen.queryByText('R_50 · Rise')).not.toBeInTheDocument();
    await screen.findByText('R_100 · Rise');
    expect(request).toHaveBeenLastCalledWith('/settlement-activity', { query: { lab: 'signal', loginid: 'CR12345', variant: 'standard' } });
});

test('removes only selected cards, supports undo, and never writes to the trade API', async () => {
    const other = { ...settled, id: 'second', symbol: 'R_100' };
    const third = { ...settled, id: 'third', symbol: 'R_25' };
    request.mockResolvedValue({ ok: true, data: { settlements: [settled, other, third] } });
    render(<SettlementActivity lab='signal' loginid='VRT12345' />);
    await screen.findByText('R_100 · Rise');
    fireEvent.click(screen.getByRole('button', { name: 'Select settlements' }));
    expect(screen.getByRole('button', { name: 'Remove selected' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /R_50/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /R_100/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove selected (2)' }));
    expect(screen.queryByText('R_100 · Rise')).not.toBeInTheDocument();
    expect(screen.queryByText('R_50 · Rise')).not.toBeInTheDocument();
    expect(screen.getByText('R_25 · Rise')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('2 settlements hidden.');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('R_100 · Rise')).toBeVisible();
    expect(request.mock.calls.every(([, options]) => !options.method)).toBe(true);
});

test('select all includes additional loaded cards and is scoped to that lab and browser account', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ ...settled, id: `row-${i}`, symbol: `R_${i}` }));
    request.mockResolvedValue({ ok: true, data: { settlements: rows } });
    const props = { lab: 'trading', loginid: 'VRT12345' } as const;
    const view = render(<SettlementActivity {...props} />);
    await screen.findByText('R_0 · Rise');
    fireEvent.click(screen.getByRole('button', { name: 'Select settlements' }));
    expect(screen.getAllByRole('checkbox')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Select all (7)' }));
    expect(screen.getAllByRole('checkbox').every(input => (input as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove selected (7)' }));
    expect(screen.getByRole('status')).toHaveTextContent('7 settlements hidden.');
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    view.rerender(<SettlementActivity {...props} loginid='CR12345' />);
    await screen.findByText('R_0 · Rise');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    view.rerender(<SettlementActivity {...props} />);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
});
