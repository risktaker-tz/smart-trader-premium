import { useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useNavigate } from 'react-router-dom';
import { DBOT_TABS } from '@/constants/bot-contents';
import { usePremiumAccess } from '@/components/premium/premium-context';
import { useStore } from '@/hooks/useStore';
import { fetchAdminGuides, getActiveNotifications, TAdminGuide } from '@/utils/supabase/adminGuides';
import { applyScopedThemePreset } from '@/utils/theme-presets';
import { localize } from '@deriv-com/translations';
import { fetchPublishedStrategies, TPublishedStrategy } from '@/utils/premium/api';
import { SMART_TRADERS_MARK_SRC } from '@/utils/premium/brand';

type THomeProps = {
    handleTabChange: (active_number: number) => void;
    handleMoreTabClick?: (active_number: number) => void;
};

type THomeNotification = TAdminGuide & {
    notification_id: string;
};

const getReadNotificationKey = (loginid?: string) => `smart_traders_read_notifications_${loginid || 'guest'}`;

const Home = observer(({ handleTabChange, handleMoreTabClick }: THomeProps) => {
    const { client } = useStore();
    const { me: premiumMe } = usePremiumAccess();
    const navigate = useNavigate();
    const loginid =
        (client as { loginid?: string }).loginid || (client as { active_loginid?: string }).active_loginid || 'guest';
    const balance = Number((client as { balance?: number | string }).balance || 0).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    const currency = client.getCurrency?.() || '';
    const [strategies, setStrategies] = useState<TPublishedStrategy[]>([]);
    const [adminPosts, setAdminPosts] = useState<TAdminGuide[]>([]);
    const [isBellOpen, setIsBellOpen] = useState(false);
    const [readIds, setReadIds] = useState<string[]>(() => {
        try {
            return JSON.parse(localStorage.getItem(getReadNotificationKey(loginid)) || '[]');
        } catch {
            return [];
        }
    });

    useEffect(() => {
        let isMounted = true;
        fetchPublishedStrategies()
            .then(posts => { if (isMounted) setStrategies(posts); })
            .catch(() => {});
        fetchAdminGuides()
            .then(posts => {
                if (isMounted) setAdminPosts(posts);
            })
            .catch(error => console.error('Failed to load home notifications:', error));

        return () => {
            isMounted = false;
        };
    }, []);

    // A dedicated Home-tab theme (chosen in Color Modes & Themes → Home Tab)
    // is applied inline on this section, so it must be re-applied every time
    // the Home tab mounts. Without a stored Home theme this is a no-op and the
    // section keeps inheriting the app-wide theme.
    useEffect(() => {
        applyScopedThemePreset('home');
    }, []);

    useEffect(() => {
        try {
            const savedIds = JSON.parse(localStorage.getItem(getReadNotificationKey(loginid)) || '[]');
            setReadIds(Array.isArray(savedIds) ? savedIds : []);
        } catch {
            setReadIds([]);
        }
    }, [loginid]);

    const notifications = useMemo<THomeNotification[]>(() => {
        const welcomePost: THomeNotification = {
            id: 0,
            notification_id: `welcome-${loginid}`,
            title: localize('Welcome to Smart Traders Premium'),
            content: localize(
                'You are in a focused trading workspace built to help every trader move with more clarity, control, and confidence.'
            ),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            post_type: 'notification',
            priority: 'important',
            expires_at: null,
            is_published: true,
        };

        return [
            welcomePost,
            ...getActiveNotifications(adminPosts).map(post => ({
                ...post,
                notification_id: `admin-${post.id}`,
            })),
        ];
    }, [adminPosts, loginid]);

    const unreadNotifications = notifications.filter(notification => !readIds.includes(notification.notification_id));

    const persistReadIds = (nextReadIds: string[]) => {
        setReadIds(nextReadIds);
        localStorage.setItem(getReadNotificationKey(loginid), JSON.stringify(nextReadIds));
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
            title: localize('Live Signals'),
            caption: localize('Browse live and upcoming signals'),
            action: () => openMoreTab(DBOT_TABS.LIVE_SIGNALS),
        },
        {
            title: localize('Premium Range Trader'),
            caption: localize('Own the clock — grid trading'),
            action: () => openMoreTab(DBOT_TABS.RANGE_TRADER),
        },
        {
            title: localize('Trading Journal'),
            caption: localize('Review your trades'),
            action: () => openMoreTab(DBOT_TABS.TRADING_JOURNAL),
        },
        {
            title: localize('Active Trades'),
            caption: localize('Track open positions'),
            action: () => openMoreTab(DBOT_TABS.ACTIVE_TRADES),
        },
        {
            title: localize('Guides'),
            caption: localize('Read updates'),
            action: () => navigate('/tutorials'),
        },
    ];

    return (
        <section className='smart-home' aria-label={localize('Smart Traders Premium home')}>
            <div className='smart-home__topbar'>
                <div className='smart-home__brand-line'>
                    <img className='smart-home__brand-mark' src={SMART_TRADERS_MARK_SRC} alt='' />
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
