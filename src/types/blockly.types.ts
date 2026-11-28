export type TBlocklyEvents = {
    type: string;
    element: string;
    group: string;
    oldValue: string;
    blockId: string;
};

// Define Blockly types for consistent usage across the application
export interface BlocklyBlock {
    type: string;
    getFieldValue: (fieldName: string) => string;
    setFieldValue: (value: string, fieldName: string) => void;
    getChildByType: (type: string) => BlocklyBlock | null;
}

export interface BlocklyWorkspace {
    getAllBlocks: () => BlocklyBlock[];
    addChangeListener: (listener: (event: BlocklyEvent) => void) => void;
    removeChangeListener: (listener: (event: BlocklyEvent) => void) => void;
    render: () => void;
    // Additional methods used in load-modal-store
    asyncClear: () => void;
    cleanUp: (x?: number, y?: number, blocks_to_clean?: BlocklyBlock[]) => void;
    clearUndo: () => void;
    dispose: () => void;
    zoomCenter: (amount: number) => void;
    // Additional methods used in toolbox-store
    getToolboxCategoryCallback: (dynamic: string) => any;
    getVariablesOfType: (type: string) => any[];
    getButtonCallback: (callbackKey: string | null) => any;
    getGesture: () => any;
    getVariableMap: () => any;
    createPotentialVariableMap: () => void;
    // Additional properties
    cached_xml?: { main: string };
    strategy_to_load?: string;
    current_strategy_id?: string;
    RTL?: boolean;
    isFlyoutVisible?: boolean;
    horizontalLayout?: boolean;
    targetWorkspace?: BlocklyWorkspace;
    VariableMap?: any;
    options?: {
        readOnly?: boolean;
        collapse?: boolean;
        comments?: boolean;
        disable?: boolean;
        hasCategories?: boolean;
        languageTree?: HTMLElement | null;
    };
    svgBlockCanvas_?: SVGElement;
    // Additional members present on the runtime WorkspaceSvg instance
    clear?: () => void;
    getTopBlocks: (ordered?: boolean) => BlocklyBlock[];
    resizeContents?: () => void;
    scrollbar?: { resize?: () => void; set: (x: number, y: number) => void };
    // Undo/redo + view controls used by toolbar-store
    undo: (is_redo?: boolean) => void;
    getMetrics: () => { viewWidth: number; viewHeight: number; [key: string]: number };
    zoom: (x: number, y: number, amount: number) => void;
    undoStack_?: { length: number };
    redoStack_?: { length: number };
    waitForBlockEvent: (options: { block_type: string; event_type: string; timeout: number }) => Promise<void>;
}

export interface BlocklyEvent {
    type: string;
    element?: string;
    name?: string;
    oldValue?: string;
    newValue?: string;
}

export interface BlocklyEvents {
    BlockChange: new (
        block: BlocklyBlock,
        element: string,
        name: string,
        oldValue: string,
        newValue: string
    ) => BlocklyEvent;
    fire: (event: BlocklyEvent) => void;
    setGroup: (group: string | boolean) => void;
    getGroup: () => string;
    BLOCK_CREATE: string;
}

export interface BlocklyXml {
    domToWorkspace: (xml: Element, workspace: BlocklyWorkspace) => void;
    clearWorkspaceAndLoadFromXml: (xml: Element, workspace: BlocklyWorkspace) => void;
    textToDom: (text: string) => Element;
    domToBlock: (block_node: Node, workspace: BlocklyWorkspace) => BlocklyFlyoutBlock;
    NODE_BLOCK: string;
    workspaceToDom: (workspace: BlocklyWorkspace | null | undefined, opt_noId?: boolean) => Element;
    domToText: (xml: Element | Node) => string;
    domToPrettyText: (xml: Element | Node) => string;
}

// Block instance created by Blockly Xml.domToBlock inside the flyout preview workspaces.
export interface BlocklyFlyoutBlock {
    getHeightWidth: () => { width: number; height: number };
    isInFlyout: boolean;
    moveBy: (x: number, y: number) => void;
    getSvgRoot: () => Element | null;
    addSelect: () => void;
    removeSelect: () => void;
}

export interface BlocklyUtils {
    xml: {
        textToDom: (text: string) => Element;
    };
    idGenerator: {
        genUid: () => string;
    };
    genUid: () => string;
}

export interface BlocklyThemes {
    zelos_renderer?: any;
}

export interface BlocklyXmlValues {
    strategy_id?: string;
    convertedDom: Element;
    block_string?: string;
    from?: string;
    file_name?: string;
    smart_traders_protected_runtime?: {
        bot_id?: string;
        bot_name?: string;
        created_at: string;
        source: 'smart-traders-protected';
    };
}

export interface BlocklyProcedures {
    allProcedures: (workspace: BlocklyWorkspace) => any[][];
    populateDynamicProcedures: (procedures: any) => any[];
}

export interface BlocklyDataCategory {
    search: (variables: any[]) => any[];
}

// Extend the Window interface to include Blockly types
declare global {
    interface Window {
        Blockly: {
            derivWorkspace?: BlocklyWorkspace;
            Events: BlocklyEvents;
            Xml: BlocklyXml;
            utils: BlocklyUtils;
            Themes?: BlocklyThemes;
            inject: (container: HTMLElement | null, options: any) => BlocklyWorkspace;
            getMainWorkspace: () => BlocklyWorkspace;
            xmlValues?: BlocklyXmlValues;
            Procedures: BlocklyProcedures;
            DataCategory: BlocklyDataCategory & ((workspace: BlocklyWorkspace) => any[]);
            Blocks: { [key: string]: any };
            HorizontalFlyout: any;
            VerticalFlyout: any;
            Options: any;
            browserEvents: any;
            svgResize: (workspace: BlocklyWorkspace) => void;
            Block: {
                getDimensions: (node: Element) => { width: number; height: number };
            };
        };
    }
}
