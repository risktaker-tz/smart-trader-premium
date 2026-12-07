const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// Run with PGlite installed locally, or set PREMIUM_PGLITE_MODULE to an installed package path.
const { PGlite } = require(process.env.PREMIUM_PGLITE_MODULE || '@electric-sql/pglite');

const sql = fs.readFileSync(path.join(__dirname,
    '../supabase/migrations/premium/20261207102000_paid_membership_renewal.sql'), 'utf8');
const owner = '10000000-0000-0000-0000-000000000001';
const second = '10000000-0000-0000-0000-000000000002';
const removed = '10000000-0000-0000-0000-000000000003';
const plan = '20000000-0000-0000-0000-000000000001';
const oldClaim = '30000000-0000-0000-0000-000000000001';
const claim = '30000000-0000-0000-0000-000000000002';
const duplicate = '30000000-0000-0000-0000-000000000003';
const unpaidClaim = '30000000-0000-0000-0000-000000000004';
const blankClaim = '30000000-0000-0000-0000-000000000005';
const oldSub = '40000000-0000-0000-0000-000000000001';
const fixture = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE profiles (id uuid PRIMARY KEY, status text NOT NULL);
CREATE TABLE premium_client_access_controls (user_id uuid PRIMARY KEY, access_revoked_at timestamptz, trading_paused_at timestamptz);
CREATE TABLE payment_claims (id uuid PRIMARY KEY, user_id uuid NOT NULL, status text NOT NULL,
    method text NOT NULL, reference text, claimed_at timestamptz NOT NULL, reviewed_at timestamptz);
CREATE TABLE subscription_plans (id uuid PRIMARY KEY, is_active boolean NOT NULL, name text, unit text, count integer);
CREATE TABLE subscriptions (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, user_id uuid NOT NULL, plan_id uuid, plan_name text,
    starts_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, status text NOT NULL, source text, granted_by text,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE admin_audit_events (actor text, action text, target_type text, target_id text, old_state jsonb, new_state jsonb,
    reason text, request_id text);
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
INSERT INTO profiles VALUES ('${owner}', 'approved'), ('${second}', 'approved'), ('${removed}', 'removed');
INSERT INTO premium_client_access_controls VALUES ('${owner}', NULL, now() - interval '2 days');
INSERT INTO subscription_plans VALUES ('${plan}', true, '3 Months', 'month', 3);
INSERT INTO subscriptions(id, user_id, plan_id, plan_name, starts_at, expires_at, status, source, created_at)
VALUES ('${oldSub}', '${owner}', '${plan}', '3 Months', now() - interval '100 days',
    now() - interval '10 days', 'expired', 'approval', now() - interval '100 days');
INSERT INTO subscriptions(user_id, plan_id, plan_name, starts_at, expires_at, status, source, created_at)
VALUES ('${second}', '${plan}', '3 Months', now() - interval '100 days',
    now() - interval '10 days', 'expired', 'approval', now() - interval '100 days');
INSERT INTO payment_claims VALUES
    ('${oldClaim}', '${owner}', 'verified', 'bank_transfer', 'trans-old', now() - interval '101 days', now() - interval '101 days'),
    ('${claim}', '${owner}', 'verified', 'bank_transfer', 'AB 123 ', now() - interval '2 days', now() - interval '1 day'),
    ('${duplicate}', '${second}', 'verified', 'BANK_TRANSFER', 'ab123', now() - interval '1 day', now() - interval '1 hour'),
    ('${unpaidClaim}', '${owner}', 'submitted', 'bank_transfer', 'unverified', now() - interval '1 day', NULL),
    ('${blankClaim}', '${owner}', 'verified', 'manual', '  ', now() - interval '1 day', now());
`;

test('paid renewal migration runs in PostgreSQL and enforces grants, receipt and term integrity', async () => {
    const db = new PGlite();
    try {
        await db.exec(fixture);
        await db.exec(sql);
        const get = async (text, args) => (await db.query(text, args)).rows[0];
        const privileges = await get(`
            SELECT has_function_privilege('anon', 'fn_premium_renew_paid_membership(uuid,uuid,uuid)', 'execute') AS anon,
                has_function_privilege('authenticated', 'fn_premium_renew_paid_membership(uuid,uuid,uuid)', 'execute') AS auth,
                has_function_privilege('service_role', 'fn_premium_renew_paid_membership(uuid,uuid,uuid)', 'execute') AS service`);
        assert.deepEqual(privileges, { anon: false, auth: false, service: true });
        await db.exec('SET ROLE service_role');
        const renew = async (client, receipt) => (await get(
            'SELECT fn_premium_renew_paid_membership($1, $2, $3) AS result', [client, receipt, plan]
        )).result;
        assert.match((await renew(owner, oldClaim)).error, /after the previous term/);
        assert.match((await renew(owner, unpaidClaim)).error, /verified payment claim/);
        assert.match((await renew(owner, blankClaim)).error, /receipt reference/);
        assert.match((await renew(removed, claim)).error, /approved member/);
        assert.match((await renew(second, claim)).error, /verified payment claim/);
        const extend = await get(
            "SELECT fn_extend_subscription($1, 'month', 1, 'admin') AS result", [oldSub]
        );
        assert.match(extend.result.error, /verified paid renewal/);
        const granted = await renew(owner, claim);
        assert.equal(granted.success, true);
        assert.equal(granted.receipt_fingerprint, undefined);
        assert.equal((await renew(owner, claim)).subscription_id, granted.subscription_id);
        assert.equal((await renew(owner, claim)).idempotent, true);
        assert.match((await renew(second, duplicate)).error, /receipt was already verified/);
        const state = await get(`
            SELECT (SELECT count(*)::integer FROM subscriptions WHERE source='renewal') AS new_terms,
                   (SELECT count(*)::integer FROM admin_audit_events WHERE action='renew_membership') AS audit_rows,
                   (SELECT status FROM subscriptions WHERE id=$1) AS old_status,
                   (SELECT trading_paused_at IS NOT NULL FROM premium_client_access_controls WHERE user_id=$2) AS paused,
                   (SELECT expires_at = starts_at + interval '3 months' FROM subscriptions WHERE source='renewal') AS correct_term,
                   (SELECT length(new_state->>'receipt_fingerprint') FROM admin_audit_events WHERE action='renew_membership') AS hash_length
            `, [oldSub, owner]);
        assert.deepEqual(state, { new_terms: 1, audit_rows: 1, old_status: 'expired', paused: true, correct_term: true, hash_length: 64 });
    } finally {
        await db.close();
    }
});
