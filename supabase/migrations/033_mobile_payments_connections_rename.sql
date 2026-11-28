-- Migration 033 — Mobile Payments connection store rename
--
-- The Mobile Services feature is branded "Mobile Payments" end to end; its
-- connection store carried a legacy product name that the deployment does not
-- use anywhere in the product. This migration renames the table and its index
-- to the current naming. The table's shape, row-level security, grants, and
-- every stored connection row are untouched — only the names change.
--
-- DEPLOY ORDER: run this SQL BEFORE (or together with) deploying the code that
-- reads `mobile_payments_connections`. While the SQL is applied but the old
-- code still runs, connection reads/writes fail with a storage error; once the
-- new code is live the old table name is never touched again.
--
-- Idempotent: safe to run multiple times. Apply in the Supabase SQL Editor.

-- Rename the connection store. Indexes, constraints, RLS state, and grants
-- follow the table automatically.
alter table if exists public.dcash_connections
    rename to mobile_payments_connections;

-- The index keeps its own name through the table rename — align it too.
alter index if exists public.dcash_connections_loginid_idx
    rename to mobile_payments_connections_loginid_idx;

-- Sanity check (psql \d equivalent): the renamed table keeps every column,
-- the unique login index, and its server-side-only grants.
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'mobile_payments_connections'
order by ordinal_position;
