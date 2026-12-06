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
    fireEvent.click(screen.getByRole('button', { name: 'How to install Premium' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'How to install Premium' }));
    expect(screen.getByRole('link', { name: 'Open Premium in Chrome' })).toHaveAttribute(
        'href', expect.stringContaining('package=com.android.chrome')
    );
});
