import { act, renderHook } from '@testing-library/react';
import { useDerivSignup } from '../useDerivSignup';
import { getAffiliateLinkFromDatabase, getAppSetting } from '@/utils/supabase/appSettings';

jest.mock('@/utils/supabase/appSettings', () => ({
    APP_SETTINGS_CHANGED_EVENT: 'smartTradersAppSettingsChanged',
    getAffiliateLinkFromDatabase: jest.fn(),
    getAppSetting: jest.fn(),
}));

const resolve = getAffiliateLinkFromDatabase as jest.Mock;
const tabPreference = getAppSetting as jest.Mock;
const fakePopup = () => ({ close: jest.fn(), opener: {}, closed: false, location: { href: 'about:blank' } });

beforeEach(() => {
    jest.resetAllMocks();
    tabPreference.mockResolvedValue(null);
});
afterEach(() => jest.restoreAllMocks());

test('each signup navigates only to the latest saved link without using a previous link', async () => {
    const first = fakePopup();
    const next = fakePopup();
    const reserve = jest.spyOn(window, 'open').mockImplementationOnce(() => first as unknown as Window)
        .mockImplementationOnce(() => next as unknown as Window);
    resolve.mockResolvedValueOnce('https://track.deriv.com/_First/1/')
        .mockResolvedValueOnce('https://track.deriv.com/_Latest/1/');
    const { result } = renderHook(() => useDerivSignup());
    await act(async () => { await result.current.handleSignUp(); });
    await act(async () => { await result.current.handleSignUp(); });
    expect(reserve).toHaveBeenCalledTimes(2);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(first.location.href).toBe('https://track.deriv.com/_First/1/');
    expect(next.location.href).toBe('https://track.deriv.com/_Latest/1/');
    expect(next.opener).toBeNull();
    expect(result.current.signupUnavailable).toBe(false);
});

test('unavailable lookup closes the reserved popup, leaves the current page in place, and can retry', async () => {
    const reserved = fakePopup();
    const retry = fakePopup();
    jest.spyOn(window, 'open').mockImplementationOnce(() => reserved as unknown as Window)
        .mockImplementationOnce(() => retry as unknown as Window);
    resolve.mockResolvedValueOnce(null).mockResolvedValueOnce('https://track.deriv.com/_Latest/1/');
    const original = window.location.href;
    const { result } = renderHook(() => useDerivSignup());
    await act(async () => { await result.current.handleSignUp(); });
    expect(reserved.close).toHaveBeenCalledTimes(1);
    expect(reserved.location.href).toBe('about:blank');
    expect(window.location.href).toBe(original);
    expect(result.current.signupUnavailable).toBe(true);
    await act(async () => { await result.current.handleSignUp(); });
    expect(retry.location.href).toBe('https://track.deriv.com/_Latest/1/');
    expect(result.current.signupUnavailable).toBe(false);
});

test('a stalled optional tab preference cannot prevent a verified destination from opening', async () => {
    jest.useFakeTimers();
    try {
        const reserved = fakePopup();
        jest.spyOn(window, 'open').mockReturnValue(reserved as unknown as Window);
        tabPreference.mockReturnValue(new Promise(() => undefined));
        resolve.mockResolvedValue('https://track.deriv.com/_Latest/1/');
        const { result } = renderHook(() => useDerivSignup());
        await act(async () => {
            const opened = result.current.handleSignUp();
            jest.advanceTimersByTime(750);
            await opened;
        });
        expect(reserved.location.href).toBe('https://track.deriv.com/_Latest/1/');
        expect(result.current.signupPending).toBe(false);
    } finally {
        jest.useRealTimers();
    }
});
