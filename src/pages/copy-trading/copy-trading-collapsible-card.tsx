import React, { useState } from 'react';
import classNames from 'classnames';
import Icon from '@/components/shared_ui/icon/icon';

type CopyTradingCollapsibleCardProps = {
    title: React.ReactNode;
    ariaLabel?: string;
    /** Always-visible compact summary rendered in the header — key numbers
     * stay readable even while the card is folded. */
    headerSummary?: React.ReactNode;
    /** Default false: every activity card starts FOLDED and can be unfolded
     * and folded back by the user. */
    defaultOpen?: boolean;
    // When provided, the folded/unfolded state is remembered in localStorage
    // under this key (first visit falls back to defaultOpen).
    persistenceKey?: string;
    bodyClassName?: string;
    children: React.ReactNode;
};

/**
 * One activity control = one card, matching the Trading Lab's collapsible
 * card UX: the header is the toggle, the body mounts ONLY while unfolded
 * (lazy — a folded card performs zero work and issues zero requests), and
 * the fold state can persist across visits.
 */
const CopyTradingCollapsibleCard = ({
    title,
    ariaLabel,
    headerSummary,
    defaultOpen = false,
    persistenceKey,
    bodyClassName,
    children,
}: CopyTradingCollapsibleCardProps) => {
    const [open, setOpen] = useState(() => {
        if (!persistenceKey) return defaultOpen;
        try {
            const stored = window.localStorage.getItem(persistenceKey);
            return stored === null ? defaultOpen : stored === '1';
        } catch {
            return defaultOpen;
        }
    });
    const toggleOpen = () => {
        const next = !open;
        setOpen(next);
        if (persistenceKey) {
            try {
                window.localStorage.setItem(persistenceKey, next ? '1' : '0');
            } catch {
                /* best-effort — the toggle still applies */
            }
        }
    };
    const accessibleLabel = ariaLabel || (typeof title === 'string' ? title : 'section');

    return (
        <section className='copy-trading__fold-card'>
            <button
                type='button'
                className='copy-trading__fold-card-head'
                aria-expanded={open}
                aria-label={`${open ? 'Collapse' : 'Expand'} ${accessibleLabel}`}
                onClick={toggleOpen}
            >
                <span className='copy-trading__fold-card-heading'>
                    <span className='copy-trading__fold-card-title'>{title}</span>
                    {headerSummary && <span className='copy-trading__fold-card-summary'>{headerSummary}</span>}
                </span>
                <Icon
                    icon='IcChevronDown'
                    className={classNames('copy-trading__fold-card-chevron', {
                        'copy-trading__fold-card-chevron--open': open,
                    })}
                />
            </button>
            {open && <div className={classNames('copy-trading__fold-card-body', bodyClassName)}>{children}</div>}
        </section>
    );
};

export default CopyTradingCollapsibleCard;
