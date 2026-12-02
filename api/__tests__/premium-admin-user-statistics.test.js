/**
 * User Statistics for the admin Statistics panel (owner requirement: the
 * Statistics tab sits between Premium Settings and Bots Management and shows
 * the same three-card User Statistics view the main site admin shows).
 *
 * Pins the `admin_get_user_statistics` admin action: authenticated, read-only,
 * totals derived from the profiles status column — active = approved
 * membership; inactive = pending_approval / rejected / suspended.
 */

jest.mock('../_premium_handlers/_prem', () => {
    const security = jest.requireActual('../_security');
    let profileRows = [];
    const supabaseStub = {
        from: table => ({
            select: (_columns, _options) =>
                Promise.resolve({ data: profileRows, count: profileRows.length, error: null }),
        }),
    };
    return {
        ...security,
        getUserFromRequest: jest.fn(async () => null),
        serviceClient: jest.fn(() => supabaseStub),
        isAdminSession: jest.fn(async () => true),
        audit: jest.fn(async () => {}),
        getEntitlement: jest.fn(async () => ({
            globalNewBuysEnabled: false,
            autonomousEnabled: true,
            minAutonomousSeconds: 900,
            maxRecoveryRounds: 8,
            maxTradesPerSession: 500,
        })),
        __setProfileRows: rows => {
            profileRows = rows;
        },
    };
});

const _prem = require('../_premium_handlers/_prem');
const adminHandler = require('../_premium_handlers/admin');

const makeRes = () => {
    const res = {
        statusCode: 200,
        headers: {},
        body: '',
        setHeader(key, value) {
            this.headers[key.toLowerCase()] = value;
        },
        end(chunk) {
            if (chunk) this.body += chunk;
        },
    };
    return res;
};

const postAction = async action => {
    const body = Buffer.from(JSON.stringify({ action }));
    const req = {
        method: 'POST',
        headers: { authorization: 'Bearer admin-session-token', 'content-type': 'application/json' },
        url: '/api/admin',
        query: {},
        *[Symbol.asyncIterator]() {
            yield body;
        },
    };
    const res = makeRes();
    await adminHandler(req, res);
    return res;
};

describe('admin_get_user_statistics — User Statistics for the admin Statistics panel', () => {
    test('returns the three-card shape with totals derived from profiles status', async () => {
        _prem.__setProfileRows([
            { status: 'approved' },
            { status: 'approved' },
            { status: 'approved' },
            { status: 'approved' },
            { status: 'approved' },
            { status: 'pending_approval' },
            { status: 'rejected' },
            { status: 'suspended' },
        ]);

        const res = await postAction('admin_get_user_statistics');

        expect(res.statusCode).toBe(200);
        const payload = JSON.parse(res.body);
        expect(payload.total_users).toBe(8);
        expect(payload.active_users).toBe(5);
        expect(payload.inactive_users).toBe(3);
        expect(typeof payload.updated_at).toBe('string');
        expect(Number.isNaN(Date.parse(payload.updated_at))).toBe(false);
    });

    test('handles an empty member table without errors', async () => {
        _prem.__setProfileRows([]);

        const res = await postAction('admin_get_user_statistics');

        expect(res.statusCode).toBe(200);
        const payload = JSON.parse(res.body);
        expect(payload.total_users).toBe(0);
        expect(payload.active_users).toBe(0);
        expect(payload.inactive_users).toBe(0);
    });

    test('stays unauthenticated when the admin session is invalid', async () => {
        _prem.isAdminSession.mockResolvedValueOnce(false);

        const res = await postAction('admin_get_user_statistics');

        expect(res.statusCode).toBe(401);
        expect(JSON.parse(res.body).error).toMatch(/authentication/i);
    });
});
