import { save_types } from '@/external/bot-skeleton/constants/save-type';
import { DBOT_TABS } from '@/constants/bot-contents';
import DBotStore from '@/external/bot-skeleton/scratch/dbot-store';
import { clearProtectedBotRuntime, createProtectedBotRuntime, markWorkspaceAsProtectedBot } from './protected-bot';

type TLoadBotOptions = {
    protected_bot?: boolean;
    bot_id?: string;
};

const WORKSPACE_READY_TIMEOUT_MS = 7000;
const BOT_BUILDER_MOUNT_DELAY_MS = 650;
const BLOCK_REGISTRY_READY_TIMEOUT_MS = 5000;

const wait = (delay_ms: number) => new Promise(resolve => setTimeout(resolve, delay_ms));

const getBlocklyWorkspace = () => window.Blockly?.derivWorkspace;

const switchToBotBuilder = (handleTabChange?: (tab_index: number) => void) => {
    if (handleTabChange) {
        handleTabChange(DBOT_TABS.BOT_BUILDER);
        return;
    }

    const rootStore = DBotStore?.instance as { dashboard?: { setActiveTab: (tab_index: number) => void } } | null;
    if (rootStore?.dashboard) {
        rootStore.dashboard.setActiveTab(DBOT_TABS.BOT_BUILDER);
    }
};

const isWorkspaceVisible = () => {
    const scratch_div = document.getElementById('scratch_div');
    if (!scratch_div) return false;

    const rect = scratch_div.getBoundingClientRect();
    return (
        rect.width > 0 &&
        rect.height > 0 &&
        document.querySelector('.bot-builder--active')?.contains(scratch_div)
    );
};

const waitForWorkspace = async () => {
    const started_at = Date.now();

    while (Date.now() - started_at < WORKSPACE_READY_TIMEOUT_MS) {
        const workspace = getBlocklyWorkspace();
        if (workspace && isWorkspaceVisible()) return workspace;

        await wait(100);
    }

    const workspace = getBlocklyWorkspace();
    if (workspace) return workspace;

    throw new Error('Blockly workspace not initialized');
};

const getBotBlockTypes = (block_string: string) => {
    const xmlDoc = new DOMParser().parseFromString(block_string, 'application/xml');
    return Array.from(xmlDoc.querySelectorAll('block, shadow'))
        .map(block => block.getAttribute('type'))
        .filter((block_type): block_type is string => Boolean(block_type));
};

const waitForBlockRegistry = async (block_types: string[]) => {
    const uniqueBlockTypes = Array.from(new Set(block_types));
    const started_at = Date.now();
    let missingBlockTypes: string[] = [];

    while (Date.now() - started_at < BLOCK_REGISTRY_READY_TIMEOUT_MS) {
        missingBlockTypes = uniqueBlockTypes.filter(block_type => !window.Blockly?.Blocks?.[block_type]);
        if (!missingBlockTypes.length) return;

        await wait(100);
    }

    if (missingBlockTypes.length) {
        throw new Error(`Bot file contains unsupported blocks: ${missingBlockTypes.join(', ')}`);
    }
};

const refreshWorkspaceLayout = (workspace: ReturnType<typeof getBlocklyWorkspace>) => {
    if (!workspace) return;

    const resize = () => {
        try {
            window.dispatchEvent(new Event('resize'));
            window.Blockly?.svgResize?.(workspace);
            workspace.resizeContents?.();
            workspace.scrollbar?.resize?.();
            revealLoadedWorkspace(workspace);
        } catch (error) {
            console.warn('Failed to refresh Blockly workspace layout:', error);
        }
    };

    requestAnimationFrame(resize);
    [160, 420].forEach(delay_ms => setTimeout(resize, delay_ms));
};

const getCanvasScale = (blockCanvas: SVGGElement | null | undefined, workspace?: ReturnType<typeof getBlocklyWorkspace>) => {
    const workspace_scale = Number((workspace as typeof workspace & { scale?: number })?.scale);
    if (Number.isFinite(workspace_scale) && workspace_scale > 0 && workspace_scale !== 1) {
        return workspace_scale;
    }

    const transform = blockCanvas?.getAttribute('transform') || '';
    const scaleMatch = transform.match(/scale\((-?\d+(?:\.\d+)?)\)/);
    const scale = scaleMatch ? Number(scaleMatch[1]) : 1;

    if (Number.isFinite(scale) && scale > 0 && scale !== 1) {
        return scale;
    }

    return window.innerWidth < 768 ? 0.6 : 0.65;
};

const revealLoadedWorkspace = (workspace: ReturnType<typeof getBlocklyWorkspace>) => {
    if (!workspace) return;

    const workspaceWithCanvas = workspace as typeof workspace & {
        svgBlockCanvas_?: SVGGElement;
    };
    const blockCanvas = workspaceWithCanvas.svgBlockCanvas_;
    if (!blockCanvas) return;

    const scale = getCanvasScale(blockCanvas, workspace);
    const targetX = window.innerWidth < 768 ? 16 : 240;
    const targetY = window.innerWidth < 768 ? 60 : 20;

    blockCanvas.setAttribute('transform', `translate(${targetX}, ${targetY}) scale(${scale})`);
};

