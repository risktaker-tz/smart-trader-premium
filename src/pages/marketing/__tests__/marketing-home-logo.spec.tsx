import { render, screen } from '@testing-library/react';
import MarketingLayout from '../MarketingLayout';

jest.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: '/premium/services' }), Outlet: () => null }), { virtual: true });
jest.mock('lucide-react', () => ({ Menu: () => null, X: () => null }), { virtual: true });
jest.mock('../marketing.scss', () => ({}), { virtual: true });

test('the public logo opens the main Smart Traders app, not Premium marketing or member Home', () => {
    render(<MarketingLayout />);
    expect(screen.getByRole('link', { name: 'Smart Traders app home' }).getAttribute('href')).toBe('/home');
    expect(screen.getByRole('link', { name: 'Home', exact: true }).getAttribute('href')).toBe('/premium');
});
