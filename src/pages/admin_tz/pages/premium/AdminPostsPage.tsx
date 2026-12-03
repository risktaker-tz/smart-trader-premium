import { FormEvent, useCallback, useEffect, useState } from 'react';
import { localize } from '@deriv-com/translations';
import { adminPremiumPosts, TAdminPremiumPost, TPostPage, TPremiumPost } from '@/utils/premium/posts';
import '@/components/premium/premium-posts.scss';

type TPostDraft = {
    id?: string;
    version?: number;
    title: string;
    content: string;
    post_type: TPremiumPost['post_type'];
    priority: TPremiumPost['priority'];
    expires_at: string;
    is_published: boolean;
    is_welcome: boolean;
};

const emptyDraft: TPostDraft = {
    title: '',
    content: '',
    post_type: 'guide',
    priority: 'normal',
    expires_at: '',
    is_published: false,
    is_welcome: false,
};

const toLocalDateTime = (value: string | null) => {
    if (!value) return '';
    const date = new Date(value);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

const AdminPostsPage = () => {
    const [posts, setPosts] = useState<TAdminPremiumPost[]>([]);
    const [draft, setDraft] = useState<TPostDraft>(emptyDraft);
    const [page, setPage] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [status, setStatus] = useState('');

    const load = useCallback(async (target: number) => {
        setLoading(true);
        setError('');
        const result = await adminPremiumPosts<TPostPage<TAdminPremiumPost>>('list', { page: target });
        if (result.ok && result.data) {
            setPosts(result.data.posts);
            setHasMore(result.data.has_more);
            setPage(target);
        } else {
            setError(result.error || localize('Could not load posts.'));
        }
        setLoading(false);
    }, []);

    useEffect(() => {
        void load(0);
    }, [load]);

    const save = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setError('');
        setStatus('');
        const expiresAt = draft.expires_at ? new Date(draft.expires_at) : null;
        if (expiresAt && !Number.isFinite(expiresAt.getTime())) {
            setError(localize('Enter a valid expiration date.'));
            return;
        }
        const editing = posts.find(post => post.id === draft.id);
        const expires_at = editing && draft.expires_at === toLocalDateTime(editing.expires_at)
            ? editing.expires_at
            : expiresAt?.toISOString() ?? null;
        setSaving(true);
        const result = await adminPremiumPosts('save', { ...draft, expires_at });
        if (result.ok) {
            setDraft(emptyDraft);
            await load(draft.id ? page : 0);
            setStatus(draft.is_published ? localize('Published post saved.') : localize('Draft saved.'));
        } else {
            setError(result.error || localize('Could not save the post.'));
        }
        setSaving(false);
    };

    const remove = async (post: TAdminPremiumPost) => {
        if (!window.confirm(localize('Permanently delete this Premium post?'))) return;
        setSaving(true);
        setError('');
        setStatus('');
        const result = await adminPremiumPosts('delete', { id: post.id, version: post.version });
        if (result.ok) {
            if (draft.id === post.id) setDraft(emptyDraft);
            await load(posts.length === 1 ? Math.max(0, page - 1) : page);
            setStatus(localize('Post deleted.'));
        } else {
            setError(result.error || localize('Could not delete the post.'));
        }
        setSaving(false);
    };

    const startWelcomePost = () => {
        setDraft({
            ...emptyDraft,
            post_type: 'notification',
            priority: 'important',
            is_welcome: true,
            title: localize('Welcome to Smart Traders Premium'),
            content: localize('Welcome to Smart Traders Premium! Start with Premium Guides, check your Home notifications for platform updates, and explore the Trading Lab when you are ready.'),
        });
        setError('');
        setStatus('');
    };

    const busy = loading || saving;
    return (
        <section className='premium-posts'>
            <h2>{localize('Premium Posts')}</h2>
            <div className='premium-posts__actions'>
                <button type='button' disabled={busy} onClick={startWelcomePost}>{localize('Use welcome template')}</button>
            </div>
            {error && <p role='alert'>{error}</p>}
            {status && <p role='status'>{status}</p>}
            <form onSubmit={save}>
                <fieldset disabled={busy}>
                    <legend>{draft.is_welcome ? localize('Welcome notification') : draft.id ? localize('Edit post') : localize('New post')}</legend>
                    <label>
                        {localize('Type')}
                        <select disabled={draft.is_welcome} value={draft.post_type} onChange={event => setDraft({ ...draft, post_type: event.target.value as TPostDraft['post_type'] })}>
                            <option value='guide'>{localize('Guide')}</option>
                            <option value='notification'>{localize('Notification')}</option>
                        </select>
                    </label>
                    <label>
                        {draft.post_type === 'guide' ? localize('Title') : localize('Title (optional)')}
                        <input value={draft.title} maxLength={160} required={draft.post_type === 'guide'} onChange={event => setDraft({ ...draft, title: event.target.value })} />
                    </label>
                    <label>
                        {localize('Content')}
                        <textarea rows={6} required maxLength={8000} value={draft.content} onChange={event => setDraft({ ...draft, content: event.target.value })} />
                    </label>
                    <label>
                        {localize('Priority')}
                        <select value={draft.priority} onChange={event => setDraft({ ...draft, priority: event.target.value as TPostDraft['priority'] })}>
                            <option value='normal'>{localize('Normal')}</option>
                            <option value='important'>{localize('Important')}</option>
                            <option value='urgent'>{localize('Urgent')}</option>
                        </select>
                    </label>
                    <label>
                        {localize('Expires at (local time, optional)')}
                        <input type='datetime-local' value={draft.expires_at} onChange={event => setDraft({ ...draft, expires_at: event.target.value })} />
                    </label>
                    <label className='premium-posts__checkbox'>
                        <input type='checkbox' checked={draft.is_published} onChange={event => setDraft({ ...draft, is_published: event.target.checked })} />
                        {localize('Publish to Premium members')}
                    </label>
                    <div className='premium-posts__actions'>
                        <button type='submit'>{localize('Save post')}</button>
                        {(draft.id || draft.is_welcome) && <button type='button' onClick={() => setDraft(emptyDraft)}>{localize('Cancel')}</button>}
                    </div>
                </fieldset>
            </form>
            <div className='premium-posts__actions'>
                <h3>{localize('Manage posts')}</h3>
                <button type='button' disabled={busy} onClick={() => void load(page)}>{localize('Refresh')}</button>
            </div>
            {loading && <p role='status'>{localize('Loading posts…')}</p>}
            {!loading && !error && posts.length === 0 && <p>{localize('No Premium posts yet.')}</p>}
            {posts.map(post => (
                <article key={post.id}>
                    <h4>{post.title}</h4>
                    <p>{post.is_welcome ? localize('Welcome notification') : post.post_type === 'guide' ? localize('Guide') : localize('Notification')} · {
                        !post.is_published ? localize('Draft') :
                            post.expires_at && Date.parse(post.expires_at) <= Date.now() ? localize('Expired') : localize('Published')
                    }</p>
                    <div className='premium-posts__actions'>
                        <button type='button' disabled={busy} onClick={() => setDraft({ ...post, expires_at: toLocalDateTime(post.expires_at) })}>{localize('Edit')}</button>
                        <button type='button' disabled={busy} onClick={() => void remove(post)}>{localize('Delete')}</button>
                    </div>
                </article>
            ))}
            <div className='premium-posts__actions'>
                {page > 0 && <button type='button' disabled={busy} onClick={() => void load(page - 1)}>{localize('Previous')}</button>}
                {hasMore && <button type='button' disabled={busy} onClick={() => void load(page + 1)}>{localize('Next')}</button>}
            </div>
        </section>
    );
};

export default AdminPostsPage;
