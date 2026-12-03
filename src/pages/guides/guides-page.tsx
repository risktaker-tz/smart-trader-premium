import { Link, useSearchParams } from 'react-router-dom';
import { localize } from '@deriv-com/translations';
import PremiumPostsFeed from '@/components/premium/PremiumPostsFeed';

const GuidesPage = () => {
    const [params] = useSearchParams();
    const type = params.get('type') === 'notification' ? 'notification' : 'guide';

    return (
        <div>
            <nav className='premium-posts premium-posts__actions' aria-label={localize('Premium posts')}>
                <Link to='/'>{localize('Back to Home')}</Link>
                <Link to='/guides' aria-current={type === 'guide' ? 'page' : undefined}>{localize('Guides')}</Link>
                <Link to='/guides?type=notification' aria-current={type === 'notification' ? 'page' : undefined}>{localize('Notifications')}</Link>
                <Link to='/tutorials'>{localize('Trading tutorials')}</Link>
            </nav>
            <PremiumPostsFeed key={type} type={type} />
        </div>
    );
};

export default GuidesPage;
