import { observer } from 'mobx-react-lite';
import Button from '@/components/shared_ui/button';
import Text from '@/components/shared_ui/text';
import { TBotCardProps } from '@/types/bot';
import { localize } from '@deriv-com/translations';
import '../free-bots.scss';

const BotCard = observer(({ bot, onLoadBot, isLoading, isFavorite = false, onToggleFavorite }: TBotCardProps) => {
    const handleLoadClick = () => {
        onLoadBot(bot);
    };

    return (
        <div className='free-bots__card'>
            <div className='free-bots__card-header'>
                <Text as='h3' size='s' weight='bold' className='free-bots__card-title'>
                    {bot.bot_name}
                </Text>
                {onToggleFavorite && (
                    <button
                        aria-label={isFavorite ? localize('Remove from favorites') : localize('Add to favorites')}
                        className={`free-bots__favorite-button ${isFavorite ? 'is-active' : ''}`}
                        type='button'
                        onClick={() => onToggleFavorite(bot)}
                    >
                        {isFavorite ? '★' : '☆'}
                    </button>
                )}
            </div>
            {bot.bot_description && (
                <Text as='p' size='xs' className='free-bots__card-description'>
                    {bot.bot_description}
                </Text>
            )}
            <Button
                text={localize('Load Bot')}
                onClick={handleLoadClick}
                green
                rounded
                has_effect
                medium
                className='free-bots__card-button'
                is_loading={isLoading}
                disabled={isLoading}
            />
        </div>
    );
});

export default BotCard;
