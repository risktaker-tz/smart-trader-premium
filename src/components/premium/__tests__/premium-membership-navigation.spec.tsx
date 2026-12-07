import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MarketingApply from '@/pages/marketing/MarketingApply';
import MarketingLayout from '@/pages/marketing/MarketingLayout';
import PremiumGate from '../premium-gate';
import { usePremiumAccess } from '../premium-context';
import { premiumRequest } from '@/utils/premium/api';
import { readPremiumAccess } from '@/utils/premium/read-premium-access';
import { supabase } from '@/utils/supabase/client';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }), { virtual: true });
jest.mock('@/utils/supabase/client', () => ({ supabase: { auth: { updateUser: jest.fn() } } }));
jest.mock('@/utils/premium/api', () => ({ premiumRequest: jest.fn() }));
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
            <Route element={<MarketingLayout />}>
                <Route path='apply' element={<MarketingApply />} />
            </Route>
        </Routes>
    </MemoryRouter>
);
beforeEach(() => {
    jest.resetAllMocks();
    (premiumRequest as jest.Mock).mockResolvedValue({ ok: true, data: { requests: [], linked_accounts: [], email_change_limit: 1 } });
    (window.matchMedia as jest.Mock).mockReturnValue({ matches: true });
});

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

test('only an approved active member sees the account menu, without replacing the workspace action', async () => {
    read.mockResolvedValue({ state: 'approved', me: {
        access: 'granted', email_confirmed: true,
        profile: { id: 'member', status: 'approved', email: 'member@example.test' }, trading: {},
    } });
    renderApply();
    const settings = await screen.findByRole('button', { name: 'Member account settings' });
    expect(settings.getAttribute('aria-expanded')).toBe('false');
    expect(settings.closest('nav')?.getAttribute('aria-label')).toBe('Primary');
    expect(settings.closest('main')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open trading workspace' })).toBeTruthy();
    fireEvent.click(settings);
    expect(screen.getByText('member@example.test')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Password' }));
    expect(screen.getByLabelText('Current password')).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText('Current password'), { key: 'Escape' });
    expect(settings.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(settings);
});

test.each([{ access_revoked: true }, { deriv_identity_suspended: true }, { email_confirmed: false }])(
    'does not expose account settings under restriction %p',
    async restriction => {
        read.mockResolvedValue({ state: 'restricted', me: {
            access: 'granted', email_confirmed: true,
            profile: { id: 'member', status: 'approved', email: 'member@example.test' }, trading: {}, ...restriction,
        } });
        renderApply();
        await screen.findByRole('link', { name: 'Open trading workspace' });
        expect(screen.queryByRole('button', { name: 'Member account settings' })).toBeNull();
    }
);

test('saving the profile username sends only the display name to the authorized member endpoint', async () => {
    read.mockResolvedValue({ state: 'approved', me: {
        access: 'granted', email_confirmed: true,
        profile: { id: 'member', status: 'approved', email: 'member@example.test' }, trading: {},
    } });
    (premiumRequest as jest.Mock).mockResolvedValue({ ok: true, data: { display_name: 'Trader TZ' } });
    renderApply();
    fireEvent.click(await screen.findByRole('button', { name: 'Member account settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Username' }), { target: { value: 'Trader TZ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save username' }));
    expect(await screen.findByText('Username saved.')).toBeTruthy();
    expect(premiumRequest).toHaveBeenCalledWith('/me', {
        method: 'POST', body: { action: 'edit_display_name', display_name: 'Trader TZ' },
    });
});

const openAccountSettings = async () => {
    read.mockResolvedValue({ state: 'approved', me: {
        access: 'granted', email_confirmed: true,
        profile: { id: 'member', status: 'approved', email: 'member@example.test' }, trading: {},
    } });
    renderApply();
    fireEvent.click(await screen.findByRole('button', { name: 'Member account settings' }));
};

test('requesting a replacement email keeps the old address and does not send confirmations', async () => {
    (premiumRequest as jest.Mock).mockResolvedValue({ ok: true });
    await openAccountSettings();
    expect(screen.queryByRole('textbox', { name: /replacement email/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Request member email change' }));
    fireEvent.change(screen.getByRole('textbox', { name: /replacement email/i }), {
        target: { value: 'new@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit email change request' }));
    expect(await screen.findByText(/your current sign-in email is unchanged/i)).toBeTruthy();
    expect(screen.getAllByText('member@example.test')).toHaveLength(2);
    expect(premiumRequest).toHaveBeenCalledWith('/me', {
        method: 'POST', body: { action: 'request_email_change', email: 'new@example.test' },
    });
    expect(supabase.auth.updateUser).not.toHaveBeenCalled();
});

test('request history only offers action for approved requests that have not expired', async () => {
    const expiry = new Date(Date.now() + 60_000).toISOString();
    const expired = new Date(Date.now() - 60_000).toISOString();
    const sendAuth = supabase.auth.updateUser as jest.Mock;
    sendAuth.mockResolvedValue({ error: null });
    (premiumRequest as jest.Mock).mockResolvedValue({ ok: true, data: { linked_accounts: [], requests: [
        { id: 'approved', kind: 'email', state: 'approved', expires_at: expiry, requested_email: 'new@example.test' },
        { id: 'pending', kind: 'email', state: 'ready_for_review', expires_at: expiry, requested_email: 'other@example.test' },
        { id: 'expired', kind: 'deriv', state: 'approved', expires_at: expired },
    ] } });
    await openAccountSettings();
    fireEvent.click(screen.getByRole('button', { name: 'My requests' }));
    const send = await screen.findByRole('button', { name: 'Send email confirmations' });
    expect(screen.queryByRole('button', { name: 'Apply approved Deriv change' })).toBeNull();
    fireEvent.click(send);
    expect(await screen.findByText(/confirm both messages/i)).toBeTruthy();
    expect(sendAuth).toHaveBeenCalledTimes(1);
    expect(premiumRequest).toHaveBeenCalledWith('/me', { method: 'POST', body: { action: 'claim_email_confirmation', id: 'approved' } });
    expect(sendAuth).toHaveBeenCalledWith({ email: 'new@example.test' }, {
        emailRedirectTo: `${window.location.origin}${process.env.PREMIUM_BASE_PATH || '/premium'}/apply`,
    });
});

test('a missing username uses the email prefix and opens an accessible drawer instead of an inline panel', async () => {
    (premiumRequest as jest.Mock).mockResolvedValue({ ok: true, data: { requests: [], linked_accounts: [], email_change_limit: 1 } });
    await openAccountSettings();
    const drawer = screen.getByRole('dialog', { name: 'Member account settings' });
    expect(drawer.classList.contains('premium-member-drawer')).toBe(true);
    expect(screen.queryByRole('textbox', { name: 'Username' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Profile' }));
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Username' }).value).toBe('member');
    expect(screen.getByLabelText(/upload photo/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Request member email change' }));
    expect(screen.getByText(/one email change request per day/i)).toBeTruthy();
});
