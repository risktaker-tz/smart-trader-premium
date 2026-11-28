import React from 'react';
import { Button, Text } from '@/components/shared_ui';
import { TAIBot } from '@/types/ai-bot';
import './ai-bot-card.scss';

interface AIBotCardProps {
    bot: TAIBot;
    onLaunchBot: (bot: TAIBot) => void;
}

const AIBotCard: React.FC<AIBotCardProps> = ({ bot, onLaunchBot }) => {
    const renderStars = (rating: number) => {
        const stars = [];
        for (let i = 1; i <= 5; i++) {
            stars.push(
                <span
                    key={i}
                    className={`ai-bot-card__star ${i <= rating ? 'ai-bot-card__star--filled' : ''}`}
                >
                    ★
                </span>
            );
        }
        return stars;
    };

    return (
        <div className='ai-bot-card'>
            <div className='ai-bot-card__content'>
                <div className='ai-bot-card__header'>
                    <Text size='sm' weight='bold' className='ai-bot-card__name'>
                        {bot.name}
                    </Text>
                    <div className='ai-bot-card__rating'>
                        {renderStars(bot.rating)}
                    </div>
                </div>
                
                <Text size='xs' color='less-prominent' className='ai-bot-card__description'>
                    {bot.description}
                </Text>
                
                <div className='ai-bot-card__actions'>
                    <Button
                        className='ai-bot-card__launch-btn'
                        onClick={() => onLaunchBot(bot)}
                        secondary
                        small
                        has_effect
                    >
                        Launch
                    </Button>
                </div>
            </div>
        </div>
    );
};

export default AIBotCard;
