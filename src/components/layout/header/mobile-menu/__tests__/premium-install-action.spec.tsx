import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PremiumInstallAction from '../premium-install-action';

const originalMatchMedia = window.matchMedia;

const nativePrompt = (outcome: 'accepted' | 'dismissed' = 'accepted') => ({
    prompt: jest.fn().mockResolvedValue(undefined),
    userChoice: Promise.resolve({ outcome }),
});

beforeEach(() => {
    window.deferredPrompt = null;
    sessionStorage.clear();
    window.history.replaceState({}, '', '/premium/');
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
});

afterEach(() => {
    window.deferredPrompt = null;
    window.matchMedia = originalMatchMedia;
});

it('calls the browser-native prompt directly on the click and consumes it once', async () => {
    const native = nativePrompt();
    window.deferredPrompt = native;
    render(<PremiumInstallAction />);
    expect(native.prompt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Install App' }));
    expect(native.prompt).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('button')).not.toBeInTheDocument());
    expect(window.deferredPrompt).toBeNull();
});

it('matches the main menu when the browser offers no native prompt', () => {
    render(<PremiumInstallAction />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
});

it('enables the install button when the browser offers a prompt after the menu opens', () => {
    render(<PremiumInstallAction />);
    act(() => {
        window.deferredPrompt = nativePrompt();
        window.dispatchEvent(new Event('premium:install-change'));
    });
    expect(screen.getByRole('button', { name: 'Install App' })).toBeInTheDocument();
});

it('lets a new native prompt appear after a dismissal without opening any help screen', async () => {
    const first = nativePrompt('dismissed');
    window.deferredPrompt = first;
    render(<PremiumInstallAction />);
    await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Install App' }));
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    act(() => {
        window.deferredPrompt = nativePrompt();
        window.dispatchEvent(new Event('premium:install-change'));
    });
    expect(screen.getByRole('button', { name: 'Install App' })).toBeInTheDocument();
});

it('does not offer the prompt inside the installed Premium app', () => {
    window.history.replaceState({}, '', '/premium/?source=premium-launcher');
    window.matchMedia = jest.fn().mockReturnValue({ matches: true });
    window.deferredPrompt = nativePrompt();
    render(<PremiumInstallAction />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('does not mistake the installed main app for the installed Premium app if a native prompt is present', () => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: true });
    window.deferredPrompt = nativePrompt();
    render(<PremiumInstallAction />);
    expect(screen.getByRole('button', { name: 'Install App' })).toBeInTheDocument();
});

describe('public Premium install', () => {
    const setAPI = (name: string, fn: unknown) => {
        Object.defineProperty(window.navigator, name, { configurable: true, value: fn });
    };

    afterEach(() => {
        Reflect.deleteProperty(window.navigator, 'install');
        Reflect.deleteProperty(window.navigator, 'getInstalledRelatedApps');
    });

    it('offers install when only the main app is installed and opens the Premium native prompt', async () => {
        setAPI('getInstalledRelatedApps', jest.fn().mockResolvedValue([{ platform: 'webapp', id: '/' }]));
        const native = nativePrompt();
        window.deferredPrompt = native;
        render(<PremiumInstallAction marketing />);
        fireEvent.click(await screen.findByRole('button', { name: 'Install App' }));
        expect(native.prompt).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByText('Install help')).not.toBeInTheDocument());
    });

    it('hides both the button and help when the browser confirms Premium is installed', async () => {
        const detectInstalled = jest.fn().mockResolvedValue([{ platform: 'webapp', id: '/premium/' }]);
        setAPI('getInstalledRelatedApps', detectInstalled);
        setAPI('install', jest.fn());
        await act(async () => { render(<PremiumInstallAction marketing />); });
        expect(detectInstalled).toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: 'Install App' })).not.toBeInTheDocument();
        expect(screen.queryByText('Install help')).not.toBeInTheDocument();
    });

    it('uses direct install when the browser suppresses the usual prompt', async () => {
        const direct = jest.fn().mockResolvedValue({ manifestId: '/premium/' });
        setAPI('install', direct);
        render(<PremiumInstallAction marketing />);
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Install App' })); });
        expect(direct).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('button', { name: 'Install App' })).not.toBeInTheDocument();
    });

    it('provides browser-menu steps instead of a fake button when neither prompt is available', () => {
        render(<PremiumInstallAction marketing />);
        expect(screen.queryByRole('button', { name: 'Install App' })).not.toBeInTheDocument();
        expect(screen.getByText('Install help')).toBeInTheDocument();
    });
});
