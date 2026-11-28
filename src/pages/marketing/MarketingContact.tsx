import { useEffect, useState } from 'react';
import {
    Facebook, Globe, Instagram, Link2, Mail, MessageCircle, Music2,
    Phone, Send, Twitter, Youtube,
} from 'lucide-react';
import MarketingLayout from './MarketingLayout';

const BASE = process.env.PREMIUM_BASE_PATH || '/premium';

type TChannel = {
    id: string;
    type: string;
    label: string;
    description: string | null;
    href: string;
    icon: string | null;
    featured: boolean;
};

const ChannelIcon = ({ type }: { type: string }) => {
    const size = 20;
    const props = { size, 'aria-hidden': true as const };
    switch (type) {
        case 'whatsapp': return <MessageCircle {...props} />;
        case 'telegram': return <Send {...props} />;
        case 'phone': return <Phone {...props} />;
        case 'email': return <Mail {...props} />;
        case 'facebook': return <Facebook {...props} />;
        case 'instagram': return <Instagram {...props} />;
        case 'youtube': return <Youtube {...props} />;
        case 'tiktok': return <Music2 {...props} />;
        case 'x': return <Twitter {...props} />;
        case 'custom': return <Link2 {...props} />;
        default: return <Globe {...props} />;
    }
};

/**
 * Public Contact — administrator-published channels only, in admin order.
 * Empty state stays honest: no invented numbers or links.
 */
const MarketingContact = () => {
    const [channels, setChannels] = useState<TChannel[] | null>(null);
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
        <MarketingLayout>
            <main className='mkt-page'>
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
                            <span className='mkt-contact-card__icon'><ChannelIcon type={featured.type} /></span>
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
                                <span className='mkt-contact-card__icon'><ChannelIcon type={channel.type} /></span>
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
        </MarketingLayout>
    );
};

export default MarketingContact;
