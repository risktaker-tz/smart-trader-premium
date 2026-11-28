import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '@/hooks/useStore';
import { useApiBase } from '@/hooks/useApiBase';
import { api_base } from '@/external/bot-skeleton';
import SplashScreen from '@/components/splash-screen';
import { DBOT_TABS } from '@/constants/bot-contents';
import { localize } from '@deriv-com/translations';
import TutorialTab from './tutorials';
import './tutorials.scss';

const TutorialsPage = () => {
    const navigate = useNavigate();
    const store = useStore();
    const api_base_initialized = useRef(false);
    const [is_api_initialized, setIsApiInitialized] = useState(false);
    useApiBase();

    // Initialize API (same as AppRoot)
    useEffect(() => {
        const timeoutId = setTimeout(() => {
            if (!is_api_initialized) {
                setIsApiInitialized(true);
            }
        }, 5000);

        const initializeApi = async () => {
            if (!api_base_initialized.current) {
                try {
                    await api_base.init();
                    api_base_initialized.current = true;
                } catch (error) {
                    console.error('API initialization failed:', error);
                    api_base_initialized.current = false;
                } finally {
                    setIsApiInitialized(true);
                    clearTimeout(timeoutId);
                }
            }
        };

        initializeApi();
        return () => clearTimeout(timeoutId);
    }, []);

    // Update meta tags for SEO
    useEffect(() => {
        // Update document title
        document.title = 'Trading Tutorials & Guides | The smart Traders';

        // Get or create meta description tag
        let metaDescription = document.querySelector('meta[name="description"]');
        if (!metaDescription) {
            metaDescription = document.createElement('meta');
            metaDescription.setAttribute('name', 'description');
            document.head.appendChild(metaDescription);
        }
        metaDescription.setAttribute(
            'content',
            'Learn trading strategies, guides, and FAQs for automated trading bots. Access comprehensive tutorials and quick strategy guides.'
        );

        // Get or create og:title tag
        let ogTitle = document.querySelector('meta[property="og:title"]');
        if (!ogTitle) {
            ogTitle = document.createElement('meta');
            ogTitle.setAttribute('property', 'og:title');
            document.head.appendChild(ogTitle);
        }
        ogTitle.setAttribute('content', 'Trading Tutorials & Guides | The smart Traders');

        // Get or create og:description tag
        let ogDescription = document.querySelector('meta[property="og:description"]');
        if (!ogDescription) {
            ogDescription = document.createElement('meta');
            ogDescription.setAttribute('property', 'og:description');
            document.head.appendChild(ogDescription);
        }
        ogDescription.setAttribute(
            'content',
            'Learn trading strategies, guides, and FAQs for automated trading bots. Access comprehensive tutorials and quick strategy guides.'
        );

        // Cleanup function to restore original meta tags if needed
        return () => {
            // Optionally restore original meta tags here if needed
        };
    }, []);

    // Handle tab change - navigate to home with appropriate hash
    const handleTabChange = (active_number: number) => {
        const hashMap: { [key: number]: string } = {
            [DBOT_TABS.HOME]: 'home',
            [DBOT_TABS.DASHBOARD]: 'dashboard',
            [DBOT_TABS.BOT_BUILDER]: 'bot_builder',
            [DBOT_TABS.ANALYSIS]: 'analysis',
            [DBOT_TABS.TRADING_VIEW]: 'trading_view',
            [DBOT_TABS.CHART]: 'chart',
            [DBOT_TABS.FREE_BOTS]: 'free_bots',
        };
        const hash = hashMap[active_number] || 'home';
        navigate(`/home#${hash}`);
    };

    // Show loading screen while store or API is not ready (same as AppRoot)
    if (!store || !is_api_initialized || !store.dashboard) {
        return <SplashScreen loadingMessage={localize('Loading tutorials...')} />;
    }

    return (
        <div id='id-tutorials' className='tutorials-wrapper' style={{ height: '100%', minHeight: '100%' }}>
            <TutorialTab handleTabChange={handleTabChange} />
        </div>
    );
};

export default TutorialsPage;
