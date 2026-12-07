import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import MemberHomeLayout from '../member-home-layout';

const mockInitialize = jest.fn();
const mockWorkspaceVisibility = jest.fn();

jest.mock('../app-root', () => {
    const React = require('react');
    const { Link } = require('react-router-dom');
    function AppRoot({ active }: { active: boolean }) {
        React.useEffect(() => { mockInitialize(); }, []);
        React.useEffect(() => { mockWorkspaceVisibility(active); }, [active]);
        return active ? <><h1>Member Home</h1><Link to='/guides'>Guides</Link><Link to='/materials'>Materials</Link></> : null;
    }
    return { __esModule: true, default: AppRoot };
});

const fixture = (initial: string) => render(
    <MemoryRouter basename='/premium' initialEntries={[`/premium/${initial}`]}>
        <Routes>
            <Route element={<MemberHomeLayout />}>
                <Route path='home' element={null} />
                <Route path='guides' element={<Link to='/home#home'>Back from Guides</Link>} />
                <Route path='materials' element={<Link to='/home#home'>Back from Materials</Link>} />
            </Route>
        </Routes>
    </MemoryRouter>
);

beforeEach(() => jest.clearAllMocks());

it('retains one initialization when leaving and returning from Guides and Materials', async () => {
    fixture('home#home');
    expect(await screen.findByRole('heading', { name: 'Member Home' })).toBeInTheDocument();
    for (const route of ['Guides', 'Materials']) {
        fireEvent.click(screen.getByRole('link', { name: route }));
        expect(screen.queryByRole('heading', { name: 'Member Home' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('link', { name: `Back from ${route}` }));
        expect(screen.getByRole('heading', { name: 'Member Home' })).toBeInTheDocument();
    }
    expect(mockInitialize).toHaveBeenCalledTimes(1);
    expect(mockWorkspaceVisibility.mock.calls.flat()).toEqual([true, false, true, false, true]);
});

it('does not initialize on a direct Guides load before visiting Home', async () => {
    fixture('guides');
    expect(screen.getByRole('link', { name: 'Back from Guides' })).toBeInTheDocument();
    expect(mockInitialize).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { name: 'Back from Guides' }));
    await waitFor(() => expect(mockInitialize).toHaveBeenCalledTimes(1));
});
