import { useCallback, useEffect, useRef, useState } from 'react';
import { generateDerivOAuthUrl } from '@/utils/deriv-oauth';
import { SMART_TRADERS_MARK_SRC } from '@/utils/premium/brand';
import { localize } from '@deriv-com/translations';
import './deriv-connect-screen.scss';

/**
 * Second-layer sign-in screen: shown to an approved Premium member who does
 * not have an active Deriv session yet (Layout renders it in place of the
 * member routes). Visual continuation of the first-layer membership page
 * (/premium/apply, `marketing.scss`). The OAuth action itself is unchanged:
 * generateDerivOAuthUrl() — which also preserves the Range Trader return
 * path — followed by the same redirect the landing hero and header use.
 */
export const DerivConnectScreen = () => {
    const [isConnecting, setIsConnecting] = useState(false);
    const [error, setError] = useState('');
    const headingRef = useRef<HTMLHeadingElement>(null);

    // Dark continuation of the first layer: prevent the white body flash
    // while this screen is mounted (scoped class, landing styles untouched).
    useEffect(() => {
        document.body.classList.add('deriv-connect-active');
        return () => {
            document.body.classList.remove('deriv-connect-active');
        };
    }, []);

    useEffect(() => {
        headingRef.current?.focus();
    }, []);

    const connectDeriv = useCallback(async () => {
        if (isConnecting) return;
        setError('');
        setIsConnecting(true);
        try {
            const oauthUrl = await generateDerivOAuthUrl();
            window.location.assign(oauthUrl);
        } catch {
            setError(localize('Could not open Deriv sign-in. Check your connection and try again.'));
            setIsConnecting(false);
        }
    }, [isConnecting]);

    return (
        <main className='deriv-connect'>
            <section className='deriv-connect__card' aria-labelledby='deriv-connect-title'>
                <div className='deriv-connect__brand'>
                    <img
                        className='deriv-connect__mark'
                        src={SMART_TRADERS_MARK_SRC}
                        alt=''
                    />
                    <span className='deriv-connect__brand-name'>
                        <span className='deriv-connect__brand-title'>Smart Traders</span>
                        <span className='deriv-connect__brand-tier'>Premium</span>
                    </span>
                </div>
                <p className='deriv-connect__eyebrow'>{localize('Smart Traders Premium')}</p>
                <h1
                    id='deriv-connect-title'
                    className='deriv-connect__title'
                    ref={headingRef}
                    tabIndex={-1}
                >
                    {localize('Connect your Deriv account')}
                </h1>
                <p className='deriv-connect__lede'>
                    {localize(
                        'Your Premium membership is active. Sign in with Deriv to link the trading account you want to use — Demo or Live — and continue to your workspace.'
                    )}
                </p>
                {error && (
                    <div className='deriv-connect__alert' role='alert'>
                        {error}
                    </div>
                )}
                <button
                    type='button'
                    className='deriv-connect__cta'
                    onClick={connectDeriv}
                    disabled={isConnecting}
                    aria-busy={isConnecting}
                >
                    {isConnecting ? localize('Opening Deriv sign-in…') : localize('Sign in with Deriv')}
                </button>
                <p className='deriv-connect__note' role='status' aria-live='polite'>
                    {isConnecting
                        ? localize('Redirecting to the Deriv sign-in page…')
                        : localize('You will choose your Demo or Live account on the Deriv sign-in page.')}
                </p>
            </section>
        </main>
    );
};

export default DerivConnectScreen;
