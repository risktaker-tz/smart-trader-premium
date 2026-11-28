import { useEffect, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { botNotification } from '@/components/bot-notification/bot-notification';
import CustomLoader from '@/components/shared_ui/custom-loader';
import Text from '@/components/shared_ui/text';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import { AI_BOTS, TAIBot } from '@/types/ai-bot';
import { TBotCategory, TBotData } from '@/types/bot';
import { loadBotFromUrl } from '@/utils/bot-loader';
import { getFavoriteBotIds, subscribeToFavoriteBots, toggleFavoriteBot } from '@/utils/bot-favorites';
import { fetchAdminGuides, getPublishedGuides, TAdminGuide } from '@/utils/supabase/adminGuides';
import { fetchActiveBotCategories, fetchBots } from '@/utils/supabase/bots';
import { localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import AIBotCard from './components/ai-bot-card';
import BotCard from './components/bot-card';
import LaunchAIBotModal from './components/launch-ai-bot-modal';
import './free-bots.scss';

type TFreeBotsProps = {
    handleTabChange: (active_number: number) => void;
};

const TABS = [
    { id: 'freebots', label: 'FREE BOTS' },
    { id: 'ai_bots', label: 'EXTRA BOTS' },
    { id: 'strategy', label: 'ADMIN POSTS' },
];

const FreeBots = observer(({ handleTabChange }: TFreeBotsProps) => {
    const { isDesktop } = useDevice();
    const { flags } = usePublicFeatureFlags();
    const [activeTab, setActiveTab] = useState(() => {
        const requestedTab = sessionStorage.getItem('smart-traders-free-bots-tab');
        sessionStorage.removeItem('smart-traders-free-bots-tab');
        return requestedTab || 'freebots';
    });
    const [bots, setBots] = useState<TBotData[]>([]);
    const [categories, setCategories] = useState<TBotCategory[]>([]);
    const [activeCategoryId, setActiveCategoryId] = useState<string>('all');
    const [isLoading, setIsLoading] = useState(true);
    const [loadingBotId, setLoadingBotId] = useState<string | null>(null);
    const [favoriteBotIds, setFavoriteBotIds] = useState<string[]>(() => getFavoriteBotIds());
    const [selectedBot, setSelectedBot] = useState<TAIBot | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [adminGuides, setAdminGuides] = useState<TAdminGuide[]>([]);
    const [isGuidesLoading, setIsGuidesLoading] = useState(true);

    const handleLaunchBot = (bot: TAIBot) => {
        setSelectedBot(bot);
        setIsModalOpen(true);
    };

    const handleCloseModal = () => {
        setIsModalOpen(false);
        setSelectedBot(null);
    };

    useEffect(() => {
        if (!flags.ai_bot_enabled && activeTab === 'ai_bots') {
            setActiveTab('freebots');
        }
    }, [activeTab, flags.ai_bot_enabled]);

    useEffect(() => {
        return subscribeToFavoriteBots(() => setFavoriteBotIds(getFavoriteBotIds()));
    }, []);

    useEffect(() => {
        const loadBots = async () => {
            setIsLoading(true);
            try {
                const [fetchedBots, fetchedCategories] = await Promise.all([fetchBots(), fetchActiveBotCategories()]);
                setBots(fetchedBots);
                setCategories(fetchedCategories);
                setActiveCategoryId(previousCategoryId => {
                    if (previousCategoryId === 'all') return previousCategoryId;
                    return fetchedCategories.some(category => category.id === previousCategoryId) ? previousCategoryId : 'all';
                });
            } catch (error) {
                console.error('Failed to load bots:', error);
            } finally {
                setIsLoading(false);
            }
        };

        loadBots();
    }, []);

    useEffect(() => {
        const loadGuides = async () => {
            setIsGuidesLoading(true);
            try {
                const loadedGuides = await fetchAdminGuides();
                setAdminGuides(loadedGuides);
            } catch (error) {
                console.error('Failed to load admin guides:', error);
            } finally {
                setIsGuidesLoading(false);
            }
        };

        loadGuides();
    }, []);

    const handleLoadBot = async (bot: TBotData) => {
        if (!bot.bot_file_url) {
            botNotification(localize('Bot file is not available.'), undefined, {
                className: 'error-toast',
            });
            return;
        }

        setLoadingBotId(bot.bot_id);
        try {
            await loadBotFromUrl(bot.bot_file_url, bot.bot_name, handleTabChange, {
                protected_bot: true,
                bot_id: bot.bot_id,
            });
            botNotification(localize('Bot loaded successfully!'), undefined, {
                className: 'success-toast',
            });
        } catch (error) {
            console.error('Failed to load bot:', error);
            botNotification(localize('Failed to load bot. Please try again.'), undefined, {
                className: 'error-toast',
            });
        } finally {
            setLoadingBotId(null);
        }
    };

    const handleToggleFavorite = (bot: TBotData) => {
        const nextFavoriteIds = toggleFavoriteBot(bot.bot_id);
        setFavoriteBotIds(nextFavoriteIds);
        botNotification(
            nextFavoriteIds.includes(bot.bot_id)
                ? localize('Bot added to Smart Trader Pro.')
                : localize('Bot removed from Smart Trader Pro.'),
            undefined,
            { className: 'success-toast' }
        );
    };

    const renderFreeBotsContent = () => {
        if (isLoading) {
            return (
                <div className='free-bots__loading'>
                    <CustomLoader size='medium' />
                    <Text as='p' size='s' className='free-bots__loading-text'>
                        {localize('Loading free bots...')}
                    </Text>
                </div>
            );
        }

        const visibleBots =
            activeCategoryId === 'all' ? bots : bots.filter(bot => bot.category_id === activeCategoryId);

        return (
            <>
                <div className='free-bots__header'>
                    <h1 className='free-bots__title'>{localize('Free Bots')}</h1>
                    <p className='free-bots__subtitle'>
                        {localize('Browse and load pre-built trading bots to get started quickly.')}
                    </p>
                </div>
                <div className='free-bots__category-tabs'>
                    <button
                        className={classNames('free-bots__category-tab', {
                            'free-bots__category-tab--active': activeCategoryId === 'all',
                        })}
                        onClick={() => setActiveCategoryId('all')}
                    >
                        {localize('All Bots')}
                    </button>
                    {categories.map(category => (
                        <button
                            key={category.id}
                            className={classNames('free-bots__category-tab', {
                                'free-bots__category-tab--active': activeCategoryId === category.id,
                            })}
                            onClick={() => setActiveCategoryId(category.id)}
                        >
                            {category.category_name}
                        </button>
                    ))}
                </div>
                {visibleBots.length === 0 ? (
                    <div className='free-bots__empty free-bots__empty--category'>
                        <Text as='p' size='s' className='free-bots__empty-text'>
                            {localize('No bots available in this category yet.')}
                        </Text>
                    </div>
                ) : (
                <div className={`free-bots__grid ${isDesktop ? 'free-bots__grid--desktop' : 'free-bots__grid--mobile'}`}>
                    {visibleBots.map(bot => (
                        <BotCard
                            key={bot.uuid}
                            bot={bot}
                            onLoadBot={handleLoadBot}
                            isLoading={loadingBotId === bot.bot_id}
                            isFavorite={favoriteBotIds.includes(bot.bot_id)}
                            onToggleFavorite={handleToggleFavorite}
                        />
                    ))}
                </div>
                )}
            </>
        );
    };

    const renderAdminGuidesContent = () => {
        if (isGuidesLoading) {
            return (
                <div className='free-bots__loading'>
                    <CustomLoader size='medium' />
                    <Text as='p' size='s' className='free-bots__loading-text'>
                        {localize('Loading admin guides...')}
                    </Text>
                </div>
            );
        }

        const publicGuides = getPublishedGuides(adminGuides);

        return (
            <section className='free-bots__guides' aria-label={localize('Admin posts')}>
                <div className='free-bots__header'>
                    <h1 className='free-bots__title'>{localize('Admin Posts')}</h1>
                    <p className='free-bots__subtitle'>
                        {localize('Latest guides, bot notes, and platform updates from the admin.')}
                    </p>
                </div>
                {publicGuides.length === 0 ? (
                    <div className='free-bots__empty free-bots__empty--guides'>
                        <Text as='p' size='s' className='free-bots__empty-text'>
                            {localize('No admin posts are available yet. Please check back later.')}
                        </Text>
                    </div>
                ) : (
                    <div className='free-bots__guides-grid'>
                        {publicGuides.map(guide => (
                            <article className='free-bots__guide-card' key={guide.id}>
                                <Text as='p' size='xxs' weight='bold' className='free-bots__guide-id'>
                                    {localize('Guide No. {{ id }}', { id: guide.id })}
                                </Text>
                                <Text as='h2' size='s' weight='bold' className='free-bots__guide-title'>
                                    {guide.title}
                                </Text>
                                <Text as='p' size='xs' className='free-bots__guide-content'>
                                    {guide.content}
                                </Text>
                            </article>
                        ))}
                    </div>
                )}
            </section>
        );
    };

    return (
        <div className='free-bots'>
            <div className='free-bots__tabs'>
                {TABS.filter(tab => flags.ai_bot_enabled || tab.id !== 'ai_bots').map(tab => (
                    <div
                        key={tab.id}
                        className={classNames('free-bots__tab', {
                            'free-bots__tab--active': activeTab === tab.id,
                        })}
                        onClick={() => setActiveTab(tab.id)}
                    >
                        <Text size='s'>{tab.label}</Text>
                    </div>
                ))}
            </div>

            <div className='free-bots__content'>
                {activeTab === 'freebots' && renderFreeBotsContent()}
                {flags.ai_bot_enabled && activeTab === 'ai_bots' && (
                    <div className='free-bots__grid'>
                        {AI_BOTS.map(bot => (
                            <AIBotCard
                                key={bot.id}
                                bot={bot}
                                onLaunchBot={handleLaunchBot}
                            />
                        ))}
                    </div>
                )}
                {activeTab === 'strategy' && renderAdminGuidesContent()}
            </div>
            
            {flags.ai_bot_enabled && selectedBot && (
                <LaunchAIBotModal
                    isOpen={isModalOpen}
                    bot={selectedBot}
                    onClose={handleCloseModal}
                />
            )}
        </div>
    );
});

export default FreeBots;
