-- ============================================================================
-- Smart Traders Premium — migration 0006: Premium Range Trader (flagship)
-- MASTER BRIEF §18: adds ONLY the missing Range Trader capabilities on top of
-- the existing 27+ table architecture. Naming follows the premium migrations
-- (public schema, RLS per-owner, service_role full access, strong CHECKs).
-- Money: NUMERIC(20,2) with original broker currency values.
-- Exactly-once: unique (session, layer, boundary, slot) intents and one
-- terminal settlement per broker contract + account.
-- ============================================================================

-- ---------------------------------------------------------------------
-- 1. range_strategies — user-owned strategy templates (revision-copied
--    into range_sessions.strategy on start)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.range_strategies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    strategy JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.range_strategies ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.range_strategies TO authenticated;
GRANT ALL ON TABLE public.range_strategies TO service_role;
DROP POLICY IF EXISTS "Own range strategies" ON public.range_strategies;
CREATE POLICY "Own range strategies" ON public.range_strategies
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS idx_range_strategies_user ON public.range_strategies (user_id, updated_at DESC);

-- ---------------------------------------------------------------------
-- 2. range_sessions — bot instance with generation fencing
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.range_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT 'Range session',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
        'draft','ready','waiting_boundary','preparing_entry','buy_pending',
        'buy_outcome_unknown','open','reconciling','settled','recovery_ready',
        'stop_requested','stopped','suspended','completed','manually_sold',
        'error_requires_review')),
    strategy JSONB NOT NULL DEFAULT '{}'::jsonb,
    generation BIGINT NOT NULL DEFAULT 1,
    permission_epoch BIGINT NOT NULL DEFAULT 0,
    account_kind TEXT NOT NULL DEFAULT 'practice' CHECK (account_kind IN ('practice','live')),
    deriv_connection_id UUID REFERENCES public.deriv_connections(id),
    loginid TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    trade_count INTEGER NOT NULL DEFAULT 0,
    win_count INTEGER NOT NULL DEFAULT 0,
    loss_count INTEGER NOT NULL DEFAULT 0,
    cumulative_pl NUMERIC(20,2) NOT NULL DEFAULT 0,
    session_start_utc TIMESTAMPTZ,
    session_end_utc TIMESTAMPTZ,
    stop_reason TEXT,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.range_sessions ENABLE ROW LEVEL SECURITY;
REVOKE INSERT ON TABLE public.range_sessions FROM authenticated;
GRANT SELECT ON TABLE public.range_sessions TO authenticated;
GRANT ALL ON TABLE public.range_sessions TO service_role;
DROP POLICY IF EXISTS "Own range session select" ON public.range_sessions;
DROP POLICY IF EXISTS "Own range session insert" ON public.range_sessions;
CREATE POLICY "Own range session select" ON public.range_sessions
    FOR SELECT USING (auth.uid() = user_id);
CREATE INDEX IF NOT EXISTS idx_range_sessions_due ON public.range_sessions (status);
CREATE INDEX IF NOT EXISTS idx_range_sessions_user ON public.range_sessions (user_id, created_at DESC);

-- ---------------------------------------------------------------------
-- 3. range_layers — independent automation legs (immutable config snapshot)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.range_layers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.range_sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    label TEXT NOT NULL,
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN (
        'active','bridge_pending','waiting_boundary','buy_pending',
        'buy_outcome_unknown','open_contract','reconciling','manually_sold',
        'stopped','completed','error')),
    is_bridge BOOLEAN NOT NULL DEFAULT false,
    bridge_target_boundary_utc TIMESTAMPTZ,
    suppress_auto_replace BOOLEAN NOT NULL DEFAULT false,
    boundary_seconds INTEGER NOT NULL,
    next_boundary_utc TIMESTAMPTZ,
    last_entry_utc TIMESTAMPTZ,
    trade_count INTEGER NOT NULL DEFAULT 0,
    cumulative_pl NUMERIC(20,2) NOT NULL DEFAULT 0,
    recovery_level INTEGER NOT NULL DEFAULT 0,
    generation BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (session_id, seq)
);
ALTER TABLE public.range_layers ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.range_layers TO authenticated;
GRANT ALL ON TABLE public.range_layers TO service_role;
DROP POLICY IF EXISTS "Own range layers" ON public.range_layers;
CREATE POLICY "Own range layers" ON public.range_layers
    FOR SELECT USING (EXISTS (
        SELECT 1 FROM public.range_sessions s
        WHERE s.id = range_layers.session_id AND s.user_id = auth.uid()
    ));
