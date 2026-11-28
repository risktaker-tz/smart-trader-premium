declare global {
    interface Window {
        __webpack_public_path__: string;
        GrowthbookFeatures: { [key: string]: boolean };
        DerivInterCom: {
            initialize: (config: IntercomConfig) => void;
        };
        Intercom: any;
    }
}

export {};
