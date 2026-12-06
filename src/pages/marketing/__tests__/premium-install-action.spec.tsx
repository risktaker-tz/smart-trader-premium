import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PremiumInstallAction from '../PremiumInstallAction';

const originalMatchMedia = window.matchMedia;
const originalAgent = navigator.userAgent;

beforeEach(() => {
    window.deferredPrompt = null;
    sessionStorage.clear();
    window.history.replaceState({}, '', '/premium/');
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Chrome on Android' });
});

afterEach(() => {
    window.deferredPrompt = null;
    window.matchMedia = originalMatchMedia;
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: originalAgent });
});

it('invokes Chrome’s native install only after the user clicks', async () => {
    const prompt = jest.fn().mockResolvedValue(undefined);
    window.deferredPrompt = { prompt };
    render(<PremiumInstallAction />);
    expect(prompt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Install Smart Traders Premium' }));
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    expect(window.deferredPrompt).toBeNull();
});

it('offers the Android Chrome menu fallback when no prompt was issued', () => {
    render(<PremiumInstallAction />);
    fireEvent.click(screen.getByRole('button', { name: 'Install Smart Traders Premium' }));
    expect(screen.getByRole('status')).toHaveTextContent('Add to Home screen');
});

it('does not offer installation inside the installed Premium app', () => {
    window.history.replaceState({}, '', '/premium/?source=premium-launcher');
    window.matchMedia = jest.fn().mockReturnValue({ matches: true });
    render(<PremiumInstallAction />);
    expect(screen.queryByRole('button')).toBeNull();
});

it('still offers Premium installation from the installed main app window', () => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: true });
    render(<PremiumInstallAction />);
    fireEvent.click(screen.getByRole('button', { name: 'Install Smart Traders Premium' }));
    expect(screen.getByRole('link', { name: 'Open Premium in Chrome' })).toHaveAttribute(
        'href', expect.stringContaining('package=com.android.chrome')
    );
});

it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Version/26.0 Mobile Safari', 'Add to Home Screen'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.0 Safari/605.1.15', 'Add to Dock'],
    ['Mozilla/5.0 (Windows NT 10.0) Chrome/145.0 Edg/145.0', 'Install this site as an app'],
    ['Mozilla/5.0 (Windows NT 10.0) Chrome/145.0 Safari/537.36', 'Install page as app'],
])('offers the platform-specific fallback for %s', (ua, instruction) => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: ua });
    render(<PremiumInstallAction />);
    fireEvent.click(screen.getByRole('button', { name: 'Install Smart Traders Premium' }));
    expect(screen.getByRole('status')).toHaveTextContent(instruction);
});
