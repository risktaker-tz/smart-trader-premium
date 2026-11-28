import Text from '@/components/shared_ui/text';
import { Localize } from '@deriv-com/translations';

type TCopyTradingGuidanceProps = {
    body: string;
    title: string;
};

const CopyTradingGuidance = ({ body, title }: TCopyTradingGuidanceProps) => (
    <details className='copy-trading__guide'>
        <summary className='copy-trading__guide-summary'>
            <Text as='span' size='xs' weight='bold' className='copy-trading__guide-title'>
                <Localize i18n_default_text={title} />
            </Text>
        </summary>
        <Text as='p' size='xs' className='copy-trading__guide-text'>
            <Localize i18n_default_text={body} />
        </Text>
    </details>
);

export default CopyTradingGuidance;
