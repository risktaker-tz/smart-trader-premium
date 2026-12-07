import { localize } from '@deriv-com/translations';
import type { TPremiumMe } from '@/utils/premium/api';
import './premium-home-status.scss';

type StatusSnapshot = Pick<TPremiumMe, 'access' | 'trading' | 'subscription' | 'server_time'>;

const expiryFormatter = new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
});

const currentExpiry = (me: StatusSnapshot | null): Date | null => {
    if (me?.access !== 'granted' || me.subscription?.status !== 'active') return null;

    const at = Date.parse(me.subscription.expires_at);
    const checkedAt = Date.parse(me.server_time);
    if (!Number.isFinite(at) || (Number.isFinite(checkedAt) && at <= checkedAt)) return null;

    return new Date(at);
};

export default function PremiumHomeStatus({ me }: { me: StatusSnapshot | null }) {
    const access = me?.access;
    const trading = me?.trading;
    const expiry = currentExpiry(me);
    const planName = expiry ? me?.subscription?.plan_name?.trim() : undefined;

    return (
        <section className='smart-home__status' aria-label={localize('Premium status')}>
            <div className='smart-home__status-indicators'>
                <span className='smart-home__status-chip' data-state={access === 'granted' ? 'positive' : access === 'restricted' ? 'restricted' : 'neutral'}>
                    {access === 'granted' ? localize('Premium access active')
                        : access === 'restricted' ? localize('Premium access restricted') : localize('Checking Premium access')}
                </span>
                <span className='smart-home__status-chip' data-state={trading?.enabled ? 'positive' : trading ? 'warning' : 'neutral'}>
                    {trading?.enabled ? localize('Trading Lab enabled')
                        : trading ? localize('Trading Lab disabled') : localize('Checking Trading Lab')}
                </span>
            </div>
            {access === 'granted' && (
                <p className='smart-home__status-expiry'>
                    {expiry ? (
                        <>
                            {planName && <>{planName}{' · '}</>}
                            {localize('Expires')}{' '}
                            <time dateTime={expiry.toISOString()}>{expiryFormatter.format(expiry)}</time>
                        </>
                    ) : localize('Expiry date unavailable')}
                </p>
            )}
        </section>
    );
}
