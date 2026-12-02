const KEY = 'admin_guides_json';

const getStrategyPosts = posts => posts
    .filter(post => post?.post_type === 'strategy' && post.is_published !== false &&
        post.is_archived !== true && !(Date.parse(post.expires_at) <= Date.now()) &&
        typeof post.title === 'string' && typeof post.content === 'string')
    .sort((first, second) => Number(second.id) - Number(first.id))
    .map(({ id, title, content }) => ({ id, title, content }));

const readStrategySettings = async supabase => {
    const { data, error } = await supabase.from('app_settings')
        .select('value,updated_at').eq('key', KEY).maybeSingle();
    if (error) throw error;
    const posts = data?.value ? JSON.parse(data.value) : [];
    if (!Array.isArray(posts)) throw new Error('Invalid strategy storage');
    return { data, posts };
};

const publishStrategy = async (supabase, title, description) => {
    const { data, posts } = await readStrategySettings(supabase);
    const id = posts.reduce((max, post) => Math.max(max, Number(post?.id) || 0), 0) + 1;
    const now = new Date().toISOString();
    const next = [...posts, {
        id,
        title,
        content: description,
        created_at: now,
        updated_at: now,
        post_type: 'strategy',
        priority: 'normal',
        is_published: true,
        expires_at: null,
    }];
    const table = supabase.from('app_settings');
    const payload = { value: JSON.stringify(next), updated_at: now };
    const write = data
        ? table.update(payload).eq('key', KEY).eq('updated_at', data.updated_at)
        : table.insert({ key: KEY, ...payload });

    const { data: saved, error } = await write.select('key').maybeSingle();
    if (error && error.code !== '23505') throw error;
    return saved ? getStrategyPosts(next) : null;
};

module.exports = { getStrategyPosts, readStrategySettings, publishStrategy };
