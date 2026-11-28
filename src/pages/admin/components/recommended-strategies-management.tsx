import React, { useEffect, useMemo, useState } from 'react';
import { botNotification } from '@/components/bot-notification/bot-notification';
import Button from '@/components/shared_ui/button';
import Input from '@/components/shared_ui/input';
import Text from '@/components/shared_ui/text';
import {
    describeStrategy,
    loadStrategies,
    normalizeStrategyRule,
    StrategyRule,
} from '@/pages/digit-trading-lab/strategy-builder-engine';
import {
    fetchAdminGuides,
    getNextAdminGuideId,
    saveAdminGuides,
    TAdminGuide,
} from '@/utils/supabase/adminGuides';
import { localize } from '@deriv-com/translations';
import '../admin.scss';

type TDraft = {
    id: number;
    title: string;
    content: string;
    strategyJson: string;
    isPublished: boolean;
    isArchived: boolean;
    isFeatured: boolean;
    featuredOrder: number;
};

const emptyDraft = (guides: TAdminGuide[]): TDraft => ({
    id: getNextAdminGuideId(guides),
    title: '',
    content: '',
    strategyJson: '',
    isPublished: true,
    isArchived: false,
    isFeatured: false,
    featuredOrder: 0,
});

const RecommendedStrategiesManagement: React.FC = () => {
    const [posts, setPosts] = useState<TAdminGuide[]>([]);
    const [deviceStrategies, setDeviceStrategies] = useState<StrategyRule[]>([]);
    const [draft, setDraft] = useState<TDraft>(() => emptyDraft([]));
    const [editingId, setEditingId] = useState<number | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const recommendations = useMemo(
        () => posts.filter(post => post.post_type === 'strategy').sort((a, b) => b.id - a.id),
        [posts],
    );

    const load = async () => {
        setIsLoading(true);
        try {
            const loaded = await fetchAdminGuides();
            setPosts(loaded);
            setDeviceStrategies(loadStrategies());
            setDraft(emptyDraft(loaded));
        } catch (error) {
            console.error('Failed to load recommended strategies:', error);
            botNotification(localize('Failed to load recommended strategies.'), undefined, { className: 'error-toast' });
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => { void load(); }, []);

    const reset = (nextPosts = posts) => {
        setEditingId(null);
        setDraft(emptyDraft(nextPosts));
        setDeviceStrategies(loadStrategies());
    };

    const save = async (event: React.FormEvent) => {
        event.preventDefault();
        let strategy: StrategyRule;
        try {
            strategy = normalizeStrategyRule(JSON.parse(draft.strategyJson));
        } catch {
            botNotification(localize('Select a saved strategy or enter valid strategy JSON.'), undefined, { className: 'error-toast' });
            return;
        }
        if (!draft.title.trim() || !draft.content.trim()) {
            botNotification(localize('Add both a strategy name and a clear description.'), undefined, { className: 'error-toast' });
            return;
        }
        setIsSaving(true);
        try {
            const now = new Date().toISOString();
            const current = posts.find(post => post.id === draft.id);
            const nextPost: TAdminGuide = {
                id: draft.id,
                title: draft.title.trim(),
                content: draft.content.trim(),
                post_type: 'strategy',
                priority: 'normal',
                expires_at: null,
                is_published: draft.isPublished,
                is_archived: draft.isArchived,
                is_featured: draft.isFeatured,
                featured_order: Math.max(0, Math.round(draft.featuredOrder || 0)),
                strategy_json: strategy as unknown as Record<string, unknown>,
                created_at: current?.created_at || now,
                updated_at: now,
            };
            const nextPosts = editingId === null
                ? [nextPost, ...posts]
                : posts.map(post => post.id === editingId ? nextPost : post);
            if (!await saveAdminGuides(nextPosts)) throw new Error('Save failed');
            setPosts(nextPosts);
            reset(nextPosts);
            botNotification(localize('Recommended strategy saved.'), undefined, { className: 'success-toast' });
        } catch (error) {
            console.error('Failed to save recommended strategy:', error);
            botNotification(localize('Failed to save recommended strategy.'), undefined, { className: 'error-toast' });
        } finally {
            setIsSaving(false);
        }
    };

    const edit = (post: TAdminGuide) => {
        setEditingId(post.id);
        setDraft({
            id: post.id,
            title: post.title,
            content: post.content,
            strategyJson: post.strategy_json ? JSON.stringify(post.strategy_json, null, 2) : '',
            isPublished: post.is_published,
            isArchived: post.is_archived === true,
            isFeatured: post.is_featured === true,
            featuredOrder: post.featured_order || 0,
        });
    };

    const updatePost = async (post: TAdminGuide, patch: Partial<TAdminGuide>, successMessage: string) => {
        if (patch.is_featured === true && !post.strategy_json) {
            botNotification(localize('Add a valid strategy configuration before starring this recommendation.'), undefined, { className: 'error-toast' });
            return;
        }
        setIsSaving(true);
        try {
            const nextPosts = posts.map(current => current.id === post.id ? { ...current, ...patch, updated_at: new Date().toISOString() } : current);
            if (!await saveAdminGuides(nextPosts)) throw new Error('Update failed');
            setPosts(nextPosts);
            botNotification(localize(successMessage), undefined, { className: 'success-toast' });
        } catch (error) {
            console.error('Failed to update recommended strategy:', error);
            botNotification(localize('Failed to update recommended strategy.'), undefined, { className: 'error-toast' });
        } finally {
            setIsSaving(false);
        }
    };

    const remove = async (post: TAdminGuide) => {
        if (!confirm(localize('Delete this recommended strategy permanently?'))) return;
        const nextPosts = posts.filter(current => current.id !== post.id);
        if (await saveAdminGuides(nextPosts)) {
            setPosts(nextPosts);
            if (editingId === post.id) reset(nextPosts);
            botNotification(localize('Recommended strategy deleted.'), undefined, { className: 'success-toast' });
        } else {
            botNotification(localize('Failed to delete recommended strategy.'), undefined, { className: 'error-toast' });
        }
    };

    return (
        <div className='admin-guides'>
            <form className='admin-form admin-guides__form' onSubmit={save}>
                <div className='admin-form__section'>
                    <Text as='h2' size='m' weight='bold' className='admin-form__section-title'>
                        {editingId === null ? localize('Add Recommended Strategy') : localize('Edit Recommended Strategy')}
                    </Text>
                    <Input type='text' label={localize('Strategy ID')} value={String(draft.id)} disabled className='admin-form__input' />
                    <label className='admin-form__field'>
                        <Text as='p' size='xs' weight='bold'>{localize('Load Saved Strategy From This Device')}</Text>
                        <select className='admin-form__select' value='' onChange={event => {
                            const selected = deviceStrategies.find(strategy => strategy.id === event.target.value);
                            if (!selected) return;
                            setDraft(current => ({
                                ...current,
                                strategyJson: JSON.stringify(selected, null, 2),
                                title: current.title || `Strategy ${deviceStrategies.indexOf(selected) + 1}`,
                                content: current.content || describeStrategy(selected),
                            }));
                        }}>
                            <option value=''>{localize('Select a saved strategy')}</option>
                            {deviceStrategies.map((strategy, index) => <option key={strategy.id} value={strategy.id}>{`${index + 1}. ${describeStrategy(strategy).slice(0, 100)}`}</option>)}
                        </select>
                    </label>
                    <Input type='text' label={localize('Strategy Name')} value={draft.title} onChange={event => setDraft(current => ({ ...current, title: event.target.value }))} className='admin-form__input' required />
                    <label className='admin-form__field'>
                        <Text as='p' size='xs' weight='bold'>{localize('Public Description')}</Text>
                        <textarea className='admin-form__textarea' rows={5} value={draft.content} onChange={event => setDraft(current => ({ ...current, content: event.target.value }))} required />
                    </label>
                    <label className='admin-form__field'>
                        <Text as='p' size='xs' weight='bold'>{localize('Strategy Configuration')}</Text>
                        <textarea className='admin-form__textarea admin-guides__strategy-json' rows={10} value={draft.strategyJson} onChange={event => setDraft(current => ({ ...current, strategyJson: event.target.value }))} required />
                    </label>
                    <div className='admin-guides__notification-grid'>
                        <Input type='number' label={localize('Featured Order')} value={String(draft.featuredOrder)} onChange={event => setDraft(current => ({ ...current, featuredOrder: Number(event.target.value) }))} className='admin-form__input' />
                        <label className='admin-guides__publish-toggle'><input type='checkbox' checked={draft.isPublished} onChange={event => setDraft(current => ({ ...current, isPublished: event.target.checked }))} /><Text as='span' size='xs'>{localize('Published')}</Text></label>
                        <label className='admin-guides__publish-toggle'><input type='checkbox' checked={draft.isFeatured} onChange={event => setDraft(current => ({ ...current, isFeatured: event.target.checked }))} /><Text as='span' size='xs'>{localize('Star in Smart Trader Pro')}</Text></label>
                        <label className='admin-guides__publish-toggle'><input type='checkbox' checked={draft.isArchived} onChange={event => setDraft(current => ({ ...current, isArchived: event.target.checked }))} /><Text as='span' size='xs'>{localize('Archived')}</Text></label>
                    </div>
                </div>
                <div className='admin-form__actions'>
                    {editingId !== null && <Button text={localize('Cancel')} type='button' onClick={() => reset()} secondary large has_effect />}
                    <Button type='submit' text={editingId === null ? localize('Publish Strategy') : localize('Update Strategy')} primary large has_effect is_loading={isSaving} disabled={isSaving} />
                </div>
            </form>

            <div className='admin-guides__list'>
                <div className='admin-management__header'><Text as='h2' size='l' weight='bold' className='admin-management__title'>{localize('Recommended Strategies')}</Text></div>
                {isLoading ? <Text as='p'>{localize('Loading strategies...')}</Text> : recommendations.length === 0 ? <Text as='p'>{localize('No recommended strategies yet.')}</Text> : (
                    <div className='admin-guides__items'>
                        {recommendations.map(post => (
                            <article className='admin-guides__item' key={post.id}>
                                <div className='admin-guides__item-copy'>
                                    <div className='admin-guides__meta-row'>
                                        <span className='admin-guides__pill'>{post.is_published ? localize('Published') : localize('Hidden')}</span>
                                        {!post.strategy_json && <span className='admin-guides__pill admin-guides__pill--urgent'>{localize('Configuration required')}</span>}
                                        {post.is_featured && <span className='admin-guides__pill admin-guides__pill--important'>{localize('Smart Trader Pro')}</span>}
                                        {post.is_archived && <span className='admin-guides__pill'>{localize('Archived')}</span>}
                                    </div>
                                    <Text as='h3' size='s' weight='bold'>{post.title}</Text>
                                    <Text as='p' size='xs' color='less-prominent'>{post.content}</Text>
                                </div>
                                <div className='admin-management__actions'>
                                    <Button text={localize('Edit')} onClick={() => edit(post)} primary small has_effect />
                                    <Button text={post.is_featured ? localize('Unstar') : localize('Star')} onClick={() => void updatePost(post, { is_featured: !post.is_featured }, post.is_featured ? 'Strategy removed from Smart Trader Pro.' : 'Strategy added to Smart Trader Pro.')} secondary small has_effect disabled={!post.strategy_json && !post.is_featured} />
                                    <Button text={post.is_archived ? localize('Restore') : localize('Archive')} onClick={() => void updatePost(post, { is_archived: !post.is_archived, is_published: post.is_archived ? post.is_published : false }, post.is_archived ? 'Strategy restored.' : 'Strategy archived.')} secondary small has_effect />
                                    <Button text={localize('Delete')} onClick={() => void remove(post)} transparent small has_effect className='admin-management__delete-button' />
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};

export default RecommendedStrategiesManagement;
