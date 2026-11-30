-- Trading eligibility follows approval and an active subscription.
-- Preserve the RPC interface used by deployed clients and scheduled workers.
CREATE OR REPLACE FUNCTION public.fn_is_trading_enabled(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
    SELECT public.fn_has_active_subscription(p_user_id);
$function$;
