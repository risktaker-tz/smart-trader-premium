/** @jest-environment node */
import worker, { type Env } from '../index';
jest.mock("cloudflare:workers", () => ({ DurableObject: class {} }), { virtual: true });

const backup = 'https://smart-traders-premium.zachariafx.workers.dev';
const tag = '<meta name="deriv-site-verification" content="cda36da350beec640865ef1585a9893a39d8fe0544accae95efee61301142d69">';
const assets = jest.fn(async () => new Response('<html>Premium</html>', { headers: { 'Content-Type': 'text/html' } }));
const env = { ASSETS: { fetch: assets } } as unknown as Env;

test('serves Deriv’s exact meta tag in the backup host root HTML without accessing app assets', async () => {
    const response = await worker.fetch(new Request(backup + '/'), env);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const html = await response.text();
    expect(html.slice(html.indexOf('<head>'), html.indexOf('</head>'))).toContain(tag);
    expect(assets).not.toHaveBeenCalled();
});

test('supports HEAD without a response body and leaves other methods and hosts unchanged', async () => {
    const response = await worker.fetch(new Request(backup + '/', { method: 'HEAD' }), env);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('');
    expect((await worker.fetch(new Request(backup + '/', { method: 'POST' }), env)).status).toBe(404);
    expect((await worker.fetch(new Request('https://example.workers.dev/'), env)).status).toBe(404);
    expect((await worker.fetch(new Request(backup + '/elsewhere'), env)).status).toBe(404);
});

test('does not add the tag under Premium on either hostname or alter callback headers', async () => {
    for (const origin of [backup, 'https://dsmarttraders.com']) {
        const landing = await worker.fetch(new Request(origin + '/premium/'), env);
        expect(await landing.text()).not.toContain(tag);
        const callback = await worker.fetch(new Request(origin + '/premium/callback'), env);
        expect(callback.headers.get('Referrer-Policy')).toBe('no-referrer');
        expect(callback.headers.get('Cache-Control')).toBe('no-store');
        expect(await callback.text()).not.toContain(tag);
    }
});
