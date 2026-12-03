BEGIN;

ALTER TABLE public.signals
    DROP CONSTRAINT signals_candle_seconds_check,
    ADD CONSTRAINT signals_candle_seconds_check CHECK (candle_seconds BETWEEN 300 AND 31536000);

UPDATE public.signals
SET participation_minutes = NULL,
    entry_window_end = signal_expires_at,
    version = version + 1,
    updated_at = now()
WHERE deleted_at IS NULL AND status IN ('draft', 'scheduled', 'live', 'paused')
  AND signal_expires_at > now()
  AND (participation_minutes IS NOT NULL OR entry_window_end IS DISTINCT FROM signal_expires_at);

COMMIT;
