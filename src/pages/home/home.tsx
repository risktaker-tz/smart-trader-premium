import { useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { DBOT_TABS } from '@/constants/bot-contents';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import { useStore } from '@/hooks/useStore';
import { fetchAdminGuides, getActiveNotifications, TAdminGuide } from '@/utils/supabase/adminGuides';
import { fetchPublicCompetitionSummary, TPublicCompetitionSummary } from '@/utils/supabase/competitions';
import { applyScopedThemePreset } from '@/utils/theme-presets';
import { localize } from '@deriv-com/translations';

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
    const { flags, isLoaded: areFeatureFlagsLoaded } = usePublicFeatureFlags();
    const loginid =
        (client as { loginid?: string }).loginid || (client as { active_loginid?: string }).active_loginid || 'guest';
    const balance = Number((client as { balance?: number | string }).balance || 0).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    const currency = client.getCurrency?.() || '';
    const [adminPosts, setAdminPosts] = useState<TAdminGuide[]>([]);
    const [competitionSummary, setCompetitionSummary] = useState<TPublicCompetitionSummary | null>(null);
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
        fetchAdminGuides()
            .then(posts => {
                if (isMounted) setAdminPosts(posts);
            })
            .catch(error => console.error('Failed to load home notifications:', error));
        fetchPublicCompetitionSummary()
            .then(summary => {
                if (isMounted) setCompetitionSummary(summary);
            })
            .catch(error => console.error('Failed to load competition summary:', error));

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
            title: localize('Welcome to SMART TRADERS'),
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

    const competitionCardCaption =
        competitionSummary?.feature_enabled && competitionSummary.status === 'active'
            ? localize('Live challenge')
            : competitionSummary?.feature_enabled && competitionSummary.status === 'scheduled'
              ? localize('Coming soon')
              : localize('Closed now');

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
            title: localize('Auto Pattern Detector'),
            caption: localize('Detect live patterns'),
            action: () => openMoreTab(DBOT_TABS.AUTO_PATTERN_DETECTOR),
        },
        {
            title: localize('Smart Pro'),
            caption: localize('Saved bots'),
            action: () => handleTabChange(DBOT_TABS.SMART_TRADER_PRO),
        },
        {
            title: localize('Free Bots'),
            caption: localize('Browse'),
            action: () => openMoreTab(DBOT_TABS.FREE_BOTS, 'freebots'),
        },
        {
            title: localize('Analysis Tool'),
            caption: localize('Scan markets'),
            action: () => handleTabChange(DBOT_TABS.ANALYSIS_TOOL),
        },
        areFeatureFlagsLoaded &&
            flags.payment_agents_enabled && {
                title: localize('Deposit & Withdraw'),
                caption: localize('Payment agents'),
                action: () => openMoreTab(DBOT_TABS.PAYMENTS),
            },
        {
            title: localize('Competition'),
            caption: competitionCardCaption,
            action: () => openMoreTab(DBOT_TABS.COMPETITIONS),
            isCompetition: true,
            isActive: competitionSummary?.feature_enabled && competitionSummary.status === 'active',
        },
        {
            title: localize('Guides'),
            caption: localize('Read updates'),
            action: () => openMoreTab(DBOT_TABS.FREE_BOTS, 'strategy'),
        },
    ].filter(Boolean) as {
        action: () => void;
        caption: string;
        isActive?: boolean;
        isCompetition?: boolean;
        title: string;
    }[];

    return (
        <section className='smart-home' aria-label={localize('SMART TRADERS home')}>
            <div className='smart-home__topbar'>
                <div className='smart-home__brand-line'>
                    <span className='smart-home__brand-mark'>ds</span>
                    <span className='smart-home__brand-name'>SMART TRADERS</span>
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
                <div className='smart-home__logo'>ds</div>
                <p className='smart-home__eyebrow'>SMART TRADERS</p>
                <h1>A Home for Every Smart Trader</h1>
                <div className='smart-home__cards'>
                    {cards.map(card => (
                        <button
                            className={classNames('smart-home__card', {
                                'smart-home__card--competition': card.isCompetition,
                                'smart-home__card--competition-active': card.isActive,
                            })}
                            key={card.title}
                            type='button'
                            onClick={card.action}
                        >
                            <strong>{card.title}</strong>
                            <span>{card.caption}</span>
                        </button>
                    ))}
                </div>
            </div>
        </section>
    );
});

export default Home;
