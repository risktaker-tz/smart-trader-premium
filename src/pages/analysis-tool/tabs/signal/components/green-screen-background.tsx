import React from 'react';
import './green-screen-background.scss';

const TERMINAL_MESSAGES = [
    '[INFO] Data stream established...',
    '[WARNING] High market volatility detected...',
    '[INFO] Fetching market data...',
    '[SUCCESS] Connection established...',
    '[ERROR] Connection timeout. Retrying...',
    '[INFO] Predicting next digit...',
    '[SECURITY] Authenticating API key...',
    '[INFO] Compiling results...',
    '[WARNING] Analysing Volatility Index...',
    '[ERROR] Unstable connection detected...',
    '[SUCCESS] Data transmission complete...',
    '[INFO] Connecting to server...',
    '[SECURITY] Encryption enabled...',
    '[INFO] Processing market signals...',
    '[WARNING] Network latency detected...',
    '[SUCCESS] Market data synchronized...',
    '[INFO] Analyzing market patterns...',
    '[WARNING] High frequency detected...',
    '[SUCCESS] Signal processing complete...',
    '[INFO] Updating market indicators...',
];

// Create a long paragraph of repeated text for natural wrapping
const createTextParagraph = (repeats: number): string => {
    const text = TERMINAL_MESSAGES.join(' ');
    return Array(repeats).fill(text).join(' ');
};

const GreenScreenBackground = () => {
    // Generate long paragraph text once - no re-renders
    const textContent = React.useMemo(() => createTextParagraph(50), []);

    return (
        <div className='green-screen-background'>
            <div className='green-screen-background__content'>
                {/* Render text twice for seamless loop */}
                <div className='green-screen-background__text'>{textContent}</div>
                <div className='green-screen-background__text'>{textContent}</div>
            </div>
        </div>
    );
};

export default GreenScreenBackground;
