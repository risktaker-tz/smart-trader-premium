import { useEffect,useState } from 'react';
import { observer } from 'mobx-react-lite';
import { botNotification } from '@/components/bot-notification/bot-notification';
import Button from '@/components/shared_ui/button';
import Text from '@/components/shared_ui/text';
import { TBotData } from '@/types/bot';
import { archiveBot, deleteBot, fetchAllBots, setBotFeatured, unarchiveBot } from '@/utils/supabase/bots';
import { localize } from '@deriv-com/translations';
import '../admin.scss';

type TBotManagementProps = {
    onRefresh?: () => void;
    onEditBot?: (bot: TBotData) => void;
};

const getActiveDisplayNumbers = (bots: TBotData[]) => {
    const activeBots = bots
        .filter(bot => !bot.is_archived)
        .slice()
        .sort((first, second) => new Date(first.created_at).getTime() - new Date(second.created_at).getTime());

    return new Map(activeBots.map((bot, index) => [bot.uuid, index + 1]));
};

const BotManagement = observer(({ onRefresh, onEditBot }: TBotManagementProps) => {
    const [bots, setBots] = useState<TBotData[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const loadBots = async () => {
        setIsLoading(true);
        try {
            const fetchedBots = await fetchAllBots();
            setBots(fetchedBots);
        } catch (error) {
            console.error('Failed to load bots:', error);
            botNotification(localize('Failed to load bots.'), undefined, {
                className: 'error-toast',
            });
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        loadBots();
    }, []);

    const handleDelete = async (bot: TBotData) => {
        if (!confirm(localize('Are you sure you want to permanently delete this bot? This action cannot be undone and will delete all associated files.'))) {
            return;
        }

        try {
            await deleteBot(bot.bot_id);
            botNotification(localize('Bot deleted successfully.'), undefined, {
                className: 'success-toast',
            });
            loadBots();
            if (onRefresh) onRefresh();
        } catch (error) {
            console.error('Failed to delete bot:', error);
            botNotification(localize('Failed to delete bot.'), undefined, {
                className: 'error-toast',
            });
        }
    };

    const handleArchive = async (bot: TBotData) => {
        try {
            if (bot.is_archived) {
                // Unarchive
                await unarchiveBot(bot.bot_id);
                botNotification(localize('Bot unarchived successfully.'), undefined, {
                    className: 'success-toast',
                });
            } else {
                // Archive
                await archiveBot(bot.bot_id);
                botNotification(localize('Bot archived successfully.'), undefined, {
                    className: 'success-toast',
                });
            }
            loadBots();
            if (onRefresh) onRefresh();
        } catch (error) {
            console.error('Failed to archive/unarchive bot:', error);
            botNotification(localize('Failed to update bot status.'), undefined, {
                className: 'error-toast',
            });
        }
    };

    const handleToggleFeatured = async (bot: TBotData) => {
        try {
            const nextFeaturedState = !bot.is_featured;
            const nextOrder = nextFeaturedState
                ? bots.filter(currentBot => currentBot.is_featured && !currentBot.is_archived).length + 1
                : null;

            await setBotFeatured(bot.bot_id, nextFeaturedState, nextOrder);
            botNotification(
                nextFeaturedState
                    ? localize('Bot added to Smart Trader Pro.')
                    : localize('Bot removed from Smart Trader Pro.'),
                undefined,
                { className: 'success-toast' }
            );
            loadBots();
            if (onRefresh) onRefresh();
        } catch (error) {
            console.error('Failed to update featured bot:', error);
            botNotification(localize('Failed to update Smart Trader Pro recommendation.'), undefined, {
                className: 'error-toast',
            });
        }
    };

    if (isLoading) {
        return (
            <div className='admin-management__loading'>
                <Text as='p'>{localize('Loading bots...')}</Text>
            </div>
        );
    }

    const activeDisplayNumbers = getActiveDisplayNumbers(bots);

    return (
        <div className='admin-management'>
            <div className='admin-management__header'>
                <Text as='h2' size='l' weight='bold' className='admin-management__title'>
                    {localize('Bot Management')}
                </Text>
                <Text as='p' size='xs' color='less-prominent'>
                    {localize('Edit bot details, archive old bots, or restore them without affecting live users.')}
                </Text>
            </div>

            {bots.length === 0 ? (
                <div className='admin-management__empty'>
                    <Text as='p'>{localize('No bots found. Create your first bot!')}</Text>
                </div>
            ) : (
                <div className='admin-management__table'>
                    <div className='admin-management__table-header'>
                        <div className='admin-management__table-cell admin-management__table-cell--name'>
                            {localize('Bot Name')}
                        </div>
                        <div className='admin-management__table-cell admin-management__table-cell--bot-id'>
                            {localize('Public No.')}
                        </div>
                        <div className='admin-management__table-cell admin-management__table-cell--category'>
                            {localize('Category')}
                        </div>
                        <div className='admin-management__table-cell admin-management__table-cell--status'>
                            {localize('Status')}
                        </div>
                        <div className='admin-management__table-cell admin-management__table-cell--actions'>
                            {localize('Actions')}
                        </div>
                    </div>
                    {bots.map(bot => (
                        <div key={bot.uuid} className='admin-management__table-row'>
                            <div className='admin-management__table-cell admin-management__table-cell--name'>
                                <Text as='p' size='s' weight='bold'>
                                    {bot.bot_name}
                                </Text>
                                {bot.bot_description && (
                                    <Text as='p' size='xs' color='less-prominent'>
                                        {bot.bot_description}
                                    </Text>
                                )}
                            </div>
                            <div className='admin-management__table-cell admin-management__table-cell--bot-id'>
                                <Text as='p' size='xs' color={bot.is_archived ? 'less-prominent' : 'prominent'}>
                                    {bot.is_archived
                                        ? localize('Archived')
                                        : localize('No. {{ number }}', { number: activeDisplayNumbers.get(bot.uuid) || '-' })}
                                </Text>
                                <Text as='p' size='xxs' color='less-prominent'>
                                    {localize('ID: {{ id }}', { id: bot.bot_id })}
                                </Text>
                            </div>
                            <div className='admin-management__table-cell admin-management__table-cell--category'>
                                <Text as='p' size='xs' color='less-prominent'>
                                    {bot.category_name || localize('Uncategorized')}
                                </Text>
                            </div>
                            <div className='admin-management__table-cell admin-management__table-cell--status'>
                                <Text as='p' size='xs' color={bot.is_archived ? 'less-prominent' : 'prominent'}>
                                    {bot.is_archived ? localize('Archived') : localize('Active')}
                                </Text>
                                {bot.is_featured && !bot.is_archived && (
                                    <Text as='p' size='xxs' color='profit-success'>
                                        {localize('Smart Trader Pro')}
                                    </Text>
                                )}
                            </div>
                            <div className='admin-management__table-cell admin-management__table-cell--actions'>
                                <div className='admin-management__actions'>
                                    <Button
                                        text={bot.is_featured ? localize('Unstar') : localize('Star')}
                                        onClick={() => handleToggleFeatured(bot)}
                                        primary={!bot.is_featured}
                                        secondary={bot.is_featured}
                                        small
                                        has_effect
                                        disabled={bot.is_archived}
                                    />
                                    <Button
                                        text={localize('Edit')}
                                        onClick={() => onEditBot?.(bot)}
                                        primary
                                        small
                                        has_effect
                                    />
                                    <Button
                                        text={bot.is_archived ? localize('Unarchive') : localize('Archive')}
                                        onClick={() => handleArchive(bot)}
                                        tertiary
                                        small
                                        has_effect
                                    />
                                    <Button
                                        text={localize('Delete')}
                                        onClick={() => handleDelete(bot)}
                                        transparent
                                        small
                                        has_effect
                                        className='admin-management__delete-button'
                                    />
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
});

export default BotManagement;
