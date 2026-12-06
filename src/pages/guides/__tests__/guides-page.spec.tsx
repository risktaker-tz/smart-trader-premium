import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import GuidesPage from '../guides-page';

jest.mock('@deriv-com/translations', () => ({
    localize: (message: string, params?: { id: number }) =>
        params ? message.replace('{{ id }}', String(params.id)) : message,
}));

jest.mock('@/utils/premium/posts', () => ({
    fetchPremiumPosts: () => Promise.resolve({
        ok: true,
        data: { posts: [{ id: 'guide-1', title: 'Latest admin guide', content: 'Published guidance.' }], has_more: false },
    }),
}));

it('shows admin guides and takes Home back to the Premium root', async () => {
    render(<MemoryRouter basename='/premium' initialEntries={['/premium/guides']}><GuidesPage /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Latest admin guide' })).toBeInTheDocument();
    expect(screen.getByText('Published guidance.')).toBeInTheDocument();
    expect(screen.getByText('Guide No. 1')).toBeInTheDocument();
    expect(screen.queryByText(/extra bots|free bots/i)).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '/premium');
});