CREATE INDEX IF NOT EXISTS idx_range_layers_session ON public.range_layers (session_id, seq);

-- ---------------------------------------------------------------------
-- 4. range_events — durable scheduled events (DO-alarm compatible;
--    one armed alarm = earliest pending event). Partial unique index makes
--    a pending dedupe_key unique — replayed alarms cannot duplicate work.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.range_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.range_sessions(id) ON DELETE CASCADE,
    layer_id UUID REFERENCES public.range_layers(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN (
        'prepare_entry','entry_due','pre_expiry','settlement_reconcile',
        'recovery_sweep','bridge_due','authorization_deadline')),
    due_utc TIMESTAMPTZ NOT NULL,
    dedupe_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','cancelled','failed')),
    attempt INTEGER NOT NULL DEFAULT 0,
    payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.range_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.range_events TO authenticated;
GRANT ALL ON TABLE public.range_events TO service_role;
DROP POLICY IF EXISTS "Own range events" ON public.range_events;
CREATE POLICY "Own range events" ON public.range_events
    FOR SELECT USING (EXISTS (
        SELECT 1 FROM public.range_sessions s
        WHERE s.id = range_events.session_id AND s.user_id = auth.uid()
    ));
CREATE UNIQUE INDEX IF NOT EXISTS uq_range_events_pending_dedupe
    ON public.range_events (dedupe_key) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_range_events_due ON public.range_events (status, due_utc);
CREATE INDEX IF NOT EXISTS idx_range_events_session ON public.range_events (session_id, status, due_utc);

-- ---------------------------------------------------------------------
-- 5. range_trade_intents — persisted BEFORE any broker call; exactly-once
--    purchase per (session, layer, boundary, slot)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.range_trade_intents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.range_sessions(id) ON DELETE CASCADE,
    layer_id UUID NOT NULL REFERENCES public.range_layers(id) ON DELETE CASCADE,
    boundary_id TEXT NOT NULL,
    attempt_slot INTEGER NOT NULL DEFAULT 0,
    stake NUMERIC(20,2) NOT NULL,
    is_bridge BOOLEAN NOT NULL DEFAULT false,
    status TEXT NOT NULL DEFAULT 'persisted' CHECK (status IN (
        'persisted','proposal_ok','submitted','confirmed','outcome_unknown',
        'rejected','aborted')),
    proposal_id TEXT,
    broker_contract_id TEXT,
    requested_expiry_utc TIMESTAMPTZ,
    broker_expiry_utc TIMESTAMPTZ,
    submitted_utc TIMESTAMPTZ,
    confirmed_utc TIMESTAMPTZ,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (session_id, layer_id, boundary_id, attempt_slot)
);
ALTER TABLE public.range_trade_intents ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.range_trade_intents TO authenticated;
GRANT ALL ON TABLE public.range_trade_intents TO service_role;
DROP POLICY IF EXISTS "Own range intents" ON public.range_trade_intents;
CREATE POLICY "Own range intents" ON public.range_trade_intents
    FOR SELECT USING (EXISTS (
        SELECT 1 FROM public.range_sessions s
        WHERE s.id = range_trade_intents.session_id AND s.user_id = auth.uid()
    ));
CREATE INDEX IF NOT EXISTS idx_range_intents_stuck ON public.range_trade_intents (status, created_at);
CREATE INDEX IF NOT EXISTS idx_range_intents_boundary ON public.range_trade_intents (boundary_id);

