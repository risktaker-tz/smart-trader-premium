/**
 * Raw XML strategy files are loaded through raw-loader (see the rspack rule
 * for /\.xml$/ in rsbuild.config.ts). This ambient declaration types those
 * imports for `tsc --noEmit` only — no runtime code is shipped.
 */
declare module '*.xml' {
    const content: string;
    export default content;
}
