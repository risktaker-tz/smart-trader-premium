import Loadable from 'react-loadable';

// The ambient module declaration for the untyped `react-loadable` package
// lives in src/types/vendor-shims.d.ts (type-level only).

export const makeLazyLoader =
    (importFn: () => Promise<unknown>, loaderFn: () => JSX.Element) => (component_name?: string) =>
        Loadable.Map({
            loader: {
                ComponentModule: importFn,
            },
            render(loaded: { [key: string]: any }, props: object) {
                const ComponentLazy = component_name
                    ? loaded.ComponentModule.default[component_name]
                    : loaded.ComponentModule.default;
                return <ComponentLazy {...props} />;
            },
            loading: loaderFn,
        });
