import { DEFAULT_APP_SETTINGS, getAppSetting, upsertAppSetting } from './appSettings';

export type TAdminGuide = {
    id: number;
    title: string;
    content: string;
    created_at: string;
    updated_at: string;
    post_type: 'guide' | 'notification' | 'strategy';
    priority: 'normal' | 'important' | 'urgent';
    expires_at: string | null;
    is_published: boolean;
    strategy_json?: Record<string, unknown> | null;
    is_archived?: boolean;
    is_featured?: boolean;
    featured_order?: number;
};

const ADMIN_GUIDES_KEY = 'admin_guides_json';
const ADMIN_GUIDES_DESCRIPTION = 'Public guide and notification posts shown in SMART TRADERS.';

export const isAdminPostExpired = (post: TAdminGuide): boolean => {
    if (!post.expires_at) return false;
    const expiryTime = new Date(post.expires_at).getTime();
    return Number.isFinite(expiryTime) && expiryTime <= Date.now();
};

export const getPublishedGuides = (posts: TAdminGuide[]): TAdminGuide[] =>
    posts
        .filter(post => post.is_published !== false && post.post_type === 'guide' && !isAdminPostExpired(post))
        .sort((first, second) => first.id - second.id);

export const getActiveNotifications = (posts: TAdminGuide[]): TAdminGuide[] =>
    posts
        .filter(post => post.is_published !== false && post.post_type === 'notification' && !isAdminPostExpired(post))
        .sort((first, second) => second.id - first.id);

export const getPublishedStrategyRecommendations = (posts: TAdminGuide[]): TAdminGuide[] =>
    posts
        .filter(post => post.is_published !== false && post.post_type === 'strategy' && !post.is_archived && Boolean(post.strategy_json) && !isAdminPostExpired(post))
        .sort((first, second) => (first.featured_order || 0) - (second.featured_order || 0) || second.id - first.id);

export const getPublishedStrategyPosts = (posts: TAdminGuide[]) =>
    posts
        .filter(post => post.post_type === 'strategy' && post.is_published && !post.is_archived && !isAdminPostExpired(post))
        .sort((first, second) => second.id - first.id)
        .map(({ id, title, content }) => ({ id, title, content }));

export const getFeaturedStrategyRecommendations = (posts: TAdminGuide[]): TAdminGuide[] =>
    getPublishedStrategyRecommendations(posts).filter(post => post.is_featured === true);

export const PENDING_RECOMMENDED_STRATEGY_KEY = 'smart-traders.pending-recommended-strategy';
export const RECOMMENDED_STRATEGY_QUEUED_EVENT = 'smart-traders:recommended-strategy-queued';

export const queueRecommendedStrategy = (recommendation: TAdminGuide): boolean => {
    if (!recommendation.strategy_json) return false;
    try {
        sessionStorage.setItem(PENDING_RECOMMENDED_STRATEGY_KEY, JSON.stringify(recommendation));
        window.dispatchEvent(new CustomEvent(RECOMMENDED_STRATEGY_QUEUED_EVENT, { detail: { id: recommendation.id } }));
        return true;
    } catch {
        return false;
    }
};

export const hasQueuedRecommendedStrategy = (): boolean => {
    try {
        return Boolean(sessionStorage.getItem(PENDING_RECOMMENDED_STRATEGY_KEY));
    } catch {
        return false;
    }
};

export const consumeRecommendedStrategy = (): TAdminGuide | null => {
    try {
        const raw = sessionStorage.getItem(PENDING_RECOMMENDED_STRATEGY_KEY);
        if (!raw) return null;
        sessionStorage.removeItem(PENDING_RECOMMENDED_STRATEGY_KEY);
        const parsed = JSON.parse(raw) as TAdminGuide;
        return parsed?.strategy_json ? parsed : null;
    } catch {
        return null;
    }
};

const parseGuides = (rawValue: string | null): TAdminGuide[] => {
    if (!rawValue) return [];

    try {
        const parsedGuides = JSON.parse(rawValue);
        if (!Array.isArray(parsedGuides)) return [];

        return parsedGuides
            .filter(guide => guide && typeof guide.title === 'string' && typeof guide.content === 'string')
            .map((guide, index): TAdminGuide => ({
                id: Number.isFinite(Number(guide.id)) ? Number(guide.id) : index + 1,
                title: guide.title,
                content: guide.content,
                created_at: guide.created_at || new Date().toISOString(),
                updated_at: guide.updated_at || guide.created_at || new Date().toISOString(),
                post_type: guide.post_type === 'notification'
                    ? 'notification'
                    : guide.post_type === 'strategy' ? 'strategy' : 'guide',
                priority:
                    guide.priority === 'urgent' || guide.priority === 'important' || guide.priority === 'normal'
                        ? guide.priority
                        : 'normal',
                expires_at: typeof guide.expires_at === 'string' && guide.expires_at ? guide.expires_at : null,
                is_published: guide.is_published !== false,
                strategy_json: guide.strategy_json && typeof guide.strategy_json === 'object' && !Array.isArray(guide.strategy_json)
                    ? guide.strategy_json
                    : null,
                is_archived: guide.is_archived === true,
                is_featured: guide.is_featured === true,
                featured_order: Number.isFinite(Number(guide.featured_order)) ? Math.max(0, Number(guide.featured_order)) : 0,
            }))
            .sort((first, second) => first.id - second.id);
    } catch {
        return [];
    }
};

export const fetchAdminGuides = async (): Promise<TAdminGuide[]> => {
    const guideValue = await getAppSetting(ADMIN_GUIDES_KEY);
    return parseGuides(guideValue || DEFAULT_APP_SETTINGS.admin_guides_json || '[]');
};

export const saveAdminGuides = async (guides: TAdminGuide[]): Promise<boolean> =>
    upsertAppSetting(ADMIN_GUIDES_KEY, JSON.stringify(guides), ADMIN_GUIDES_DESCRIPTION);

export const getNextAdminGuideId = (guides: TAdminGuide[]): number => {
    const highestId = guides.reduce((currentHighest, guide) => Math.max(currentHighest, guide.id), 0);
    return highestId + 1;
};
