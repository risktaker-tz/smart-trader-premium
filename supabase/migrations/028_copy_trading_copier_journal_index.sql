-- Migration 028 — copy trading copier-side journal index
--
-- Adds the index that powers the COPIER's own activity journal
-- (api actions copier_journal_summary / copier_journal_entries /
-- copier_export_journal), which read rows by the copier's loginid — the
-- identity proven by their signed-in token. Migration 027 indexed the
-- trader-side reads (trader_profile_id-led); this mirrors that for the
-- copier side so the copier journal stays a small indexed read at any
-- platform scale.
--
-- Idempotent: safe to run multiple times. Apply in the Supabase SQL Editor.

create index if not exists copy_trading_journal_copier_created_idx
    on public.copy_trading_journal (copier_loginid, created_at desc);
