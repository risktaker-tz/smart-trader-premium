import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslations } from '@deriv-com/translations';
import { fetchAdminGuides, getNextAdminGuideId, getPublishedStrategyPosts, saveAdminGuides } from '@/utils/supabase/adminGuides';
import '@/components/premium/premium.scss';

const PremiumStrategiesPage = () => {
    const { localize } = useTranslations();
    const [posts, setPosts] = useState<Awaited<ReturnType<typeof fetchAdminGuides>>>([]);
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const publishing = useRef(false);

    useEffect(() => {
        let active = true;
        fetchAdminGuides()
            .then(current => { if (active && !publishing.current) setPosts(current); })
            .catch(() => { if (active) setError(localize('Could not load strategies.')); });
        return () => { active = false; };
    }, [localize]);

    const publish = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (publishing.current || !title.trim() || !description.trim()) return;

        publishing.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const current = await fetchAdminGuides();
            const now = new Date().toISOString();
            const next: typeof current = [...current, {
                id: getNextAdminGuideId(current),
                title: title.trim(),
                content: description.trim(),
                post_type: 'strategy',
                created_at: now,
                updated_at: now,
                priority: 'normal',
                expires_at: null,
                is_published: true,
            }];
            if (!(await saveAdminGuides(next))) throw new Error('Publish failed');
            setPosts(next);
            setTitle('');
            setDescription('');
            setNotice(localize('Strategy published.'));
        } catch {
            setError(localize('Could not publish the strategy. Please try again.'));
        } finally {
            publishing.current = false;
            setBusy(false);
        }
    };

    return (
        <div className='premium-page'>
            <div className='premium-page__header'><h2>{localize('Strategies')}</h2></div>
            {error && <p className='premium-alert premium-alert--error' role='alert'>{error}</p>}
            {notice && <p className='premium-alert premium-alert--info' role='status'>{notice}</p>}
            <form className='premium-section' onSubmit={publish}>
                <div className='premium-filters'>
                    <label>
                        {localize('Strategy name')}
                        <input required maxLength={120} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} />
                    </label>
                    <label>
                        {localize('Strategy description')}
                        <textarea required rows={4} maxLength={6000} value={description} disabled={busy} onChange={event => setDescription(event.target.value)} />
                    </label>
                    <button className='premium-btn premium-btn--primary' type='submit' disabled={busy || !title.trim() || !description.trim()}>
                        {localize('Publish')}
                    </button>
                </div>
            </form>
            {getPublishedStrategyPosts(posts).map(post => (
                <article className='premium-section' key={post.id}>
                    <h3>{post.title}</h3>
                    <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{post.content}</p>
                </article>
            ))}
        </div>
    );
};

export default PremiumStrategiesPage;
