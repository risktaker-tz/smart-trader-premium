import React from 'react';
import classNames from 'classnames';
import { Text } from '@deriv-com/ui';
import Icon from '@/components/shared_ui/icon/icon';

type TAccountWrapperProps = {
    children: React.ReactNode;
    header: string;
    is_visible: boolean;
    toggleVisibility: () => void;
};

const AccountWrapper = ({ children, header, is_visible, toggleVisibility }: TAccountWrapperProps) => (
    <div className='acc-switcher__section'>
        <div
            className='acc-switcher__section-title'
            onClick={toggleVisibility}
        >
            <Text size='xs' weight='bold' color='prominent'>
                {header}
            </Text>
            <Icon
                icon='IcChevronDown'
                className={classNames('acc-switcher__section-arrow', {
                    'acc-switcher__section-arrow--inverted': is_visible,
                })}
                size={12}
            />
        </div>
        {is_visible && (
            <div className='acc-switcher__section-content'>
                {children}
            </div>
        )}
    </div>
);

export default AccountWrapper;
