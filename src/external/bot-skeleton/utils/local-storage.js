import localForage from 'localforage';
import LZString from 'lz-string';
import { getProtectedBotRuntime } from '../../../utils/protected-bot';
import { config } from '../constants';
import { save_types } from '../constants/save-type';
import DBotStore from '../scratch/dbot-store';
import {
    findWorkspaceForSuccessfulRun,
    getWorkspaceStrategySignature,
    removeDuplicateUsedWorkspaces,
} from './workspace-selection';

/**
 * Save workspace to localStorage
 * @param {String} save_type // constants/save_types.js (unsaved, local, googledrive)
 * @param {window.Blockly.Events} event // Blockly event object
 */
export const saveWorkspaceToRecent = async (xml, save_type = save_types.UNSAVED, options = {}) => {
    const mark_as_used = options.mark_as_used === true;
    const protected_runtime = getProtectedBotRuntime();
    const xml_dom = convertStrategyToIsDbot(xml);
    // Ensure strategies don't go through expensive conversion.
    xml.setAttribute('is_dbot', true);
    const {
        load_modal: { updateListStrategies },
        save_modal,
    } = DBotStore.instance;

    let workspace_id = window.Blockly.derivWorkspace.current_strategy_id || window.Blockly.utils.idGenerator.genUid();
    const workspaces = await getSavedWorkspaces();
    const current_xml = Blockly.Xml.domToText(xml_dom);
    const strategy_signature = getWorkspaceStrategySignature(current_xml);
    const current_timestamp = Date.now();
    let current_workspace_index = mark_as_used
        ? findWorkspaceForSuccessfulRun(workspaces, workspace_id, current_xml)
        : workspaces.findIndex(workspace => workspace.id === workspace_id);

    if (current_workspace_index >= 0 && mark_as_used && workspaces[current_workspace_index].id !== workspace_id) {
        workspace_id = workspaces[current_workspace_index].id;
        window.Blockly.derivWorkspace.current_strategy_id = workspace_id;
    }

    if (current_workspace_index >= 0) {
        const current_workspace = workspaces[current_workspace_index];
        current_workspace.xml = current_xml;
        current_workspace.strategy_signature = strategy_signature;
        current_workspace.name = save_modal.bot_name;
        current_workspace.timestamp = current_timestamp;
        current_workspace.save_type = mark_as_used && current_workspace.save_type ? current_workspace.save_type : save_type;
        current_workspace.smart_traders_protected_runtime = protected_runtime || null;
        if (mark_as_used) {
            current_workspace.has_run = true;
            current_workspace.last_run_at = current_timestamp;
        }
    } else {
        workspaces.push({
            id: workspace_id,
            timestamp: current_timestamp,
            name: save_modal.bot_name || config().default_file_name,
            xml: current_xml,
            strategy_signature,
            save_type,
            has_run: mark_as_used,
            last_run_at: mark_as_used ? current_timestamp : 0,
            smart_traders_protected_runtime: protected_runtime || null,
        });
    }

    const persisted_workspaces = mark_as_used
        ? removeDuplicateUsedWorkspaces(workspaces, workspace_id, strategy_signature)
        : workspaces;

    persisted_workspaces
        .sort((a, b) => {
            return new Date(a.timestamp) - new Date(b.timestamp);
        })
        .reverse();

    if (persisted_workspaces.length > 10) {
        persisted_workspaces.pop();
    }
    updateListStrategies(persisted_workspaces);
    await localForage.setItem('saved_workspaces', LZString.compress(JSON.stringify(persisted_workspaces)));
};

export const getSavedWorkspaces = async () => {
    try {
        return JSON.parse(LZString.decompress(await localForage.getItem('saved_workspaces'))) || [];
    } catch {
        return [];
    }
};

export const removeExistingWorkspace = async workspace_id => {
    const workspaces = await getSavedWorkspaces();
    const current_workspace_index = workspaces.findIndex(workspace => workspace.id === workspace_id);

    if (current_workspace_index >= 0) {
        workspaces.splice(current_workspace_index, 1);
    }

    await localForage.setItem('saved_workspaces', LZString.compress(JSON.stringify(workspaces)));
};

export const convertStrategyToIsDbot = xml_dom => {
    if (!xml_dom) return;
    if (xml_dom.hasAttribute('collection') && xml_dom.getAttribute('collection') === 'true') {
        xml_dom.setAttribute('collection', 'true');
    }
    xml_dom.setAttribute('is_dbot', 'true');
    return xml_dom;
};
