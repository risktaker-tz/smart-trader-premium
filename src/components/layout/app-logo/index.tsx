import { SMART_TRADERS_DARK_MARK_SRC, SMART_TRADERS_MARK_SRC } from '@/utils/premium/brand';
import './app-logo.scss';

export const AppLogo = () => {
    return (
        <div className='app-header__logo'>
            <img
                src={SMART_TRADERS_MARK_SRC}
                alt='Smart Traders Premium'
                className='app-header__logo-image premium-in-app-brand premium-in-app-brand--light'
            />
            <img
                src={SMART_TRADERS_DARK_MARK_SRC}
                alt='Smart Traders Premium'
                className='app-header__logo-image premium-in-app-brand premium-in-app-brand--dark'
            />
        </div>
    );
};
