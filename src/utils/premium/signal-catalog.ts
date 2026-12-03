import { DERIV_PUBLIC_WS_URL } from '@/external/bot-skeleton/services/api/deriv-api-config';
import { premiumAdminAction } from './api';
import { readSignalContractFamilies, readSignalMarkets } from './signal-catalog-data';

export type SignalMarket = {
    symbol: string;
    label: string;
    market?: string;
    market_display_name?: string;
    submarket?: string;
    submarket_display_name?: string;
};
export type SignalDurationRange = { duration_unit: string; min: number; max: number };
export type SignalContractFamily = { contract_type: string; duration_ranges: SignalDurationRange[] };

type Catalog = { markets?: SignalMarket[]; families?: SignalContractFamily[]; public_catalog_fallback?: boolean };
const recentCatalogs = new Map<string, { data: Catalog; expiresAt: number }>();
const pendingCatalogs = new Map<string, Promise<Catalog>>();
const CACHE_MS = 5 * 60_000;

export const readPublicSignalData = <T>(request: Record<string, unknown>, decode: (response: any) => T): Promise<T> =>
    new Promise((resolve, reject) => {
        // One public metadata request. Never send an account token or a trading command.
        const socket = new WebSocket(DERIV_PUBLIC_WS_URL);
        const fail = () => {
            clearTimeout(timeout);
            socket.onclose = null;
            socket.close();
            reject(new Error('Could not load the Deriv catalog. Try again shortly.'));
        };
        const timeout = setTimeout(fail, 10_000);
        socket.onopen = () => socket.send(JSON.stringify({ ...request, req_id: 1 }));
        socket.onerror = fail;
        socket.onclose = fail;
        socket.onmessage = event => {
            try {
                const response = JSON.parse(event.data);
                if (response.req_id !== 1) return;
                if (response.error || response.errors?.length) return fail();
                const data = decode(response);
                clearTimeout(timeout);
                socket.onclose = null;
                socket.close();
                resolve(data);
            } catch {
                fail();
            }
        };
    });

export const loadSignalCatalog = (symbol?: string): Promise<Catalog> => {
    const key = symbol ?? '*';
    const entry = recentCatalogs.get(key);
    if (entry && entry.expiresAt > Date.now()) return Promise.resolve(entry.data);
    const pending = pendingCatalogs.get(key);
    if (pending) return pending;

    const request = (async () => {
        const response = await premiumAdminAction<Catalog>('signal_market_catalog', symbol ? { symbol } : undefined);
        if (response.ok && response.data) return response.data;
        if (!response.data?.public_catalog_fallback) throw new Error(response.error || 'Could not load the Deriv catalog.');
        const data = await readPublicSignalData<Catalog>(symbol ? { contracts_for: symbol } : { active_symbols: 'full' },
            symbol ? readSignalContractFamilies : readSignalMarkets);
        recentCatalogs.set(key, { data, expiresAt: Date.now() + CACHE_MS });
        return data;
    })().finally(() => pendingCatalogs.delete(key));

    pendingCatalogs.set(key, request);
    return request;
};
