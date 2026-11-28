/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Copy Trading activity journal reconciliation — tick-precision settlement.
 *
 * Replication records are written at fan-out time with outcome 'open' — the
 * copied contract has only been bought. Wins/losses/P/L AND the exact
 * entry/exit spot tick prices become known when the contract settles on the
 * copier's own Deriv account. This module settles those rows on demand:
 * ONLY when a journal surface is opened or a trade-settlement push arrives,
 * ONLY for accounts that still have unsettled rows, and at most once per
 * cooldown window. There is no polling loop and no per-copier connection
 * kept alive — one short-lived OTP WebSocket per account per pass, bounded
 * in count, reading the official proposal_open_contract endpoint (which
 * carries the settlement AND the entry/exit spot ticks in one response).
 * The profit_table endpoint remains a fallback for accounts whose contract
 * lookups cannot run, so settlement still lands (without tick spots).
 */
const WebSocket = require('ws');

const DERIV_REST_BASE_URL = process.env.DERIV_REST_BASE_URL || 'https://api.derivws.com';
const DERIV_APP_ID = process.env.APP_ID || '33Iv4avyjrjcCHpv0zWZi';

const RECONCILE_COOLDOWN_MS = 10 * 1000;
const RECONCILE_WINDOW_DAYS = 30;
const RECONCILE_SPOT_BACKFILL_DAYS = 7;
const RECONCILE_MAX_ACCOUNTS = 8;
const RECONCILE_MAX_ROW_UPDATES = 240;
const RECONCILE_MAX_CONTRACT_LOOKUPS = 60;

// ───────────── Optional tick-spot column support ─────────────
// entry_spot/exit_spot (migration 030) are DISPLAY precision, never
// replication state: settlement itself (outcome/profit/payout/settled_at)
// must always land, with or without them. The database may briefly sit
// between versions (the migration is one manual paste in Supabase), so every
// spot write/read degrades to the spotless shape on the exact
// "column does not exist" error — once per process, then cached. Wins and
// losses NEVER wait on a schema update.
let spotColumnsMissing = false;
const SPOT_COLUMN_ERROR_CODES = new Set(['42703', 'PGRST204']);
const isMissingSpotColumnError = error => {
    if (!error || !SPOT_COLUMN_ERROR_CODES.has(String(error.code || ''))) return false;
    const message = String(error.message || '');
    return message.includes('entry_spot') || message.includes('exit_spot');
};
const markSpotColumnsMissing = () => {
    spotColumnsMissing = true;
};
const spotColumnsUsable = () => !spotColumnsMissing;
const PROFIT_TABLE_LIMIT = 250;
const OTP_TIMEOUT_MS = 8000;
const SOCKET_TIMEOUT_MS = 12000;

// Node 18+ provides AbortSignal.timeout; fall back gracefully in runtimes
// (and test environments) that do not — the socket timer still bounds work.
const otpTimeoutSignal = () => {
    try {
        return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(OTP_TIMEOUT_MS)
            : undefined;
    } catch {
        return undefined;
    }
};

const statusError = (message, statusCode) => Object.assign(new Error(message), { statusCode });

const openDerivSocket = async (token, loginid) =>
    new Promise((resolve, reject) => {
        (async () => {
            try {
                const otpResponse = await fetch(
                    `${DERIV_REST_BASE_URL}/trading/v1/options/accounts/${encodeURIComponent(loginid)}/otp`,
                    {
                        method: 'POST',
                        headers: {
                            Authorization: `Bearer ${token}`,
                            'Deriv-App-ID': DERIV_APP_ID,
                            'Content-Type': 'application/json',
                        },
                        signal: otpTimeoutSignal(),
                    }
                );
                if (!otpResponse.ok) throw statusError('deriv authorization failed', otpResponse.status);
                const otpPayload = await otpResponse.json().catch(() => ({}));
                const socketUrl = otpPayload?.data?.url;
                if (!socketUrl) throw statusError('deriv websocket url missing', 502);
                resolve(new WebSocket(socketUrl));
            } catch (error) {
                reject(error);
            }
        })();
    });

/** Request a batch of contracts over one short-lived socket, pipelined.
 * Resolves a Map keyed by contract_id once every contract answered (or the
 * socket/timeout ends the pass — unanswered contracts are simply absent). */
