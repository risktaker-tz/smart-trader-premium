import { useEffect, useRef } from 'react';
import classNames from 'classnames';
import { FlaskConical, Radar } from 'lucide-react';
import { DBOT_TABS } from '@/constants/bot-contents';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import {
    LabelPairedChartMixedCaptionRegularIcon,
    LabelPairedChartTradingviewMdRegularIcon,
    LabelPairedCircleStarCaptionRegularIcon,
    LabelPairedCopySmRegularIcon,
} from '@deriv/quill-icons/LabelPaired';
import { Localize } from '@deriv-com/translations';
import './more-dropdown.scss';

type TMoreDropdownProps = {
    is_open: boolean;
    onClose: () => void;
    onTabClick: (tab_index: number) => void;
    active_tab: number;
};

const MoreDropdown = ({ is_open, onClose, onTabClick, active_tab }: TMoreDropdownProps) => {
    const wrapper_ref = useRef<HTMLDivElement>(null);
    const { flags } = usePublicFeatureFlags();

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (is_open && wrapper_ref.current && !wrapper_ref.current.contains(event.target as Node)) {
                // Check if click is on the More tab itself (parent tab element)
                const target = event.target as HTMLElement;
                const more_tab = document.getElementById('id-more-dropdown');
                if (more_tab && more_tab.contains(target)) {
                    // Click is on the More tab, let the toggle handler handle it
                    return;
                }
                onClose();
            }
        };

        if (is_open) {
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [is_open, onClose]);

    // Position navbar below the main tabs dynamically
    useEffect(() => {
        if (is_open && wrapper_ref.current) {
            const tabs_list = document.querySelector('.dc-tabs__list');
            if (tabs_list) {
                const rect = tabs_list.getBoundingClientRect();
                wrapper_ref.current.style.top = `${rect.bottom}px`;
            }
        }
    }, [is_open]);

    const handleTabClick = (tab_index: number) => {
        onTabClick(tab_index);
    };

    const tabs = [
        {
            index: DBOT_TABS.TRADING_VIEW,
            id: 'id-trading-view',
            label: <Localize i18n_default_text='Trading View' />,
            icon: <LabelPairedChartTradingviewMdRegularIcon height='24px' width='24px' fill='var(--text-general)' />,
        },
        {
            index: DBOT_TABS.COPY_TRADING,
            id: 'id-copy-trading',
            label: <Localize i18n_default_text='Copy Trading' />,
            icon: <LabelPairedCopySmRegularIcon height='24px' width='24px' fill='var(--text-general)' />,
        },
        {
            index: DBOT_TABS.ANALYSIS,
            id: 'id-analysis',
            label: <Localize i18n_default_text='Analysis' />,
            icon: <LabelPairedChartMixedCaptionRegularIcon height='24px' width='24px' fill='var(--text-general)' />,
        },
        {
            index: DBOT_TABS.FREE_BOTS,
            id: 'id-free-bots',
            label: <Localize i18n_default_text='Free Bots' />,
            icon: <LabelPairedCircleStarCaptionRegularIcon height='24px' width='24px' fill='var(--text-general)' />,
            isVisible: flags.free_bots_enabled,
        },
        {
            index: DBOT_TABS.DIGIT_TRADING_LAB,
            id: 'id-digit-trading-lab',
            label: <Localize i18n_default_text='Trading Lab' />,
            icon: <FlaskConical size={24} color='var(--text-general)' />,
        },
        {
            index: DBOT_TABS.AUTO_PATTERN_DETECTOR,
            id: 'id-auto-pattern-detector',
            label: <Localize i18n_default_text='Auto Pattern Detector' />,
            icon: <Radar size={24} color='var(--text-general)' />,
        },
    ].filter(tab => tab.isVisible !== false);

    if (!is_open) return null;

    return (
        <div className='more-dropdown__navbar-wrapper' ref={wrapper_ref}>
            <ul className='more-dropdown__navbar-list'>
                {tabs.map(tab => {
                    const is_active = active_tab === tab.index;
                    return (
                        <li
                            key={tab.index}
                            id={tab.id}
                            className={classNames('more-dropdown__navbar-item', {
                                'more-dropdown__navbar-item--active': is_active,
                            })}
                            onClick={() => handleTabClick(tab.index)}
                        >
                            {tab.icon}
                            {tab.label}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
};

export default MoreDropdown;
