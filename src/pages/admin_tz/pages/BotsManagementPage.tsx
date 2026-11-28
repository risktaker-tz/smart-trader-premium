import React, { useState } from 'react';
import Tabs from '@/components/shared_ui/tabs/tabs';
import AdminGuidesManagement from '@/pages/admin/components/admin-guides-management';
import BotCategoryManagement from '@/pages/admin/components/bot-category-management';
import BotForm from '@/pages/admin/components/bot-form';
import BotManagement from '@/pages/admin/components/bot-management';
import { TBotData } from '@/types/bot';

const BotsManagementPage: React.FC = () => {
        const [activeTab, setActiveTab] = useState(0);
        const [editingBot, setEditingBot] = useState<TBotData | null>(null);

        const handleFormSuccess = () => {
                setEditingBot(null);
                setActiveTab(1);
        };

        const handleEditBot = (bot: TBotData) => {
                setEditingBot(bot);
                setActiveTab(0);
        };

        const handleCancelEdit = () => {
                setEditingBot(null);
                setActiveTab(1);
        };

        return (
                <div className='admin'>
                        <Tabs active_index={activeTab} onTabItemClick={setActiveTab} top>
                                <div label={editingBot ? 'Edit Bot' : 'Add Bot'}>
                                        <BotForm bot={editingBot} onSuccess={handleFormSuccess} onCancel={editingBot ? handleCancelEdit : undefined} />
                                </div>
                                <div label='Manage Bots'>
                                        <BotManagement onEditBot={handleEditBot} />
                                </div>
                                <div label='Categories'>
                                        <BotCategoryManagement />
                                </div>
                                <div label='Admin Posts'>
                                        <AdminGuidesManagement />
                                </div>
                        </Tabs>
                </div>
        );
};

export default BotsManagementPage;
