import { render, screen, within } from '@testing-library/react';
import MarketingServices from '../MarketingServices';

jest.mock('../MarketingLayout', () => ({ RiskNotice: () => <p>Trading involves risk.</p> }));

test('public services describe member benefits without exposing signals, resources, or gated links', () => {
    const { container } = render(<MarketingServices />);
    const benefits = screen.getByRole('region', { name: 'Included with Premium membership' });
    expect(within(benefits).getAllByRole('article')).toHaveLength(2);
    expect(within(benefits).getByRole('heading', { name: 'Daily trading signals' })).toBeVisible();
    expect(within(benefits).getByRole('heading', { name: 'Trading materials on demand' })).toBeVisible();
    expect(within(benefits).getByText(/available anytime in the member area/)).toBeVisible();
    expect(within(benefits).queryByRole('link')).not.toBeInTheDocument();
    expect(benefits.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(2);
    expect(container.querySelector('iframe, [download]')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Approved Trading Lab tools' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Apply for Access' })).toHaveAttribute('href', '/premium/apply');
    expect(screen.getByText('Trading involves risk.')).toBeVisible();
});
