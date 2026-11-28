export type TBotData = {
    uuid: string;
    bot_id: string;
    bot_name: string;
    bot_description?: string;
    category_id?: string | null;
    category_name?: string;
    bot_file_url?: string;
    created_at: string;
    updated_at: string;
    is_archived: boolean;
    is_featured?: boolean;
    featured_order?: number | null;
    featured_at?: string | null;
};

export type TBotFormData = {
    bot_id: string;
    bot_name: string;
    bot_description?: string;
    category_id?: string | null;
    bot_file_url?: string;
    is_featured?: boolean;
    featured_order?: number | null;
};

export type TBotCategory = {
    id: string;
    category_name: string;
    display_order: number;
    is_archived: boolean;
    created_at: string;
    updated_at: string;
};

export type TBotCardProps = {
    bot: TBotData;
    onLoadBot: (bot: TBotData) => void;
    isLoading: boolean;
    isFavorite?: boolean;
    onToggleFavorite?: (bot: TBotData) => void;
};
