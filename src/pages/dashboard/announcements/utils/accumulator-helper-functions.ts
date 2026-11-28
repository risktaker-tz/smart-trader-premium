import { load, save_types } from '@/external/bot-skeleton';

// The vendored accumulator helpers reference the global Blockly bundle via the
// bare `Blockly` identifier (UMD global). Cast to our declared window.Blockly shape.
const BlocklyGlobal = Blockly as unknown as typeof window.Blockly;
import { ANNOUNCEMENTS, BUTTON_ACTION_TYPE, TAnnouncement, TAnnouncementItem } from '../config';

export const handleOnConfirmAccumulator = () => {
    import(/* webpackChunkName: `[request]` */ '@/external/bot-skeleton/scratch/xml/main.xml')
        .then(strategy_xml => {
            const strategy_dom = BlocklyGlobal.utils.xml.textToDom(strategy_xml.default);
            const modifyFieldDropdownValues = (name: string, value: string) => {
                const name_list = `${name.toUpperCase()}_LIST`;
                const el_blocks = strategy_dom?.querySelectorAll(`field[name="${name_list}"]`);

                el_blocks?.forEach((el_block: Element) => {
                    el_block.textContent = value;
                });
            };
            modifyFieldDropdownValues('tradetypecat', 'accumulator');

            const { derivWorkspace: workspace } = BlocklyGlobal;

            load({
                block_string: BlocklyGlobal.Xml.domToText(strategy_dom),
                file_name: 'Strategy with accumulator trade type',
                workspace,
                from: save_types.UNSAVED,
                drop_event: null,
                strategy_id: null,
                showIncompatibleStrategyDialog: null,
            });
        })
        .catch(error => {
            /* eslint-disable no-console */
            console.error('Failed to load strategy XML:', error);
        });
};

export const performButtonAction = (
    item: TAnnouncementItem,
    modalButtonAction: (announce_id: string, announcement: TAnnouncement) => void,
    handleRedirect: (url: string) => void
) => {
    switch (item.buttonAction) {
        case BUTTON_ACTION_TYPE.MODAL_BUTTON_ACTION: {
            return modalButtonAction(item.id, ANNOUNCEMENTS[item.id]);
        }
        case BUTTON_ACTION_TYPE.REDIRECT_BUTTON_ACTION: {
            const urlRedirect = ANNOUNCEMENTS[item.id].url_redirect;
            if (urlRedirect) {
                return handleRedirect(urlRedirect);
            }
            return false;
        }
        default:
            return false;
    }
};
