const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

const base = 'supabase/migrations/premium/';
const controls = base + '20261206223000_client_access_controls.sql';
const identity = base + '20261207131000_deriv_identity_binding.sql';
const a = '00000000-0000-4000-a000-000000000001';
const b = '00000000-0000-4000-a000-000000000002';
const c = '00000000-0000-4000-a000-000000000003';
const real = 'CR100001', demo = 'VRTC100001', newDemo = 'VRTC100002', different = 'CR200001';
const digest = n => n.toString(16).padStart(64, '0');

test('actual database migrations enforce Premium Deriv ownership, strikes, reapproval and purchase fencing', async () => {
    const db = new PGlite();
    try {
        await db.exec(`
            CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
            CREATE TABLE profiles (id uuid PRIMARY KEY, status text);
            CREATE TABLE subscriptions (user_id uuid, status text, starts_at timestamptz, expires_at timestamptz);
            CREATE TABLE trading_permissions (user_id uuid PRIMARY KEY, enabled boolean, revocation_epoch bigint, updated_by text, reason text, updated_at timestamptz);
            CREATE TABLE bot_sessions (id uuid PRIMARY KEY, user_id uuid, loginid text, created_at timestamptz,
                generation bigint, status text, strategy_key text, permission_epoch bigint, session_end timestamptz,
                stopped_at timestamptz, stop_reason text, next_check_at timestamptz, updated_at timestamptz);
            CREATE TABLE range_sessions (id uuid, user_id uuid, status text, generation bigint, stop_reason text, updated_at timestamptz, loginid text, created_at timestamptz);
            CREATE TABLE range_events (session_id uuid, status text, kind text, updated_at timestamptz);
            CREATE TABLE premium_signal_lab_layers (session_id uuid, user_id uuid, group_id uuid);
            CREATE TABLE premium_signal_lab_groups (id uuid, stop_reason text);
            CREATE TABLE broker_contracts (user_id uuid, status text);
            CREATE TABLE admin_audit_events (actor text, action text, target_type text, target_id text, old_state jsonb, new_state jsonb, reason text, request_id text);
            CREATE TABLE app_settings (key text PRIMARY KEY, value text, description text);
            CREATE FUNCTION fn_range_finalize_requested_stop(uuid) RETURNS void LANGUAGE sql AS 'SELECT NULL::void';
            INSERT INTO profiles VALUES ('${a}','approved'), ('${b}','approved'), ('${c}','approved');
            INSERT INTO subscriptions SELECT id, 'active', now()-interval '1 day', now()+interval '1 day' FROM profiles;
            INSERT INTO broker_contracts VALUES ('${a}', 'open');
            INSERT INTO app_settings VALUES ('premium_global_new_buys_enabled','true','enabled');
            INSERT INTO bot_sessions(id,user_id,loginid,created_at,generation,status,strategy_key,permission_epoch)
                VALUES ('${a}','${a}','${real}',now()-interval '1 day',4,'running','rise_fall_settlement',0),
                       ('${b}','${b}','${different}',now()-interval '1 day',4,'running','rise_fall_settlement',0),
                       ('${c}','${c}','${different}',now()+interval '1 day',4,'running','rise_fall_settlement',0);
            INSERT INTO range_sessions(id,user_id,status,generation,loginid,created_at)
                VALUES ('${b}','${b}','buy_pending',4,'${different}',now()-interval '1 day');
        `);
        // The rest of this existing migration adds Range start triggers, which
        // are orthogonal to this isolated fixture.
        await db.exec(readFileSync(controls, 'utf8').split('-- Capture the profile epoch')[0] + '\nCOMMIT;');
        await db.exec(readFileSync('supabase/migrations/20261207102500_premium_purchase_authorization.sql', 'utf8'));
        await db.exec(readFileSync(identity, 'utf8'));
        const read = async (query, args = []) => (await db.query(query, args)).rows[0].result;
        const check = (id, accounts, attempt = null) =>
            read('SELECT fn_premium_check_deriv_identity($1,$2,$3) result', [id, accounts, attempt && digest(attempt)]);
        const state = id => read('SELECT to_jsonb(i) result FROM premium_deriv_identity i WHERE user_id=$1', [id]);
        const purchase = (id, session) => read(
            "SELECT fn_premium_purchase_authorization_linked($1,'rise_fall',$2,4) result", [id, session]);
        const denied = { reason: 'denied' };
        assert.ok((await purchase(b, b)).expires_at);
        assert.deepEqual(await purchase(c, c), denied);
        assert.ok((await read("SELECT fn_premium_purchase_authorization_linked($1,'range',$1,4,$2) result", [b, different])).expires_at);
        assert.deepEqual(await read("SELECT fn_premium_purchase_authorization_linked($1,'range',$1,4,$2) result", [b, real]), denied);
        assert.equal((await check(a, [real])).code, 'DERIV_IDENTITY_LINK_REQUIRED');
        assert.deepEqual(await check(a, [demo, real], 1), { code: 'DERIV_IDENTITY_MATCHED', account_ids: [real, demo] });
        assert.equal((await check(b, [demo, different], 1)).code, 'DERIV_IDENTITY_IN_USE');
        assert.equal((await check(a, [demo])).code, 'DERIV_IDENTITY_MATCHED');
        assert.deepEqual((await check(a, [real, newDemo])).account_ids, [real]);
        assert.deepEqual((await check(a, [real, newDemo], 2)).account_ids, [real, newDemo]);
        assert.ok((await purchase(a, a)).expires_at);
        assert.deepEqual(await purchase(a, b), denied);
        assert.equal((await check(a, [], 3)).code, 'DERIV_IDENTITY_UNVERIFIED');
        assert.equal((await check(a, [different])).code, 'DERIV_IDENTITY_MISMATCH');
        assert.equal((await state(a)).consecutive_mismatches, 0);
        assert.equal((await check(a, [different], 3)).attempts, 1);
        assert.equal((await check(a, [different], 3)).code, 'DERIV_IDENTITY_REPLAY');
        assert.equal((await check(a, [different], 4)).attempts, 2);
        assert.equal((await check(a, [demo], 5)).code, 'DERIV_IDENTITY_MATCHED');
        assert.equal((await state(a)).consecutive_mismatches, 0);
        for (let strike = 1; strike <= 3; strike++) {
            assert.deepEqual(await check(a, [different], 5 + strike), { code: 'DERIV_IDENTITY_MISMATCH', attempts: strike });
        }
        assert.deepEqual(await check(a, [different], 9), { code: 'DERIV_IDENTITY_SUSPENDED', attempts: 4 });
        assert.equal((await check(a, [real, demo], 10)).code, 'DERIV_IDENTITY_SUSPENDED');
        assert.equal(await read('SELECT fn_has_active_subscription($1) result', [a]), false);
        assert.deepEqual(await purchase(a, a), denied);
        assert.equal(await read('SELECT status result FROM broker_contracts WHERE user_id=$1', [a]), 'open');
        assert.ok((await purchase(b, b)).expires_at);
        const reapprove = await read("SELECT fn_premium_change_client_access($1,'reapprove') result", [a]);
        assert.equal(reapprove.success, true);
        assert.equal(reapprove.trading_enabled, true);
        assert.equal((await state(a)).consecutive_mismatches, 0);
        assert.equal((await state(a)).suspended_at, null);
        assert.equal((await check(a, [different])).code, 'DERIV_IDENTITY_MISMATCH');
        assert.equal((await check(a, [demo])).code, 'DERIV_IDENTITY_MATCHED');
        assert.deepEqual(await purchase(a, a), denied); // Stale run does not resume.
        for (const role of ['anon', 'authenticated']) {
            assert.equal(await read("SELECT has_function_privilege($1, 'fn_premium_check_deriv_identity(uuid, text[], text)', 'EXECUTE') result", [role]), false);
            assert.equal(await read("SELECT has_function_privilege($1, 'fn_premium_purchase_authorization_linked(uuid,text,uuid,bigint,text)', 'EXECUTE') result", [role]), false);
            assert.equal(await read("SELECT has_table_privilege($1,'premium_deriv_identity_accounts','SELECT') result", [role]), false);
        }
    } finally {
        await db.close();
    }
});
