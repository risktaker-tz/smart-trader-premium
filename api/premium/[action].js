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
let loadError = null;
try {
    HANDLERS = {
        admin: require('../_premium_handlers/admin'),
        claim: require('../_premium_handlers/claim'),
        config: require('../_premium_handlers/config'),
        contacts: require('../_premium_handlers/contacts'),
        posts: require('../_premium_handlers/posts'),
        signals: require('../_premium_handlers/signals'),
        connections: require('../_premium_handlers/connections'),
        journal: require('../_premium_handlers/journal'),
        me: require('../_premium_handlers/me'),
        monitor: require('../_premium_handlers/monitor'),
        positions: require('../_premium_handlers/positions'),
        redeem: require('../_premium_handlers/redeem'),
        sessions: require('../_premium_handlers/sessions'),
        range: require('../_premium_handlers/range'),
    };
} catch (error) {
    loadError = String((error && error.message) || error);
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
        return jsonOut(res, 500, { error: 'Premium API failed to initialize', detail: loadError });
    }
    const action = String((req && req.query && req.query.action) || '').replace(/[^a-zA-Z]/g, '');
    const handler = HANDLERS[action];
    if (!handler) return jsonOut(res, 404, { error: 'Unknown premium API action' });
    try {
        return await handler(req, res);
    } catch (error) {
        return jsonOut(res, 500, { error: String((error && error.message) || error) });
    }
};
