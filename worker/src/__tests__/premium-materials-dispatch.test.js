/** @jest-environment node */
jest.mock('../../../api/premium/[action].js', () => jest.fn());
jest.mock('../../../api/admin.js', () => jest.fn());
jest.mock('../../../api/deriv-token.js', () => jest.fn());
jest.mock('../../../api/trading-lab-config.js', () => jest.fn());
jest.mock('../../../api/user-activity.js', () => jest.fn());
jest.mock('../../../api/_premium_handlers/signal-lab.js', () => jest.fn());
jest.mock('../../../api/_premium_handlers/materials.js', () => jest.fn());

const materials = require('../../../api/_premium_handlers/materials.js');
const { handlePremiumApi } = require('../api-dispatch');

const address = 'https://dsmarttraders.com/premium/api/premium/materials?asset=advanced-price-action';
const url = new URL(address);
const scheduler = { enabled: false, arm: jest.fn() };

test('passes protected binary artwork through the Worker without corrupting bytes', async () => {
    const bytes = new Uint8Array([0, 127, 128, 255, 14]);
    materials.mockImplementation((request, response) => {
        expect(request.query.asset).toBe('advanced-price-action');
        expect(request.headers.authorization).toBe('Bearer fixture');
        response.statusCode = 200;
        response.setHeader('Content-Type', 'image/webp');
        response.setHeader('Cache-Control', 'private, no-store, max-age=0');
        response.end(bytes);
    });
    const request = new Request(url, { headers: { Authorization: 'Bearer fixture' } });
    const result = await handlePremiumApi(request, 'materials', url, scheduler, false);
    expect(result.status).toBe(200);
    expect(result.headers.get('Content-Type')).toBe('image/webp');
    expect(result.headers.get('Cache-Control')).toBe('private, no-store, max-age=0');
    expect([...new Uint8Array(await result.arrayBuffer())]).toEqual([...bytes]);
});

test('rejects another origin before protected materials processing', async () => {
    const request = new Request(url, { headers: { Origin: 'https://example.test' } });
    const result = await handlePremiumApi(request, 'materials', url, scheduler, false);
    expect(result.status).toBe(403);
    expect(materials).not.toHaveBeenCalled();
});
