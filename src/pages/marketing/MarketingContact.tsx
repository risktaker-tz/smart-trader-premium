import { useEffect, useState } from 'react';
import { PremiumContactIcon, type TPublicContactChannel } from '@/components/premium/PremiumContactIcon';

const BASE = process.env.PREMIUM_BASE_PATH || '/premium';


/**
 * Public Contact — administrator-published channels only, in admin order.
 * Empty state stays honest: no invented numbers or links.
 */
const MarketingContact = () => {
    const [channels, setChannels] = useState<TPublicContactChannel[] | null>(null);
    const [error, setError] = useState(false);

    useEffect(() => {
        let mounted = true;
        fetch(`${BASE}/api/premium/contacts`)
            .then(response => {
                if (!response.ok) throw new Error('unavailable');
                return response.json();
            })
            .then(data => {
                if (mounted) setChannels(data?.channels || []);
            })
            .catch(() => {
                if (mounted) setError(true);
            });
        return () => {
            mounted = false;
        };
    }, []);

    const ordered = [...(channels || [])].sort((a, b) => (a.featured && a.type === 'whatsapp' ? -1 : 0) - (b.featured && b.type === 'whatsapp' ? -1 : 0));
    const featured = ordered.find(c => c.featured && c.type === 'whatsapp');
    const rest = ordered.filter(c => c !== featured);

    return (
                    <main className='mkt-page' data-reveal>
                <p className='mkt-eyebrow'>Contact</p>
                <h1 className='mkt-title'>Reach the administrator directly.</h1>
                <p className='mkt-lede'>
                    Membership questions, payment arrangements and access codes are handled personally. Only
                    channels the administrator has published appear here.
                </p>

                {channels === null && !error && (
                    <p className='mkt-muted' style={{ marginTop: 24 }} role='status'>Loading published channels…</p>
                )}

                {error && (
                    <p className='mkt-muted' style={{ marginTop: 24 }} role='status'>
                        Contact channels are temporarily unavailable. Please try again shortly.
                    </p>
                )}

                {channels !== null && !error && channels.length === 0 && (
                    <p className='mkt-muted' style={{ marginTop: 24 }} role='status'>
                        No contact channels are published at the moment. Please check back soon, or start your
                        application and the administrator will follow up by email.
                    </p>
                )}

                {featured && (
                    <div className='mkt-contact-grid'>
                        <a
                            className='mkt-contact-card mkt-contact-card--featured'
                            href={featured.href}
                            target={featured.href.startsWith('http') ? '_blank' : undefined}
                            rel='noopener noreferrer'
                        >
                            <span className='mkt-contact-card__icon'><PremiumContactIcon type={featured.type} icon={featured.icon} image={featured.icon_image} /></span>
                            <span>
                                <strong>{featured.label}</strong>
                                <span>{featured.description || 'Featured channel — typically the fastest response.'}</span>
                            </span>
                        </a>
                    </div>
                )}

                {rest.length > 0 && (
                    <div className='mkt-contact-grid'>
                        {rest.map(channel => (
                            <a
                                key={channel.id}
                                className='mkt-contact-card'
                                href={channel.href}
                                target={channel.href.startsWith('http') ? '_blank' : undefined}
                                rel='noopener noreferrer'
                            >
                                <span className='mkt-contact-card__icon'><PremiumContactIcon type={channel.type} icon={channel.icon} image={channel.icon_image} /></span>
                                <span>
                                    <strong>{channel.label}</strong>
                                    <span>{channel.description || channel.href.replace(/^mailto:/, '').replace(/^tel:/, '')}</span>
                                </span>
                            </a>
                        ))}
                    </div>
                )}

                <section className='mkt-section'>
                    <h2>Not a member yet?</h2>
                    <p className='mkt-muted'>
                        Start with an application — registration takes an email and a password, and you can
                        complete payment arrangements afterwards.
                    </p>
                    <div className='mkt-hero__ctas'>
                        <a className='mkt-btn mkt-btn--primary' href={`${BASE}/apply`}>Apply for Access</a>
                        <a className='mkt-btn mkt-btn--ghost' href={`${BASE}/how-it-works`}>How It Works</a>
                    </div>
                </section>
            </main>
            );
};

export default MarketingContact;
