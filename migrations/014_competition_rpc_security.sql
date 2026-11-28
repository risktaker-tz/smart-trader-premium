-- Migration: Restrict competition event ingestion to backend service role.

REVOKE EXECUTE ON FUNCTION public.competition_recalculate_participant(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.competition_record_trade_event(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.competition_record_cash_event(JSONB) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.competition_recalculate_participant(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.competition_record_trade_event(JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.competition_record_cash_event(JSONB) TO service_role;
