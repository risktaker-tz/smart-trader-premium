import { adminRpc } from './adminApi';
import { DEFAULT_APP_SETTINGS, getAppSetting, notifyAppSettingsChanged, upsertAppSetting } from './appSettings';
import { supabase } from './client';

export type TPlatform =
    | 'whatsapp'
    | 'telegram'
    | 'tiktok'
    | 'facebook'
    | 'youtube'
    | 'twitter'
    | 'instagram'
    | 'linkedin'
    | 'discord'
    | 'threads'
    | 'reddit'
    | 'pinterest'
    | 'snapchat'
    | 'website'
    | 'email'
    | 'phone'
    | 'custom';

export type TCommunityLinkType = 'personal' | 'group' | 'channel' | 'page' | 'support' | 'custom';

export type TCommunityLink = {
    id: string;
    platform: TPlatform;
    url: string;
    link_type: TCommunityLinkType;
    label?: string | null;
    icon_url?: string | null;
    display_order: number;
    is_active: boolean;
    created_at?: string;
    updated_at?: string;
};

export type TCommunityLinkInput = {
    platform: TPlatform;
    url: string;
    link_type?: TCommunityLinkType;
    label?: string | null;
    icon_url?: string | null;
    display_order?: number;
    is_active?: boolean;
};

// Platform configuration with Font Awesome icons and display names
// Using Font Awesome 6.5.1 which includes fa-x-twitter
export const PLATFORM_CONFIG: Record<TPlatform, { icon: string; label: string }> = {
    whatsapp: { icon: 'fab fa-whatsapp', label: 'WhatsApp' },
    telegram: { icon: 'fab fa-telegram', label: 'Telegram' },
    tiktok: { icon: 'fab fa-tiktok', label: 'TikTok' },
    facebook: { icon: 'fab fa-facebook', label: 'Facebook' },
    youtube: { icon: 'fab fa-youtube', label: 'YouTube' },
    twitter: { icon: 'fab fa-x-twitter', label: 'X (Twitter)' },
    instagram: { icon: 'fab fa-instagram', label: 'Instagram' },
    linkedin: { icon: 'fab fa-linkedin', label: 'LinkedIn' },
    discord: { icon: 'fab fa-discord', label: 'Discord' },
    threads: { icon: 'fab fa-threads', label: 'Threads' },
    reddit: { icon: 'fab fa-reddit', label: 'Reddit' },
    pinterest: { icon: 'fab fa-pinterest', label: 'Pinterest' },
    snapchat: { icon: 'fab fa-snapchat', label: 'Snapchat' },
    website: { icon: 'fas fa-globe', label: 'Website' },
    email: { icon: 'fas fa-envelope', label: 'Email' },
    phone: { icon: 'fas fa-phone', label: 'Phone' },
    custom: { icon: 'fas fa-link', label: 'Custom' },
};

export const LINK_TYPE_CONFIG: Record<TCommunityLinkType, { icon: string; label: string }> = {
    personal: { icon: 'fas fa-user', label: 'Personal contact' },
    group: { icon: 'fas fa-user-group', label: 'Group' },
    channel: { icon: 'fas fa-bullhorn', label: 'Channel' },
    page: { icon: 'fas fa-window-maximize', label: 'Page' },
    support: { icon: 'fas fa-headset', label: 'Support' },
    custom: { icon: 'fas fa-link', label: 'Custom link' },
};

export const AVAILABLE_LINK_TYPES = Object.keys(LINK_TYPE_CONFIG) as TCommunityLinkType[];

// List of all available platforms for dropdown
export const AVAILABLE_PLATFORMS: TPlatform[] = [
    'whatsapp',
    'telegram',
    'tiktok',
    'facebook',
    'youtube',
    'twitter',
    'instagram',
    'linkedin',
    'discord',
    'threads',
    'reddit',
    'pinterest',
    'snapchat',
    'website',
    'email',
    'phone',
    'custom',
];

export const getDefaultCommunityLinkType = (platform: TPlatform): TCommunityLinkType => {
    if (platform === 'whatsapp') return 'group';
    if (platform === 'telegram') return 'channel';
    if (platform === 'email' || platform === 'phone') return 'personal';
    if (platform === 'custom') return 'custom';
    return 'page';
};

export const getCommunityLinkLabel = (link: TCommunityLink): string => {
    const customLabel = link.label?.trim();
    if (customLabel) return customLabel;

    const platform = PLATFORM_CONFIG[link.platform]?.label || 'Community';
    const linkType = link.link_type || getDefaultCommunityLinkType(link.platform);
    const typeLabel = LINK_TYPE_CONFIG[linkType]?.label || LINK_TYPE_CONFIG.page.label;
    return `${platform} ${typeLabel.toLowerCase()}`;
};

export const normalizeCommunityLinks = (links: TCommunityLink[]): TCommunityLink[] =>
    links.map(link => ({
        ...link,
        link_type: link.link_type || getDefaultCommunityLinkType(link.platform),
    }));

export const getCommunityLinkHref = (link: Pick<TCommunityLink, 'platform' | 'url'>): string | null => {
    const value = link.url.trim();
    if (!value) return null;

    if (link.platform === 'email') {
        const href = value.startsWith('mailto:') ? value : `mailto:${value}`;
        return /^mailto:[^\s@]+@[^\s@]+$/i.test(href) ? href : null;
    }
    if (link.platform === 'phone') {
        const href = value.startsWith('tel:') ? value : `tel:${value}`;
        return /^tel:[+0-9()\s.-]+$/i.test(href) ? href : null;
    }

    const href = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    try {
        const parsed = new URL(href);
        return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString() : null;
    } catch {
        return null;
    }
};

