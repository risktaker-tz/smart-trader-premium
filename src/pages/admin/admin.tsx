import { useState, useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import { localize } from '@deriv-com/translations';
import Tabs from '@/components/shared_ui/tabs/tabs';
import AdminLogin from './components/admin-login';
import BotForm from './components/bot-form';
import BotManagement from './components/bot-management';
import AdminGuidesManagement from './components/admin-guides-management';
import CompetitionManagement from './components/competition-management';
import RecommendedStrategiesManagement from './components/recommended-strategies-management';
import { TBotData } from '@/types/bot';
import { clearAdminSession, validateAdminSession } from '@/utils/supabase/adminSession';
import './admin.scss';

const Admin = observer(() => {
    const [isLoggedIn, setIsLoggedIn] = useState(false);
    const [activeTab, setActiveTab] = useState(0);
    const [editingBot, setEditingBot] = useState<TBotData | null>(null);

    useEffect(() => {
        validateAdminSession().then(setIsLoggedIn);
    }, []);

    const handleLoginSuccess = () => {
        setIsLoggedIn(true);
    };

    const handleLogout = () => {
        clearAdminSession();
        setIsLoggedIn(false);
        setActiveTab(0);
    };

    if (!isLoggedIn) {
        return <AdminLogin onLoginSuccess={handleLoginSuccess} />;
    }

    const handleFormSuccess = () => {
        setEditingBot(null);
        setActiveTab(1); // Switch to Manage Bots tab
    };

    const handleEditBot = (bot: TBotData) => {
        setEditingBot(bot);
        setActiveTab(0);
    };

    const handleCancelEdit = () => {
        setEditingBot(null);
        setActiveTab(1);
    };

    const tabs = [
        {
            label: editingBot ? localize('Edit Bot') : localize('Add Bot'),
            content: <BotForm bot={editingBot} onSuccess={handleFormSuccess} onCancel={editingBot ? handleCancelEdit : undefined} />,
        },
        {
            label: localize('Manage Bots'),
            content: <BotManagement onEditBot={handleEditBot} />,
        },
        {
            label: localize('Admin Posts'),
            content: <AdminGuidesManagement />,
        },
        {
            label: localize('Recommended Strategies'),
            content: <RecommendedStrategiesManagement />,
        },
        {
            label: localize('Competitions'),
            content: <CompetitionManagement />,
        },
    ];

    return (
        <div className='admin'>
            <div className='admin__header'>
                <div className='admin__header-content'>
                    <h1 className='admin__title'>{localize('Admin Panel')}</h1>
                    <button onClick={handleLogout} className='admin__logout-button'>
                        {localize('Logout')}
                    </button>
                </div>
            </div>
            <div className='admin__content'>
                <Tabs active_index={activeTab} onTabItemClick={setActiveTab} top>
                    {tabs.map((tab, index) => (
                        <div key={index} label={tab.label}>
                            {tab.content}
                        </div>
                    ))}
                </Tabs>
            </div>
        </div>
    );
});

export default Admin;
