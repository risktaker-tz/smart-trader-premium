import { useEffect, useState } from 'react';
import { localize } from '@deriv-com/translations';
import { fetchPremiumPosts, TPremiumPost } from '@/utils/premium/posts';
import './premium-posts.scss';

const PremiumPostsFeed = ({ type = 'guide' }: { type?: TPremiumPost['post_type'] }) => {
    const [posts, setPosts] = useState<TPremiumPost[]>([]);
    const [page, setPage] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let active = true;
        setLoading(true);
        setError('');
        void fetchPremiumPosts(type, page).then(result => {
            if (!active) return;
            if (result.ok && result.data) {
                setPosts(result.data.posts);
                setHasMore(result.data.has_more);
            } else {
                setPosts([]);
                setHasMore(false);
                setError(result.error || localize('Could not load Premium posts.'));
            }
            setLoading(false);
        });
        return () => { active = false; };
    }, [type, page, attempt]);

    return (
        <section className='premium-posts'>
            <h2>{type === 'guide' ? localize('Premium Guides') : localize('Premium Notifications')}</h2>
            {loading && <p role='status'>{localize('Loading posts…')}</p>}
            {!loading && error && (
                <div className='premium-posts__actions'>
                    <p role='alert'>{error}</p>
                    <button type='button' onClick={() => setAttempt(value => value + 1)}>{localize('Retry')}</button>
                </div>
            )}
            {!loading && !error && (
                <>
                    {posts.length === 0 && <p>{localize('No posts are available yet.')}</p>}
                    {posts.map((post, index) => (
                        <article key={post.id}>
                            {type === 'guide' && <p>{localize('Guide No. {{ id }}', { id: page * 25 + index + 1 })}</p>}
                            <h3>{post.title}</h3>
                            {post.priority !== 'normal' && <strong>{post.priority === 'urgent' ? localize('Urgent') : localize('Important')}</strong>}
                            <p className='premium-posts__content'>{post.content}</p>
                        </article>
                    ))}
                </>
            )}
            <div className='premium-posts__actions'>
                {page > 0 && <button disabled={loading} type='button' onClick={() => setPage(value => value - 1)}>{localize('Previous')}</button>}
                {hasMore && <button disabled={loading} type='button' onClick={() => setPage(value => value + 1)}>{localize('Next')}</button>}
            </div>
        </section>
    );
};

export default PremiumPostsFeed;
