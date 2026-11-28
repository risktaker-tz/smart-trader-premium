const FAVORITE_BOTS_KEY = 'smart_trader_favorite_bot_ids';
const FAVORITES_CHANGED_EVENT = 'smart-trader:favorites-changed';

const canUseStorage = () => typeof window !== 'undefined' && Boolean(window.localStorage);

export const getFavoriteBotIds = (): string[] => {
    if (!canUseStorage()) return [];

    try {
        const saved = window.localStorage.getItem(FAVORITE_BOTS_KEY);
        const parsed = saved ? JSON.parse(saved) : [];
        return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string') : [];
    } catch (error) {
        console.warn('Failed to read favorite bots:', error);
        return [];
    }
};

const saveFavoriteBotIds = (ids: string[]) => {
    if (!canUseStorage()) return;

    window.localStorage.setItem(FAVORITE_BOTS_KEY, JSON.stringify([...new Set(ids)]));
    window.dispatchEvent(new CustomEvent(FAVORITES_CHANGED_EVENT));
};

export const isFavoriteBot = (bot_id: string) => getFavoriteBotIds().includes(bot_id);

export const toggleFavoriteBot = (bot_id: string): string[] => {
    const currentIds = getFavoriteBotIds();
    const nextIds = currentIds.includes(bot_id)
        ? currentIds.filter(id => id !== bot_id)
        : [...currentIds, bot_id];

    saveFavoriteBotIds(nextIds);
    return nextIds;
};

export const subscribeToFavoriteBots = (callback: () => void) => {
    if (typeof window === 'undefined') return () => undefined;

    window.addEventListener(FAVORITES_CHANGED_EVENT, callback);
    window.addEventListener('storage', callback);

    return () => {
        window.removeEventListener(FAVORITES_CHANGED_EVENT, callback);
        window.removeEventListener('storage', callback);
    };
};