const fetchOpenContracts = (token, loginid, contractIds) =>
    new Promise((resolve, reject) => {
        let settled = false;
        let socket;
        const ids = [...new Set((contractIds || []).map(id => String(id)))]
            .filter(id => Number.isSafeInteger(Number(id)) && Number(id) > 0);
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try {
                socket?.terminate();
            } catch {
                // ignore
            }
            reject(statusError('proposal_open_contract timeout', 504));
        }, SOCKET_TIMEOUT_MS);

        const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try {
                socket?.close();
            } catch {
                // ignore
            }
            fn(value);
        };

        if (!ids.length) return finish(resolve, new Map());

        (async () => {
            try {
                socket = await openDerivSocket(token, loginid);
                const responses = new Map();
                const pending = new Set(ids);
                socket.on('open', () => {
                    for (const contractId of ids) {
                        // Journal identifiers are text in Postgres; the broker
                        // requires an integer on the contract-status wire.
                        socket.send(JSON.stringify({ proposal_open_contract: 1, contract_id: Number(contractId) }));
                    }
                });
                socket.on('message', raw => {
                    let message;
                    try {
                        message = JSON.parse(String(raw));
                    } catch {
                        return;
                    }
                    if (message?.error) {
                        return finish(
                            reject,
                            statusError(
                                String(message.error.message || 'proposal_open_contract error'),
                                message.error.code === 'PermissionDenied' ? 403 : 502
                            )
                        );
                    }
                    const contract = message?.proposal_open_contract;
                    if (!contract || contract.contract_id === undefined) return;
                    responses.set(String(contract.contract_id), contract);
                    pending.delete(String(contract.contract_id));
                    if (pending.size === 0) return finish(resolve, responses);
                });
                socket.on('error', error => finish(reject, error));
                socket.on('close', () =>
                    finish(resolve, responses) // partial answers are still usable
                );
            } catch (error) {
                finish(reject, error);
            }
        })();
    });

/**
 * Fetch the settled-contract profit table for one copier account through the
 * official OTP + WebSocket surface (fallback path — settlement WITHOUT tick
 * spots). The socket is closed before resolving; nothing stays open.
 */
const fetchProfitTable = (token, loginid, { dateFrom, limit = PROFIT_TABLE_LIMIT }) =>
    new Promise((resolve, reject) => {
        let settled = false;
        let socket;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try {
                socket?.terminate();
            } catch {
                // ignore
            }
            reject(statusError('profit_table timeout', 504));
        }, SOCKET_TIMEOUT_MS);

        const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try {
                socket?.close();
            } catch {
                // ignore
            }
            fn(value);
        };

        (async () => {
            try {
                socket = await openDerivSocket(token, loginid);
                socket.on('open', () => {
                    socket.send(
                        JSON.stringify({
                            profit_table: 1,
                            description: 1,
                            limit,
                            sort: 'DESC',
                            ...(dateFrom ? { date_from: Math.floor(dateFrom / 1000) } : {}),
                        })
                    );
                });
                socket.on('message', raw => {
                    let message;
                    try {
                        message = JSON.parse(String(raw));
                    } catch {
                        return;
                    }
                    if (message?.msg_type === 'profit_table') {
                        const transactions = Array.isArray(message.profit_table?.transactions)
                            ? message.profit_table.transactions
                            : [];
                        return finish(resolve, transactions);
                    }
                    if (message?.error) {
                        const error = statusError(
                            String(message.error.message || 'profit_table error'),
                            message.error.code === 'PermissionDenied' ? 403 : 502
                        );
                        return finish(reject, error);
                    }
                });
                socket.on('error', error => finish(reject, error));
                socket.on('close', () => finish(reject, statusError('profit_table socket closed early', 502)));
            } catch (error) {
                finish(reject, error);
            }
        })();
    });

const toEpochMillis = value => {
    // Deriv reports epoch times in SECONDS on proposal_open_contract
    // (exit_tick_time) and profit_table (sell_time); ISO strings also occur.
    // Numeric inputs are epoch seconds below 1e12, milliseconds above.
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value < 1e12 ? value * 1000 : value;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
};

const isSettled = contract =>
    Boolean(
        contract &&
            (contract.is_sold === 1 ||
                contract.is_sold === true ||
                contract.is_expired === 1 ||
                contract.is_expired === true ||
                contract.status === 'sold' ||
                contract.status === 'won' ||
                contract.status === 'lost')
    );

const finiteSpot = (...candidates) => {
    for (const candidate of candidates) {
        const numeric = Number(candidate);
        if (Number.isFinite(numeric)) return numeric;
    }
    return null;
};

