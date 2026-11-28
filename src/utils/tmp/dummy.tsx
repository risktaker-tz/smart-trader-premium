import { memo, SyntheticEvent } from 'react';

type TIconComponent = {
    icon: string;
    className?: string;
    onClick?: () => void;
    size?: number | string;
    height?: number | string;
    width?: number | string;
    id?: string;
    color?: string;
    custom_color?: string;
    style?: { height?: number | string; width?: number | string };
};

const IconComponent: React.FC<TIconComponent> = ({ icon, ...rest }) => {
    const onError = (e: SyntheticEvent<HTMLImageElement, Event>) => {
        // eslint-disable-next-line no-console
        (e.target as HTMLImageElement).src = 'assets/icons/IcDashboard.svg';
    };

    return (
        <div className='dummy-icon' {...rest}>
            <img src={`assets/icons/${icon}.svg`} alt={icon} onError={onError} />
        </div>
    );
};

export const Icon = memo(IconComponent);

export const IconTradeTypes = ({ children }: { children?: React.ReactNode }) => {
    // Simulate scrollbars
    return <div className='dummy-IconTradeTypes'>{children}</div>;
};
