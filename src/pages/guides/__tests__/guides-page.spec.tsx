import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import GuidesPage from '../guides-page';

jest.mock('@deriv-com/translations', () => ({
    localize: (message: string, params?: { id: number }) =>
        params ? message.replace('{{ id }}', String(params.id)) : message,
}));

jest.mock('@/utils/supabase/adminGuides', () => ({
    fetchAdminGuides: () => Promise.resolve([
        { id: 4, title: 'Latest admin guide', content: 'Published guidance.' },
        { id: 7, title: 'Following guide', content: 'More guidance.' },
    ]),
    getPublishedGuides: (posts: unknown[]) => posts,
}));

it('shows admin guides and takes Home back to the Premium root', async () => {
    render(<MemoryRouter basename='/premium' initialEntries={['/premium/guides']}><GuidesPage /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Latest admin guide' })).toBeInTheDocument();
    expect(screen.getByText('Published guidance.')).toBeInTheDocument();
    expect(screen.getAllByRole('article').map(article => article.querySelector('p')?.textContent)).toEqual([
        'Guide No. 1',
        'Guide No. 2',
    ]);
    expect(screen.queryByText(/extra bots|free bots/i)).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '/premium');
});
