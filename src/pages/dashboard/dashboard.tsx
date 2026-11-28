import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import Text from '@/components/shared_ui/text';
import { useStore } from '@/hooks/useStore';
import { Localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import Announcements from './announcements';
import { getDashboardManageableStrategies } from './bot-list/dashboard-bot-list';
import Cards from './cards';
import InfoPanel from './info-panel';

type TDashboardProps = {
    handleTabChange: (active_number: number) => void;
};

const Dashboard = observer(({ handleTabChange }: TDashboardProps) => {
    const { isDesktop, isMobile, isTablet } = useDevice();
    const { dashboard, load_modal } = useStore();
    const { active_tour } = dashboard;
    const { dashboard_strategies } = load_modal;
    const has_dashboard_strategies = getDashboardManageableStrategies(dashboard_strategies).length > 0;

    return (
        <div className='bot-dashboard'>
            <div
                className={classNames('tab__dashboard', {
                    'tab__dashboard--tour-active': active_tour && isDesktop,
                })}
            >
                <div className='tab__dashboard__content' id='id-dbot-dashboard-content'>
                    <div className='quick-panel'>
                        <div
                            className={classNames('tab__dashboard__header', {
                                'tab__dashboard__header--listed': has_dashboard_strategies,
                            })}
                        >
                            <div className='tab__dashboard__mobile-container'>
                                <Announcements
                                    is_mobile={isMobile}
                                    is_tablet={isTablet}
                                    handleTabChange={handleTabChange}
                                />
                            </div>
                            <div className='title'>
                                <Text as='h1' color='prominent' weight='bold' size={isDesktop ? 'l' : 's'}>
                                    <Localize i18n_default_text='Choose how to start' />
                                </Text>
                            </div>
                            <div className='subtitle'>
                                <Text color='less-prominent' size={isDesktop ? 's' : 'xs'}>
                                    <Localize i18n_default_text='Load a bot, open your builder, or continue from your saved bots.' />
                                </Text>
                            </div>
                        </div>
                        <Cards is_mobile={!isDesktop} has_dashboard_strategies={has_dashboard_strategies} />
                    </div>
                </div>
                <InfoPanel />
            </div>
        </div>
    );
});

export default Dashboard;
