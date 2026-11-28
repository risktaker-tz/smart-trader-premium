import React, { useEffect, useMemo, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { botNotification } from '@/components/bot-notification/bot-notification';
import Button from '@/components/shared_ui/button';
import Input from '@/components/shared_ui/input';
import Text from '@/components/shared_ui/text';
import { fetchAdminGuides, getNextAdminGuideId, saveAdminGuides, TAdminGuide } from '@/utils/supabase/adminGuides';
import { localize } from '@deriv-com/translations';
import '../admin.scss';

type TAdminPostDraft = Omit<TAdminGuide, 'created_at' | 'updated_at'>;

const createEmptyGuide = (guides: TAdminGuide[]): TAdminPostDraft => ({
    id: getNextAdminGuideId(guides),
    title: '',
    content: '',
    post_type: 'guide',
    priority: 'normal',
    expires_at: null,
    is_published: true,
});

const createNotificationTitle = (content: string) => {
    const trimmedContent = content.trim().replace(/\s+/g, ' ');
    if (!trimmedContent) return localize('Smart Traders Update');
    return trimmedContent.length > 64 ? `${trimmedContent.slice(0, 61)}...` : trimmedContent;
};

const AdminGuidesManagement = observer(() => {
    const [guides, setGuides] = useState<TAdminGuide[]>([]);
    const [draft, setDraft] = useState<TAdminPostDraft>(() => createEmptyGuide([]));
    const [editingGuideId, setEditingGuideId] = useState<number | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);

    const sortedGuides = useMemo(() => guides.filter(guide => guide.post_type !== 'strategy').sort((first, second) => second.id - first.id), [guides]);
    const isNotification = draft.post_type === 'notification';

    const loadGuides = async () => {
        setIsLoading(true);
        try {
            const loadedGuides = await fetchAdminGuides();
            setGuides(loadedGuides);
            setDraft(createEmptyGuide(loadedGuides));
        } catch (error) {
            console.error('Failed to load admin posts:', error);
            botNotification(localize('Failed to load admin posts.'), undefined, { className: 'error-toast' });
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        loadGuides();
    }, []);

    const resetDraft = (nextGuides = guides) => {
        setEditingGuideId(null);
        setDraft(createEmptyGuide(nextGuides));
    };

    const handleSave = async (event: React.FormEvent) => {
        event.preventDefault();
        const isDraftNotification = draft.post_type === 'notification';
        const title = isDraftNotification ? draft.title.trim() || createNotificationTitle(draft.content) : draft.title.trim();
        const content = draft.content.trim();

        if (!content || (!isDraftNotification && !title)) {
            botNotification(localize(isDraftNotification ? 'Please add a notification message.' : 'Please add both a title and content.'), undefined, {
                className: 'error-toast',
            });
            return;
        }

        setIsSaving(true);
        try {
            const now = new Date().toISOString();
            const nextGuide: TAdminGuide = {
                id: draft.id,
                title,
                content,
                post_type: draft.post_type,
                priority: draft.priority,
                expires_at: draft.expires_at || null,
                is_published: draft.is_published,
                created_at: guides.find(guide => guide.id === draft.id)?.created_at || now,
                updated_at: now,
            };
            const nextGuides =
                editingGuideId === null
                    ? [nextGuide, ...guides]
                    : guides.map(guide => (guide.id === editingGuideId ? nextGuide : guide));

            const saved = await saveAdminGuides(nextGuides);
            if (!saved) throw new Error('Post save failed');

            setGuides(nextGuides);
            resetDraft(nextGuides);
            botNotification(localize('Admin post saved successfully.'), undefined, { className: 'success-toast' });
        } catch (error) {
            console.error('Failed to save admin post:', error);
            botNotification(localize('Failed to save admin post.'), undefined, { className: 'error-toast' });
        } finally {
            setIsSaving(false);
        }
    };

    const handleEdit = (guide: TAdminGuide) => {
        setEditingGuideId(guide.id);
        setDraft({
            id: guide.id,
            title: guide.title,
            content: guide.content,
            post_type: guide.post_type,
            priority: guide.priority,
            expires_at: guide.expires_at,
            is_published: guide.is_published,
        });
    };

    const handleDelete = async (guide: TAdminGuide) => {
        if (!confirm(localize('Delete this admin post?'))) return;

        setIsSaving(true);
        try {
            const nextGuides = guides.filter(currentGuide => currentGuide.id !== guide.id);
            const saved = await saveAdminGuides(nextGuides);
            if (!saved) throw new Error('Post delete failed');

            setGuides(nextGuides);
            resetDraft(nextGuides);
            botNotification(localize('Admin post deleted successfully.'), undefined, { className: 'success-toast' });
        } catch (error) {
            console.error('Failed to delete admin post:', error);
            botNotification(localize('Failed to delete admin post.'), undefined, { className: 'error-toast' });
        } finally {
            setIsSaving(false);
        }
    };

    const handleTogglePublished = async (guide: TAdminGuide) => {
        setIsSaving(true);
        try {
            const nextGuides = guides.map(currentGuide =>
                currentGuide.id === guide.id ? { ...currentGuide, is_published: !currentGuide.is_published } : currentGuide
            );
            const saved = await saveAdminGuides(nextGuides);
            if (!saved) throw new Error('Post status update failed');
            setGuides(nextGuides);
        } catch (error) {
            console.error('Failed to update admin post status:', error);
            botNotification(localize('Failed to update post status.'), undefined, { className: 'error-toast' });
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div className='admin-guides'>
            <form className='admin-form admin-guides__form' onSubmit={handleSave}>
                <div className='admin-form__section'>
                    <Text as='h2' size='m' weight='bold' className='admin-form__section-title'>
                        {editingGuideId === null ? localize('Add Admin Post') : localize('Edit Admin Post')}
                    </Text>
                    <Input
                        type='text'
                        label={localize(isNotification ? 'Notification ID' : 'Guide ID')}
                        value={String(draft.id)}
                        disabled
                        className='admin-form__input'
                    />
                    <label className='admin-form__field'>
                        <Text as='p' size='xs' weight='bold'>
                            {localize('Post Type')}
                        </Text>
                        <select
                            className='admin-form__select'
                            value={draft.post_type}
                            onChange={event =>
                                setDraft(previousDraft => ({
                                    ...previousDraft,
                                    post_type: event.target.value === 'notification'
                                        ? 'notification'
                                        : 'guide',
                                }))
                            }
                        >
                            <option value='guide'>{localize('Guide')}</option>
                            <option value='notification'>{localize('Notification')}</option>
                        </select>
                    </label>
                    <Input
                        type='text'
                        label={localize(isNotification ? 'Notification Title' : 'Guide Title')}
                        value={draft.title}
                        onChange={event => setDraft(previousDraft => ({ ...previousDraft, title: event.target.value }))}
                        placeholder={localize(isNotification
                            ? 'Example: New Trading Lab update available'
                            : 'Example: How to use the newest hedge bot')}
                        className='admin-form__input'
                        required={!isNotification}
                    />
                    <label className='admin-form__field'>
                        <Text as='p' size='xs' weight='bold'>
                            {localize(isNotification ? 'Notification Message' : 'Guide Content')}
                        </Text>
                        <textarea
                            className='admin-form__textarea'
                            value={draft.content}
                            onChange={event => setDraft(previousDraft => ({ ...previousDraft, content: event.target.value }))}
                            placeholder={localize(
                                isNotification
                                    ? 'Write a short update users can read from the bell.'
                                    : 'Write the full guide that public users should see.'
                            )}
                            rows={isNotification ? 4 : 8}
                        />
                    </label>
                    {isNotification && (
                        <div className='admin-guides__notification-grid'>
                            <label className='admin-form__field'>
                                <Text as='p' size='xs' weight='bold'>
                                    {localize('Priority')}
                                </Text>
                                <select
                                    className='admin-form__select'
                                    value={draft.priority}
                                    onChange={event =>
                                        setDraft(previousDraft => ({
                                            ...previousDraft,
                                            priority:
                                                event.target.value === 'urgent'
                                                    ? 'urgent'
                                                    : event.target.value === 'important'
                                                    ? 'important'
                                                    : 'normal',
                                        }))
                                    }
                                >
                                    <option value='normal'>{localize('Normal')}</option>
                                    <option value='important'>{localize('Important')}</option>
                                    <option value='urgent'>{localize('Urgent')}</option>
                                </select>
                            </label>
                            <label className='admin-form__field'>
                                <Text as='p' size='xs' weight='bold'>
                                    {localize('Expires At')}
                                </Text>
                                <input
                                    className='admin-form__select'
                                    type='datetime-local'
                                    value={draft.expires_at ? draft.expires_at.slice(0, 16) : ''}
                                    onChange={event =>
                                        setDraft(previousDraft => ({
                                            ...previousDraft,
                                            expires_at: event.target.value ? new Date(event.target.value).toISOString() : null,
                                        }))
                                    }
                                />
                            </label>
                        </div>
                    )}
                    <label className='admin-guides__publish-toggle'>
                        <input
                            type='checkbox'
                            checked={draft.is_published}
                            onChange={event =>
                                setDraft(previousDraft => ({ ...previousDraft, is_published: event.target.checked }))
                            }
                        />
                        <Text as='span' size='xs'>
                            {localize('Published and visible to users')}
                        </Text>
                    </label>
                </div>
                <div className='admin-form__actions'>
                    {editingGuideId !== null && (
                        <Button text={localize('Cancel')} type='button' onClick={() => resetDraft()} secondary large has_effect />
                    )}
                    <Button
                        type='submit'
                        text={editingGuideId === null ? localize('Publish Post') : localize('Update Post')}
                        primary
                        large
                        has_effect
                        is_loading={isSaving}
                        disabled={isSaving}
                    />
                </div>
            </form>

            <div className='admin-guides__list'>
                <div className='admin-management__header'>
                    <Text as='h2' size='l' weight='bold' className='admin-management__title'>
                        {localize('Admin Posts')}
                    </Text>
                </div>
                {isLoading ? (
                    <div className='admin-management__loading'>
                        <Text as='p'>{localize('Loading posts...')}</Text>
                    </div>
                ) : sortedGuides.length === 0 ? (
                    <div className='admin-management__empty'>
                        <Text as='p'>{localize('No admin posts published yet.')}</Text>
                    </div>
                ) : (
                    <div className='admin-guides__items'>
                        {sortedGuides.map(guide => (
                            <article className='admin-guides__item' key={guide.id}>
                                <div className='admin-guides__item-copy'>
                                    <div className='admin-guides__meta-row'>
                                        <Text as='p' size='xs' color='less-prominent'>
                                            {localize('{{ type }} No. {{ id }}', {
                                                type: guide.post_type === 'notification'
                                                    ? localize('Notification')
                                                    : guide.post_type === 'strategy' ? localize('Trading Lab Strategy') : localize('Guide'),
                                                id: guide.id,
                                            })}
                                        </Text>
                                        <span className={`admin-guides__pill admin-guides__pill--${guide.priority}`}>
                                            {guide.priority}
                                        </span>
                                        {!guide.is_published && <span className='admin-guides__pill'>{localize('Hidden')}</span>}
                                    </div>
                                    <Text as='h3' size='s' weight='bold'>
                                        {guide.title}
                                    </Text>
                                    <Text as='p' size='xs' color='less-prominent'>
                                        {guide.content}
                                    </Text>
                                </div>
                                <div className='admin-management__actions'>
                                    <Button text={localize('Edit')} onClick={() => handleEdit(guide)} primary small has_effect />
                                    <Button
                                        text={guide.is_published ? localize('Hide') : localize('Show')}
                                        onClick={() => handleTogglePublished(guide)}
                                        secondary
                                        small
                                        has_effect
                                    />
                                    <Button
                                        text={localize('Delete')}
                                        onClick={() => handleDelete(guide)}
                                        transparent
                                        small
                                        has_effect
                                        className='admin-management__delete-button'
                                    />
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
});

export default AdminGuidesManagement;
