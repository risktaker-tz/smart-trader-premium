import { supabase } from '@/utils/supabase/client';
import { premiumRequest } from '@/utils/premium/api';

const endpoint = `${process.env.PREMIUM_BASE_PATH || '/premium'}/api/premium/materials`;
export type LearningTopic = { slug: string; title: string; description: string; cards: string[]; readerPages: string[] };
export type AdminTopic = Omit<LearningTopic, 'readerPages'> & {
    position: number; published: boolean; reader_pages: string[]; reader_approved: boolean; version: number;
};
export type Theme = 'light' | 'dark';
export type Kind = 'card' | 'reader';

export const fetchMaterials = () => premiumRequest<{ enabled: boolean; topics: LearningTopic[] }>('/materials');
export const assetQuery = (slug: string, kind: Kind, theme: Theme, index: number) =>
    new URLSearchParams({ asset: slug, kind, theme, index: String(index) });

export async function getAsset(slug: string, kind: Kind, theme: Theme, index: number, signal: AbortSignal) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token || signal.aborted) throw new Error('Active Premium membership required.');
    const response = await fetch(`${endpoint}?${assetQuery(slug, kind, theme, index)}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal,
    });
    if (!response.ok || response.headers.get('Content-Type') !== 'image/webp') {
        throw new Error('Artwork is currently unavailable.');
    }
    return response.blob();
}

export async function saveAdmin<T>(action: string, args: object = {}) {
    const token = sessionStorage.getItem('admin_session_token');
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action, args }), cache: 'no-store',
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || 'Premium Materials admin request failed.');
    return data as T;
}

export async function uploadArtwork(slug: string, kind: Kind, theme: Theme, index: number, file: File) {
    const token = sessionStorage.getItem('admin_session_token');
    const response = await fetch(`${endpoint}?${assetQuery(slug, kind, theme, index)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/webp', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: file, cache: 'no-store',
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || 'Artwork could not be uploaded.');
}
