import { readPremiumAccess } from '../read-premium-access';
import { supabase } from '@/utils/supabase/client';
import { fetchPremiumMe } from '@/utils/premium/api';

jest.mock('@/utils/supabase/client', () => ({ supabase: { auth: { getSession: jest.fn() } } }));
jest.mock('@/utils/premium/api', () => ({ fetchPremiumMe: jest.fn() }));

const session = supabase.auth.getSession as jest.Mock;
const verify = fetchPremiumMe as jest.Mock;
const auth = (token: string) => ({ data: { session: { access_token: token } }, error: null });
const reply = (access: 'granted' | 'restricted') => ({ ok: true, data: { access, profile: { id: 'member' } } });

beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());

test('reads only one auth snapshot on success and uses that bearer', async () => {
    session.mockResolvedValue(auth('first'));
    verify.mockResolvedValue(reply('granted'));
    expect((await readPremiumAccess()).state).toBe('approved');
    expect(session).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith('first');
});

test('first 401 with a session can recover after a token rotation without signing in again', async () => {
    session.mockResolvedValueOnce(auth('old')).mockResolvedValueOnce(auth('new'));
    verify.mockResolvedValueOnce({ ok: false, status: 401, data: { error: 'Authentication required' } })
        .mockResolvedValueOnce(reply('granted'));
    const pending = readPremiumAccess();
    await jest.advanceTimersByTimeAsync(601);
    expect((await pending).state).toBe('approved');
    expect(verify.mock.calls).toEqual([['old'], ['new']]);
});

test.each([0, 401, 429, 503])('status %s with a token stays fail-closed without pretending a sign-out', async status => {
    session.mockResolvedValue(auth('present'));
    verify.mockResolvedValue({ ok: false, status, data: { error: 'No membership response' } });
    const pending = readPremiumAccess();
    await jest.advanceTimersByTimeAsync(601);
    expect(await pending).toEqual({ state: 'unavailable', me: null });
    expect(verify).toHaveBeenCalledTimes(2);
});

test('obeys authoritative restricted and genuinely absent sessions', async () => {
    session.mockResolvedValueOnce(auth('present')).mockResolvedValueOnce({ data: { session: null }, error: null });
    verify.mockResolvedValueOnce(reply('restricted'));
    expect((await readPremiumAccess()).state).toBe('restricted');
    expect((await readPremiumAccess()).state).toBe('signed_out');
    expect(verify).toHaveBeenCalledTimes(1);
});
