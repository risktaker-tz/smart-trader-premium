/**
 * Smart Traders Premium — catch-all API dispatcher (/api/premium/:action).
 * Single serverless function (Hobby plan limit) that routes to the dedicated
 * handler modules. Path actions mirror the premium API contract.
 */
const { sendJson } = require('../_premium_handlers/_prem');

const HANDLERS = {
    admin: require('../_premium_handlers/admin'),
    claim: require('../_premium_handlers/claim'),
    config: require('../_premium_handlers/config'),
    connections: require('../_premium_handlers/connections'),
    journal: require('../_premium_handlers/journal'),
    me: require('../_premium_handlers/me'),
    monitor: require('../_premium_handlers/monitor'),
    positions: require('../_premium_handlers/positions'),
    redeem: require('../_premium_handlers/redeem'),
    sessions: require('../_premium_handlers/sessions'),
};

module.exports = async (req, res) => {
    const action = String(req.query?.action || '').replace(/[^a-z]/gi, '');
    const handler = HANDLERS[action];
    if (!handler) return sendJson(req, res, 404, { error: 'Unknown premium API action' });
    return handler(req, res);
};
