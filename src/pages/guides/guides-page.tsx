import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { localize } from '@deriv-com/translations';
import { fetchAdminGuides, getPublishedGuides, type TAdminGuide } from '@/utils/supabase/adminGuides';
import '../free-bots/free-bots.scss';
import './guides-page.scss';

const GuidesPage = () => {
    const [guides, setGuides] = useState<TAdminGuide[] | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let mounted = true;
        void fetchAdminGuides().then(
            posts => { if (mounted) setGuides(getPublishedGuides(posts)); },
            () => { if (mounted) setFailed(true); }
        );
        return () => { mounted = false; };
    }, []);

    return (
        <main className='free-bots premium-guides'>
            <Link to='/'>{localize('Back to Home')}</Link>
            <section className='free-bots__guides' aria-labelledby='premium-guides-title'>
                <div className='free-bots__header'>
                    <h1 id='premium-guides-title' className='free-bots__title'>{localize('Guides')}</h1>
                </div>
                {failed && <p role='alert'>{localize('Guides could not be loaded.')}</p>}
                {!failed && guides === null && <p role='status'>{localize('Loading admin guides...')}</p>}
                {guides?.length === 0 && (
                    <div className='free-bots__empty free-bots__empty--guides'>
                        <p className='free-bots__empty-text'>{localize('No admin posts are available yet. Please check back later.')}</p>
                    </div>
                )}
                {guides && guides.length > 0 && (
                    <div className='free-bots__guides-grid'>
                        {guides.map((guide, index) => (
                            <article className='free-bots__guide-card' key={guide.id}>
                                <p className='free-bots__guide-id'>{localize('Guide No. {{ id }}', { id: index + 1 })}</p>
                                <h2 className='free-bots__guide-title'>{guide.title}</h2>
                                <p className='free-bots__guide-content'>{guide.content}</p>
                            </article>
                        ))}
                    </div>
                )}
            </section>
        </main>
    );
};

export default GuidesPage;
