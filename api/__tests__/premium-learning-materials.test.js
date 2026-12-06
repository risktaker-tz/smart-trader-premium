jest.mock('../_premium_handlers/_prem', () => ({
    consumeRateLimit: () => ({ allowed: true }),
    getUserFromRequest: async req => req.user,
    isAdminSession: async (_, req) => req.admin === true,
    prepareCors: () => ({ handled: false }),
    sendJson: (res, status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); },
    serviceClient: () => mockClient,
}), { virtual: true });
const handler = require('../_premium_handlers/materials');
let mockClient;
let state;
let download;
let upload;
let active;
let adminTopic;
const detail = '?asset=advanced-price-action&kind=card&theme=light&index=0';
const approved = { id: 'approved-user', premiumMembershipStatus: 'approved' };
const webp = Buffer.from('524946460c000000574542505650382000000000', 'hex');

function query(rows) {
    const filters = [];
    let insert;
    let update;
    let cap = Infinity;
    const matching = () => {
        if (insert) {
            if (rows.some(row => row.slug === insert.slug)) return { data: null, error: { code: '23505' } };
            rows.push(insert);
            return { data: [insert] };
        }
        const chosen = rows.filter(row => filters.every(([key, value]) => row[key] === value)).slice(0, cap);
        if (update) chosen.forEach(row => Object.assign(row, update));
        return { data: chosen, error: null };
    };
    const queryObject = {
        select: () => queryObject,
        order: () => queryObject,
        limit: value => { cap = value; return queryObject; },
        eq: (key, value) => { filters.push([key, value]); return queryObject; },
        insert: value => { insert = value; return queryObject; },
        update: value => { update = value; return queryObject; },
        maybeSingle: async () => { const result = matching(); return { ...result, data: result.data?.[0] ?? null }; },
        single: async () => { const result = matching(); return { ...result, data: result.data?.[0] }; },
        then: resolve => resolve(matching()),
    };
    return queryObject;
}

const call = async (url = '', { user, admin, method = 'GET', body } = {}) => {
    const res = {
        headers: {},
        setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
        end(value) { this.body = value; },
    };
    await handler({
        method, user, admin, url: `/premium/api/premium/materials${url}`,
        async *[Symbol.asyncIterator]() {
            if (body != null) yield Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
        },
    }, res);
    return { ...res, data: typeof res.body === 'string' ? JSON.parse(res.body) : null };
};

beforeEach(() => {
    active = true;
    state = { singleton: true, enabled: true };
    adminTopic = {
        slug: 'advanced-price-action', title: 'Advanced Price Action', description: '', position: 0,
        published: true, cards: ['Normal Invalidation'], reader_pages: ['Cover'], reader_approved: false, version: 1,
    };
    download = jest.fn(async () => ({ data: new (require('node:buffer').Blob)([webp]), error: null }));
    upload = jest.fn(async () => ({ error: null }));
    const rows = [adminTopic];
    mockClient = {
        from: key => {
            if (key === 'premium_learning_settings') return query([state]);
            if (key === 'premium_learning_topics') return query(rows);
            throw Error(`Unexpected table: ${key}`);
        },
        rpc: jest.fn(async () => ({ data: active, error: null })),
        storage: { from: jest.fn(() => ({
            download, upload, list: async () => ({ data: [{ name: 'card-light-0.webp' }, { name: 'card-dark-0.webp' }] }),
        })) },
    };
});

test('anonymous, pending, and inactive memberships cannot read, even with a known asset path', async () => {
    expect((await call(detail)).statusCode).toBe(401);
    expect((await call(detail, { user: { ...approved, premiumMembershipStatus: 'pending' } })).statusCode).toBe(403);
    active = false;
    expect((await call(detail, { user: approved })).statusCode).toBe(403);
    expect(mockClient.rpc).toHaveBeenCalledWith('fn_has_active_subscription', { p_user_id: approved.id });
    expect(download).not.toHaveBeenCalled();
});

test('approved active members get inline no-store binary and no storage URL', async () => {
    const response = await call(detail, { user: approved });
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
        'content-type': 'image/webp', 'content-disposition': 'inline',
        'cache-control': 'private, no-store, max-age=0', 'cross-origin-resource-policy': 'same-origin',
        'x-content-type-options': 'nosniff',
    });
    expect(Buffer.from(response.body)).toEqual(webp);
    expect(mockClient.storage.from).toHaveBeenCalledWith('premium-learning-private');
    expect(download).toHaveBeenCalledWith('advanced-price-action/card-light-0.webp');
});

test('the off switch stops browsing and known asset URLs immediately on the server', async () => {
    expect((await call('?view=availability', { user: approved })).data).toEqual({ enabled: true });
    expect((await call('', { admin: true, method: 'POST', body: { action: 'set_enabled', args: { enabled: false } } })).statusCode).toBe(200);
    expect((await call('?view=availability', { user: approved })).data).toEqual({ enabled: false });
    expect((await call('', { user: approved })).data).toEqual({ enabled: false, topics: [] });
    expect((await call(detail, { user: approved })).statusCode).toBe(404);
    expect(download).not.toHaveBeenCalled();
});

test('draft artwork, unapproved readers and invalid asset selectors never touch storage', async () => {
    expect((await call('', { user: approved })).data.topics[0].readerPages).toEqual([]);
    expect((await call(detail.replace('kind=card', 'kind=reader'), { user: approved })).statusCode).toBe(404);
    expect((await call(detail.replace('advanced-price-action', '..%2Fother'), { user: approved })).statusCode).toBe(404);
    expect((await call(detail.replace('index=0', 'index=1'), { user: approved })).statusCode).toBe(404);
    adminTopic.published = false;
    expect((await call(detail, { user: approved })).statusCode).toBe(404);
    expect((await call('?view=availability', { user: approved })).data).toEqual({ enabled: false });
    expect(download).not.toHaveBeenCalled();
});

test('only app admins can stream private uploads and the endpoint rejects unsafe and oversize payloads', async () => {
    expect((await call(detail, { method: 'POST', user: approved, body: webp })).statusCode).toBe(401);
    expect((await call(detail, { method: 'POST', admin: true, body: Buffer.from('<!DOCTYPE html>') })).statusCode).toBe(400);
    expect((await call(detail, { method: 'POST', admin: true, body: Buffer.alloc(1536001) })).statusCode).toBe(413);
    expect((await call(detail, { method: 'POST', admin: true, body: webp })).statusCode).toBe(200);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith('advanced-price-action/card-light-0.webp', webp, {
        upsert: true, contentType: 'image/webp', cacheControl: '0',
    });
});

test('admin topic editing enforces version and requires both themes before publication', async () => {
    const post = args => call('', { method: 'POST', admin: true, body: { action: 'save_topic', args } });
    expect((await post({ ...adminTopic, cards: ['Normal', 'Additional'] })).statusCode).toBe(400);
    expect((await post({ ...adminTopic, reader_approved: true })).statusCode).toBe(400);
    expect((await post({ ...adminTopic, title: 'New title' })).data.topic.version).toBe(2);
    expect((await post({ ...adminTopic, version: 1, title: 'Old title' })).statusCode).toBe(409);
    expect((await post({ ...adminTopic, slug: 'candle-science', version: 0, published: false })).statusCode).toBe(201);
});
