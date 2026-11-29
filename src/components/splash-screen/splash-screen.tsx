import Div100vhContainer from '@/components/shared_ui/div100vh-container';
import CustomLoader from '@/components/shared_ui/custom-loader';
import Text from '@/components/shared_ui/text';
import './splash-screen.scss';

type TSplashScreenProps = {
    loadingMessage?: string;
    isVisible?: boolean;
};

const SplashScreen = ({ loadingMessage, isVisible = true }: TSplashScreenProps = {}) => {
    return (
        <div className={`splash-screen ${!isVisible ? 'splash-screen--hidden' : ''}`}>
            {/* Background Layers */}
            <div className="splash-screen__background-gradient"></div>
            <div className="splash-screen__background-grid"></div>
            <div className="splash-screen__background-chart-lines">
                <div className="splash-screen__chart-line splash-screen__chart-line--1"></div>
                <div className="splash-screen__chart-line splash-screen__chart-line--2"></div>
                <div className="splash-screen__chart-line splash-screen__chart-line--3"></div>
            </div>
            <div className="splash-screen__background-particles">
                {Array.from({ length: 12 }).map((_, index) => (
                    <div key={index} className={`splash-screen__particle splash-screen__particle--${index + 1}`}></div>
                ))}
            </div>
            
            <Div100vhContainer className="splash-screen__container">
                <div className="splash-screen__glassmorphic-card">
                <div className="splash-screen__content">
                    <div className="splash-screen__logo-container">
                        <img 
                            src={`${process.env.PREMIUM_BASE_PATH || '/premium'}/custom-logos/128X128-TST.png`}
                            alt="The smart Traders logo" 
                            className="splash-screen__logo"
                        />
                    </div>
                    <Text 
                        as="div" 
                        size="s" 
                        color="prominent" 
                        weight="bold" 
                        align="center"
                        className="splash-screen__title"
                    >
                        The smart Traders
                    </Text>
                    <div className="splash-screen__subtitle-container">
                        <div className="splash-screen__subtitle">
                            <Text 
                                as="span" 
                                size="s" 
                                color="general" 
                                weight="normal" 
                                align="center"
                            >
                                Powered by{' '}
                            </Text>
                            <svg 
                                className="splash-screen__deriv-logo"
                                fill="none" 
                                viewBox="0 0 97 48" 
                                preserveAspectRatio="xMidYMid meet"
                                xmlns="http://www.w3.org/2000/svg"
                            >
                                <g clipPath="url(#splashDerivClip)">
                                    <path 
                                        d="M26.9238 10.8089L25.6912 17.7964H21.4125C17.4207 17.7964 13.6159 21.0293 12.9107 25.0195L12.6122 26.7179C11.9103 30.7082 14.5737 33.9411 18.5654 33.9411H22.1341C25.0434 33.9411 27.815 31.5869 28.3267 28.6787L31.6133 10.0553L26.9238 10.8089ZM23.8878 28.0196C23.7304 28.918 22.9213 29.6492 22.0226 29.6492H19.8545C18.0603 29.6492 16.8598 28.1934 17.1747 26.3966L17.3617 25.3376C17.6798 23.5441 19.392 22.0851 21.1861 22.0851H24.9347L23.8878 28.0196ZM59.8757 33.9408L62.6834 18.019H67.1245L64.3168 33.9408H59.8757ZM60.3561 18.2026C60.1335 19.4655 59.9099 20.7284 59.6873 21.9913C57.5833 21.3377 55.4125 21.5458 54.7456 21.6788C54.0254 25.7671 53.3042 29.8564 52.583 33.9447H48.1389C48.7424 30.5239 50.8042 18.8415 50.8042 18.8415C52.2496 18.2432 55.7991 17.0289 60.3561 18.2026ZM42.3494 17.7937H38.8924C35.5238 17.7937 32.3128 20.5217 31.719 23.8889L31.0204 27.8464C30.4267 31.2137 32.6736 33.9417 36.0422 33.9417H43.3959L44.1503 29.6629H37.2392C36.1175 29.6629 35.3664 28.7546 35.5665 27.63L35.5895 27.4956H46.7316L47.3679 23.8889C47.9615 20.5217 45.7148 17.7937 42.3462 17.7937H42.3494ZM42.9103 23.548L42.8841 23.7775H36.2586L36.2947 23.5742C36.4947 22.4528 37.5181 21.4659 38.643 21.4659H41.231C42.343 21.4659 43.0941 22.4365 42.9103 23.548ZM80.0083 18.019H84.4526C82.9387 22.0426 79.4691 28.887 76.1082 33.9408H71.6639C70.1212 29.1308 69.125 22.429 68.9349 18.019H73.3794C73.4596 19.4576 74.1038 24.7933 74.839 28.5208C76.8555 24.8945 79.0786 20.1366 80.0049 18.019H80.0083Z" 
                                        fill="#ff444f"
                                    />
                                </g>
                                <defs>
                                    <clipPath id="splashDerivClip">
                                        <rect fill="white" height="23.8894" transform="translate(12.5 10.0553)" width="72" />
                                    </clipPath>
                                </defs>
                            </svg>
                        </div>
                        {loadingMessage && (
                            <>
                                <div className="splash-screen__loader-animation">
                                    <CustomLoader size="medium" />
                                </div>
                                <Text 
                                    as="div" 
                                    size="xs" 
                                    color="general" 
                                    weight="normal" 
                                    align="center"
                                    className="splash-screen__loading-message"
                                >
                                    {loadingMessage}
                                </Text>
                            </>
                        )}
                    </div>
                </div>
                </div>
            </Div100vhContainer>
        </div>
    );
};

export default SplashScreen;