-- ---------------------------------------------------------------------
-- 6. range_contracts — broker contracts owned by legs
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.range_contracts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.range_sessions(id) ON DELETE CASCADE,
    layer_id UUID NOT NULL REFERENCES public.range_layers(id) ON DELETE CASCADE,
    intent_id UUID REFERENCES public.range_trade_intents(id),
    broker_contract_id TEXT NOT NULL,
    loginid TEXT NOT NULL,
    is_virtual BOOLEAN NOT NULL DEFAULT true,
    symbol TEXT NOT NULL,
    contract_type TEXT NOT NULL,
    currency TEXT NOT NULL,
    stake NUMERIC(20,2) NOT NULL,
    payout NUMERIC(20,2),
    purchase_time_utc TIMESTAMPTZ,
    expiry_time_utc TIMESTAMPTZ,
    expiry_drift_ms BIGINT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost','sold','cancelled','unknown')),
    profit NUMERIC(20,2),
    sell_requested BOOLEAN NOT NULL DEFAULT false,
    sold_for NUMERIC(20,2),
    sold_utc TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (broker_contract_id, loginid)
);
ALTER TABLE public.range_contracts ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.range_contracts TO authenticated;
GRANT ALL ON TABLE public.range_contracts TO service_role;
DROP POLICY IF EXISTS "Own range contracts" ON public.range_contracts;
CREATE POLICY "Own range contracts" ON public.range_contracts
    FOR SELECT USING (EXISTS (
        SELECT 1 FROM public.range_sessions s
        WHERE s.id = range_contracts.session_id AND s.user_id = auth.uid()
    ));
CREATE INDEX IF NOT EXISTS idx_range_contracts_open ON public.range_contracts (status, loginid);
CREATE INDEX IF NOT EXISTS idx_range_contracts_session ON public.range_contracts (session_id, status);

-- ---------------------------------------------------------------------
-- 7. range_settlements — ONE terminal ledger effect per broker contract
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.range_settlements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.range_sessions(id) ON DELETE CASCADE,
    layer_id UUID NOT NULL REFERENCES public.range_layers(id) ON DELETE CASCADE,
    contract_row_id UUID NOT NULL REFERENCES public.range_contracts(id),
    broker_contract_id TEXT NOT NULL,
    loginid TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('won','lost','sold','cancelled')),
    profit NUMERIC(20,2) NOT NULL DEFAULT 0,
    settled_utc TIMESTAMPTZ NOT NULL,
    is_manual_sale BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (broker_contract_id, loginid)
);
ALTER TABLE public.range_settlements ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON TABLE public.range_settlements TO authenticated;
GRANT ALL ON TABLE public.range_settlements TO service_role;
DROP POLICY IF EXISTS "Own range settlements" ON public.range_settlements;
CREATE POLICY "Own range settlements" ON public.range_settlements
    FOR SELECT USING (EXISTS (
        SELECT 1 FROM public.range_sessions s
        WHERE s.id = range_settlements.session_id AND s.user_id = auth.uid()
    ));
CREATE INDEX IF NOT EXISTS idx_range_settlements_session ON public.range_settlements (session_id, created_at DESC);

-- ---------------------------------------------------------------------
-- 8. range_journal_entries — user-facing durable events. Journal NEVER
--    clears automatically; user deletion is explicit (delete endpoint).
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.range_journal_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.range_sessions(id) ON DELETE CASCADE,
    layer_id UUID REFERENCES public.range_layers(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN (
        'session_started','layer_added','bridge_planned','bridge_executed',
        'bridge_skipped','entry_planned','entry_executed','entry_skipped_offgrid',
        'buy_outcome_unknown','buy_outcome_resolved','settlement','manual_sell',
        'bulk_sell_result','recovery','tp_hit','sl_hit','max_trades_hit',
        'deadline_reached','stop_requested','stopped','suspended','error','incident')),
    at_utc TIMESTAMPTZ NOT NULL DEFAULT now(),
    planned_entry_utc TIMESTAMPTZ,
    actual_entry_utc TIMESTAMPTZ,
    planned_settlement_utc TIMESTAMPTZ,
    actual_settlement_utc TIMESTAMPTZ,
    broker_contract_id TEXT,
    symbol TEXT,
    grid_seconds INTEGER,
    drift_ms BIGINT,
    amount NUMERIC(20,2),
    profit NUMERIC(20,2),
    detail JSONB
);
ALTER TABLE public.range_journal_entries ENABLE ROW LEVEL SECURITY;
GRANT SELECT, DELETE ON TABLE public.range_journal_entries TO authenticated;
GRANT ALL ON TABLE public.range_journal_entries TO service_role;
DROP POLICY IF EXISTS "Own range journal select" ON public.range_journal_entries;
DROP POLICY IF EXISTS "Own range journal delete" ON public.range_journal_entries;
CREATE POLICY "Own range journal select" ON public.range_journal_entries
    FOR SELECT USING (EXISTS (
        SELECT 1 FROM public.range_sessions s
        WHERE s.id = range_journal_entries.session_id AND s.user_id = auth.uid()
    ));
