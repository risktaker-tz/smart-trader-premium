const { Readable } = require('node:stream');

jest.mock('../_premium_handlers/_prem', () => ({
    consumeRateLimit: jest.fn(() => ({ allowed: true })),
    getProfile: jest.fn(),
    getUserFromRequest: jest.fn(),
    isAdminSession: jest.fn(),
    prepareCors: jest.fn(() => ({ handled: false })),
    sendJson: (_res, status, body) => ({ status, body }),
    serviceClient: jest.fn(),
}));

const helpers = require('../_premium_handlers/_prem');
const handler = require('../_premium_handlers/posts');

const createQuery = (data, error = null) => {
    const query = { then: resolve => Promise.resolve({ data, error }).then(resolve) };
    for (const method of ['select', 'eq', 'or', 'order', 'range', 'lte', 'gt', 'limit', 'insert', 'update', 'delete', 'maybeSingle']) {
        query[method] = jest.fn(() => query);
    }
    return query;
};

const request = (method, url = '/', body) => Object.assign(
    Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []),
    { method, url, headers: {} }
);

const post = { id: 'ef7f9af6-2d59-47df-b41d-4fe2782c2bc7', title: 'Welcome', version: 1 };
const draft = { title: '', content: 'Premium update', post_type: 'notification', priority: 'urgent', is_published: false };

let subscriptions;
let posts;
let from;
beforeEach(() => {
    jest.clearAllMocks();
    subscriptions = createQuery([{ id: 'active' }]);
    posts = createQuery([post]);
    from = jest.fn(table => ({ subscriptions, premium_posts: posts })[table]);
    helpers.serviceClient.mockReturnValue({ from });
    helpers.getUserFromRequest.mockResolvedValue({ id: 'member' });
    helpers.getProfile.mockResolvedValue({ status: 'approved' });
    helpers.isAdminSession.mockResolvedValue(true);
});

test('requires an active Premium subscription before reading posts', async () => {
    subscriptions = createQuery([]);
    await expect(handler(request('GET', '/?type=guide'), {})).resolves.toMatchObject({ status: 403 });
    expect(from.mock.calls).toEqual([['subscriptions']]);
});

test('queries only published, unexpired posts in the requested category', async () => {
    await expect(handler(request('GET', '/?type=guide&page=1'), {})).resolves.toMatchObject({
        status: 200, body: { posts: [post], has_more: false },
    });
    expect(posts.eq.mock.calls).toEqual([['post_type', 'guide'], ['is_published', true]]);
    expect(posts.or).toHaveBeenCalledWith(expect.stringMatching(/^expires_at\.is\.null,expires_at\.gt\./));
    expect(posts.range).toHaveBeenCalledWith(25, 50);
    expect(posts.order).toHaveBeenNthCalledWith(1, 'created_at', { ascending: true });
    expect(posts.order).toHaveBeenNthCalledWith(2, 'id', { ascending: true });
});

test('pins the welcome ahead of recent notifications', async () => {
    await expect(handler(request('GET', '/?type=notification'), {})).resolves.toMatchObject({ status: 200 });
    expect(posts.order).toHaveBeenNthCalledWith(1, 'is_welcome', { ascending: false });
    expect(posts.order).toHaveBeenNthCalledWith(2, 'created_at', { ascending: false });
});

test('blocks member sessions from the admin editor', async () => {
    helpers.isAdminSession.mockResolvedValue(false);
    await expect(handler(request('POST', '/', { action: 'list' }), {})).resolves.toMatchObject({ status: 401 });
    expect(from).not.toHaveBeenCalled();
});

test('creates a notification draft with a title taken from its text', async () => {
    posts = createQuery(post);
    await expect(handler(request('POST', '/', { action: 'save', args: draft }), {})).resolves.toMatchObject({ status: 201 });
    expect(posts.insert).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Premium update', is_published: false, expires_at: null,
    }));
    expect(from.mock.calls).toEqual([['premium_posts']]);
});

test('publishes a welcome notification through the admin action', async () => {
    posts = createQuery(post);
    await expect(handler(request('POST', '/', {
        action: 'save', args: { ...draft, is_welcome: true, is_published: true },
    }), {})).resolves.toMatchObject({ status: 201 });
    expect(posts.insert).toHaveBeenCalledWith(expect.objectContaining({ is_welcome: true, is_published: true }));
});

test('rejects marking guides as welcomes and reports a duplicate welcome', async () => {
    await expect(handler(request('POST', '/', {
        action: 'save', args: { ...draft, title: 'Guide', post_type: 'guide', is_welcome: true },
    }), {})).resolves.toMatchObject({ status: 400 });
    expect(from).not.toHaveBeenCalled();

    posts = createQuery(null, { code: '23505' });
    await expect(handler(request('POST', '/', {
        action: 'save', args: { ...draft, is_welcome: true },
    }), {})).resolves.toMatchObject({ status: 409 });
});

test('rejects stale updates without overwriting a newer edit', async () => {
    posts = createQuery(null);
    await expect(handler(request('POST', '/', {
        action: 'save', args: { ...draft, id: post.id, version: post.version },
    }), {})).resolves.toMatchObject({ status: 409 });
    expect(posts.eq.mock.calls).toEqual([['id', post.id], ['version', post.version]]);
    expect(posts.update).toHaveBeenCalledWith(expect.objectContaining({ version: 2 }));
});

test('requires a title for guides and a valid expiry when one is supplied', async () => {
    for (const args of [{ ...draft, post_type: 'guide' }, { ...draft, expires_at: 'invalid' }]) {
        await expect(handler(request('POST', '/', { action: 'save', args }), {})).resolves.toMatchObject({ status: 400 });
    }
    expect(from).not.toHaveBeenCalled();
});
