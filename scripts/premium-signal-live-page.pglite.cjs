const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require(process.env.PREMIUM_PGLITE_MODULE || '@electric-sql/pglite');
const file = 'supabase/migrations/premium/20261208193606_signal_lab_live_visibility.sql';
const owner = '00000000-0000-4000-8000-000000000001';
const stranger = '00000000-0000-4000-8000-000000000002';

test('cursor returns every active or scheduled layer, despite newer ended rows and timestamp ties', async t => {
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(`
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
        CREATE TABLE premium_signal_lab_groups (id uuid PRIMARY KEY, user_id uuid, signal_id uuid);
        CREATE TABLE premium_signal_lab_layers (session_id uuid PRIMARY KEY,group_id uuid,user_id uuid,request_id uuid,armed_at timestamptz,created_at timestamptz);
        CREATE TABLE bot_sessions (id uuid PRIMARY KEY,user_id uuid,strategy_key text,status text,loginid text,is_virtual bool,symbol text,contract_type text,
          scheduled_entry timestamptz,trade_count int,cumulative_pl numeric,stop_reason text,last_error text,currency text,duration_seconds int,strategy_config jsonb);
        CREATE TABLE broker_contracts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,session_id uuid,purchase_time timestamptz,expiry_time timestamptz,stake numeric,status text);
        CREATE TEMP TABLE fixture AS SELECT gen_random_uuid() id, i FROM generate_series(1,1356) i;
        INSERT INTO premium_signal_lab_groups VALUES
         ('${owner}','${owner}',gen_random_uuid()),('${stranger}','${stranger}',gen_random_uuid());
        INSERT INTO premium_signal_lab_layers
        SELECT id, CASE WHEN i=1356 THEN '${stranger}' ELSE '${owner}' END::uuid,
               CASE WHEN i=1356 THEN '${stranger}' ELSE '${owner}' END::uuid,
               gen_random_uuid(),now(), CASE WHEN i>=1205 THEN now() ELSE now()-interval '1 hour' END
        FROM fixture;
        INSERT INTO bot_sessions
        SELECT id, CASE WHEN i=1356 THEN '${stranger}' ELSE '${owner}' END::uuid,'signal_lab_rise_fall',
               CASE WHEN i BETWEEN 1204 AND 1355 THEN 'stopped' ELSE 'ready' END,'VRT12345',true,
               CASE WHEN i>=1205 THEN 'ENDED'||i ELSE 'ACTIVE'||i END,
               'CALL',now()+interval '1 hour',0,0,CASE WHEN i BETWEEN 1205 AND 1355 THEN 'rise_fall_quote_rejected' END,
               NULL,'USD',86400,CASE WHEN i>=1205 THEN '{"forceSync":true}'::jsonb ELSE '{}'::jsonb END FROM fixture;
        INSERT INTO broker_contracts (user_id,session_id,purchase_time,expiry_time,stake,status)
        SELECT '${owner}',id,now(),now()+interval '1 hour',1,'open' FROM fixture WHERE i=1204;
    `);
    await db.exec(fs.readFileSync(file,'utf8'));
    await db.exec(fs.readFileSync('supabase/migrations/premium/20261208195238_signal_lab_dismiss_outcomes.sql','utf8'));
    await db.exec('GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role');
    // Production grants column-specific writes, not blanket UPDATE.
    await db.exec('GRANT UPDATE (armed_at) ON premium_signal_lab_layers TO service_role');
    await db.exec(fs.readFileSync('supabase/migrations/premium/20261208200833_signal_lab_resale_position_id.sql','utf8'));
    await db.exec('SET ROLE service_role');

    const one = async (s,p) => (await db.query(s,p)).rows[0];
    const select = cursor => one('SELECT public.fn_premium_signal_lab_live_page($1,$2,$3) AS result',
        [owner,cursor?.created_at??null,cursor?.session_id??null]).then(o => o.result);
    const first = await select(null);
    assert.equal(first.layers.length,50);
    assert.equal(first.recent.length,5);
    assert.ok(first.recent.every(x => x.session.force_sync && x.session.stop_reason==='rise_fall_quote_rejected'));
    assert.ok(first.recent.every(x => x.open_contract===null));
    const all = [...first.layers];
    let page = first;
    for (let n=0;n<100 && page.has_more;n++) {
        assert.ok(page.next_cursor?.created_at);
        page = await select(page.next_cursor);
        assert.equal(page.recent.length,0);
        all.push(...page.layers);
    }
    assert.equal(all.length,1204);
    assert.equal(new Set(all.map(x => x.session_id)).size,1204);
    const stillOpen = all.find(x => x.session.symbol === 'ACTIVE1204').open_contract;
    assert.ok(stillOpen.id);
    assert.equal(stillOpen.broker_contract_id, undefined);
    assert.equal(all.some(x => x.session.symbol === 'ENDED1356'),false);
    const acl = await one(`SELECT
        has_function_privilege('anon','fn_premium_signal_lab_live_page(uuid,timestamptz,uuid)','EXECUTE') anonymous,
        has_function_privilege('authenticated','fn_premium_signal_lab_live_page(uuid,timestamptz,uuid)','EXECUTE') member,
        has_function_privilege('service_role','fn_premium_signal_lab_live_page(uuid,timestamptz,uuid)','EXECUTE') service`);
    assert.deepEqual(acl,{anonymous:false,member:false,service:true});
    const dismiss = (user,id) => one('SELECT public.fn_premium_signal_lab_dismiss_outcome($1,$2) AS accepted',[user,id]).then(x=>x.accepted);
    const ended = first.recent[0];
    assert.equal(await dismiss(stranger,ended.session_id),false);
    assert.equal(await dismiss(owner,first.layers[0].session_id),false);
    assert.equal(await dismiss(owner,all.find(x=>x.session.symbol==='ACTIVE1204').session_id),false);
    assert.equal(await dismiss(owner,ended.session_id),true);
    assert.equal(await dismiss(owner,ended.session_id),true);
    assert.equal((await select(null)).recent.some(x=>x.session_id===ended.session_id),false);
    assert.equal((await one('SELECT count(*)::int AS n FROM bot_sessions WHERE id=$1',[ended.session_id])).n,1);
    const dismissalAcl = await one(`SELECT
        has_function_privilege('anon','fn_premium_signal_lab_dismiss_outcome(uuid,uuid)','EXECUTE') anonymous,
        has_function_privilege('authenticated','fn_premium_signal_lab_dismiss_outcome(uuid,uuid)','EXECUTE') member,
        has_function_privilege('service_role','fn_premium_signal_lab_dismiss_outcome(uuid,uuid)','EXECUTE') service`);
    assert.deepEqual(dismissalAcl,{anonymous:false,member:false,service:true});
    await db.exec('RESET ROLE');
    const grants = await one(`SELECT
        has_column_privilege('service_role','premium_signal_lab_layers','outcome_dismissed_at','UPDATE') AS outcome,
        has_column_privilege('service_role','premium_signal_lab_layers','request_id','UPDATE') AS receipt,
        has_column_privilege('authenticated','premium_signal_lab_layers','outcome_dismissed_at','UPDATE') AS member`);
    assert.deepEqual(grants,{outcome:true,receipt:false,member:false});

});
