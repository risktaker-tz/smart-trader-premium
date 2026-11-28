import type { BlocklyXmlValues } from '@/types/blockly.types';

const PROTECTED_BOT_SOURCE = 'smart-traders-protected';

type TProtectedBotRuntime = {
    bot_id?: string;
    bot_name?: string;
    created_at: string;
    source: typeof PROTECTED_BOT_SOURCE;
};

const getWorkspace = () => window.Blockly?.derivWorkspace;

const setWorkspaceProtection = (workspace: ReturnType<typeof getWorkspace>, runtime: TProtectedBotRuntime | null) => {
    if (!workspace) return;
    (workspace as typeof workspace & { smart_traders_protected_runtime?: TProtectedBotRuntime | null }).smart_traders_protected_runtime = runtime;
};

export const createProtectedBotRuntime = (bot_id?: string, bot_name?: string): TProtectedBotRuntime => ({
    bot_id,
    bot_name,
    created_at: new Date().toISOString(),
    source: PROTECTED_BOT_SOURCE,
});

export const markWorkspaceAsProtectedBot = (runtime: TProtectedBotRuntime) => {
    setWorkspaceProtection(getWorkspace(), runtime);
    window.Blockly.xmlValues = {
        ...((window.Blockly.xmlValues || {}) as BlocklyXmlValues),
        smart_traders_protected_runtime: runtime,
    };
};

export const clearProtectedBotRuntime = () => {
    setWorkspaceProtection(getWorkspace(), null);
    if (window.Blockly?.xmlValues) {
        delete window.Blockly.xmlValues.smart_traders_protected_runtime;
    }
};

export const isProtectedBotWorkspace = () => {
    const workspace = getWorkspace() as ReturnType<typeof getWorkspace> & {
        smart_traders_protected_runtime?: TProtectedBotRuntime | null;
    };

    return Boolean(workspace?.smart_traders_protected_runtime || window.Blockly?.xmlValues?.smart_traders_protected_runtime);
};

export const getProtectedBotRuntime = (): TProtectedBotRuntime | null => {
    const workspace = getWorkspace() as ReturnType<typeof getWorkspace> & {
        smart_traders_protected_runtime?: TProtectedBotRuntime | null;
    };

    return workspace?.smart_traders_protected_runtime || window.Blockly?.xmlValues?.smart_traders_protected_runtime || null;
};

export const getProtectedBotMessage = () =>
    'This Smart Traders bot is protected. You can run, stop, reset, or delete it inside the site, but exporting or saving its XML is disabled.';
