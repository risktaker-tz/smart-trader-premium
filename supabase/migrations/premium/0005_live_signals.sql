-- =====================================================================
-- SMART TRADERS PREMIUM — migration 0005: Live Signals (additive).
-- Adds the signals data model per the master spec §7. Touches no
-- existing table. RLS denies all direct client access — the serverless
-- API (service role + server-side entitlement checks) is the only path,
-- which also guarantees server-time status filtering and safe DTOs.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.signals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
    market_rationale TEXT CHECK (market_rationale IS NULL OR length(market_rationale) <= 1000),
    category TEXT NOT NULL DEFAULT 'short_term' CHECK (category IN ('short_term','long_term')),
    -- Broker contract identity
    symbol TEXT NOT NULL CHECK (length(symbol) BETWEEN 2 AND 40),
    symbol_label TEXT NOT NULL DEFAULT '',
    contract_category TEXT NOT NULL CHECK (contract_category IN
        ('rise_fall','higher_lower','over_under','even_odd','matches_differs','multiplier','accumulator')),
    direction TEXT NOT NULL CHECK (direction IN ('call','put','over','under','even','odd')),
    barrier TEXT CHECK (barrier IS NULL OR length(barrier) <= 20),
    duration_value INTEGER NOT NULL CHECK (duration_value BETWEEN 1 AND 3650),
    duration_unit TEXT NOT NULL CHECK (duration_unit IN ('s','m','h','d')),
    -- Schedule (all UTC timestamptz; clients render local with explicit tz)
    publish_at TIMESTAMPTZ,
    entry_window_start TIMESTAMPTZ NOT NULL,
    entry_window_end TIMESTAMPTZ NOT NULL,
    preferred_entry_at TIMESTAMPTZ,
    signal_expires_at TIMESTAMPTZ NOT NULL,
    -- Risk/money guidance (advice only — never executes anything)
    suggested_stake NUMERIC(14,2) CHECK (suggested_stake IS NULL OR suggested_stake >= 0),
    max_recommended_stake NUMERIC(14,2) CHECK (max_recommended_stake IS NULL OR max_recommended_stake >= 0),
    max_recovery_attempts INTEGER NOT NULL DEFAULT 0 CHECK (max_recovery_attempts BETWEEN 0 AND 20),
    progression_type TEXT NOT NULL DEFAULT 'none' CHECK (progression_type IN ('none','martingale')),
    stop_on_first_win BOOLEAN NOT NULL DEFAULT true,
    -- Lifecycle
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN
        ('draft','scheduled','live','paused','revoked','expired_pending_settlement','archived')),
    deleted_at TIMESTAMPTZ,
    current_revision INTEGER NOT NULL DEFAULT 1,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_by TEXT NOT NULL DEFAULT 'admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ,
    CHECK (entry_window_end > entry_window_start),
    CHECK (signal_expires_at > entry_window_start)
);

CREATE INDEX IF NOT EXISTS idx_signals_status_time
    ON public.signals (status, signal_expires_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_signals_public
    ON public.signals (publish_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.signal_revisions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    signal_id UUID NOT NULL REFERENCES public.signals(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    payload JSONB NOT NULL,
    change_reason TEXT,
    created_by TEXT NOT NULL DEFAULT 'admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (signal_id, revision)
);

CREATE TABLE IF NOT EXISTS public.signal_entry_windows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    signal_id UUID NOT NULL REFERENCES public.signals(id) ON DELETE CASCADE,
    slot_index INTEGER NOT NULL CHECK (slot_index >= 1),
    window_start TIMESTAMPTZ NOT NULL,
    window_end TIMESTAMPTZ NOT NULL,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (signal_id, slot_index),
    CHECK (window_end > window_start)
);

CREATE TABLE IF NOT EXISTS public.signal_follows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    signal_id UUID NOT NULL REFERENCES public.signals(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (signal_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.signal_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    signal_id UUID NOT NULL REFERENCES public.signals(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    slot_index INTEGER,
    attempt_no INTEGER NOT NULL CHECK (attempt_no >= 1),
    -- kind distinguishes publisher reference evidence from member executions
    kind TEXT NOT NULL CHECK (kind IN ('reference','member')),
    user_id UUID,
    entry_ts TIMESTAMPTZ,
    contract_id TEXT,
    direction TEXT NOT NULL,
    duration_value INTEGER NOT NULL,
    duration_unit TEXT NOT NULL,
    stake NUMERIC(14,2),
    status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN
        ('planned','entered','pending_settlement','won','lost','void')),
    settled_at TIMESTAMPTZ,
    result_currency TEXT,
    pnl NUMERIC(14,2),
    outcome_source TEXT CHECK (outcome_source IS NULL OR outcome_source IN
        ('broker_settlement','editorial_reference','model_simulation')),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- A member attempt can reference at most one broker contract per signal
    UNIQUE (signal_id, kind, user_id, contract_id)
);

CREATE TABLE IF NOT EXISTS public.signal_performance_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    signal_id UUID NOT NULL REFERENCES public.signals(id) ON DELETE CASCADE,
    basis TEXT NOT NULL CHECK (basis IN ('verified_broker','reference_model')),
    payload JSONB NOT NULL,
    computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (signal_id, basis, computed_at)
);

ALTER TABLE public.signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signal_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signal_entry_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signal_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signal_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signal_performance_snapshots ENABLE ROW LEVEL SECURITY;

GRANT ALL ON TABLE public.signals TO service_role;
GRANT ALL ON TABLE public.signal_revisions TO service_role;
GRANT ALL ON TABLE public.signal_entry_windows TO service_role;
GRANT ALL ON TABLE public.signal_follows TO service_role;
GRANT ALL ON TABLE public.signal_attempts TO service_role;
GRANT ALL ON TABLE public.signal_performance_snapshots TO service_role;

-- Deny-all policies: only the serverless API (service role, which bypasses
-- RLS) touches these tables after explicit membership/entitlement checks.
CREATE POLICY "Deny direct client signal reads" ON public.signals FOR SELECT USING (false);
CREATE POLICY "Deny direct client signal writes" ON public.signals FOR ALL USING (false) WITH CHECK (false);

-- Rollback:
-- DROP TABLE IF EXISTS public.signal_performance_snapshots;
-- DROP TABLE IF EXISTS public.signal_attempts;
-- DROP TABLE IF EXISTS public.signal_follows;
-- DROP TABLE IF EXISTS public.signal_entry_windows;
-- DROP TABLE IF EXISTS public.signal_revisions;
-- DROP TABLE IF EXISTS public.signals;