/**
 * Settle journal rows from proposal_open_contract responses. P/L comes from
 * the official profit field (sell_price − buy_price fallback) and the
 * entry/exit SPOT tick prices ride along in the same response — this is what
 * makes each journal row tick-comparable against the signal provider.
 */
const settleRowsFromOpenContracts = (openRows, contractsByContractId) => {
    const updates = [];
    for (const row of openRows) {
        const contract = contractsByContractId.get(String(row.contract_id));
        if (!contract || !isSettled(contract)) continue;
        let profit = Number(contract.profit);
        if (!Number.isFinite(profit)) {
            const buyPrice = Number(contract.buy_price);
            const sellPrice = Number(contract.sell_price);
            if (!Number.isFinite(buyPrice) || !Number.isFinite(sellPrice)) continue;
            profit = sellPrice - buyPrice;
        }
        const settledAt = toEpochMillis(contract.exit_tick_time || contract.sell_time || contract.expiry_time);
        updates.push({
            id: row.id,
            outcome: profit >= 0 ? 'won' : 'lost',
            profit,
            payout: finiteSpot(contract.payout),
            settled_at: settledAt ? new Date(settledAt).toISOString() : null,
            entry_spot: finiteSpot(contract.entry_spot, contract.entry_tick),
            exit_spot: finiteSpot(contract.exit_spot, contract.exit_tick, contract.current_spot),
        });
    }
    return updates;
};

/**
 * Fallback settlement from the profit_table (no tick spots available on that
 * endpoint — the rows settle honestly and the spots stay empty).
 */
const settleRowsFromProfitTable = (openRows, transactions) => {
    const byContractId = new Map();
    const byTransactionId = new Map();
    for (const row of transactions || []) {
        if (row?.contract_id !== undefined && row?.contract_id !== null)
            byContractId.set(String(row.contract_id), row);
        if (row?.transaction_id !== undefined && row?.transaction_id !== null)
            byTransactionId.set(String(row.transaction_id), row);
    }
    const updates = [];
    for (const row of openRows) {
        const match = byContractId.get(String(row.contract_id)) || byTransactionId.get(String(row.transaction_id));
        if (!match) continue;
        const buyPrice = Number(match.buy_price);
        const sellPrice = Number(match.sell_price);
        if (!Number.isFinite(buyPrice) || !Number.isFinite(sellPrice)) continue;
        const profit = sellPrice - buyPrice;
        const settledAt = toEpochMillis(match.sell_time);
        updates.push({
            id: row.id,
            outcome: profit >= 0 ? 'won' : 'lost',
            profit,
            payout: finiteSpot(match.payout),
            settled_at: settledAt ? new Date(settledAt).toISOString() : null,
            entry_spot: null,
            exit_spot: null,
        });
    }
    return updates;
};

const hasFiniteSpot = value => {
    if (value === null || value === undefined) return false;
    return Number.isFinite(Number(value));
};

const applySettlements = async (supabase, settlements, now) => {
    let settled = 0;
    for (const settlement of settlements) {
        const buildUpdate = includeSpots => ({
            outcome: settlement.outcome,
            profit: settlement.profit,
            payout: settlement.payout,
            settled_at: settlement.settled_at,
            ...(includeSpots && hasFiniteSpot(settlement.entry_spot)
                ? { entry_spot: settlement.entry_spot }
                : {}),
            ...(includeSpots && hasFiniteSpot(settlement.exit_spot)
                ? { exit_spot: settlement.exit_spot }
                : {}),
            updated_at: new Date(now).toISOString(),
        });
        const runUpdate = payload =>
            supabase
                .from('copy_trading_journal')
                .update(payload)
                .eq('id', settlement.id)
                .eq('outcome', 'open');
        let { error } = await runUpdate(buildUpdate(spotColumnsUsable()));
        if (error && isMissingSpotColumnError(error)) {
            // The spot columns are not in the database yet — settle the row
            // WITHOUT them (the update itself touched nothing: a failed
            // update writes no data, so this retry is safe and at-most-once
            // for the row's outcome transition), and remember the state so
            // the remaining rows in this pass skip the spot fields outright.
            markSpotColumnsMissing();
            ({ error } = await runUpdate(buildUpdate(false)));
        }
        if (!error) settled += 1;
    }
    return settled;
};

/** Backfill entry/exit spots for rows that settled before tick-spot
 * recording existed (recent window, bounded) — existing journal history
 * becomes tick-comparable too. Best-effort; never throws. */
