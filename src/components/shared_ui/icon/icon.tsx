import classNames from 'classnames';

type TIconProps = {
    icon: string;
    className?: string;
    size?: number;
    color?: string;
    data_testid?: string;
    onClick?: () => void;
};

const Icon = ({ 
    icon, 
    className, 
    size = 16, 
    color, 
    data_testid,
    onClick 
}: TIconProps) => {
    // Map of icon names to their SVG content
    const iconMap: Record<string, string> = {
        'IcChevronDownBold': `
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 16 16">
                <path fill="currentColor" fill-rule="evenodd" d="M8 9.586l5.293-5.293a1 1 0 011.414 1.414l-6 6a1 1 0 01-1.414 0l-6-6a1 1 0 011.414-1.414L8 9.586z"/>
            </svg>
        `,
        'IcChevronDown': `
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 16 16">
                <path fill="currentColor" fill-rule="evenodd" d="M8 9.586l5.293-5.293a1 1 0 011.414 1.414l-6 6a1 1 0 01-1.414 0l-6-6a1 1 0 011.414-1.414L8 9.586z"/>
            </svg>
        `,
        'IcLock': `
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M9.5 5.5V4C9.5 2.61929 8.38071 1.5 7 1.5C5.61929 1.5 4.5 2.61929 4.5 4V5.5M9.5 5.5H2.5C1.67157 5.5 1 6.17157 1 7V9.5C1 10.3284 1.67157 11 2.5 11H9.5C10.3284 11 11 10.3284 11 9.5V7C11 6.17157 10.3284 5.5 9.5 5.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
        `,
        'IcCurrencyVirtual': `
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="12" cy="12" r="10" fill="#FF444F"/>
                <text x="12" y="16" text-anchor="middle" fill="white" font-family="Arial, sans-serif" font-size="12" font-weight="bold">D</text>
            </svg>
        `,
        'IcCurrency-USD': `
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="12" cy="12" r="10" fill="#6B7280"/>
                <text x="12" y="16" text-anchor="middle" fill="white" font-family="Arial, sans-serif" font-size="10" font-weight="bold">USD</text>
            </svg>
        `,
        'IcCurrency-EUR': `
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="12" cy="12" r="10" fill="#6B7280"/>
                <text x="12" y="16" text-anchor="middle" fill="white" font-family="Arial, sans-serif" font-size="10" font-weight="bold">EUR</text>
            </svg>
        `,
        'IcCurrency-GBP': `
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="12" cy="12" r="10" fill="#6B7280"/>
                <text x="12" y="16" text-anchor="middle" fill="white" font-family="Arial, sans-serif" font-size="10" font-weight="bold">GBP</text>
            </svg>
        `,
        'IcCurrencyUnknown': `
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <circle cx="12" cy="12" r="10" fill="#6B7280"/>
                <text x="12" y="16" text-anchor="middle" fill="white" font-family="Arial, sans-serif" font-size="8" font-weight="bold">?</text>
            </svg>
        `,
        'IcDeriv': `
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">
                <g fill="none" fill-rule="evenodd">
                    <circle cx="12" cy="12" r="12" fill="#C6E4E4"/>
                    <g fill-rule="nonzero">
                        <path fill="#85ACB0" d="M7.385 5l-.003.016 5.626 7.316-9.004 7.316-.004.015h9.097a5.7 5.7 0 005.555-4.418l.753-3.262A5.7 5.7 0 0013.85 5H7.385z"/>
                        <path fill="#000" fill-opacity=".16" d="M13.004 12.346l-3.955 7.317H4z"/>
                    </g>
                </g>
            </svg>
        `,
    };

    const iconSvg = iconMap[icon];
    
    if (!iconSvg) {
        console.warn(`Icon "${icon}" not found`);
        return null;
    }

    return (
        <span
            className={classNames('dc-icon', className)}
            data-testid={data_testid}
            onClick={onClick}
            style={{
                width: size,
                height: size,
                color: color,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
            }}
            dangerouslySetInnerHTML={{ __html: iconSvg }}
        />
    );
};

export default Icon;
