import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { observer } from 'mobx-react-lite';
import Text from '@/components/shared_ui/text';
import Tabs from '@/components/shared_ui/tabs/tabs';
import { Localize } from '@deriv-com/translations';
import TraderTab from './trader-tab';
import CopierTab from './copier-tab';
import './copy-trading.scss';

const CopyTrading = observer(() => {
    const location = useLocation();
    const navigate = useNavigate();
    const [activeTabIndex, setActiveTabIndex] = useState(0);

    // Create mock history object for Tabs component
    const mockHistory = {
        replace: (path: string) => navigate(path, { replace: true }),
        location: { pathname: location.pathname },
    } as any;

    return (
        <div className='copy-trading-wrapper'>
            <div className='copy-trading'>
                <div className='copy-trading__header'>
                    <Text as='h2' size='l' weight='bold' className='copy-trading__title'>
                        <Localize i18n_default_text='Copy Trading' />
                    </Text>
                </div>

                <Tabs
                    active_index={activeTabIndex}
                    className='copy-trading__tabs'
                    onTabItemClick={(index: number) => setActiveTabIndex(index)}
                    top
                    center
                    history={mockHistory}
                >
                    <div label={<Localize i18n_default_text='Share My Trades' />} id='trader-tab'>
                        <TraderTab />
                    </div>
                    <div label={<Localize i18n_default_text='Copy Traders' />} id='copier-tab'>
                        <CopierTab />
                    </div>
                </Tabs>
            </div>
        </div>
    );
});

export default CopyTrading;