const backfillSettledSpots = async (supabase, decryptToken, profileId, { now = Date.now(), copierLoginid } = {}) => {
    try {
        if (!spotColumnsUsable()) return 0; // backfill filters ON entry_spot
        const cutoff = new Date(now - RECONCILE_SPOT_BACKFILL_DAYS * 24 * 60 * 60 * 1000).toISOString();
        const query = supabase
            .from('copy_trading_journal')
            .select('id,copier_loginid,contract_id')
            .eq('trader_profile_id', profileId)
            .eq('status', 'copied')
            .neq('outcome', 'open')
            .is('entry_spot', null)
            .neq('contract_id', '')
            .gte('created_at', cutoff)
            .order('created_at', { ascending: false })
            .limit(RECONCILE_MAX_CONTRACT_LOOKUPS);
        const scopedQuery = copierLoginid ? query.eq('copier_loginid', copierLoginid) : query;
        const { data, error } = await scopedQuery;
        if (error || !data?.length) return 0;

        const byAccount = new Map();
        for (const row of data) {
            if (!row.contract_id) continue;
            const list = byAccount.get(row.copier_loginid) || [];
            list.push(row);
            byAccount.set(row.copier_loginid, list);
        }
        let backfilled = 0;
        await Promise.all(
            [...byAccount.entries()].map(async ([loginid, accountRows]) => {
                try {
                    const { data: credential } = await supabase
                        .from('copy_trading_copier_credentials')
                        .select('encrypted_token,token_iv,token_tag')
                        .eq('trader_profile_id', profileId)
                        .eq('copier_loginid', loginid)
                        .maybeSingle();
                    if (!credential) return;
                    const token = decryptToken(credential);
                    const contracts = await fetchOpenContracts(
                        token,
                        loginid,
                        accountRows.map(row => row.contract_id)
                    );
                    for (const row of accountRows) {
                        const contract = contracts.get(String(row.contract_id));
                        if (!contract) continue;
                        const entrySpot = finiteSpot(contract.entry_spot, contract.entry_tick);
                        const exitSpot = finiteSpot(contract.exit_spot, contract.exit_tick, contract.current_spot);
                        if (entrySpot === null && exitSpot === null) continue;
                        const { error: updateError } = await supabase
                            .from('copy_trading_journal')
                            .update({
                                ...(entrySpot !== null ? { entry_spot: entrySpot } : {}),
                                ...(exitSpot !== null ? { exit_spot: exitSpot } : {}),
                                updated_at: new Date(now).toISOString(),
                            })
                            .eq('id', row.id);
                        if (!updateError) backfilled += 1;
                    }
                } catch {
                    // Best-effort: rows without credentials or failed lookups
                    // simply keep empty spots.
                }
            })
        );
        return backfilled;
    } catch {
        return 0;
    }
};

/**
 * One bounded reconciliation pass for a trader profile. Returns how many rows
 * were settled, how many open rows remain, and how many historical rows
 * gained their tick spots — so the UI can decide whether a later pass is
 * worth requesting (never a background loop). `copierLoginid` narrows the
 * pass to ONE copier's rows (the copier's own journal view).
 */
