-- Display preference only: do not delete layers, receipts, or broker history.
ALTER TABLE public.premium_signal_lab_layers ADD COLUMN outcome_dismissed_at timestamptz;

CREATE OR REPLACE FUNCTION public.fn_premium_signal_lab_live_page(
    p_user_id uuid,
    p_before_time timestamptz DEFAULT NULL,
    p_before_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $$
    WITH active AS MATERIALIZED (
        SELECT l.session_id,l.group_id,l.request_id,l.armed_at,l.created_at
        FROM public.premium_signal_lab_layers l
        JOIN public.bot_sessions b ON b.id=l.session_id AND b.user_id=l.user_id
        WHERE l.user_id=p_user_id AND b.strategy_key='signal_lab_rise_fall'
          AND ((p_before_time IS NULL AND p_before_id IS NULL)
               OR (l.created_at,l.session_id)<(p_before_time,p_before_id))
          AND (b.status NOT IN ('stopped','completed','suspended','error') OR EXISTS (
                SELECT 1 FROM public.broker_contracts c
                WHERE c.user_id=l.user_id AND c.session_id=l.session_id AND c.status='open'))
        ORDER BY l.created_at DESC,l.session_id DESC LIMIT 51
    ), paged AS MATERIALIZED (
        SELECT * FROM active ORDER BY created_at DESC,session_id DESC LIMIT 50
    ), recent AS MATERIALIZED (
        SELECT l.session_id,l.group_id,l.request_id,l.armed_at,l.created_at
        FROM public.premium_signal_lab_layers l
        JOIN public.bot_sessions b ON b.id=l.session_id AND b.user_id=l.user_id
        WHERE p_before_time IS NULL AND p_before_id IS NULL
          AND l.user_id=p_user_id AND b.strategy_key='signal_lab_rise_fall'
          AND l.created_at >= now()-interval '7 days'
          AND l.outcome_dismissed_at IS NULL
          AND b.status IN ('stopped','completed','suspended','error')
          AND NOT EXISTS (
              SELECT 1 FROM public.broker_contracts c
              WHERE c.user_id=l.user_id AND c.session_id=l.session_id AND c.status='open')
        ORDER BY l.created_at DESC,l.session_id DESC LIMIT 5
    ), joined AS (
        SELECT false AS historical,* FROM paged
        UNION ALL SELECT true AS historical,* FROM recent
    ), rows AS MATERIALIZED (
        SELECT j.historical,j.created_at,j.session_id,
               jsonb_build_object(
                'session_id',j.session_id,'group_id',j.group_id,'signal_id',g.signal_id,
                'request_id',j.request_id,'arm_confirmed',j.armed_at IS NOT NULL,
                'session',jsonb_build_object(
                    'loginid',b.loginid,'is_virtual',b.is_virtual,'symbol',b.symbol,'contract_type',b.contract_type,
                    'status',b.status,'scheduled_entry',b.scheduled_entry,'trade_count',b.trade_count,
                    'cumulative_pl',b.cumulative_pl,'stop_reason',b.stop_reason,'last_error',b.last_error,
                    'currency',b.currency,'duration_seconds',b.duration_seconds,
                    'force_sync',b.strategy_config->'forceSync' = 'true'::jsonb),
                'open_contract',to_jsonb(o)) AS item
        FROM joined j
        JOIN public.bot_sessions b ON b.id=j.session_id AND b.user_id=p_user_id
        JOIN public.premium_signal_lab_groups g ON g.id=j.group_id AND g.user_id=p_user_id
        LEFT JOIN LATERAL (
            SELECT c.expiry_time,c.purchase_time,c.stake
            FROM public.broker_contracts c
            WHERE c.user_id=p_user_id AND c.session_id=j.session_id AND c.status='open'
            ORDER BY c.purchase_time DESC,c.id DESC LIMIT 1
        ) o ON NOT j.historical
    )
    SELECT jsonb_build_object(
        'groups','[]'::jsonb,
        'layers',coalesce((SELECT jsonb_agg(item ORDER BY created_at DESC,session_id DESC) FROM rows WHERE NOT historical),'[]'::jsonb),
        'recent',coalesce((SELECT jsonb_agg(item ORDER BY created_at DESC,session_id DESC) FROM rows WHERE historical),'[]'::jsonb),
        'has_more',(SELECT count(*)>50 FROM active),
        'next_cursor',CASE WHEN (SELECT count(*)>50 FROM active) THEN
            (SELECT jsonb_build_object('created_at',created_at,'session_id',session_id)
             FROM paged ORDER BY created_at ASC,session_id ASC LIMIT 1) END
    );
$$;
REVOKE ALL ON FUNCTION public.fn_premium_signal_lab_live_page(uuid,timestamptz,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_signal_lab_live_page(uuid,timestamptz,uuid) TO service_role;

CREATE FUNCTION public.fn_premium_signal_lab_dismiss_outcome(p_user_id uuid, p_session_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path TO ''
AS $$
    WITH dismissed AS (
        UPDATE public.premium_signal_lab_layers l
        SET outcome_dismissed_at = coalesce(l.outcome_dismissed_at, now())
        WHERE l.user_id = p_user_id AND l.session_id = p_session_id
          AND EXISTS (
            SELECT 1 FROM public.bot_sessions b
            WHERE b.id=l.session_id AND b.user_id=l.user_id AND b.strategy_key='signal_lab_rise_fall'
              AND b.status IN ('stopped','completed','suspended','error')
          ) AND NOT EXISTS (
            SELECT 1 FROM public.broker_contracts c
            WHERE c.user_id=l.user_id AND c.session_id=l.session_id AND c.status='open'
          )
        RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM dismissed);
$$;
REVOKE ALL ON FUNCTION public.fn_premium_signal_lab_dismiss_outcome(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_premium_signal_lab_dismiss_outcome(uuid,uuid) TO service_role;
