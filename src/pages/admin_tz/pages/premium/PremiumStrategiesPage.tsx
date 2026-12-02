import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslations } from '@deriv-com/translations';
import { fetchPublishedStrategies, premiumAdminAction, TPublishedStrategy } from '@/utils/premium/api';
import '@/components/premium/premium.scss';

const PremiumStrategiesPage = () => {
    const { localize } = useTranslations();
    const [posts, setPosts] = useState<TPublishedStrategy[]>([]);
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const publishing = useRef(false);

    useEffect(() => {
        let active = true;
        fetchPublishedStrategies()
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
            const response = await premiumAdminAction<{ strategies: TPublishedStrategy[] }>('strategy_publish', {
                title: title.trim(),
                description: description.trim(),
            });
            if (!response.ok || !response.data) throw new Error(response.error || 'Could not publish strategy.');
            setPosts(response.data.strategies);
            setTitle('');
            setDescription('');
            setNotice(localize('Strategy published.'));
        } catch (error) {
            setError(error instanceof Error ? error.message : localize('Could not publish the strategy.'));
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
            {posts.map(post => (
                <article className='premium-section' key={post.id}>
                    <h3>{post.title}</h3>
                    <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{post.content}</p>
                </article>
            ))}
        </div>
    );
};

export default PremiumStrategiesPage;