const reconcileJournal = async (supabase, decryptToken, profileId, { now = Date.now(), copierLoginid } = {}) => {
    const cutoff = new Date(now - RECONCILE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

    let openQuery = supabase
        .from('copy_trading_journal')
        .select('id,copier_loginid,contract_id,transaction_id,created_at')
        .eq('trader_profile_id', profileId)
        .eq('status', 'copied')
        .eq('outcome', 'open')
        .gte('created_at', cutoff)
        .order('created_at', { ascending: true })
        .limit(500);
    if (copierLoginid) openQuery = openQuery.eq('copier_loginid', copierLoginid);
    const { data: openRows, error: openError } = await openQuery;
    if (openError) throw openError;
    const rows = openRows || [];

    // Tick-spot backfill runs alongside settlement so recently settled rows
    // (and rows settled before this feature) gain their spots too.
    const spotBackfill = backfillSettledSpots(supabase, decryptToken, profileId, { now, copierLoginid });

    if (!rows.length) {
        await supabase
            .from('copy_trading_profiles')
            .update({ journal_synced_at: new Date(now).toISOString() })
            .eq('id', profileId);
        const backfilled = await spotBackfill;
        return { settled: 0, pending: 0, backfilled };
    }

    // Oldest first, bounded number of accounts per pass.
    const accounts = [];
    const seen = new Set();
    for (const row of rows) {
        if (!seen.has(row.copier_loginid)) {
            seen.add(row.copier_loginid);
            accounts.push(row.copier_loginid);
            if (accounts.length >= RECONCILE_MAX_ACCOUNTS) break;
        }
    }

    const credentials = await Promise.all(
        accounts.map(async loginid => {
            try {
                const { data, error } = await supabase
                    .from('copy_trading_copier_credentials')
                    .select('id,copier_loginid,encrypted_token,token_iv,token_tag')
                    .eq('trader_profile_id', profileId)
                    .eq('copier_loginid', loginid)
                    .maybeSingle();
                if (error || !data) return null;
                return data;
            } catch {
                return null;
            }
        })
    );

    let remainingBudget = RECONCILE_MAX_ROW_UPDATES;
    let lookupsLeft = RECONCILE_MAX_CONTRACT_LOOKUPS;
    const settlementBatches = await Promise.all(
        credentials.map(async credential => {
            if (!credential) return [];
            const accountRows = rows.filter(row => row.copier_loginid === credential.copier_loginid);
            if (!accountRows.length || remainingBudget <= 0) return [];
            const token = decryptToken(credential);
            let settlements = [];
            // Primary path — proposal_open_contract: settlement AND the
            // entry/exit spot ticks in one official response.
            if (lookupsLeft > 0) {
                const contractRows = accountRows
                    .filter(row => row.contract_id)
                    .slice(0, lookupsLeft);
                if (contractRows.length) {
                    try {
                        const contracts = await fetchOpenContracts(
                            token,
                            credential.copier_loginid,
                            contractRows.map(row => row.contract_id)
                        );
                        lookupsLeft -= contractRows.length;
                        settlements = settleRowsFromOpenContracts(contractRows, contracts);
                    } catch {
                        // Socket/permission failure — the fallback below still
                        // settles these rows (without tick spots).
                        settlements = [];
                    }
                }
            }
            // Fallback for rows the contract lookups could not settle
            // (missing contract id, socket failure): profit_table settles
            // them without tick spots.
            const settledIds = new Set(settlements.map(update => update.id));
            const unsettledRows = accountRows.filter(row => !settledIds.has(row.id));
            if (unsettledRows.length) {
                try {
                    const oldest = Math.min(
                        ...unsettledRows.map(row => toEpochMillis(row.created_at) ?? now)
                    );
                    const transactions = await fetchProfitTable(token, credential.copier_loginid, {
                        dateFrom: oldest - 36 * 60 * 60 * 1000,
                    });
                    settlements = settlements.concat(settleRowsFromProfitTable(unsettledRows, transactions));
                } catch {
                    // Permission problems, closed accounts, transient socket
                    // errors — degrade gracefully: those rows stay 'open'.
                }
            }
            return settlements.slice(0, Math.max(0, remainingBudget));
        })
    );
    const settlements = settlementBatches.flat();
    remainingBudget -= settlements.length;

    const settled = await applySettlements(supabase, settlements, now);

    let countQuery = supabase
        .from('copy_trading_journal')
        .select('id', { count: 'exact', head: true })
        .eq('trader_profile_id', profileId)
        .eq('status', 'copied')
        .eq('outcome', 'open')
        .gte('created_at', cutoff);
    if (copierLoginid) countQuery = countQuery.eq('copier_loginid', copierLoginid);
    const { count } = await countQuery;

    await supabase
        .from('copy_trading_profiles')
        .update({ journal_synced_at: new Date(now).toISOString() })
        .eq('id', profileId);

    const backfilled = await spotBackfill;
    return { settled, pending: Number(count) || 0, backfilled };
};

const shouldReconcile = (profile, { now = Date.now() } = {}) => {
    const lastSynced = toEpochMillis(profile?.journal_synced_at);
    return !lastSynced || now - lastSynced >= RECONCILE_COOLDOWN_MS;
};

module.exports = {
    PROFIT_TABLE_LIMIT,
    RECONCILE_COOLDOWN_MS,
    RECONCILE_MAX_ROW_UPDATES,
    RECONCILE_WINDOW_DAYS,
    fetchOpenContracts,
    fetchProfitTable,
    isMissingSpotColumnError,
    markSpotColumnsMissing,
    reconcileJournal,
    settleRowsFromOpenContracts,
    settleRowsFromProfitTable,
    shouldReconcile,
    spotColumnsUsable,
    __resetSpotColumnsForTest: () => {
        spotColumnsMissing = false;
    },
};
