import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockOverview = jest.fn();
const mockStatus = jest.fn();
const mockRegister = jest.fn();
jest.mock('@/services/copy-trading-service', () => ({
    getCopyTradingOverview: () => mockOverview(),
    getTraderExecutionStatus: () => mockStatus(),
    registerTraderExecutionToken: (token: string) => mockRegister(token),
}));
jest.mock('../copy-trading-journal', () => () => null);
jest.mock('@/components/shared_ui/button', () => ({
    __esModule: true,
    default: ({ text, onClick, is_disabled }: { text: string; onClick?: () => void; is_disabled?: boolean }) => (
        <button onClick={onClick} disabled={is_disabled}>
            {text}
        </button>
    ),
}));
jest.mock('@/components/shared_ui/input/input', () => ({
    __esModule: true,
    default: ({
        label,
        value,
        onChange,
        type,
    }: {
        label: string;
        value: string;
        onChange: React.ChangeEventHandler<HTMLInputElement>;
        type: string;
    }) => (
        <label>
            {label}
            <input type={type} value={value} onChange={onChange} />
        </label>
    ),
}));
jest.mock('@/components/shared_ui/text', () => ({
    __esModule: true,
    default: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
jest.mock('@deriv/quill-icons/LabelPaired', () => ({ LabelPairedCopySmRegularIcon: () => null }));

import TraderTab from '../trader-tab';

describe('secure shared execution setup', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockOverview.mockResolvedValue({
            profile: { id: 'profile', is_enabled: true, public_code: 'PUBLIC123' },
            copier_credentials: [],
            followers: [],
            copying: [],
        });
        mockStatus.mockResolvedValue({ sharing_enabled: true, execution_token_registered: false });
        mockRegister.mockResolvedValue({ registered: true });
    });
    it('uses a password field and clears the PAT after successful registration', async () => {
        render(<TraderTab />);
        const input = await screen.findByLabelText('Your trader trade-enabled PAT');
        expect(input).toHaveAttribute('type', 'password');
        fireEvent.change(input, { target: { value: 'synthetic-private-pat' } });
        await waitFor(() => expect(screen.getByText('Register trader PAT')).not.toBeDisabled());
        mockStatus.mockResolvedValue({ sharing_enabled: true, execution_token_registered: true });
        fireEvent.click(screen.getByText('Register trader PAT'));
        await waitFor(() => expect(mockRegister).toHaveBeenCalledWith('synthetic-private-pat'));
        await waitFor(() => expect(input).toHaveValue(''));
        expect(screen.queryByText('synthetic-private-pat')).toBeNull();
        expect(await screen.findByText('Trader PAT registered securely.')).toBeInTheDocument();
    });
    it('clears the PAT even when registration fails', async () => {
        mockRegister.mockRejectedValue(new Error('PAT permission could not be verified.'));
        render(<TraderTab />);
        const input = await screen.findByLabelText('Your trader trade-enabled PAT');
        fireEvent.change(input, { target: { value: 'synthetic-private-pat' } });
        await waitFor(() => expect(screen.getByText('Register trader PAT')).not.toBeDisabled());
        fireEvent.click(screen.getByText('Register trader PAT'));
        expect(await screen.findByText('PAT permission could not be verified.')).toBeInTheDocument();
        await waitFor(() => expect(input).toHaveValue(''));
    });
    it('does not claim readiness when the status service fails', async () => {
        mockStatus.mockRejectedValue(new Error('Status unavailable.'));
        render(<TraderTab />);
        expect(await screen.findByText('Status unavailable.')).toBeInTheDocument();
        expect(screen.queryByText('Trader PAT registered securely.')).toBeNull();
    });
});
