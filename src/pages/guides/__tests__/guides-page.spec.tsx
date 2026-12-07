import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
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

it('shows admin guides and takes Home directly into the member workspace', async () => {
    render(<MemoryRouter basename='/premium' initialEntries={['/premium/guides']}><Routes>
        <Route path='/guides' element={<GuidesPage />} />
        <Route path='/home' element={<h1>Member Home</h1>} />
    </Routes></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Latest admin guide' })).toBeInTheDocument();
    expect(screen.getByText('Published guidance.')).toBeInTheDocument();
    expect(screen.getByText('Guide No. 1')).toBeInTheDocument();
    expect(screen.queryByText(/extra bots|free bots/i)).toBeNull();
    const home = screen.getByRole('link', { name: 'Back to Home' });
    expect(home).toHaveAttribute('href', '/premium/home#home');
    fireEvent.click(home);
    expect(await screen.findByRole('heading', { name: 'Member Home' })).toBeInTheDocument();
});