const resetWorkspaceViewport = (workspace: ReturnType<typeof getBlocklyWorkspace>) => {
    if (!workspace) return;

    try {
        workspace.scrollbar?.set?.(0, 0);
        revealLoadedWorkspace(workspace);
    } catch (error) {
        console.warn('Failed to reset Blockly viewport:', error);
    }
};

const positionLoadedBlocks = (workspace: ReturnType<typeof getBlocklyWorkspace>) => {
    if (!workspace) return;

    try {
        const topBlocks = workspace.getTopBlocks?.(false) || [];
        if (topBlocks.length) {
            workspace.cleanUp?.(20, 20, topBlocks);
        }
        resetWorkspaceViewport(workspace);
    } catch (error) {
        console.warn('Failed to position imported bot blocks:', error);
    }
};

const loadBlocksIntoVisibleWorkspace = (block_string: string, workspace: ReturnType<typeof getBlocklyWorkspace>) => {
    if (!workspace) return null;

    const xml = window.Blockly.utils.xml.textToDom(block_string);
    resetWorkspaceViewport(workspace);
    workspace.clear?.();
    window.Blockly.Xml.clearWorkspaceAndLoadFromXml(xml, workspace);
    positionLoadedBlocks(workspace);

    return xml;
};

const loadBotBlockString = async (
    block_string: string,
    bot_name: string,
    handleTabChange?: (tab_index: number) => void,
    options: TLoadBotOptions = {}
) => {
    if (!block_string) {
        throw new Error('Bot file is empty');
    }

    switchToBotBuilder(handleTabChange);
    await wait(BOT_BUILDER_MOUNT_DELAY_MS);

    const workspace = await waitForWorkspace();
    await waitForBlockRegistry(getBotBlockTypes(block_string));

    const strategyId = window.Blockly.utils.idGenerator.genUid();
    const protectedRuntime = options.protected_bot ? createProtectedBotRuntime(options.bot_id, bot_name) : null;
    window.Blockly.Events.setGroup(`smart-trader-load${Date.now()}`);
    const loadedXml = loadBlocksIntoVisibleWorkspace(block_string, workspace);
    const visibleWorkspace = await waitForWorkspace();

    if (!visibleWorkspace.getAllBlocks?.().length) {
        throw new Error('Bot file imported without visible blocks');
    }

    positionLoadedBlocks(visibleWorkspace);
    window.Blockly.Events.setGroup(false);

    if (loadedXml) {
        const { save_modal } = (DBotStore.instance || {}) as {
            save_modal?: { updateBotName?: (bot_name: string) => void };
        };
        save_modal?.updateBotName?.(bot_name);
        visibleWorkspace.clearUndo?.();
        visibleWorkspace.current_strategy_id = strategyId;
        window.Blockly.xmlValues = {
            ...(window.Blockly.xmlValues || {}),
            convertedDom: loadedXml,
            file_name: bot_name,
            from: save_types.LOCAL,
            strategy_id: strategyId,
        };

        if (protectedRuntime) {
            markWorkspaceAsProtectedBot(protectedRuntime);
        } else {
            clearProtectedBotRuntime();
        }
    }

    refreshWorkspaceLayout(visibleWorkspace);
};

/**
 * Load a bot from a Supabase storage URL
 * This function fetches the bot XML file and loads it into the workspace
 */
export const loadBotFromUrl = async (
    bot_file_url: string,
    bot_name: string,
    handleTabChange?: (tab_index: number) => void,
    options: TLoadBotOptions = {}
): Promise<void> => {
    try {
        document.body.classList.add('bot-loader-is-importing');

        // Fetch the bot XML file from Supabase storage
        const response = await fetch(bot_file_url);
        
        if (!response.ok) {
            throw new Error(`Failed to fetch bot file: ${response.statusText}`);
        }

        const block_string = await response.text();
        await loadBotBlockString(block_string, bot_name, handleTabChange, options);
    } catch (error) {
        console.error('Failed to load bot from URL:', error);
        throw error;
    } finally {
        window.Blockly?.Events?.setGroup(false);
        setTimeout(() => document.body.classList.remove('bot-loader-is-importing'), 500);
    }
};

export const loadBotFromXmlString = async (
    block_string: string,
    bot_name: string,
    handleTabChange?: (tab_index: number) => void,
    options: TLoadBotOptions = {}
): Promise<void> => {
    try {
        document.body.classList.add('bot-loader-is-importing');
        await loadBotBlockString(block_string, bot_name, handleTabChange, options);
    } catch (error) {
        console.error('Failed to load bot from XML string:', error);
        throw error;
    } finally {
        window.Blockly?.Events?.setGroup(false);
        setTimeout(() => document.body.classList.remove('bot-loader-is-importing'), 500);
    }
};
