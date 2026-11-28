import { Suspense } from 'react';
import { observer } from 'mobx-react-lite';
import CustomLoader from '@/components/shared_ui/custom-loader';
import { useDevice } from '@deriv-com/ui';
import ChartModalDesktop from './chart-modal-desktop';

export const ChartModal = observer(() => {
    const { isDesktop } = useDevice();
    return <Suspense fallback={<CustomLoader size="medium" />}>{isDesktop && <ChartModalDesktop />}</Suspense>;
});

export default ChartModal;