CREATE POLICY "Own range journal delete" ON public.range_journal_entries
    FOR DELETE USING (EXISTS (
        SELECT 1 FROM public.range_sessions s
        WHERE s.id = range_journal_entries.session_id AND s.user_id = auth.uid()
    ));
CREATE INDEX IF NOT EXISTS idx_range_journal_session ON public.range_journal_entries (session_id, at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_range_journal_kind ON public.range_journal_entries (kind, at_utc DESC);

-- ---------------------------------------------------------------------
-- 9. range_incidents — alarm failures, missed grids, unknown outcomes
--    (operator-facing; privileged API reads only)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.range_incidents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID REFERENCES public.range_sessions(id) ON DELETE SET NULL,
    layer_id UUID REFERENCES public.range_layers(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warn','critical')),
    message TEXT NOT NULL,
    context JSONB,
    at_utc TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.range_incidents ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.range_incidents TO service_role;
CREATE INDEX IF NOT EXISTS idx_range_incidents_at ON public.range_incidents (at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_range_incidents_session ON public.range_incidents (session_id, at_utc DESC);

-- ---------------------------------------------------------------------
-- 10. Range-specific command audit. The existing session_commands foreign key
-- targets bot_sessions and cannot record a Range Trader session.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.range_command_audit (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES public.range_sessions(id) ON DELETE CASCADE,
    actor TEXT NOT NULL,
    command TEXT NOT NULL,
    payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.range_command_audit ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON TABLE public.range_command_audit TO service_role;
CREATE INDEX IF NOT EXISTS idx_range_command_audit_session
    ON public.range_command_audit (session_id, created_at DESC);

-- ---------------------------------------------------------------------
-- 11. Fenced user stop — atomic generation bump + status + event cancel.
--     Mirrors fn_user_request_stop (bot_sessions) semantics for Range Trader.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_range_user_request_stop(p_session_id UUID, p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF p_user_id IS NULL OR (
        auth.role() IS DISTINCT FROM 'service_role' AND auth.uid() IS DISTINCT FROM p_user_id
    ) THEN
        RAISE EXCEPTION 'Not authorized to stop this range session' USING ERRCODE = '42501';
    END IF;

    UPDATE public.range_sessions
       SET status = 'stop_requested',
           stop_reason = COALESCE(stop_reason, 'owner stop requested'),
           generation = generation + 1,
           updated_at = now()
     WHERE id = p_session_id AND user_id = p_user_id
       AND status NOT IN ('stop_requested','stopped','completed','suspended','error_requires_review','manually_sold');
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count = 0 THEN
        RETURN jsonb_build_object('stopped', false, 'reason', 'not active or not owner');
    END IF;
    UPDATE public.range_events
       SET status = 'cancelled', updated_at = now()
     WHERE session_id = p_session_id AND status = 'pending'
       AND kind IN ('entry_due','prepare_entry','bridge_due','pre_expiry');
    INSERT INTO public.range_command_audit (session_id, actor, command, payload)
    VALUES (p_session_id, 'user:' || p_user_id::text, 'stop', jsonb_build_object('reason', 'owner stop requested'));
    RETURN jsonb_build_object('stopped', true, 'generation_changed', true);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_range_user_request_stop(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_range_user_request_stop(UUID, UUID) TO authenticated, service_role;

-- ---------------------------------------------------------------------
-- 12. Comment header for the audit ledger: range_settlements is the
--     protected financial audit record (retention-managed); the user-facing
--     journal is range_journal_entries with explicit user deletion only.
-- ---------------------------------------------------------------------
COMMENT ON TABLE public.range_settlements IS 'Protected audit ledger: exactly one terminal effect per broker contract + account. Not user-deletable.';
COMMENT ON TABLE public.range_journal_entries IS 'User-facing Range Trader journal. Never auto-cleared; explicit user deletion after confirmation only.';
