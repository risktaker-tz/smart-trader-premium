import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import GuidesPage from '../guides-page';

jest.mock('@/utils/supabase/adminGuides', () => ({
    fetchAdminGuides: () => Promise.resolve([{ id: 1, title: 'Latest admin guide', content: 'Published guidance.' }]),
    getPublishedGuides: (posts: unknown[]) => posts,
}));

it('shows admin guides and takes Home back to the Premium root', async () => {
    render(<MemoryRouter basename='/premium' initialEntries={['/premium/guides']}><GuidesPage /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Latest admin guide' })).toBeInTheDocument();
    expect(screen.getByText('Published guidance.')).toBeInTheDocument();
    expect(screen.queryByText(/extra bots|free bots/i)).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '/premium');
});
