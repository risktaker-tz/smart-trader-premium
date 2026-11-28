import classnames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { useDevice } from '@deriv-com/ui';
import ThemedScrollbars from '../shared_ui/themed-scrollbars';
import SummaryCard, { SummaryActiveContractCard } from './summary-card';

type TSummary = {
    is_drawer_open: boolean;
};

const Summary = observer(({ is_drawer_open }: TSummary) => {
    const { dashboard, summary_card } = useStore();
    const { is_contract_loading, contract_info, is_bot_running, other_active_contracts } = summary_card;
    const { active_tour } = dashboard;
    const { isDesktop } = useDevice();
    return (
        <div
            className={classnames({
                'run-panel-tab__content': isDesktop,
                'run-panel-tab__content--mobile': !isDesktop && is_drawer_open,
                'run-panel-tab__content--summary-tab': (isDesktop && is_drawer_open) || active_tour,
            })}
            data-testid='mock-summary'
        >
            <ThemedScrollbars
                className={classnames({
                    summary: (!is_contract_loading && !contract_info) || is_bot_running,
                    'summary--loading':
                        (!isDesktop && is_contract_loading) || (!isDesktop && !is_contract_loading && contract_info),
                })}
            >
                <SummaryCard
                    is_contract_loading={is_contract_loading}
                    contract_info={contract_info}
                    is_bot_running={is_bot_running}
                />
                {/* Multi-contract scenarios (hedge legs, overlapping
                    purchases): every OTHER active contract gets its own full
                    card — clear status, controls and a precise live
                    countdown each, nothing merged or hidden. */}
                {other_active_contracts.map(contract => (
                    <SummaryActiveContractCard
                        key={String(contract.id ?? contract.contract_id ?? '')}
                        contract_info={contract}
                    />
                ))}
            </ThemedScrollbars>
        </div>
    );
});

export default Summary;
