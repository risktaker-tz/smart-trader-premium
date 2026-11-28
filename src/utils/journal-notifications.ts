import { arrayAsMessage, messageWithButton } from '@/components/notify-item';
import { localize } from '@deriv-com/translations';

const showErrorMessageWithButton = (
    message: string,
    block_id: string | undefined,
    showErrorMessage: (message: any) => void,
    centerAndHighlightBlock: () => void
) => {
    showErrorMessage(
        messageWithButton({
            unique_id: block_id as string,
            type: 'error',
            message,
            btn_text: localize('Go to block'),
            onClick: () => {
                centerAndHighlightBlock();
            },
        })
    );
};

export const isCustomJournalMessage = (
    { message, block_id, variable_name }: { message: unknown; block_id?: string; variable_name?: string },
    showErrorMessage: (message: any) => void,
    centerAndHighlightBlock: () => void,
    pushMessage: (message: any) => void
) => {
    // notify undefined variable block
    if (message === undefined && variable_name != null) {
        showErrorMessageWithButton(
            localize(
                "Variable '{{variable_name}}' has no value. Please set a value for variable '{{variable_name}}' to notify.",
                { variable_name }
            ),
            block_id,
            showErrorMessage,
            centerAndHighlightBlock
        );
        return true;
    }
    // notify null variable block
    if (message === null) {
        pushMessage('NULL');
        return true;
    }
    // notify NaN variable block
    if (Object.is(message, NaN)) {
        showErrorMessageWithButton(
            localize('Tried to perform an invalid operation.'),
            block_id,
            showErrorMessage,
            centerAndHighlightBlock
        );
        return true;
    }
    // notify list block
    if (Array.isArray(message)) {
        const message_length = message.length;
        const parsedArray = {
            header:
                variable_name !== 'null'
                    ? `${variable_name}: (${message_length})`
                    : localize('List: ({{message_length}})', { message_length }),
            content: parseArray(message),
        };
        pushMessage(arrayAsMessage(parsedArray));
        return true;
    }
    // notify boolean results
    if (typeof message === 'boolean') {
        pushMessage(message.toString());
        return true;
    }

    return false;
};

const parseArray = (message: any[]): { id: string; value: unknown }[] => {
    return message.map((item, idx: number) => {
        return {
            id: `${Date.now()}-${idx}`,
            value: item && Array.isArray(item) ? parseArray(item) : item,
        };
    });
};
