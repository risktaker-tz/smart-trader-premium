import { observer } from 'mobx-react-lite';
import CustomLoader from '@/components/shared_ui/custom-loader';
import Text from '@/components/shared_ui/text';
import { useStore } from '@/hooks/useStore';

const BlocklyLoading = observer(() => {
    const { blockly_store } = useStore();
    const { is_loading } = blockly_store;

    return (
        <>
            {is_loading && (
                <>
                    <Text as="div" size="xxs" color="prominent" className="bot__loading-text">
                        Loading Blockly...
                    </Text>
                    <div className='bot__loading' data-testid='blockly-loader'>
                        <div className='bot__loading-spinner'>
                            <CustomLoader size="medium" />
                        </div>
                    </div>
                </>
            )}
        </>
    );
});

export default BlocklyLoading;
