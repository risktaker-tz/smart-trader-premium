import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MarketingApply from '@/pages/marketing/MarketingApply';
import PremiumGate from '../premium-gate';
import { usePremiumAccess } from '../premium-context';
import { readPremiumAccess } from '@/utils/premium/read-premium-access';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }), { virtual: true });
jest.mock('@/utils/supabase/client', () => ({ supabase: { auth: {} } }));
jest.mock('@/utils/premium/api', () => ({}));
jest.mock('@/utils/premium/read-premium-access', () => ({ readPremiumAccess: jest.fn() }));
jest.mock('../premium-context', () => ({
    usePremiumAccess: jest.fn(),
    isGateExemptPath: () => false,
}));
jest.mock('../premium.scss', () => ({}), { virtual: true });

const read = readPremiumAccess as jest.Mock;
const access = usePremiumAccess as jest.Mock;
const renderApply = () => render(
    <MemoryRouter basename='/premium' initialEntries={['/premium/apply']}>
        <Routes>
            <Route path='apply' element={<MarketingApply />} />
        </Routes>
    </MemoryRouter>
);
beforeEach(() => { jest.resetAllMocks(); });

test('approved member has a direct workspace launch path after the first verification', async () => {
    read.mockResolvedValue({ state: 'approved', me: { access: 'granted', profile: { status: 'approved' }, trading: {} } });
    renderApply();
    const link = await screen.findByRole('link', { name: 'Open trading workspace' });
    expect(link.getAttribute('href')).toBe('/premium/home#home');
    expect(read).toHaveBeenCalledTimes(1);
});

test('a verification outage after authentication offers retry rather than a credential form', async () => {
    read.mockResolvedValue({ state: 'unavailable', me: null });
    renderApply();
    fireEvent.click(await screen.findByRole('button', { name: 'Retry membership check' }));
    expect(screen.queryByRole('textbox', { name: /email/i })).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
});

test('member-fence outage stays in place, with protected child hidden, and explicit logout still redirects', async () => {
    const refresh = jest.fn();
    const page = () => <MemoryRouter initialEntries={['/home']}>
        <Routes>
            <Route path='home' element={<PremiumGate><h1>Protected workspace</h1></PremiumGate>} />
            <Route path='apply' element={<h1>Membership login</h1>} />
        </Routes>
    </MemoryRouter>;
    access.mockReturnValue({ state: 'unavailable', me: null, refresh });
    const { rerender } = render(page());
    fireEvent.click(screen.getByRole('button', { name: 'Retry membership check' }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Protected workspace')).toBeNull();
    expect(screen.queryByText('Membership login')).toBeNull();
    access.mockReturnValue({ state: 'signed_out', me: null, refresh });
    rerender(page());
    expect(await screen.findByText('Membership login')).toBeTruthy();
});
