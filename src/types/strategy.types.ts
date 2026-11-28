export type TStrategy = {
    id: string;
    name: string;
    save_type: string;
    timestamp: number;
    xml: string;
    has_run?: boolean;
    last_run_at?: number;
    smart_traders_protected_runtime?: {
        bot_id?: string;
        bot_name?: string;
        created_at: string;
        source: 'smart-traders-protected';
    } | null;
};
