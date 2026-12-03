import { premiumAdminAction, premiumRequest } from './api';

export type TPremiumPost = {
    id: string;
    title: string;
    content: string;
    post_type: 'guide' | 'notification';
    priority: 'normal' | 'important' | 'urgent';
    expires_at: string | null;
    created_at: string;
};

export type TAdminPremiumPost = TPremiumPost & {
    is_published: boolean;
    is_welcome: boolean;
    updated_at: string;
    version: number;
};

export type TPostPage<T> = { posts: T[]; has_more: boolean };

export const fetchPremiumPosts = (type: TPremiumPost['post_type'], page = 0) =>
    premiumRequest<TPostPage<TPremiumPost>>('/posts', { query: { type, page: String(page) } });

export const adminPremiumPosts = <T>(action: 'list' | 'save' | 'delete', args: Record<string, unknown> = {}) =>
    premiumAdminAction<T>(action, args, 'posts');
