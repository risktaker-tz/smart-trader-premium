const {
    consumeRateLimit,
    getProfile,
    getUserFromRequest,
    isAdminSession,
    prepareCors,
    sendJson,
    serviceClient,
} = require('./_prem');

const MEMBER_COLUMNS = 'id,title,content,post_type,priority,expires_at,created_at';
const TABLE = 'premium_posts';
const PAGE_SIZE = 25;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const normalizePost = input => {
    const { title, content, post_type, priority, is_published, is_welcome = false, expires_at } = input || {};
    const body = typeof content === 'string' ? content.trim() : '';
    const headline = typeof title === 'string' ? title.trim() : '';
    const caption = headline || (post_type === 'notification' ? body.replace(/\s+/g, ' ').slice(0, 64) : '');
    const expiry = typeof expires_at === 'string' ? Date.parse(expires_at) : NaN;
    if (!['guide', 'notification'].includes(post_type) ||
        !['normal', 'important', 'urgent'].includes(priority) ||
        typeof is_published !== 'boolean' || typeof is_welcome !== 'boolean' ||
        (is_welcome && post_type !== 'notification') || !body || body.length > 8000 ||
        !caption || caption.length > 160 || (expires_at != null && !Number.isFinite(expiry))) {
        return null;
    }
    return {
        title: caption,
        content: body,
        post_type,
        priority,
        is_published,
        is_welcome,
        expires_at: Number.isFinite(expiry) ? new Date(expiry).toISOString() : null,
    };
};

const listPosts = async (supabase, page, type) => {
    const start = page * PAGE_SIZE;
    let query = supabase.from(TABLE).select(type ? MEMBER_COLUMNS : '*');
    if (type) {
        query = query.eq('post_type', type).eq('is_published', true).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);
    }
    if (type === 'notification') query = query.order('is_welcome', { ascending: false });
    const ascending = type === 'guide';
    const { data, error } = await query.order('created_at', { ascending })
        .order('id', { ascending }).range(start, start + PAGE_SIZE);
    if (error) throw error;
    return { posts: data.slice(0, PAGE_SIZE), has_more: data.length > PAGE_SIZE };
};

const handleMember = async (req, res, supabase) => {
    const user = await getUserFromRequest(req);
    if (!user) return sendJson(res, 401, { error: 'Authentication required' });
    const profile = await getProfile(supabase, user.id);
    if (profile?.status !== 'approved') return sendJson(res, 403, { error: 'Active Premium membership required' });
    const now = new Date().toISOString();
    const { data, error } = await supabase.from('subscriptions').select('id').eq('user_id', user.id)
        .eq('status', 'active').lte('starts_at', now).gt('expires_at', now).limit(1);
    if (error) throw error;
    if (!data.length) return sendJson(res, 403, { error: 'Active Premium membership required' });

    const { searchParams } = new URL(req.url || '/', 'https://localhost');
    const type = searchParams.get('type');
    if (!['guide', 'notification'].includes(type)) return sendJson(res, 400, { error: 'Invalid post type' });
    const page = Number(searchParams.get('page') || 0);
    if (!Number.isSafeInteger(page) || page < 0 || page > Math.floor(Number.MAX_SAFE_INTEGER / PAGE_SIZE) - 1) {
        return sendJson(res, 400, { error: 'Invalid page' });
    }
    return sendJson(res, 200, await listPosts(supabase, page, type));
};

const handleAdmin = async (req, res, supabase) => {
    if (!(await isAdminSession(supabase, req))) {
        return sendJson(res, 401, { error: 'Admin authentication required' });
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
        const buffer = Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > 64 * 1024) return sendJson(res, 413, { error: 'Request body too large' });
        chunks.push(buffer);
    }
    let body;
    try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
        return sendJson(res, 400, { error: 'Invalid JSON body' });
    }
    const { action, args } = body || {};
    if (action === 'list') {
        const page = args?.page ?? 0;
        if (!Number.isSafeInteger(page) || page < 0 || page > Math.floor(Number.MAX_SAFE_INTEGER / PAGE_SIZE) - 1) {
            return sendJson(res, 400, { error: 'Invalid page' });
        }
        return sendJson(res, 200, await listPosts(supabase, page, null));
    }

    if (!['save', 'delete'].includes(action)) return sendJson(res, 400, { error: 'Unknown post action' });
    const id = args?.id;
    const version = args?.version;
    const isCreate = action === 'save' && id == null;
    if (!isCreate && (typeof id !== 'string' || !UUID.test(id) ||
        !Number.isInteger(version) || version < 1 || version >= 2147483647)) {
        return sendJson(res, 400, { error: 'Invalid post ID or version' });
    }

    if (action === 'delete') {
        const { data, error } = await supabase.from(TABLE).delete().eq('id', id).eq('version', version)
            .select('id').maybeSingle();
        if (error) throw error;
        if (!data) return sendJson(res, 409, { error: 'This post changed. Refresh the list and try again.' });
        return sendJson(res, 200, { id: data.id });
    }

    const post = normalizePost(args);
    if (!post) return sendJson(res, 400, { error: 'Check the title, content, type, priority, and expiry.' });
    const table = supabase.from(TABLE);
    const query = isCreate
        ? table.insert(post)
        : table.update({ ...post, updated_at: new Date().toISOString(), version: version + 1 })
            .eq('id', id).eq('version', version);
    const { data, error } = await query.select('*').maybeSingle();
    if (error?.code === '23505' && post.is_welcome) {
        return sendJson(res, 409, { error: 'A welcome notification already exists. Edit it in Premium Posts.' });
    }
    if (error) throw error;
    if (!data) return sendJson(res, 409, { error: 'This post changed. Refresh the list and try again.' });
    return sendJson(res, isCreate ? 201 : 200, { post: data });
};

module.exports = async (req, res) => {
    if (prepareCors(req, res, 'GET, POST, OPTIONS').handled) return;
    if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'Method not allowed' });

    const { allowed } = consumeRateLimit(req, `premium:posts:${req.method}`, 120, 60000);
    if (!allowed) return sendJson(res, 429, { error: 'Too many requests' });
    try {
        const handler = req.method === 'GET' ? handleMember : handleAdmin;
        return await handler(req, res, serviceClient());
    } catch (error) {
        console.error('Premium posts request failed', error.code || error.name);
        return sendJson(res, 500, { error: 'Premium posts are temporarily unavailable.' });
    }
};
