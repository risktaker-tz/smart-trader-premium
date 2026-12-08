const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { PGlite } = require(process.env.PREMIUM_PGLITE_MODULE || '@electric-sql/pglite');

test('journal migration removes direct edits but preserves member reads and service writes', async () => {
    const db = new PGlite();
    try {
        await db.exec(`
            CREATE ROLE anon;
            CREATE ROLE authenticated;
            CREATE ROLE service_role BYPASSRLS;
            CREATE TABLE public.journal_entries (id int primary key, note text);
            ALTER TABLE public.journal_entries ENABLE ROW LEVEL SECURITY;
            GRANT SELECT, INSERT, UPDATE, DELETE ON public.journal_entries TO authenticated;
            GRANT ALL ON public.journal_entries TO service_role;
            CREATE POLICY own_journal ON public.journal_entries FOR ALL TO authenticated USING (id = 1) WITH CHECK (id = 1);
            INSERT INTO public.journal_entries VALUES (1, 'member fixture');
        `);
        await db.exec(fs.readFileSync('supabase/migrations/premium/20261208222600_premium_journal_service_writes_only.sql', 'utf8'));
        const result = await db.query(`SELECT has_table_privilege('authenticated','public.journal_entries','SELECT') AS member_read,
            has_table_privilege('authenticated','public.journal_entries','INSERT') AS member_insert,
            has_table_privilege('authenticated','public.journal_entries','UPDATE') AS member_update,
            has_table_privilege('authenticated','public.journal_entries','DELETE') AS member_delete,
            has_table_privilege('service_role','public.journal_entries','INSERT') AS service_insert,
            has_table_privilege('service_role','public.journal_entries','UPDATE') AS service_update,
            has_table_privilege('service_role','public.journal_entries','DELETE') AS service_delete`);
        assert.deepEqual(result.rows[0], {
            member_read: true, member_insert: false, member_update: false, member_delete: false,
            service_insert: true, service_update: true, service_delete: true,
        });
        await db.exec("SET ROLE service_role; INSERT INTO public.journal_entries VALUES (2,'recorded settlement'); UPDATE public.journal_entries SET note='kept' WHERE id=2; DELETE FROM public.journal_entries WHERE id=2; RESET ROLE;");
        await db.exec('SET ROLE authenticated');
        assert.equal((await db.query('SELECT count(*)::int AS count FROM public.journal_entries')).rows[0].count, 1);
        await assert.rejects(() => db.exec("UPDATE public.journal_entries SET note='not allowed' WHERE id=1"), /permission denied/);
    } finally { await db.close(); }
});