/**
 * Fetch all active community links ordered by display_order
 */
export const getCommunityLinks = async (): Promise<TCommunityLink[]> => {
    try {
        const { data, error } = await supabase
            .from('community_links')
            .select('*')
            .eq('is_active', true)
            .order('display_order', { ascending: true })
            .order('updated_at', { ascending: false });

        if (error) {
            console.error('Error fetching community links:', error);
            return getCommunityFallbackLinks();
        }

        return normalizeCommunityLinks((data || []) as TCommunityLink[]);
    } catch (error) {
        console.error('Failed to fetch community links:', error);
        return getCommunityFallbackLinks();
    }
};

const getCommunityWhatsappFallback = async (): Promise<TCommunityLink | null> => {
    const whatsappUrl =
        (await getAppSetting('community_whatsapp_link')) || DEFAULT_APP_SETTINGS.community_whatsapp_link || '';

    if (!whatsappUrl) return null;

    return {
        id: 'fallback-whatsapp',
        platform: 'whatsapp',
        url: whatsappUrl,
        link_type: 'group',
        label: 'WhatsApp group',
        display_order: 0,
        is_active: true,
    };
};

const getCommunityFallbackLinks = async (): Promise<TCommunityLink[]> => {
    const whatsappFallback = await getCommunityWhatsappFallback();
    return whatsappFallback ? [whatsappFallback] : [];
};

/**
 * Fetch all community links (including inactive) for admin management
 */
export const getAllCommunityLinks = async (): Promise<TCommunityLink[]> => {
    try {
        const { data, error } = await supabase
            .from('community_links')
            .select('*')
            .order('display_order', { ascending: true });

        if (error) {
            console.error('Error fetching all community links:', error);
            return [];
        }

        return data || [];
    } catch (error) {
        console.error('Failed to fetch all community links:', error);
        return [];
    }
};

/**
 * Add a new community link
 */
export const addCommunityLink = async (linkData: TCommunityLinkInput): Promise<TCommunityLink | null> => {
    try {
        const { data, error } = await adminRpc<TCommunityLink>('admin_add_community_link', {
            p_link: {
                platform: linkData.platform,
                url: linkData.url,
                link_type: linkData.link_type ?? getDefaultCommunityLinkType(linkData.platform),
                label: linkData.label?.trim() || null,
                icon_url: linkData.icon_url?.trim() || null,
                display_order: linkData.display_order ?? 0,
                is_active: linkData.is_active ?? true,
            },
        });

        if (error) {
            console.error('Error adding community link:', error);
            return null;
        }

        if (data) notifyAppSettingsChanged('community_links');
        return data;
    } catch (error) {
        console.error('Failed to add community link:', error);
        return null;
    }
};

/**
 * Update an existing community link
 */
export const updateCommunityLink = async (id: string, updates: Partial<TCommunityLinkInput>): Promise<boolean> => {
    try {
        const { data, error } = await adminRpc<boolean>('admin_update_community_link', {
            p_id: id,
            p_updates: updates,
        });

        if (error) {
            console.error('Error updating community link:', error);
            return false;
        }

        const success = data === true;
        if (success) notifyAppSettingsChanged('community_links');
        return success;
    } catch (error) {
        console.error('Failed to update community link:', error);
        return false;
    }
};

/**
 * Delete a community link
 */
export const deleteCommunityLink = async (id: string): Promise<boolean> => {
    try {
        const { data, error } = await adminRpc<boolean>('admin_delete_community_link', {
            p_id: id,
        });

        if (error) {
            console.error('Error deleting community link:', error);
            return false;
        }

        const success = data === true;
        if (success) notifyAppSettingsChanged('community_links');
        return success;
    } catch (error) {
        console.error('Failed to delete community link:', error);
        return false;
    }
};

/**
 * Toggle a community link's active status
 */
export const toggleCommunityLinkActive = async (id: string, isActive: boolean): Promise<boolean> => {
    try {
        const { data, error } = await adminRpc<boolean>('admin_update_community_link', {
            p_id: id,
            p_updates: { is_active: isActive },
        });

        if (error) {
            console.error('Error toggling community link:', error);
            return false;
        }

        const success = data === true;
        if (success) notifyAppSettingsChanged('community_links');
        return success;
    } catch (error) {
        console.error('Failed to toggle community link:', error);
        return false;
    }
};

export const savePrimaryWhatsappCommunityLink = async (url: string): Promise<boolean> => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) return false;

    const existingLinks = await getAllCommunityLinks();
    const existingWhatsappLink = existingLinks.find(link => link.platform === 'whatsapp');

    if (existingWhatsappLink) {
        const success = await updateCommunityLink(existingWhatsappLink.id, {
            platform: 'whatsapp',
            url: trimmedUrl,
            display_order: 0,
            is_active: true,
        });
        if (!success) return false;
    } else {
        const createdLink = await addCommunityLink({
            platform: 'whatsapp',
            url: trimmedUrl,
            display_order: 0,
            is_active: true,
        });
        if (!createdLink) return false;
    }

    await upsertAppSetting('community_whatsapp_link', trimmedUrl, 'Primary WhatsApp community invite link.');
    return true;
};

/**
 * Reorder community links
 */
export const reorderCommunityLinks = async (orderedIds: string[]): Promise<boolean> => {
    try {
        const { data, error } = await adminRpc<boolean>('admin_reorder_community_links', {
            p_ordered_ids: orderedIds,
        });

        if (error) {
            console.error('Error reordering community links');
            return false;
        }

        const success = data === true;
        if (success) notifyAppSettingsChanged('community_links');
        return success;
    } catch (error) {
        console.error('Failed to reorder community links:', error);
        return false;
    }
};
