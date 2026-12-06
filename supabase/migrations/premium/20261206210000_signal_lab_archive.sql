-- Hide expired signals from the admin list without deleting source rows,
-- publish receipts, or any already-started member runs.
ALTER TABLE public.premium_signal_lab_signals
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

ALTER TABLE public.premium_signal_lab_signals
    ADD CONSTRAINT premium_signal_lab_archive_only_expired
    CHECK (archived_at IS NULL OR archived_at >= closes_at) NOT VALID;

ALTER TABLE public.premium_signal_lab_signals
    VALIDATE CONSTRAINT premium_signal_lab_archive_only_expired;
