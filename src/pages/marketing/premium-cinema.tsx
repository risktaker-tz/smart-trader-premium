import { useEffect, useRef } from 'react';
import { BadgeCheck, ChartNoAxesCombined, CloudLightning, ShieldCheck, UserRoundCheck } from 'lucide-react';
import './premium-cinema.scss';

const BASE = process.env.PREMIUM_BASE_PATH || '/premium';
const TRANSPARENT_MARK = `${BASE}/custom-logos/gilded-porcelain-full-transparent.png`;

const BENEFITS = [
    { label: 'Approved strategy tools', Icon: ChartNoAxesCombined },
    { label: 'Offline-capable automation on eligible long-duration contracts', Icon: CloudLightning },
    { label: 'Administrator-verified access codes on every account', Icon: ShieldCheck },
    { label: 'Members trade through their own authorized Deriv account.', Icon: UserRoundCheck },
];

const useCinemaPlayback = <T extends HTMLElement>() => {
    const ref = useRef<T>(null);

    useEffect(() => {
        const node = ref.current;
        if (!node) return;
        let visible = !('IntersectionObserver' in window);
        const update = () => {
            if (visible) node.dataset.cinemaStarted = 'true';
            node.dataset.cinemaPlaying = visible && document.visibilityState !== 'hidden' ? 'true' : 'false';
        };
        const observer = !visible
            ? new IntersectionObserver(
                  entries => {
                      visible = entries.some(entry => entry.isIntersecting);
                      update();
                  },
                  { threshold: 0.15 }
              )
            : null;
        observer?.observe(node);
        document.addEventListener('visibilitychange', update);
        update();
        return () => {
            observer?.disconnect();
            document.removeEventListener('visibilitychange', update);
        };
    }, []);

    return ref;
};

export const PremiumVerificationBadge = () => {
    const ref = useCinemaPlayback<HTMLSpanElement>();
    return (
        <span ref={ref} className='mkt-eyebrow mkt-cinema mkt-cinema--verification'>
            <BadgeCheck size={18} aria-hidden='true' />
            <span>Automated Deriv trading · Administrator-verified</span>
        </span>
    );
};

export const PremiumMembersCinema = () => {
    const ref = useCinemaPlayback<HTMLElement>();
    return (
        <article
            ref={ref}
            className='mkt-hero__art mkt-cinema mkt-cinema--members'
            aria-label='Smart Traders Premium membership benefits'
        >
            <div className='mkt-hero__panel-head'>
                <img className='mkt-cinema__logo' src={TRANSPARENT_MARK} alt='' aria-hidden='true' />
                <div className='mkt-hero__panel-id'>
                    <strong>Smart Traders Premium</strong>
                    <span>Members-only trading workspace</span>
                </div>
                <span className='mkt-hero__panel-chip mkt-cinema__seal'>
                    <BadgeCheck size={14} aria-hidden='true' />
                    Members
                </span>
            </div>
            <ul className='mkt-hero__panel-list'>
                {BENEFITS.map(({ label, Icon }) => (
                    <li className='mkt-cinema__benefit' key={label}>
                        <span className='mkt-cinema__benefit-icon' aria-hidden='true'>
                            <Icon size={19} />
                        </span>
                        <span>{label}</span>
                    </li>
                ))}
            </ul>
        </article>
    );
};
