/**
 * Type-only shims for upstream Deriv packages that are not vendored in this
 * repository. The importing code uses these bindings exclusively in type
 * positions — the imports are erased at build time and no runtime code is
 * ever shipped for these modules. The shims restore the TypeScript
 * environment for `tsc --noEmit` only.
 */

// The upstream @deriv/stores workspace package (deriv-app monorepo) is not
 // vendored here. Vendored store classes only consume it as `core: TStores`
 // and via indexed lookups such as `TStores['client']`.
declare module '@deriv/stores/types' {
    export type TStores = Record<string, any>;
    export type TPortfolioPosition = Record<string, any>;
    export type TNotificationMessage = Record<string, any>;
}

// pako ships no TypeScript declarations; only the gzip member is consumed
// (data-collection-store). Type-only — no runtime code.
declare module 'pako' {
    export function gzip(data: string | Uint8Array): Uint8Array;
}

// react-loadable (v5) ships no TypeScript declarations. Only Loadable.Map is
// consumed (shared/utils/loader/lazy-load). Moved here from an inline
// `declare module` (invalid in a module file — TS2665). Type-only.
declare module 'react-loadable' {
    const Loadable: {
        Map: (options: {
            loader: Record<string, () => Promise<unknown>>;
            render: (loaded: Record<string, any>, props: object) => React.ReactElement;
            loading: () => React.ReactElement;
        }) => React.ReactElement;
    };
    export default Loadable;
}

// ua-parser-js (v0.x) ships no TypeScript declarations. Only the default
// export's os.name is consumed (shared/utils/os/os_detect). Type-only.
declare module 'ua-parser-js' {
    function UAParser(): { os: { name?: string } };
    export default UAParser;
}
