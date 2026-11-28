jest.mock('../appSettings', () => ({
    DEFAULT_APP_SETTINGS: { admin_guides_json: '[]' },
    getAppSetting: jest.fn(),
    upsertAppSetting: jest.fn(),
}));

import {
    consumeRecommendedStrategy,
    getFeaturedStrategyRecommendations,
    getPublishedStrategyRecommendations,
    hasQueuedRecommendedStrategy,
    queueRecommendedStrategy,
    RECOMMENDED_STRATEGY_QUEUED_EVENT,
    TAdminGuide,
} from '../adminGuides';

const createRecommendation = (patch: Partial<TAdminGuide> = {}): TAdminGuide => ({
    id: 1,
    title: 'Configured strategy',
    content: 'A ready Trading Lab strategy.',
    created_at: '2026-07-22T00:00:00.000Z',
    updated_at: '2026-07-22T00:00:00.000Z',
    post_type: 'strategy',
    priority: 'normal',
    expires_at: null,
    is_published: true,
    strategy_json: { id: 'strategy-admin-1', enabled: true },
    is_archived: false,
    is_featured: true,
    featured_order: 1,
    ...patch,
});

describe('recommended Trading Lab strategies', () => {
    beforeEach(() => sessionStorage.clear());

    it('publishes only active recommendations with executable configuration', () => {
        const valid = createRecommendation();
        const missingConfiguration = createRecommendation({ id: 2, strategy_json: null });
        const archived = createRecommendation({ id: 3, is_archived: true });
        const hidden = createRecommendation({ id: 4, is_published: false });

        expect(getPublishedStrategyRecommendations([missingConfiguration, archived, hidden, valid])).toEqual([valid]);
        expect(getFeaturedStrategyRecommendations([missingConfiguration, archived, hidden, valid])).toEqual([valid]);
    });

    it('queues, announces, and consumes a Smart Trader Pro recommendation once', () => {
        const recommendation = createRecommendation();
        const listener = jest.fn();
        window.addEventListener(RECOMMENDED_STRATEGY_QUEUED_EVENT, listener);

        expect(queueRecommendedStrategy(recommendation)).toBe(true);
        expect(hasQueuedRecommendedStrategy()).toBe(true);
        expect(listener).toHaveBeenCalledTimes(1);
        expect(consumeRecommendedStrategy()).toEqual(recommendation);
        expect(hasQueuedRecommendedStrategy()).toBe(false);
        expect(consumeRecommendedStrategy()).toBeNull();

        window.removeEventListener(RECOMMENDED_STRATEGY_QUEUED_EVENT, listener);
    });
});
