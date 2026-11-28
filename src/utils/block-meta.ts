type TBlockMeta = {
    description: string;
    display_name: string;
    key_words?: string;
};

const getFallbackDisplayName = (block_type: string) =>
    block_type
        .split('_')
        .filter(Boolean)
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');

export const getBlockMeta = (block_type: string): TBlockMeta => {
    const block_definition = window.Blockly?.Blocks?.[block_type];

    if (typeof block_definition?.meta === 'function') {
        const metadata = block_definition.meta();

        return {
            description: typeof metadata?.description === 'string' ? metadata.description : '',
            display_name:
                typeof metadata?.display_name === 'string' && metadata.display_name
                    ? metadata.display_name
                    : getFallbackDisplayName(block_type),
            key_words: typeof metadata?.key_words === 'string' ? metadata.key_words : '',
        };
    }

    return {
        description: '',
        display_name: getFallbackDisplayName(block_type),
        key_words: '',
    };
};

