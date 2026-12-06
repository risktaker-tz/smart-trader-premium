const {
    consumeRateLimit, getUserFromRequest, isAdminSession, prepareCors, sendJson, serviceClient,
} = require('./_prem');

const BUCKET = 'premium-learning-private';
const TOPICS = 'premium_learning_topics';
const SETTINGS = 'premium_learning_settings';
const FIELDS = 'slug,title,description,position,published,cards,reader_pages,reader_approved,version';
const MAX_ASSET_BYTES = 1536000;
const validSlug = slug => typeof slug === 'string' && slug.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
const validTitles = (list, max) => Array.isArray(list) && list.length <= max &&
    list.every(value => typeof value === 'string' && value.trim() && value.trim().length <= 120);
const assetKey = (slug, kind, theme, index) => `${slug}/${kind}-${theme}-${index}.webp`;

async function readBounded(req, max) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
        const buffer = Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > max) return null;
        chunks.push(buffer);
    }
    return Buffer.concat(chunks);
}

async function isMember(req, supabase) {
    const user = await getUserFromRequest(req);
    if (!user) return 401;
    if (user.premiumMembershipStatus !== 'approved') return 403;
    const { data, error } = await supabase.rpc('fn_has_active_subscription', { p_user_id: user.id });
    if (error) throw error;
    return data === true ? 200 : 403;
}

async function getSwitch(supabase) {
    const { data, error } = await supabase.from(SETTINGS).select('enabled').eq('singleton', true).single();
    if (error) throw error;
    return data.enabled === true;
}

async function getTopic(supabase, slug, publishedOnly) {
    let query = supabase.from(TOPICS).select(FIELDS).eq('slug', slug);
    if (publishedOnly) query = query.eq('published', true);
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    return data;
}

const publicTopic = ({ slug, title, description, cards, reader_approved, reader_pages }) => ({
    slug, title, description, cards, readerPages: reader_approved ? reader_pages : [],
});

function requestedAsset(params) {
    const slug = params.get('asset');
    const kind = params.get('kind');
    const theme = params.get('theme');
    const rawIndex = params.get('index');
    if (!validSlug(slug) || !['card', 'reader'].includes(kind) || !['light', 'dark'].includes(theme) ||
        !/^\d{1,2}$/.test(rawIndex || '')) return null;
    const index = Number(rawIndex);
    if (index >= (kind === 'card' ? 24 : 60)) return null;
    return { slug, kind, theme, index, key: assetKey(slug, kind, theme, index) };
}

const notFound = res => sendJson(res, 404, { error: 'This learning material is not available.' });
async function handleMember(req, res, supabase, params) {
    const membership = await isMember(req, supabase);
    if (membership !== 200) return sendJson(res, membership, { error: 'Active Premium membership required.' });
    const enabled = await getSwitch(supabase);
    if (!params.has('asset')) {
        if (params.get('view') === 'availability') {
            if (!enabled) return sendJson(res, 200, { enabled: false });
            const { data, error } = await supabase.from(TOPICS).select('slug').eq('published', true).limit(1);
            if (error) throw error;
            return sendJson(res, 200, { enabled: Boolean(data?.length) });
        }
        if (!enabled) return sendJson(res, 200, { enabled: false, topics: [] });
        const { data, error } = await supabase.from(TOPICS).select(FIELDS).eq('published', true)
            .order('position').order('slug');
        if (error) throw error;
        return sendJson(res, 200, { enabled: true, topics: data.map(publicTopic) });
    }
    if (!enabled) return notFound(res);
    const asset = requestedAsset(params);
    if (!asset) return notFound(res);
    const topic = await getTopic(supabase, asset.slug, true);
    if (!topic || (asset.kind === 'card' && !topic.cards[asset.index]) ||
        (asset.kind === 'reader' && (!topic.reader_approved || !topic.reader_pages[asset.index]))) {
        return notFound(res);
    }
    const { data: object, error } = await supabase.storage.from(BUCKET).download(asset.key);
    if (error || !object || object.size > MAX_ASSET_BYTES) return notFound(res);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.end(new Uint8Array(await object.arrayBuffer()));
}

async function assetNames(supabase, slug) {
    const { error, data } = await supabase.storage.from(BUCKET).list(slug, { limit: 200 });
    if (error) throw error;
    return new Set(data.map(object => `${slug}/${object.name}`));
}

