/**
 * Smart Traders Premium — catch-all API dispatcher (/api/premium/:action).
 * Single serverless function (Hobby 12-function limit) routing to handler
 * modules under api/_premium_handlers.
 */
const jsonOut = (res, status, payload) => {
    const body = JSON.stringify(payload);
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(body);
};

let HANDLERS = null;
try {
    HANDLERS = {
        admin: require('../_premium_handlers/admin'),
        claim: require('../_premium_handlers/claim'),
        config: require('../_premium_handlers/config'),
        contacts: require('../_premium_handlers/contacts'),
        posts: require('../_premium_handlers/posts'),
        materials: require('../_premium_handlers/materials'),
        connections: require('../_premium_handlers/connections'),
        me: require('../_premium_handlers/me'),
        monitor: require('../_premium_handlers/monitor'),
        redeem: require('../_premium_handlers/redeem'),
        sessions: require('../_premium_handlers/sessions'),
    };
} catch {
    // Keep initialization details server-side. The public boundary reports only the failure.
}

module.exports = async (req, res) => {
    // Defensive runtime shim: some runtimes hand the handler minimal objects.
    req = req || {};
    if (!req.headers) req.headers = {};
    if (!req.method) req.method = 'GET';
    if (!req.url) req.url = '/';
    res = res || {};
    if (typeof res.setHeader !== 'function') {
        res.setHeader = () => {};
        res.statusCode = 500;
        res.end = () => {};
    }
    if (!HANDLERS) {
        return jsonOut(res, 500, { error: 'Premium API failed to initialize' });
    }
    const action = String((req && req.query && req.query.action) || '').replace(/[^a-zA-Z]/g, '');
    const handler = Object.hasOwn(HANDLERS, action) ? HANDLERS[action] : null;
    if (!handler) return jsonOut(res, 404, { error: 'Unknown premium API action' });
    try {
        return await handler(req, res);
    } catch {
        return jsonOut(res, 500, { error: 'The Premium request could not be completed.' });
    }
};
