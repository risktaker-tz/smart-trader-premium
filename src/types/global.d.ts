declare global {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let google: any;
    interface Window {
        sendRequestsStatistic: (is_running: boolean) => void;
        // Cross-component flags shared with the vendored trade engine (Purchase.js)
        BinaryBotDirectionReversed?: boolean;
        BinaryBotHedgeDirectionChangeRequest?: number;
    }
}

// Blockly toolbox XML is authored as JSX (toolbox-items.tsx) — <mutation />
// is a Blockly-specific tag forwarded verbatim to the XML serializer.
declare module 'react' {
    namespace JSX {
        interface IntrinsicElements {
            mutation: { [key: string]: unknown };
        }
    }
}

export {};