async function handleAdmin(req, res, supabase, params) {
    if (!(await isAdminSession(supabase, req))) return sendJson(res, 401, { error: 'Admin authentication required.' });
    if (params.has('asset')) {
        const asset = requestedAsset(params);
        if (!asset) return sendJson(res, 400, { error: 'Invalid asset details.' });
        if (!(await getTopic(supabase, asset.slug, false))) return notFound(res);
        const data = await readBounded(req, MAX_ASSET_BYTES);
        if (!data) return sendJson(res, 413, { error: 'Artwork exceeds 1.5 MB.' });
        if (data.length < 20 || data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WEBP' ||
            data.readUInt32LE(4) !== data.length - 8) return sendJson(res, 400, { error: 'Upload a valid WebP image.' });
        const { error } = await supabase.storage.from(BUCKET).upload(asset.key, data, {
            upsert: true, contentType: 'image/webp', cacheControl: '0',
        });
        if (error) throw error;
        return sendJson(res, 200, { ok: true });
    }
    const bytes = await readBounded(req, 32 * 1024);
    if (!bytes) return sendJson(res, 413, { error: 'Request body too large.' });
    let body;
    try { body = JSON.parse(bytes.toString('utf8')); } catch {
        return sendJson(res, 400, { error: 'Invalid JSON body.' });
    }
    const { action, args } = body || {};
    if (action === 'list') {
        const [{ data, error }, enabled] = await Promise.all([
            supabase.from(TOPICS).select(FIELDS).order('position').order('slug'), getSwitch(supabase),
        ]);
        if (error) throw error;
        return sendJson(res, 200, { enabled, topics: data });
    }
    if (action === 'set_enabled' && typeof args?.enabled === 'boolean') {
        const { error } = await supabase.from(SETTINGS).update({ enabled: args.enabled }).eq('singleton', true);
        if (error) throw error;
        return sendJson(res, 200, { enabled: args.enabled });
    }
    if (action !== 'save_topic' || !validSlug(args?.slug) ||
        typeof args.title !== 'string' || !args.title.trim() || args.title.trim().length > 120 ||
        typeof args.description !== 'string' || args.description.trim().length > 700 ||
        typeof args.published !== 'boolean' || typeof args.reader_approved !== 'boolean' ||
        !Number.isInteger(args.position) || args.position < 0 || args.position > 10000 ||
        !validTitles(args.cards, 24) || !validTitles(args.reader_pages, 60) ||
        !Number.isInteger(args.version) || args.version < 0 || args.version >= 2147483647) {
        return sendJson(res, 400, { error: 'Check the topic title, ID, artwork labels, and reading edition settings.' });
    }
    if (args.published || args.reader_approved) {
        const names = await assetNames(supabase, args.slug);
        const hasAll = (kind, titles) => titles.length > 0 && titles.every((_, index) =>
            ['light','dark'].every(theme => names.has(assetKey(args.slug, kind, theme, index))));
        if ((args.published && !hasAll('card', args.cards)) ||
            (args.reader_approved && !hasAll('reader', args.reader_pages))) {
            return sendJson(res, 400, { error: 'Upload both themes for every listed card or reading page before publishing.' });
        }
    }
    const next = { slug: args.slug, title: args.title.trim(), description: args.description.trim(), position: args.position,
        published: args.published, cards: args.cards.map(value => value.trim()), reader_approved: args.reader_approved,
        reader_pages: args.reader_pages.map(value => value.trim()), version: args.version + 1 };
    const table = supabase.from(TOPICS);
    const query = args.version === 0 ? table.insert(next) : table.update(next).eq('slug', args.slug).eq('version', args.version);
    const { data, error } = await query.select(FIELDS).maybeSingle();
    if (error?.code === '23505' || (!error && !data)) return sendJson(res, 409, { error: 'This topic changed. Refresh before saving.' });
    if (error) throw error;
    return sendJson(res, args.version === 0 ? 201 : 200, { topic: data });
}

module.exports = async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (prepareCors(req, res, 'GET, POST, OPTIONS').handled) return;
    if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'Method not allowed.' });
    if (!consumeRateLimit(req, `premium:materials:${req.method}`, 120, 60000).allowed) {
        return sendJson(res, 429, { error: 'Too many requests.' });
    }
    try {
        const params = new URL(req.url || '/', 'https://localhost').searchParams;
        const handler = req.method === 'GET' ? handleMember : handleAdmin;
        return await handler(req, res, serviceClient(), params);
    } catch (error) {
        console.error('Premium learning materials unavailable', error.code || error.name);
        return sendJson(res, 500, { error: 'Learning materials are temporarily unavailable.' });
    }
};
