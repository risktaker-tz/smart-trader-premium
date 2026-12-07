/** In-memory readiness tied to one broker account and connection. */
export type WorkspaceReadiness = {
    loginid: string;
    api: unknown;
    connection: unknown;
    symbols: {
        is_initialised: boolean;
        active_symbols: readonly unknown[];
    };
};
