/* eslint-disable @typescript-eslint/no-require-imports */
// Shared purchases never page or retry: one trader plus at most 99 copiers
// enter ONE broker request. Only definite non-execution allows the trader's
// original normal buy; uncertain/accepted shared requests can never be retried.
const safeTraderBuy = result => {
    const buy = result?.buy || result;
    if (result?.error || !buy?.contract_id) return null;
    const safe = {};
    for (const key of [
        'contract_id',
        'transaction_id',
        'buy_price',
        'payout',
        'balance_after',
        'buy_time',
        'purchase_time',
        'start_time',
        'longcode',
        'shortcode',
    ]) {
        if (buy[key] !== undefined) safe[key] = buy[key];
    }
    safe.transaction_id = safe.transaction_id || buy.transaction_ids?.buy;
    safe.buy_time = safe.buy_time ?? safe.purchase_time ?? safe.start_time;
    return safe;
};

const ordinaryPurchase = reason => ({
    status: 200,
    body: { shared_purchase_required: false, fallback_allowed: true, purchase_not_sent: true, copy_skipped_reason: reason },
});

const runSharedCopyAction = async (context, markSubmitted) => {
    const startedAt = context.startedAt || Date.now();
    const { action, body, supabase, account, helpers } = context;
    const {
        encryptToken,
        decryptToken,
        listAccounts,
        validateParameters,
        buildAccounts,
        callBulk,
        buildJournalRows,
        insertJournalRows,
        sourcePattern,
        tokenPattern,
        restBase,
        appId,
    } = helpers;
    if (!['shared_status', 'register_trader_token', 'shared_purchase'].includes(action)) return null;
    const loginid = account.loginid;
    const prefetched = context.profilePrefetch ? await context.profilePrefetch : null;
    if (prefetched?.error) throw prefetched.error;
    const { data: profile, error: profileError } =
        prefetched?.result ||
        (await supabase
            .from('copy_trading_profiles')
            .select('id,is_enabled')
            .eq('trader_loginid', loginid)
            .maybeSingle());
    if (profileError) throw profileError;
    if (!profile) {
        if (action === 'shared_status' || action === 'shared_purchase')
            return { status: 200, body: { sharing_enabled: false, fallback_allowed: true } };
        return { status: 409, body: { error: 'Create your trader profile first.' } };
    }
    if (action === 'register_trader_token') {
        const token = String(body.execution_token || '').trim();
        if (!tokenPattern.test(token)) return { status: 400, body: { error: 'Enter a valid trade-enabled PAT.' } };
        const accounts = await listAccounts(token);
        const owned = accounts.find(item => item.loginid === loginid);
        if (!owned) return { status: 403, body: { error: 'The PAT must own your signed-in trader account.' } };
        const permission = await fetch(`${restBase}/trading/v1/options/accounts/${encodeURIComponent(loginid)}/otp`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Deriv-App-ID': appId, 'Content-Type': 'application/json' },
        });
        if (!permission.ok)
            return {
                status: 400,
                body: { error: 'The trader PAT could not be verified for trading. Nothing was saved.' },
            };
        const now = new Date().toISOString();
        const { error } = await supabase.from('copy_trading_trader_credentials').upsert(
            {
                trader_profile_id: profile.id,
                loginid,
                account_type: owned.account_type,
                currency: owned.currency,
                ...encryptToken(token),
                is_enabled: true,
                last_validated_at: now,
                updated_at: now,
            },
            { onConflict: 'trader_profile_id' }
        );
        if (error) throw error;
        return { status: 200, body: { registered: true, loginid } };
    }
    if (action === 'shared_status') {
        const { data, error } = await supabase
            .from('copy_trading_trader_credentials')
            .select('loginid,is_enabled')
            .eq('trader_profile_id', profile.id)
            .eq('loginid', loginid)
            .maybeSingle();
        if (error) throw error;
        return {
            status: 200,
            body: {
                sharing_enabled: profile.is_enabled === true,
                execution_token_registered: data?.is_enabled === true,
            },
        };
    }
    if (!profile.is_enabled) return { status: 200, body: { sharing_enabled: false, fallback_allowed: true } };
    const parameters = validateParameters(body.contract_parameters);
    const sourceId = String(body.source_transaction_id || '');
    if (!sourcePattern.test(sourceId)) return { status: 400, body: { error: 'A valid purchase ID is required.' } };
    if (parameters.basis !== 'stake')
        return ordinaryPurchase('unsupported_copy_basis');
    const accountType = account.is_virtual || account.account_type === 'demo' ? 'demo' : 'real';
    const [trader, followers, credentials] = await Promise.all([
        supabase
            .from('copy_trading_trader_credentials')
            .select('*')
            .eq('trader_profile_id', profile.id)
            .eq('loginid', loginid)
            .eq('is_enabled', true)
            .maybeSingle(),
        supabase
            .from('copy_trading_subscriptions')
            .select('id,credential_id,copier_loginid,copier_account_type,copier_currency')
            .eq('trader_profile_id', profile.id)
            .eq('status', 'approved')
            .eq('is_enabled', true)
            .eq('copier_account_type', accountType)
            .eq('copier_currency', parameters.currency)
            .neq('copier_loginid', loginid)
            .order('copier_loginid', { ascending: true })
            .limit(100),
        supabase
            .from('copy_trading_copier_credentials')
            .select('id,copier_loginid,encrypted_token,token_iv,token_tag')
            .eq('trader_profile_id', profile.id)
            .eq('is_enabled', true),
    ]);
    if (trader.error || followers.error || credentials.error)
        throw trader.error || followers.error || credentials.error;
    const unique = [...new Map((followers.data || []).map(item => [item.copier_loginid, item])).values()];
    // With no eligible audience there is nothing to synchronize. Preserve the
    // ordinary trader purchase, even if a public profile exists without a PAT.
    if (!unique.length) return { status: 200, body: { shared_purchase_required: false, fallback_allowed: true } };
    if (!trader.data || trader.data.account_type !== accountType || trader.data.currency !== parameters.currency)
        return ordinaryPurchase('trader_copy_credential_unavailable');
    // The 100th audience row proves this cannot fit with the trader. Never
    // silently split batches and claim that separate requests are synchronized.
    if ((followers.data || []).length >= 100 || unique.length > 99)
        return ordinaryPurchase('copy_audience_limit');
    const copiers = buildAccounts(unique, credentials.data || []);
    if (copiers.length !== unique.length)
        return ordinaryPurchase('copier_credential_unavailable');
    const accounts = [{ account_id: loginid, token: decryptToken(trader.data) }, ...copiers];
    const { data: execution, error: reserveError } = await supabase
        .from('copy_trading_executions')
        .insert({
            trader_profile_id: profile.id,
            master_loginid: loginid,
            source_transaction_id: sourceId,
            contract_parameters: parameters,
            status: 'processing',
            result_summary: { shared_request: true },
        })
        .select('id')
        .maybeSingle();
    if (reserveError?.code === '23505')
        return {
            status: 409,
            body: {
                error: 'This purchase ID was already submitted. Check your transaction history; it will not be bought again.',
            },
        };
    if (reserveError || !execution?.id) throw reserveError || new Error('Execution reservation unavailable');
    let response;
    let payload;
    const brokerStartedAt = Date.now();
    try {
        markSubmitted();
        response = await callBulk(accountType, parameters, accounts);
        payload = await response.json();
    } catch {
        // A timeout or malformed reply is not proof of rejection. Leave the
        // reservation intact, never resume it or fall back to WebSocket buying.
        return {
            status: 502,
            body: {
                error: 'Shared purchase confirmation is uncertain. Check Deriv history before starting again.',
                execution_id: execution.id,
                fallback_allowed: false,
            },
        };
    }
    const brokerCompletedAt = Date.now();
    // Persist only a fixed diagnostic category, never broker text/fields that
    // may echo submitted PATs. Only the documented validation rejection with
    // no transaction results below permits an ordinary trader purchase.
    const brokerStatus = Number(response.status) || 502;
    const accountValidationFailed =
        brokerStatus === 400 &&
        Array.isArray(payload?.errors) &&
        payload.errors.some(error => /^accounts(?:\[\d+\]|\.\d+)(?:\.|$)/.test(String(error?.field || '')));
    const brokerFailure = response.ok
        ? null
        : accountValidationFailed
          ? 'account_validation'
          : brokerStatus === 400
            ? 'request_validation'
            : brokerStatus === 401
              ? 'authentication'
              : 'upstream';
    const requestedIds = new Set(accounts.map(item => item.account_id));
    const transactions = Array.isArray(payload?.data?.transactions) ? payload.data.transactions : [];
    const results = [
        ...new Map(
            transactions
                .filter(item => item && typeof item === 'object' && requestedIds.has(item.account_id))
                .map(item => [item.account_id, item])
        ).values(),
    ];
    const result = results.find(item => item.account_id === loginid);
    const buy = safeTraderBuy(result);
    if (buy) Object.assign(buy, { currency: parameters.currency, loginid });
    const copierResults = results
        .filter(item => item.account_id !== loginid)
        .map(item =>
            item.error
                ? {
                      account_id: item.account_id,
                      error: {
                          code: String(item.error.code || 'broker_rejection'),
                          message: 'The broker rejected this account in the shared request.',
                      },
                  }
                : item
        );
    let journaled = false;
    try {
        journaled = await insertJournalRows(
            supabase,
            buildJournalRows(unique, copierResults, {
                ok: response.ok,
                upstreamStatus: response.status,
                executionId: execution.id,
                traderProfileId: profile.id,
                sourceTransactionId: sourceId,
                parameters,
            })
        );
    } catch {
        /* Preserve accepted broker results even if accounting fails. */
    }
    const summary = {
        shared_request: true,
        broker_status: brokerStatus,
        broker_failure: brokerFailure,
        trader_contract_id: buy?.contract_id || null,
        requested: copiers.length,
        copied: copierResults.filter(item => !item.error && (item.contract_id || item.buy?.contract_id)).length,
        journal_write_failed: journaled ? 0 : unique.length,
        alignment: 'broker_results_not_guaranteed',
        timings: {
            preparation_ms: brokerStartedAt - startedAt,
            broker_ms: brokerCompletedAt - brokerStartedAt,
            total_ms: Date.now() - startedAt,
        },
    };
    // An accounting outage after acceptance must never conceal the real
    // trader contract and provoke an independent fallback purchase.
    try {
        await supabase
            .from('copy_trading_executions')
            .update({
                status: buy ? 'completed' : 'failed',
                completed_at: new Date().toISOString(),
                result_summary: summary,
            })
            .eq('id', execution.id);
    } catch {
        /* The durable reservation still prevents a replay. */
    }
    // Deriv documents a 400 account-validation rejection when no submitted
    // accounts are valid. With no transaction results this is a definite
    // rejection, not an uncertain purchase. Allow the trader's authenticated
    // normal buy once; never re-dispatch copiers or retry this shared ID.
    if (!buy && accountValidationFailed &&
        (!payload.data || (Array.isArray(payload.data.transactions) && payload.data.transactions.length === 0)))
        return ordinaryPurchase('copy_account_validation_rejected');
    if (!buy)
        return {
            status: 502,
            body: {
                error: accountValidationFailed
                    ? 'Deriv rejected account/token validation. Register valid trade-enabled Personal Access Tokens for the trader and copier in Share My Trades. No fallback purchase was sent.'
                    : 'The broker did not confirm the trader purchase. Copiers may have per-account results; inspect the journal before restarting.',
                fallback_allowed: false,
                execution_id: execution.id,
            },
        };
    return {
        status: 200,
        body: {
            buy,
            copy_shared: true,
            fallback_allowed: false,
            execution_id: execution.id,
            copied: summary.copied,
            requested: summary.requested,
        },
    };
};

const handleSharedCopyAction = async context => {
    let submitted = false;
    try {
        return await runSharedCopyAction(context, () => { submitted = true; });
    } catch (error) {
        // A copy setup/database/decryption failure before the broker call
        // cannot have placed an order. It must not stop ordinary trading.
        if (context.action === 'shared_purchase' && !submitted)
            return ordinaryPurchase('copy_setup_unavailable');
        throw error;
    }
};

module.exports = { handleSharedCopyAction, safeTraderBuy };
