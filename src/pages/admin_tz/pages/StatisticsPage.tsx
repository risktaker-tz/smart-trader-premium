import React, { useState } from 'react';
import Tabs from '@/components/shared_ui/tabs/tabs';
import AppStatistics from './AppStatistics';
import UserStatistics from './UserStatistics';

const StatisticsPage: React.FC = () => {
        const [activeTab, setActiveTab] = useState(0);

        return (
                <div className='admin'>
                        <Tabs active_index={activeTab} onTabItemClick={setActiveTab} top>
                                <div label='User Statistics'>
                                        <UserStatistics />
                                </div>
                                <div label='App Statistics'>
                                        <AppStatistics />
                                </div>
                        </Tabs>
                </div>
        );
};

export default StatisticsPage;
