-- Copy Trading journal — per-trade tick precision (entry/exit spot).
-- The journal row for every replicated trade now records the exact entry and
-- exit spot tick prices observed on the COPIER's own account, so the copier
-- (and the trader, per copy account) can compare each copied trade against
-- the signal provider's trade tick-for-tick. Columns are nullable: rows are
-- written at fan-out time (before any tick exists) and filled in by the
-- settlement reconciliation pass, which reads the official
-- proposal_open_contract endpoint per contract.

alter table public.copy_trading_journal
    add column if not exists entry_spot numeric(20,8);
alter table public.copy_trading_journal
    add column if not exists exit_spot numeric(20,8);

comment on column public.copy_trading_journal.entry_spot is
    'Entry spot tick price of the copied contract on the copier account (from proposal_open_contract).';
comment on column public.copy_trading_journal.exit_spot is
    'Exit spot tick price of the copied contract on the copier account (from proposal_open_contract).';

-- The journal table keeps service_role-only access (no client ever touches it
-- directly); re-assert after the column change so grants never drift.
revoke all on table public.copy_trading_journal from public, anon, authenticated;
grant all on table public.copy_trading_journal to service_role;
