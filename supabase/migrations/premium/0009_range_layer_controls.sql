-- 0009 — Range Trader layer/contract control events
--
-- 0006 shipped range_journal_entries with a kind CHECK allowlist. Individual
-- layer controls and the per-contract Stop/Sell semantics introduce five
-- additional operator-facing kinds; without this migration those journal
-- writes fail their ops AFTER the state change has been applied (the journal
-- is display data — the engine now treats a failed write as best-effort, but
-- the constraint must still allow the kinds so the Journal stays complete).
--
-- Apply in the Supabase SQL editor; safe to re-run (idempotent).
ALTER TABLE public.range_journal_entries
    DROP CONSTRAINT IF EXISTS range_journal_entries_kind_check;

ALTER TABLE public.range_journal_entries
    ADD CONSTRAINT range_journal_entries_kind_check CHECK (kind IN (
        'session_started','layer_added','bridge_planned','bridge_executed',
        'bridge_skipped','entry_planned','entry_executed','entry_skipped_offgrid',
        'buy_outcome_unknown','buy_outcome_resolved','settlement','manual_sell',
        'bulk_sell_result','recovery','tp_hit','sl_hit','max_trades_hit',
        'deadline_reached','stop_requested','stopped','contract_stopped',
        'layer_stopped','layer_resumed','settings_updated','scheduler_suspended',
        'suspended','error','incident'));
