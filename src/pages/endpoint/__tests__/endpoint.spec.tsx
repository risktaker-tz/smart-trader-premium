import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Endpoint from '..';

const mockReload = jest.fn();
Object.defineProperty(window, 'location', {
    value: { reload: mockReload },
    writable: true,
});

// The suite shares one jsdom window, and the submit test persists endpoint
// overrides into localStorage. Clear the two keys this page owns so the reset
// test asserts the pure defaults rather than values leaked by an earlier test.
beforeEach(() => {
    localStorage.removeItem(premiumDerivKey('config.server_url'));
    localStorage.removeItem(premiumDerivKey('config.app_id'));
});

describe('<Endpoint />', () => {
    it('should render the endpoint component', () => {
        render(<Endpoint />);

        expect(screen.getByText('Change API endpoint')).toBeInTheDocument();
        expect(screen.getByText('Server')).toBeInTheDocument();
        expect(screen.getByText('OAuth App ID')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reset to original settings' })).toBeInTheDocument();
    });

    it('should handle form submission', async () => {
        render(<Endpoint />);

        const serverUrlInput = screen.getByTestId('dt_endpoint_server_url_input');
        const appIdInput = screen.getByTestId('dt_endpoint_app_id_input');
        const submitButton = screen.getByRole('button', { name: 'Submit' });

        await userEvent.clear(serverUrlInput);
        await userEvent.type(serverUrlInput, 'qa10.deriv.dev');
        await userEvent.clear(appIdInput);
        await userEvent.type(appIdInput, '123');
        await userEvent.click(submitButton);

        expect(localStorage.getItem(premiumDerivKey('config.server_url')) ?? '').toBe('qa10.deriv.dev');
        expect(localStorage.getItem(premiumDerivKey('config.app_id')) ?? '').toBe('123');
    });

    it('should call getServerInfo and reset the inputs when user clicks on the reset button', async () => {
        render(<Endpoint />);

        const serverUrlInput = screen.getByTestId('dt_endpoint_server_url_input');
        const appIdInput = screen.getByTestId('dt_endpoint_app_id_input');
        const resetButton = screen.getByRole('button', { name: 'Reset to original settings' });

        await userEvent.type(serverUrlInput, 'qa10.deriv.dev');
        await userEvent.type(appIdInput, '123');
        await userEvent.click(resetButton);

        // Config defaults were intentionally changed from the upstream legacy values
        // (demov2.derivws.com / 65555) to ws.derivws.com / 33Iv4avyjrjcCHpv0zWZi —
        // see getDefaultServerURL and getAppId in src/components/shared/utils/config/config.ts.
        expect(localStorage.getItem(premiumDerivKey('config.server_url')) ?? '').toBe('ws.derivws.com');
        expect(localStorage.getItem(premiumDerivKey('config.app_id')) ?? '').toBe('33Iv4avyjrjcCHpv0zWZi');
    });
});
