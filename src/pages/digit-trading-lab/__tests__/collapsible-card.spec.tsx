import { fireEvent, render, screen } from '@testing-library/react';
import CollapsibleCard from '../collapsible-card';

jest.mock('@/components/shared_ui/icon/icon', () => ({
    __esModule: true,
    default: ({ className }: { className?: string }) => <span data-testid='collapse-chevron' className={className} />,
}));

describe('Trading Lab collapsible card', () => {
    it('starts open and lets the user collapse and reopen the card', () => {
        render(
            <CollapsibleCard title='Even/Odd Analysis'>
                <div>Analysis content</div>
            </CollapsibleCard>
        );

        const toggle = screen.getByRole('button', { name: 'Collapse Even/Odd Analysis' });
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByText('Analysis content')).toBeInTheDocument();

        fireEvent.click(toggle);
        expect(screen.queryByText('Analysis content')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Expand Even/Odd Analysis' })).toHaveAttribute(
            'aria-expanded',
            'false'
        );

        fireEvent.click(screen.getByRole('button', { name: 'Expand Even/Odd Analysis' }));
        expect(screen.getByText('Analysis content')).toBeInTheDocument();
    });

    it('preserves an existing collapsed default when requested', () => {
        render(
            <CollapsibleCard title='Markets to Monitor' defaultOpen={false}>
                <div>Market choices</div>
            </CollapsibleCard>
        );

        expect(screen.getByRole('button', { name: 'Expand Markets to Monitor' })).toHaveAttribute(
            'aria-expanded',
            'false'
        );
        expect(screen.queryByText('Market choices')).not.toBeInTheDocument();
    });

    it('keeps separate header actions independent from the card toggle', () => {
        const onReset = jest.fn();

        render(
            <CollapsibleCard
                title={<span>Strategy Builder</span>}
                ariaLabel='Strategy Builder'
                headerActions={
                    <button type='button' onClick={onReset}>
                        Reset Builder
                    </button>
                }
            >
                <div>Builder content</div>
            </CollapsibleCard>
        );

        fireEvent.click(screen.getByRole('button', { name: 'Reset Builder' }));

        expect(onReset).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button', { name: 'Collapse Strategy Builder' })).toHaveAttribute(
            'aria-expanded',
            'true'
        );

        fireEvent.click(screen.getByRole('button', { name: 'Collapse Strategy Builder' }));

        expect(screen.getByRole('button', { name: 'Reset Builder' })).toBeInTheDocument();
        expect(screen.queryByText('Builder content')).not.toBeInTheDocument();
    });
});
