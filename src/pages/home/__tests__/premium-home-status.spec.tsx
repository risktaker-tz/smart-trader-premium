import { render, screen } from '@testing-library/react';
import type { TPremiumMe } from '@/utils/premium/api';
import PremiumHomeStatus from '../premium-home-status';

jest.mock('@deriv-com/translations', () => ({ localize: (text: string) => text }), { virtual: true });
jest.mock('../premium-home-status.scss', () => ({}));

const validUntil = '2026-12-29T21:15:00.000Z';

const buildSnapshot = (overrides: Partial<TPremiumMe> = {}): TPremiumMe => ({
    profile: { id: 'fixture', email: 'fixture@example.invalid', status: 'approved', created_at: '2025-01-01T00:00:00Z' },
    email_confirmed: true,
    subscription: {
        id: 'sub-fixture', plan_name: 'Standard plan', status: 'active', source: 'test',
        starts_at: '2026-11-29T21:15:00.000Z', expires_at: validUntil,
    },
    subscription_history: [],
    trading: { enabled: true, permission: null },
    payment_claims: [],
    code_redeemed: false,
    access: 'granted',
    server_time: '2026-12-01T00:00:00.000Z',
    ...overrides,
});

test('displays the server grant, explicit subscription expiry, timezone, and plan even with a skewed device clock', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2070-01-01T00:00:00Z'));
    try {
        render(<PremiumHomeStatus me={buildSnapshot()} />);
        expect(screen.getByRole('region', { name: 'Premium status' })).toBeTruthy();
        expect(screen.getByText('Premium access active')).toBeTruthy();
        expect(screen.getByText('Trading Lab enabled')).toBeTruthy();
        expect(screen.getByText(/Expires/)).toBeTruthy();
        const displayed = screen.getByText(new Intl.DateTimeFormat(undefined, {
            year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
        }).format(new Date(validUntil)));
        expect(displayed.tagName).toBe('TIME');
        expect(displayed.getAttribute('datetime')).toBe(validUntil);
        expect(displayed.parentElement?.textContent).toBe(`Standard plan · Expires ${displayed.textContent}`);
        expect(screen.queryByText('Plan')).toBeNull();
    } finally {
        now.mockRestore();
    }
});

test('separates active access from disabled trading and never shows an old plan as granted access', () => {
    const view = render(<PremiumHomeStatus me={buildSnapshot({ trading: { enabled: false, paused: true, permission: null } })} />);
    expect(screen.getByText('Premium access active')).toBeTruthy();
    expect(screen.getByText('Trading Lab disabled')).toBeTruthy();
    expect(screen.getByText(/Expires/)).toBeTruthy();
    view.rerender(<PremiumHomeStatus me={buildSnapshot({ access: 'restricted', trading: { enabled: false, permission: null } })} />);
    expect(screen.getByText('Premium access restricted')).toBeTruthy();
    expect(screen.getByText('Trading Lab disabled')).toBeTruthy();
    expect(screen.queryByText(/Expires/)).toBeNull();
    expect(screen.queryByText('Standard plan')).toBeNull();
});

test.each([null, 'unparseable', '2026-11-01T00:00:00.000Z'])('does not manufacture an expiry from a missing, invalid, or inconsistent date (%s)', raw => {
    const initial = buildSnapshot();
    const subscription = raw && initial.subscription ? { ...initial.subscription, expires_at: raw } : null;
    const result = render(<PremiumHomeStatus me={buildSnapshot({ subscription })} />);
    expect(screen.getByText('Premium access active')).toBeTruthy();
    expect(screen.getByText('Expiry date unavailable')).toBeTruthy();
    expect(result.container.querySelector('time')).toBeNull();
});

test('shows a checking state until the account entitlement is available', () => {
    render(<PremiumHomeStatus me={null} />);
    expect(screen.getByText('Checking Premium access')).toBeTruthy();
    expect(screen.getByText('Checking Trading Lab')).toBeTruthy();
    expect(screen.queryByText(/Expires/)).toBeNull();
});

test('uses the same single expiry line when no plan name was provided', () => {
    const snapshot = buildSnapshot();
    if (!snapshot.subscription) throw new Error('Fixture subscription is required');
    const { container } = render(
        <PremiumHomeStatus me={{ ...snapshot, subscription: { ...snapshot.subscription, plan_name: ' ' } }} />
    );
    expect(screen.getByText('Expires').textContent).toMatch(/^Expires [^·]+$/);
    expect(container.querySelectorAll('.smart-home__status-expiry')).toHaveLength(1);
});
