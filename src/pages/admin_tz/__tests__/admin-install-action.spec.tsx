import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AdminInstallAction from '../AdminInstallAction';

jest.mock('@deriv-com/translations', () => ({ useTranslations: () => ({ localize: (s: string) => s }) }));

const label = 'Install Admin App';
const newId = '/premium/adminTZ/pwa-v2';
const getButton = () => screen.getByRole('button', { name: label });
const setRelated = (apps: Array<{ platform: string; id?: string; url?: string }>) =>
    Object.defineProperty(window.navigator, 'getInstalledRelatedApps', {
        configurable: true, value: jest.fn().mockResolvedValue(apps),
    });
let manifest: HTMLLinkElement;
beforeEach(() => {
    manifest = document.createElement('link');
    manifest.rel = 'manifest';
    manifest.href = '/premium/admin-app-manifest.json';
    document.head.append(manifest);
});
afterEach(() => {
    manifest.remove();
    window.deferredPrompt = null;
    Reflect.deleteProperty(window.navigator, 'getInstalledRelatedApps');
    Reflect.deleteProperty(window.navigator, 'install');
    jest.restoreAllMocks();
});

it('opens the native prompt directly and hides on acceptance, with no navigation', async () => {
    const open = jest.spyOn(window, 'open');
    const prompt = jest.fn().mockResolvedValue(undefined);
    window.deferredPrompt = { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) };
    render(<AdminInstallAction />);
    fireEvent.click(getButton());
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument());
});

it('does not hide because main, member, or the legacy Admin is installed', async () => {
    setRelated([
        { platform: 'webapp', id: '/' },
        { platform: 'webapp', id: '/premium/' },
        { platform: 'webapp', id: '/premium/adminTZ' },
        { platform: 'webapp', url: '/premium/admin-manifest.json' },
        { platform: 'webapp', id: '/wrong', url: '/premium/admin-app-manifest.json' },
    ]);
    await act(async () => { render(<AdminInstallAction />); });
    expect(getButton()).toBeInTheDocument();
});

it.each([{ platform: 'webapp', id: newId }, { platform: 'webapp', url: '/premium/admin-app-manifest.json' }])(
    'hides when the browser identifies the new Admin install: %o',
    async app => {
        setRelated([app]);
        render(<AdminInstallAction />);
        await waitFor(() => expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument());
    },
);

it('keeps the button after a cancelled prompt and does not show it on the wrong manifest', async () => {
    window.deferredPrompt = { prompt: jest.fn().mockResolvedValue(undefined), userChoice: Promise.resolve({ outcome: 'dismissed' }) };
    const { rerender } = render(<AdminInstallAction />);
    fireEvent.click(getButton());
    await waitFor(() => expect(getButton()).toBeEnabled());
    manifest.href = '/premium/manifest.json';
    rerender(<AdminInstallAction />);
    expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
});
