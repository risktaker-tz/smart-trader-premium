import React, { useEffect, useState } from 'react';
import { APP_SETTINGS_CHANGED_EVENT } from '@/utils/supabase/appSettings';
import {
    getCommunityLinkHref,
    getCommunityLinkLabel,
    getCommunityLinks,
    getDefaultCommunityLinkType,
    LINK_TYPE_CONFIG,
    PLATFORM_CONFIG,
    TCommunityLink,
} from '@/utils/supabase/communityLinks';
import { useTranslations } from '@deriv-com/translations';
import Modal from '../shared_ui/modal';
import Text from '../shared_ui/text';
import './community-modal.scss';

type TCommunityModalProps = {
    is_open: boolean;
    onClose: () => void;
};

const CommunityModal = ({ is_open, onClose }: TCommunityModalProps) => {
    const { localize } = useTranslations();
    const [links, setLinks] = useState<TCommunityLink[]>([]);
    const [loading, setLoading] = useState(true);

    const fetchLinks = React.useCallback(async () => {
        setLoading(true);
        try {
            const data = await getCommunityLinks();
            setLinks(data);
        } catch (error) {
            console.error('Failed to fetch community links:', error);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (is_open) void fetchLinks();
    }, [fetchLinks, is_open]);

    useEffect(() => {
        const handleSettingsChanged = (event: Event) => {
            const key = (event as CustomEvent<{ key?: string }>).detail?.key;
            if (is_open && (!key || key === 'community_links')) void fetchLinks();
        };
        window.addEventListener(APP_SETTINGS_CHANGED_EVENT, handleSettingsChanged);
        return () => window.removeEventListener(APP_SETTINGS_CHANGED_EVENT, handleSettingsChanged);
    }, [fetchLinks, is_open]);

    return (
        <Modal
            className='community-modal'
            is_open={is_open}
            toggleModal={onClose}
            title={localize('Community')}
            has_close_icon
        >
            <div className='community-modal__content'>
                {loading ? (
                    <div className='community-modal__loading'>
                        <Text size='xs'>{localize('Loading...')}</Text>
                    </div>
                ) : links.length > 0 ? (
                    links.map(link => {
                        const platformConfig = PLATFORM_CONFIG[link.platform];
                        const href = getCommunityLinkHref(link);
                        return (
                            <a
                                key={link.id}
                                className='community-modal__item'
                                href={href || undefined}
                                target={href ? '_blank' : undefined}
                                rel={href ? 'noopener noreferrer' : undefined}
                                aria-disabled={!href}
                                onClick={event => {
                                    if (!href) event.preventDefault();
                                }}
                            >
                                <div
                                    className={`community-modal__icon-wrapper community-modal__icon-wrapper--${link.platform}`}
                                >
                                    {link.icon_url ? (
                                        <img className='community-modal__custom-icon' src={link.icon_url} alt='' />
                                    ) : (
                                        <i className={`${platformConfig.icon} community-modal__icon`}></i>
                                    )}
                                    <span className='community-modal__type-icon' aria-hidden='true'>
                                        <i
                                            className={
                                                LINK_TYPE_CONFIG[
                                                    link.link_type || getDefaultCommunityLinkType(link.platform)
                                                ].icon
                                            }
                                        ></i>
                                    </span>
                                </div>
                                <span className='community-modal__copy'>
                                    <Text className='community-modal__text' size='s' weight='bold'>
                                        {getCommunityLinkLabel(link)}
                                    </Text>
                                    <Text className='community-modal__meta' size='xxs'>
                                        {platformConfig.label} -{' '}
                                        {
                                            LINK_TYPE_CONFIG[
                                                link.link_type || getDefaultCommunityLinkType(link.platform)
                                            ].label
                                        }
                                    </Text>
                                </span>
                                <i
                                    className='fas fa-arrow-up-right-from-square community-modal__open-icon'
                                    aria-hidden='true'
                                ></i>
                            </a>
                        );
                    })
                ) : (
                    <div className='community-modal__empty'>
                        <Text size='xs'>{localize('No community links available')}</Text>
                    </div>
                )}
            </div>
        </Modal>
    );
};

export default CommunityModal;
