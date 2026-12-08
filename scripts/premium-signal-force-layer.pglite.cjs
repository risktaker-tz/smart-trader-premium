const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require(process.env.PREMIUM_PGLITE_MODULE || '@electric-sql/pglite');
const old = fs.readFileSync('supabase/migrations/premium/20261207020000_signal_lab_member_duration.sql', 'utf8');
const migration = fs.readFileSync('supabase/migrations/premium/20261208191607_signal_lab_force_layer_timing.sql', 'utf8');
const u = '00000000-0000-4000-8000-000000000001';
const c = '00000000-0000-4000-8000-000000000002';
const s = '00000000-0000-4000-8000-000000000003';
const request = i => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const schema = `
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE premium_signal_lab_signals(id uuid PRIMARY KEY, revision int, entry_at timestamptz, closes_at timestamptz, market_symbol text, duration_seconds int, duration_value int, duration_unit text);
CREATE TABLE premium_signal_lab_groups(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), signal_id uuid, user_id uuid, connection_id uuid, trade_limit int, take_profit numeric, stop_loss numeric, stop_reason text);
CREATE TABLE premium_signal_lab_layers(session_id uuid PRIMARY KEY, group_id uuid, request_id uuid, user_id uuid, signal_revision int, enrollment jsonb, UNIQUE(user_id,request_id));
CREATE TABLE deriv_connections(id uuid PRIMARY KEY, user_id uuid, status text, revoked_at timestamptz, currency text, loginid text, is_virtual bool);
CREATE TABLE app_settings(key text PRIMARY KEY, value text, updated_at timestamptz DEFAULT now());
CREATE TABLE trading_permissions(user_id uuid, revocation_epoch bigint);
CREATE TABLE bot_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, deriv_connection_id uuid,
 loginid text, is_virtual bool, currency text, mode text, strategy_key text, strategy_config jsonb, symbol text,
 contract_type text, base_stake numeric, current_stake numeric, duration_seconds int, status text, permission_epoch bigint,
 take_profit numeric, stop_loss numeric, max_trades int, scheduled_entry timestamptz, next_check_at timestamptz,
 trade_count int DEFAULT 0, win_count int DEFAULT 0, loss_count int DEFAULT 0, cumulative_pl numeric DEFAULT 0, updated_at timestamptz, duration_label text);
CREATE TABLE broker_contracts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid, user_id uuid,
 loginid text, broker_contract_id text, status text, payout numeric, is_sold bool, sell_price numeric,
 sell_time timestamptz, updated_at timestamptz, symbol text, contract_type text, stake numeric, purchase_time timestamptz);
CREATE TABLE trade_settlements(profit numeric);
CREATE TABLE journal_entries(user_id uuid, session_id uuid, loginid text, broker_contract_id text, symbol text,
 contract_type text, duration_label text, stake numeric, payout numeric, profit numeric, currency text,
 mode text, purchased_at timestamptz, settled_at timestamptz);
CREATE FUNCTION fn_premium_lock_purchase_access(uuid) RETURNS bool LANGUAGE sql AS 'SELECT true';
CREATE FUNCTION fn_post_settlement_once(text,text,uuid,uuid,numeric,uuid,timestamptz) RETURNS bool LANGUAGE sql AS 'SELECT true';
CREATE FUNCTION fn_request_stop(uuid,text,text,uuid) RETURNS bool LANGUAGE sql AS 'SELECT true';
INSERT INTO premium_signal_lab_signals VALUES ('${s}',1,date_trunc('day', now()) + interval '2 days',
 date_trunc('day', now()) + interval '4 days','R_100',86400,1,'d');
INSERT INTO deriv_connections VALUES ('${c}','${u}','active',NULL,'USD','VRT12345',true);
INSERT INTO app_settings(key,value) VALUES ('premium_rise_fall_server_enabled','true'),('premium_global_new_buys_enabled','true');
`;
test('new explicitly selected Force Sync layers use the member clock and retain old receipts and shared settlement limits', async t => {
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(schema);
    // Install the original routines before applying the replacement.
    const definitions = [...old.matchAll(/CREATE OR REPLACE FUNCTION[\s\S]*?\$\$;/g)].map(m => m[0]);
    for (const ddl of definitions.filter(d => /fn_enroll_premium_signal_lab|fn_settle_premium_signal_lab/.test(d.split('RETURNS')[0]))) await db.exec(ddl);
    const settings = { baseStake: 1, tradeLimit: 2, takeProfit: 0, stopLoss: 100 };
    const single = async (sql, args) => (await db.query(sql, args)).rows[0];
    const enroll = (i, mode, add, value, unit) => single(
        'SELECT fn_enroll_premium_signal_lab($1,$2,1,$3,$4,\'CALL\',$5,$6,$7,$8,$9,\'VRT12345\') as run',
        [u,s,request(i),c,mode,add,settings,value,unit]).then(a => a.run);
    const result = id => single(`SELECT scheduled_entry, duration_seconds, strategy_config cfg,
        trade_count, abs(extract(epoch FROM clock_timestamp() - scheduled_entry)) AS difference
        FROM bot_sessions WHERE id=$1`, [id]);
    const scheduled = await enroll(10,'synchronized',false,1,'d');
    const legacy = await enroll(11,'force_sync',true,1,'d');
    await db.exec(migration);
    assert.equal((await enroll(11,'force_sync',true,1,'d')).id, legacy.id);
    const original = await result(scheduled.id);
    assert.equal(+(await result(legacy.id)).scheduled_entry, +original.scheduled_entry);
    assert.equal((await result(legacy.id)).cfg.signal_force_layer_v2, undefined);
    // Seven days makes the availability test deterministic except within the
    // last five minutes of that interval, when use the adjacent period instead.
    const epoch = Number((await single('SELECT extract(epoch FROM clock_timestamp()) AS n')).n);
    const days = [7, 8].find(d => (Math.floor(epoch/(d*86400))+1)*d*86400 - epoch > 310);
    const fast = await enroll(12,'force_sync_layer_v2',true,days,'d');
    const equivalent = await enroll(12,'force_sync_layer_v2',true,days,'d');
    assert.equal(equivalent.id, fast.id);
    assert.equal(equivalent.replay, true);
    const row = await result(fast.id);
    assert.ok(Number(row.difference) < 4);
    assert.equal(row.cfg.signal_force_first_expiry,(Math.floor(epoch/(days*86400))+1)*days*86400);
    assert.equal(row.cfg.signal_force_layer_v2,true);
    assert.equal(row.duration_seconds,days*86400);
    assert.ok(+row.scheduled_entry < +original.scheduled_entry);
    const short = await enroll(13,'force_sync_layer_v2',true,5,'m');
    const deferred = await result(short.id);
    assert.equal(deferred.cfg.signal_force_first_expiry, null);
    assert.equal(+deferred.scheduled_entry % 300000, 0);
    assert.ok(+deferred.scheduled_entry > Date.now() - 3000);
    await assert.rejects(enroll(14,'force_sync_layer_v2',false,1,'d'), { code: '22023' });
    const settle = async (id, contract) => {
        await db.query(`INSERT INTO broker_contracts(session_id,user_id,loginid,broker_contract_id,status,symbol,contract_type,stake,purchase_time)
                        VALUES($1,$2,'VRT12345',$3,'open','R_100','CALL',1,now())`, [id,u,contract]);
        return single("SELECT fn_settle_premium_signal_lab($1,'VRT12345',$2,1,clock_timestamp(),2,false,NULL::numeric) AS ok", [id,contract]);
    };
    assert.equal((await settle(fast.id,'first')).ok,true);
    assert.ok(Number((await result(fast.id)).difference) < 4);
    assert.equal((await settle(legacy.id,'second')).ok,true);
    assert.ok(+(await result(legacy.id)).scheduled_entry > Date.now());
    assert.equal((await single('SELECT stop_reason FROM premium_signal_lab_groups WHERE id=$1',[fast.group_id])).stop_reason,'trade_limit');
});
