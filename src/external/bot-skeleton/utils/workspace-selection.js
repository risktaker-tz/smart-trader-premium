export const getLatestWorkspace = (workspaces = []) =>
    [...workspaces]
        .filter(workspace => workspace?.save_type && workspace?.xml)
        .sort((left, right) => Number(right.timestamp || 0) - Number(left.timestamp || 0))[0] || null;

export const isUsedWorkspace = workspace => workspace?.has_run === true;

export const getUsedWorkspaces = (workspaces = []) => workspaces.filter(isUsedWorkspace);

const VOLATILE_WORKSPACE_ATTRIBUTES = new Set(['id', 'x', 'y']);

const serializeStrategyNode = node => {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue?.trim() || '';
    if (node.nodeType !== 1) return '';

    const attributes = Array.from(node.attributes || [])
        .filter(attribute => !VOLATILE_WORKSPACE_ATTRIBUTES.has(attribute.name.toLowerCase()))
        .map(attribute => [attribute.name, attribute.value])
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([name, value]) => `${name}=${JSON.stringify(value)}`)
        .join('|');
    const children = Array.from(node.childNodes || []).map(serializeStrategyNode).filter(Boolean).join('');

    return `<${node.nodeName.toLowerCase()}${attributes ? `|${attributes}` : ''}>${children}</${node.nodeName.toLowerCase()}>`;
};

export const getWorkspaceStrategySignature = (xml = '') => {
    const normalizedXml = String(xml || '').trim();
    if (!normalizedXml) return '';

    try {
        const parser = new DOMParser();
        const document = parser.parseFromString(normalizedXml, 'text/xml');
        if (document.querySelector('parsererror')) throw new Error('Invalid workspace XML');
        return serializeStrategyNode(document.documentElement);
    } catch {
        return normalizedXml
            .replace(/\s(?:id|x|y)=(['"])[\s\S]*?\1/gi, '')
            .replace(/>\s+</g, '><')
            .trim();
    }
};

export const findWorkspaceForSuccessfulRun = (workspaces = [], workspaceId = '', xml = '') => {
    const matchingIdIndex = workspaces.findIndex(workspace => workspace?.id === workspaceId);
    if (matchingIdIndex >= 0) return matchingIdIndex;
    const strategySignature = getWorkspaceStrategySignature(xml);
    if (!strategySignature) return -1;

    return workspaces.findIndex(
        workspace =>
            workspace?.has_run === true &&
            (workspace?.strategy_signature || getWorkspaceStrategySignature(workspace?.xml)) === strategySignature
    );
};

export const removeDuplicateUsedWorkspaces = (workspaces = [], workspaceId = '', strategySignature = '') => {
    if (!workspaceId || !strategySignature) return workspaces;

    return workspaces.filter(
        workspace =>
            workspace?.id === workspaceId ||
            workspace?.has_run !== true ||
            (workspace?.strategy_signature || getWorkspaceStrategySignature(workspace?.xml)) !== strategySignature
    );
};

export const ACTIVE_WORKSPACE_SESSION_KEY = 'dbot_active_workspace_id';

const resolveSessionStorage = storage => {
    if (storage !== undefined) return storage;
    try {
        return window.sessionStorage;
    } catch {
        return null;
    }
};

export const getSessionWorkspace = (workspaces = [], storage) => {
    const workspaceId = resolveSessionStorage(storage)?.getItem?.(ACTIVE_WORKSPACE_SESSION_KEY);
    if (!workspaceId) return null;

    return workspaces.find(workspace => workspace?.id === workspaceId && workspace?.xml) || null;
};

export const setSessionWorkspaceId = (workspaceId, storage) => {
    const sessionStorage = resolveSessionStorage(storage);
    if (!workspaceId) {
        sessionStorage?.removeItem?.(ACTIVE_WORKSPACE_SESSION_KEY);
        return;
    }

    sessionStorage?.setItem?.(ACTIVE_WORKSPACE_SESSION_KEY, workspaceId);
};
