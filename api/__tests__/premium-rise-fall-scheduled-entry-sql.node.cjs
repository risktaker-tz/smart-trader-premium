const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

const migration = 'supabase/migrations/premium/20261208000500_rise_fall_scheduled_entry.sql';

test('database atomically schedules the next UTC boundary and fences only the scheduled first purchase', async () => {
    const db = new PGlite();
    try {
        await db.exec(`
            CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
            CREATE TABLE public.deriv_connections (id uuid, user_id uuid, loginid text, is_virtual boolean,
                currency text, status text);
            CREATE TABLE public.app_settings (key text, value text, updated_at timestamptz NOT NULL DEFAULT now());
            CREATE TABLE public.trading_permissions (user_id uuid, revocation_epoch bigint);
            CREATE TABLE public.bot_sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid,
                deriv_connection_id uuid, loginid text, is_virtual boolean, currency text, mode text, strategy_key text,
                strategy_config jsonb, symbol text, contract_type text, base_stake numeric, current_stake numeric,
                duration_seconds integer, status text, permission_epoch bigint, take_profit numeric, stop_loss numeric,
                max_trades integer, session_end timestamptz, rise_fall_start_request_id uuid, scheduled_entry timestamptz,
                next_check_at timestamptz DEFAULT now(), created_at timestamptz DEFAULT now(), started_at timestamptz,
                updated_at timestamptz DEFAULT now(), generation bigint DEFAULT 0, trade_count integer DEFAULT 0,
                cumulative_pl numeric DEFAULT 0);
            CREATE UNIQUE INDEX uq_test_start ON bot_sessions(user_id, rise_fall_start_request_id)
                WHERE rise_fall_start_request_id IS NOT NULL;
            CREATE TABLE public.trade_intents (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid,
                user_id uuid, loginid text, generation bigint, status text, symbol text, contract_type text,
                stake numeric, duration_seconds integer, params jsonb);
            CREATE TABLE public.broker_contracts (session_id uuid, status text);
            CREATE FUNCTION public.fn_has_active_subscription(uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
            CREATE FUNCTION public.fn_premium_gold_min_autonomous_seconds() RETURNS integer LANGUAGE sql AS 'SELECT 300';
            INSERT INTO app_settings(key, value) VALUES
                ('premium_global_new_buys_enabled', 'true'), ('premium_rise_fall_server_enabled', 'true'),
                ('premium_min_autonomous_seconds', '300');
            INSERT INTO deriv_connections VALUES
                ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','VRTC100001',true,'USD','active');
        `);
        await db.exec(readFileSync(migration, 'utf8'));
        await db.exec(readFileSync('supabase/migrations/premium/20261208210000_rise_fall_exact_force_sync.sql', 'utf8'));
        const read = async (sql, params) => (await db.query(sql, params)).rows[0].result;
        const start = (request, config, duration = 86400) => read(`
            SELECT to_jsonb(fn_start_premium_rise_fall('00000000-0000-4000-8000-000000000001',
            $1,'00000000-0000-4000-8000-000000000002','VRTC100001',true,'JD100','CALL',$3,1,
            $2,NULL,NULL,0,NULL)) result
        `, ['00000000-0000-4000-8000-' + String(request).padStart(12, '0'), config, duration]);
        const claim = (id, tradeCount = 0) => read(
            "SELECT (fn_claim_premium_rise_fall_purchase($1,0,$2,1,'fake-quote')).id result", [id, tradeCount]);

        const opts = { forceSync: false, scheduledEntryV1: true };
        const scheduled = await start(10, opts);
        const due = Date.parse(scheduled.scheduled_entry);
        assert.equal(due % 86400000, 0);
        assert.ok(due > Date.parse(scheduled.created_at));
        assert.equal(scheduled.scheduled_entry, scheduled.next_check_at);
        assert.equal((await start(10, opts)).scheduled_entry, scheduled.scheduled_entry);
        assert.equal(await claim(scheduled.id), null);
        await db.query("UPDATE bot_sessions SET scheduled_entry=clock_timestamp()-interval '61 seconds' WHERE id=$1", [scheduled.id]);
        assert.equal(await claim(scheduled.id), null);
        await db.query("UPDATE bot_sessions SET scheduled_entry=clock_timestamp()-interval '1 second' WHERE id=$1", [scheduled.id]);
        assert.ok(await claim(scheduled.id));
        assert.equal(await claim(scheduled.id), null);

        await db.query("UPDATE trade_intents SET status='confirmed' WHERE session_id=$1", [scheduled.id]);
        await db.query("UPDATE bot_sessions SET trade_count=1, scheduled_entry=clock_timestamp()-interval '1 day' WHERE id=$1", [scheduled.id]);
        assert.ok(await claim(scheduled.id, 1)); // existing settlement re-entry stays unchanged

        const claimFallback = id => read(
            "SELECT (fn_claim_premium_rise_fall_purchase($1,0,0,1,'late-quote',true)).id result", [id]);
        const setPast = (id, seconds) => db.query(
            'UPDATE bot_sessions SET scheduled_entry=clock_timestamp()-make_interval(secs => $2) WHERE id=$1',
            [id, seconds]);
        const fifteen = await start(13, opts, 900);
        assert.equal(Date.parse(fifteen.scheduled_entry) % 900000, 0);
        await setPast(fifteen.id, 59);
        assert.equal(await claimFallback(fifteen.id), null);
        await setPast(fifteen.id, 901);
        assert.equal(await claimFallback(fifteen.id), null);
        await setPast(fifteen.id, 61);
        assert.equal(await claim(fifteen.id), null);
        assert.ok(await claimFallback(fifteen.id));
        assert.equal(await read("SELECT params->>'scheduled_fallback' result FROM trade_intents WHERE session_id=$1", [fifteen.id]), 'true');
        await db.query("UPDATE trade_intents SET status='unknown' WHERE session_id=$1", [fifteen.id]);
        assert.equal(await claimFallback(fifteen.id), null);

        await assert.rejects(start(18, opts, 299), { code: '22023' });
        await assert.rejects(start(19, { forceSync: true }, 900), { code: '22023' });
        const five = await start(14, opts, 300);
        assert.equal(Date.parse(five.scheduled_entry) % 300000, 0);
        await setPast(five.id, 61);
        assert.equal(await claimFallback(five.id), null);
        assert.equal(await claim(five.id), null);

        await db.query("UPDATE app_settings SET value='600' WHERE key='premium_min_autonomous_seconds'");
        await assert.rejects(start(20, opts, 300), { code: '22023' });
        assert.ok((await start(21, opts, 600)).scheduled_entry);

        const exact = { forceSync: true, exactForceSyncV2: true };
        await db.query("UPDATE app_settings SET value='900' WHERE key='premium_min_autonomous_seconds'");
        await assert.rejects(start(22, exact, 899), { code: '22023' });
        const configured = await start(23, exact, 900);
        assert.equal(configured.scheduled_entry, null);
        assert.equal(configured.strategy_config.exactForceSyncV2, true);
        assert.ok(await claim(configured.id));

        const synced = await start(11, { forceSync: true, scheduledEntryV1: true });
        assert.equal(synced.scheduled_entry, null);
        assert.ok(await claim(synced.id));
        const legacy = await start(12, { forceSync: false });
        assert.equal(legacy.scheduled_entry, null);
        assert.ok(await claim(legacy.id));
    } finally {
        await db.close();
    }
});
