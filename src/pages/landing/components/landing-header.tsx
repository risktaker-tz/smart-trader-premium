import { useAuthActions } from '@/hooks/useAuthActions';
import './landing-header.scss';

// This app is served under the /premium base; the brand mark is this app's
// own logo from the previous version (same asset the splash screen uses).
const BASE = process.env.PREMIUM_BASE_PATH || '/premium';
const BRAND_MARK_SRC = `${BASE}/custom-logos/128X128-TST.png`;

const LandingHeader = () => {
    const { handleLogin, handleSignUp, signupPending, signupUnavailable } = useAuthActions();

    return (
        <header className="landing-header">
            <div className="landing-header__inner">
                <div className="landing-header__brand">
                    <img
                        className="landing-header__mark"
                        src={BRAND_MARK_SRC}
                        alt="Smart Traders Premium logo"
                    />
                    <span className="landing-header__name">Smart Traders Premium</span>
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
                        disabled={signupPending}
                    >
                        Get started
                    </button>
                </nav>
            </div>
            {signupUnavailable && <p role="alert">Deriv signup is unavailable. Please try again.</p>}
        </header>
    );
};

export default LandingHeader;
