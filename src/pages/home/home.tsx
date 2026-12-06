import { useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { Link, useNavigate } from 'react-router-dom';
import { DBOT_TABS } from '@/constants/bot-contents';
import { useMaterialsVisibility } from '@/components/premium/materials/useMaterialsVisibility';
import { usePremiumAccess } from '@/components/premium/premium-context';
import { useStore } from '@/hooks/useStore';
import { fetchPremiumPosts, TPremiumPost } from '@/utils/premium/posts';
import { applyScopedThemePreset } from '@/utils/theme-presets';
import { localize } from '@deriv-com/translations';
import { fetchPublishedStrategies, TPublishedStrategy } from '@/utils/premium/api';
import { SMART_TRADERS_DARK_MARK_SRC, SMART_TRADERS_MARK_SRC } from '@/utils/premium/brand';

type THomeProps = {
    handleTabChange: (active_number: number) => void;
    handleMoreTabClick?: (active_number: number) => void;
};

type THomeNotification = Pick<TPremiumPost, 'title' | 'content' | 'priority'> & {
    notification_id: string;
};

const getReadNotificationKey = (profileId: string) => `smart_traders_premium_read_notifications_${profileId}`;

const readNotificationIds = (profileId: string): string[] => {
    try {
        const ids = JSON.parse(localStorage.getItem(getReadNotificationKey(profileId)) || '[]');
        return Array.isArray(ids) ? ids : [];
    } catch {
        return [];
    }
};

const Home = observer(({ handleTabChange, handleMoreTabClick }: THomeProps) => {
    const { client } = useStore();
    const { me: premiumMe } = usePremiumAccess();
    const navigate = useNavigate();
    const profileId = premiumMe?.profile.id || 'guest';
    const showLearningMaterials = useMaterialsVisibility(premiumMe?.profile.id || '');
    const balance = Number((client as { balance?: number | string }).balance || 0).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    const currency = client.getCurrency?.() || '';
    const [strategies, setStrategies] = useState<TPublishedStrategy[]>([]);
    const [adminPosts, setAdminPosts] = useState<TPremiumPost[]>([]);
    const [isBellOpen, setIsBellOpen] = useState(false);
    const [readIds, setReadIds] = useState(() => readNotificationIds(profileId));
    const [notificationError, setNotificationError] = useState('');

    useEffect(() => {
        let isMounted = true;
        fetchPublishedStrategies()
            .then(posts => { if (isMounted) setStrategies(posts); })
            .catch(() => {});

        return () => {
            isMounted = false;
        };
    }, []);

    useEffect(() => {
        let active = true;
        void fetchPremiumPosts('notification').then(result => {
            if (!active) return;
            setAdminPosts(result.data?.posts || []);
            setNotificationError(result.ok ? '' : localize('Could not load Premium notifications.'));
        });
        return () => { active = false; };
    }, [isBellOpen, profileId]);

    // A dedicated Home-tab theme (chosen in Color Modes & Themes → Home Tab)
    // is applied inline on this section, so it must be re-applied every time
    // the Home tab mounts. Without a stored Home theme this is a no-op and the
    // section keeps inheriting the app-wide theme.
    useEffect(() => {
        applyScopedThemePreset('home');
    }, []);

    useEffect(() => {
        setReadIds(readNotificationIds(profileId));
    }, [profileId]);

    const notifications = useMemo<THomeNotification[]>(() =>
        adminPosts
            .filter(post => !post.expires_at || Date.parse(post.expires_at) > Date.now())
            .map(post => ({ ...post, notification_id: `admin-${post.id}` })),
    [adminPosts]);

    const unreadNotifications = notifications.filter(notification => !readIds.includes(notification.notification_id));

    const persistReadIds = (nextReadIds: string[]) => {
        setReadIds(nextReadIds);
        try {
            localStorage.setItem(getReadNotificationKey(profileId), JSON.stringify(nextReadIds));
        } catch {
            // Notifications still work if storage is unavailable.
        }
    };

    const markNotificationRead = (notificationId: string) => {
        if (readIds.includes(notificationId)) return;
        persistReadIds([...readIds, notificationId]);
    };

    const markAllRead = () => {
        persistReadIds(
            Array.from(new Set([...readIds, ...notifications.map(notification => notification.notification_id)]))
        );
    };

    const openMoreTab = (tabIndex: number, targetFreeBotsTab?: string) => {
        if (targetFreeBotsTab) sessionStorage.setItem('smart-traders-free-bots-tab', targetFreeBotsTab);
        if (handleMoreTabClick) {
            handleMoreTabClick(tabIndex);
            return;
        }
        handleTabChange(tabIndex);
    };

    // Premium status snapshot (source of truth is the server entitlement; this
    // mirrors /api/premium/me and refreshes on each Home mount via the gate).
    const subscription = premiumMe?.subscription;
    const subscriptionActive =
        subscription?.status === 'active' && new Date(subscription.expires_at).getTime() > Date.now();

    const cards = [
        {
            title: localize('Dashboard'),
            caption: localize('Manage bots'),
            action: () => handleTabChange(DBOT_TABS.DASHBOARD),
        },
        {
            title: localize('Bot Builder'),
            caption: localize('Open workspace'),
            action: () => handleTabChange(DBOT_TABS.BOT_BUILDER),
        },
        {
            title: localize('Trading Lab'),
            caption: localize('Build strategies'),
            action: () => openMoreTab(DBOT_TABS.DIGIT_TRADING_LAB),
        },
        {
            title: localize('Signal Lab'),
            caption: localize('Explore Premium signals'),
            action: () => openMoreTab(DBOT_TABS.SIGNAL_LAB),
        },
        {
            title: localize('Guides'),
            caption: localize('Read updates'),
            action: () => navigate('/guides'),
        },
        ...(showLearningMaterials ? [{
            title: localize('Extra Learning Materials'),
            caption: localize('Explore illustrated lessons'),
            action: () => navigate('/materials'),
        }] : []),
    ];

    return (
        <section className='smart-home' aria-label={localize('Smart Traders Premium home')}>
            <div className='smart-home__topbar'>
                <div className='smart-home__brand-line'>
                    <img
                        className='smart-home__brand-mark premium-in-app-brand premium-in-app-brand--light'
                        src={SMART_TRADERS_MARK_SRC}
                        alt=''
                    />
                    <img
                        className='smart-home__brand-mark premium-in-app-brand premium-in-app-brand--dark'
                        src={SMART_TRADERS_DARK_MARK_SRC}
                        alt=''
                    />
                    <span className='smart-home__brand-name'>SMART TRADERS PREMIUM</span>
                </div>
                <div className='smart-home__account-line'>
                    <button
                        className='smart-home__bell'
                        type='button'
                        aria-label={localize('Open notifications')}
                        onClick={() => setIsBellOpen(previousState => !previousState)}
                    >
                        <span aria-hidden='true'>🔔</span>
                        {unreadNotifications.length > 0 && (
                            <span className='smart-home__bell-count'>{unreadNotifications.length}</span>
                        )}
                    </button>
                    <span className='smart-home__balance'>{`${balance} ${currency}`.trim()}</span>
                </div>
                {isBellOpen && (
                    <div className='smart-home__notifications'>
                        <div className='smart-home__notifications-header'>
                            <strong>{localize('Notifications')}</strong>
                            {notifications.length > 0 && (
                                <button type='button' onClick={markAllRead}>
                                    {localize('Mark all read')}
                                </button>
                            )}
                        </div>
                        {notificationError && <p role='status'>{notificationError}</p>}
                        <Link to='/guides?type=notification'>{localize('View all notifications')}</Link>
                        {notifications.length === 0 ? (
                            <p className='smart-home__empty-note'>{localize('No notifications yet.')}</p>
                        ) : (
                            <div className='smart-home__notification-list'>
                                {notifications.map(notification => {
                                    const isUnread = !readIds.includes(notification.notification_id);
                                    return (
                                        <button
                                            key={notification.notification_id}
                                            type='button'
                                            className={classNames('smart-home__notification-card', {
                                                'smart-home__notification-card--unread': isUnread,
                                            })}
                                            onClick={() => markNotificationRead(notification.notification_id)}
                                        >
                                            <span>{notification.title}</span>
                                            {notification.priority === 'urgent' && <strong>{localize('Urgent')}</strong>}
                                            <small>{notification.content}</small>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}
            </div>

            <div className='smart-home__content'>
                <img className='smart-home__logo' src={SMART_TRADERS_MARK_SRC} alt='' />
                <p className='smart-home__eyebrow'>SMART TRADERS PREMIUM</p>
                <h1>A Home for Every Smart Trader</h1>

                <div className='premium-status-card'>
                    <span className={`premium-status-card__chip ${subscriptionActive ? 'premium-chip--access' : 'premium-chip--restricted'}`}>
                        {subscriptionActive
                            ? localize('Premium access active')
                            : localize('Premium access restricted')}
                    </span>
                    <span
                        className={`premium-status-card__chip ${
                            premiumMe?.trading?.enabled ? 'premium-chip--trading-on' : 'premium-chip--trading-off'
                        }`}
                    >
                        {premiumMe?.trading?.enabled ? localize('Trading enabled') : localize('Trading disabled')}
                    </span>
                    {subscriptionActive && subscription && (
                        <span className='premium-status-card__meta'>
                            {subscription.plan_name} · {localize('expires')}{' '}
                            {new Date(subscription.expires_at).toLocaleDateString()}
                        </span>
                    )}
                </div>

                <div className='smart-home__cards'>
                    {cards.map(card => (
                        <button className='smart-home__card' key={card.title} type='button' onClick={card.action}>
                            <strong>{card.title}</strong>
                            <span>{card.caption}</span>
                        </button>
                    ))}
                </div>
                {strategies.length > 0 && (
                    <section aria-label={localize('Strategies')}>
                        <h2>{localize('Strategies')}</h2>
                        <div className='smart-home__cards'>
                            {strategies.map(strategy => (
                                <article className='smart-home__card' key={strategy.id}>
                                    <strong>{strategy.title}</strong>
                                    <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{strategy.content}</span>
                                </article>
                            ))}
                        </div>
                    </section>
                )}
            </div>
        </section>
    );
});

export default Home;
