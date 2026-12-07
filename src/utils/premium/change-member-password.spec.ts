import { supabase } from '@/utils/supabase/client';

import { changeMemberPassword } from './change-member-password';

jest.mock('@/utils/supabase/client', () => ({
    supabase: { auth: { getUser: jest.fn(), getSession: jest.fn() } },
    SUPABASE_URL: 'https://example.test',
    SUPABASE_ANON_KEY: 'not-a-real-key',
}));

const user = { id: 'member', email: 'member@example.test', email_confirmed_at: 'confirmed' };
const input = {
    memberId: user.id,
    currentPassword: 'old-password',
    newPassword: 'new-password',
    confirmation: 'new-password',
};
const getUser = supabase.auth.getUser as jest.Mock;
const getSession = supabase.auth.getSession as jest.Mock;
const originalFetch = global.fetch;

beforeEach(() => {
    jest.resetAllMocks();
    getSession.mockResolvedValue({ data: { session: { access_token: 'test-token' } }, error: null });
    getUser.mockResolvedValue({ data: { user }, error: null });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200 });
});

afterEach(() => {
    global.fetch = originalFetch;
});

it('passes the current and new password only to Auth on the exact verified member token', async () => {
    await expect(changeMemberPassword(input)).resolves.toBeNull();
    expect(getUser).toHaveBeenCalledWith('test-token');
    expect(global.fetch).toHaveBeenCalledWith(new URL('https://example.test/auth/v1/user'), {
        method: 'PUT',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        headers: { apikey: 'not-a-real-key', Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: input.currentPassword, password: input.newPassword }),
    });
});

it('rejects mismatched confirmation before using auth', async () => {
    await expect(changeMemberPassword({ ...input, confirmation: 'wrong' })).resolves.toMatch(/do not match/);
    expect(getSession).not.toHaveBeenCalled();
});

it('does not submit a missing current password', async () => {
    await expect(changeMemberPassword({ ...input, currentPassword: '' })).resolves.toMatch(
        /Enter your current password/
    );
    expect(global.fetch).not.toHaveBeenCalled();
});

it('reports rejection without printing provider errors or credentials', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 400 });
    await expect(changeMemberPassword(input)).resolves.toMatch(/Check your current password/);
});

it('never submits a change for a session belonging to a different member', async () => {
    getUser.mockResolvedValue({ data: { user: { ...user, id: 'other' } }, error: null });
    await expect(changeMemberPassword(input)).resolves.toMatch(/session could not be verified/);
    expect(global.fetch).not.toHaveBeenCalled();
});
