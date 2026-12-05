-- Reserve settlement-driven Rise/Fall sessions for the server executor.
CREATE POLICY "Only the server creates settlement-driven Rise/Fall sessions"
ON public.bot_sessions AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (strategy_key <> 'rise_fall_settlement');

-- Keep settlement-driven sessions out of the legacy periodic monitor.
CREATE OR REPLACE FUNCTION public.fn_claim_due_sessions(p_limit INT, p_worker TEXT)
RETURNS TABLE (id UUID, user_id UUID, loginid TEXT, is_virtual BOOLEAN, mode TEXT,
               strategy_key TEXT, strategy_config JSONB, symbol TEXT, contract_type TEXT,
               currency TEXT, base_stake NUMERIC, current_stake NUMERIC, duration_seconds INT,
               status TEXT, generation BIGINT, permission_epoch BIGINT, trade_count INT,
               win_count INT, loss_count INT, cumulative_pl NUMERIC, recovery_level INT,
               take_profit NUMERIC, stop_loss NUMERIC, max_trades INT, max_recovery_rounds INT,
               session_end TIMESTAMPTZ) AS $$
BEGIN
    RETURN QUERY
    WITH due AS (
        SELECT s.id FROM public.bot_sessions s
        WHERE s.status IN ('running','waiting_contract','scheduled')
          AND s.strategy_key <> 'rise_fall_settlement'
          AND s.next_check_at <= now()
          AND (s.session_end IS NULL OR s.session_end > now())
          AND EXISTS (SELECT 1 FROM public.deriv_connections dc
                      WHERE dc.id = s.deriv_connection_id AND dc.status = 'active')
        ORDER BY s.next_check_at ASC
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.bot_sessions b SET updated_at = now()
    FROM due d WHERE b.id = d.id
    RETURNING b.id, b.user_id, b.loginid, b.is_virtual, b.mode, b.strategy_key, b.strategy_config,
              b.symbol, b.contract_type, b.currency, b.base_stake, b.current_stake, b.duration_seconds,
              b.status, b.generation, b.permission_epoch, b.trade_count, b.win_count, b.loss_count,
              b.cumulative_pl, b.recovery_level, b.take_profit, b.stop_loss, b.max_trades,
              b.max_recovery_rounds, b.session_end;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION public.fn_claim_due_sessions(INT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_due_sessions(INT, TEXT) TO service_role;
