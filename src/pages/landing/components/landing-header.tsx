import { useAuthActions } from '@/hooks/useAuthActions';
import './landing-header.scss';

// This app is served under the /premium base; brand assets live at
// {BASE}/branding/. (Reference look: smart-traderz @ ae62b67.)
const BASE = process.env.PREMIUM_BASE_PATH || '/premium';

const LandingHeader = () => {
    const { handleLogin, handleSignUp } = useAuthActions();

    return (
        <header className="landing-header">
            <div className="landing-header__inner">
                <div className="landing-header__brand">
                    <img
                        className="landing-header__mark"
                        src={`${BASE}/branding/smart-traders-icon-64.png`}
                        alt="Smart Traders logo"
                    />
                    <span className="landing-header__name">Smart Traders</span>
                </div>
                <nav className="landing-header__nav" aria-label="Account">
                    <button
                        type="button"
                        className="landing-header__link"
                        onClick={handleLogin}
                    >
                        Log in
                    </button>
                    <button
                        type="button"
                        className="landing-header__cta"
                        onClick={handleSignUp}
                    >
                        Get started
                    </button>
                </nav>
            </div>
        </header>
    );
};

export default LandingHeader;
