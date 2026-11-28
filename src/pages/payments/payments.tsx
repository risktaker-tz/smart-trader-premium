import { useEffect, useMemo, useRef, useState } from 'react';
import {
    ArrowLeft,
    BadgeDollarSign,
    Camera,
    CheckCircle2,
    Copy,
    Download,
    ExternalLink,
    Info,
    Mail,
    Phone,
    RefreshCw,
    Search,
    ShieldCheck,
    Smartphone,
    Star,
    WalletCards,
} from 'lucide-react';
import { botNotification } from '@/components/bot-notification/bot-notification';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import { useStore } from '@/hooks/useStore';
import { clearAuthData } from '@/utils/auth-utils';
import { generateDerivOAuthUrl, PAYMENT_OAUTH_SCOPES, setStoredOauthReturnPath } from '@/utils/deriv-oauth';
import {
    createPaymentAgentWithdrawalRequestId,
    fetchPaymentAccountNickname,
    fetchPaymentAgentClientSettings,
    fetchPaymentAgentDetails,
    fetchPaymentAgents,
    fetchPaymentAgentStatistics,
    fetchWithdrawalStatus,
    formatWithdrawalAmount,
    getActivePaymentAccount,
    getAgentAmountBounds,
    isPaymentAgentWithdrawalFinal,
    isUnknownWithdrawalRequest,
    normalizePaymentAgentWithdrawalStatus,
    PaymentAgentApiError,
    requestWithdrawalVerificationCode,
    submitPaymentAgentWithdrawal,
    TPaymentAccount,
    TPaymentAgent,
    TPaymentAgentClientSettings,
    TPaymentAgentStatistics,
    validatePaymentAmount,
} from '@/utils/payment-agents';
import {
    hasActivePaymentPermission,
    restorePrimarySession,
    snapshotPrimarySessionForPaymentReconnect,
} from '@/utils/payment-permission';
import { localize } from '@deriv-com/translations';
import MobilePaymentsPanel from './mobile-payments-panel';
import './payments.scss';

type TOperationStatus = {
    tone: 'error' | 'info' | 'success';
    text: string;
};

type TWithdrawalReceipt = {
    accountLoginId: string;
    agentId: string;
    agentName: string;
    amount: string;
    currency: string;
    requestId: string;
    status: string;
    submittedAt: number;
    transactionId?: number | string | null;
    updatedAt: number;
};

type TWithdrawalChallenge = {
    agentId: string;
    agentName: string;
    amount: string;
    currency: string;
    expiresAt: number | null;
    requestId: string;
};

type TPaymentService = 'payment_agent' | 'mobile_services';

const getErrorMessage = (error: unknown) => {
    if (error instanceof PaymentAgentApiError) {
        if (error.status === 401 || error.status === 403) {
            return localize('Your Deriv login needs payment permission. Please log out and log in again.');
        }
        return error.message;
    }

    return localize('We could not complete the request. Please try again.');
};

const getAgentName = (agent: TPaymentAgent) => agent.name || agent.summary || `Agent ${agent.id}`;

const getSafeAgentUrl = (value: string) => {
    try {
        const url = new URL(value);
        return ['http:', 'https:'].includes(url.protocol) ? url.toString() : '';
    } catch {
        return '';
    }
};

const formatCommission = (value?: number | null) =>
    typeof value === 'number' ? `${value}%` : localize('Not provided');

const MAX_FAVORITE_AGENTS = 10;
const WITHDRAWAL_RECEIPT_STORAGE_VERSION = 1;

const readStoredWithdrawalReceipt = (
    storageKey: string,
    accountLoginId: string,
    currency: string
): TWithdrawalReceipt | null => {
    if (!storageKey) return null;
    try {
        const stored = JSON.parse(localStorage.getItem(storageKey) || 'null');
        if (
            stored?.version !== WITHDRAWAL_RECEIPT_STORAGE_VERSION ||
            !stored.receipt?.requestId ||
            !stored.receipt?.agentId ||
            stored.receipt?.accountLoginId !== accountLoginId ||
            stored.receipt?.currency !== currency
        ) {
            return null;
        }
        return stored.receipt as TWithdrawalReceipt;
    } catch {
        return null;
    }
};

const persistWithdrawalReceipt = (storageKey: string, receipt: TWithdrawalReceipt) => {
    if (!storageKey) return;
    localStorage.setItem(storageKey, JSON.stringify({ version: WITHDRAWAL_RECEIPT_STORAGE_VERSION, receipt }));
};

const Payments = () => {
    const { client } = useStore();
    const refreshRequestRef = useRef(0);
    const [account, setAccount] = useState<TPaymentAccount | null>(null);
    const [accountNickname, setAccountNickname] = useState('');
    const [isLoadingNickname, setIsLoadingNickname] = useState(false);
    const [agents, setAgents] = useState<TPaymentAgent[]>([]);
    const [statistics, setStatistics] = useState<TPaymentAgentStatistics | null>(null);
    const [clientSettings, setClientSettings] = useState<TPaymentAgentClientSettings | null>(null);
    const [paymentMode, setPaymentMode] = useState<'deposit' | 'withdraw'>('deposit');
    const [selectedAgentId, setSelectedAgentId] = useState<string>('');
    const [selectedAgentDetails, setSelectedAgentDetails] = useState<TPaymentAgent | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [isLoading, setIsLoading] = useState(true);
    const [isRefreshingAgent, setIsRefreshingAgent] = useState(false);
    const [status, setStatus] = useState<TOperationStatus | null>(null);
    const [withdrawAmount, setWithdrawAmount] = useState('');
    const [withdrawAmountError, setWithdrawAmountError] = useState('');
    const [withdrawCode, setWithdrawCode] = useState('');
    const [withdrawChallenge, setWithdrawChallenge] = useState<TWithdrawalChallenge | null>(null);
    const [withdrawReceipt, setWithdrawReceipt] = useState<TWithdrawalReceipt | null>(null);
    const [isRequestingCode, setIsRequestingCode] = useState(false);
    const [isSubmittingWithdrawal, setIsSubmittingWithdrawal] = useState(false);
    const [isCheckingWithdrawal, setIsCheckingWithdrawal] = useState(false);
    const [needsPaymentReconnect, setNeedsPaymentReconnect] = useState(false);
    const [canDisconnectPayment, setCanDisconnectPayment] = useState(false);
    const [hasRequestedWithdrawCode, setHasRequestedWithdrawCode] = useState(false);
    const [favoriteAgentIds, setFavoriteAgentIds] = useState<string[]>([]);
    const [paymentService, setPaymentService] = useState<TPaymentService>('payment_agent');

    // Admin-controlled master switch: when Mobile Services is turned off for
    // maintenance the page renders exactly the Payment Agent deposit &
    // withdraw flow, with no trace of the Mobile Services option. The switch
    // is only rendered once the flag has actually loaded, so a page loaded
    // during the OFF state never flashes the option before it disappears —
    // until then the page simply looks like the pre-Mobile-Services layout.
    const { flags: paymentFlags, isLoaded: arePaymentFlagsLoaded } = usePublicFeatureFlags();
    const isMobileServicesEnabled = paymentFlags.mobile_services_enabled;

    useEffect(() => {
        if (!isMobileServicesEnabled) {
            setPaymentService('payment_agent');
        }
    }, [isMobileServicesEnabled]);

    const activeAgent = useMemo(() => {
        const listedAgent = agents.find(agent => `${agent.id}` === selectedAgentId);
        const detailsMatch = selectedAgentDetails && `${selectedAgentDetails.id}` === selectedAgentId;

        if (listedAgent && detailsMatch) return { ...listedAgent, ...selectedAgentDetails };
        return listedAgent || (detailsMatch ? selectedAgentDetails : null);
    }, [agents, selectedAgentDetails, selectedAgentId]);

    const filteredAgents = useMemo(() => {
        const term = searchTerm.trim().toLowerCase();
        if (!term) return agents;

        return agents.filter(agent =>
            [
                agent.name,
                agent.nickname,
                agent.information,
                agent.summary,
                agent.email,
                ...(agent.countries || []),
                ...(agent.payment_methods || []),
            ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase()
                .includes(term)
        );
    }, [agents, searchTerm]);

    const displayedAgents = useMemo(() => {
        const favoriteOrder = new Map(favoriteAgentIds.map((agentId, index) => [agentId, index]));
        return [...filteredAgents].sort((first, second) => {
            const firstOrder = favoriteOrder.get(`${first.id}`);
            const secondOrder = favoriteOrder.get(`${second.id}`);

            if (firstOrder === undefined && secondOrder === undefined) return 0;
            if (firstOrder === undefined) return 1;
            if (secondOrder === undefined) return -1;
            return firstOrder - secondOrder;
        });
    }, [favoriteAgentIds, filteredAgents]);

    const agentBounds = getAgentAmountBounds(activeAgent);
    const depositEnabled = clientSettings?.deposit_enabled !== false;
    const withdrawEnabled = clientSettings?.withdraw_enabled !== false;
    const isWithdrawAmountValid = !validatePaymentAmount(withdrawAmount, activeAgent);
    const isWithdrawCodeValid = /^\d{6}$/.test(withdrawCode.trim());
    const favoriteStorageKey = account ? `payment_agent_favorites:${account.loginid}:${account.currency}` : '';
    const withdrawalReceiptStorageKey = account
        ? `payment_agent_withdrawal_receipt:${account.loginid}:${account.currency}`
        : '';
    const withdrawalStatus = normalizePaymentAgentWithdrawalStatus(withdrawReceipt?.status);
    const isWithdrawalInFlight = Boolean(withdrawReceipt && !isPaymentAgentWithdrawalFinal(withdrawalStatus));

    const selectPaymentMode = (mode: 'deposit' | 'withdraw') => {
        setPaymentMode(mode);
        if (!needsPaymentReconnect) setStatus(null);
    };

    const selectPaymentAgent = (agentId: string) => {
        setSelectedAgentId(agentId);
        if (!needsPaymentReconnect) setStatus(null);
    };

    const returnToAgentList = () => {
        setSelectedAgentId('');
        setSelectedAgentDetails(null);
        if (!needsPaymentReconnect) setStatus(null);
    };

    const refreshAgents = async () => {
        const requestId = ++refreshRequestRef.current;
        const activeAccount = getActivePaymentAccount();
        setAccount(activeAccount);
        setAccountNickname('');
        setIsLoadingNickname(false);
        setSelectedAgentDetails(null);

        if (!activeAccount?.token) {
            setAgents([]);
            setClientSettings(null);
            setStatus({
                tone: 'info',
                text: localize('Log in with your Deriv account to view payment agents.'),
            });
            setIsLoading(false);
            return;
        }

        if (activeAccount.isVirtual) {
            setAgents([]);
            setClientSettings(null);
            setStatus({
                tone: 'error',
                text: localize('Payment agent deposits and withdrawals are available for real accounts only.'),
            });
            setIsLoading(false);
            return;
        }

        setIsLoading(true);
        setIsLoadingNickname(true);
        setStatus(null);
        setNeedsPaymentReconnect(false);

        fetchPaymentAccountNickname(activeAccount.token)
            .then(nickname => {
                if (requestId === refreshRequestRef.current) setAccountNickname(nickname);
            })
            .catch(() => {
                if (requestId === refreshRequestRef.current) setAccountNickname('');
            })
            .finally(() => {
                if (requestId === refreshRequestRef.current) setIsLoadingNickname(false);
            });

        try {
            const [settings, stats, agentList] = await Promise.all([
                fetchPaymentAgentClientSettings(activeAccount.token),
                fetchPaymentAgentStatistics(activeAccount.token).catch(() => null),
                fetchPaymentAgents(activeAccount),
            ]);
            if (requestId !== refreshRequestRef.current) return;

            setClientSettings(settings);
            setAgents(agentList);
            setStatistics(stats);
            setSelectedAgentId(current =>
                current && agentList.some(agent => `${agent.id}` === current) ? current : ''
            );
            if (!agentList.length) {
                setStatus({
                    tone: 'info',
                    text: localize(
                        'No payment agents are available for this account country and currency right now. Check again later.'
                    ),
                });
            }
        } catch (error) {
            if (requestId !== refreshRequestRef.current) return;
            setAgents([]);
            setClientSettings(null);
            setNeedsPaymentReconnect(error instanceof PaymentAgentApiError && [401, 403].includes(error.status));
            setStatus({ tone: 'error', text: getErrorMessage(error) });
        } finally {
            if (requestId === refreshRequestRef.current) setIsLoading(false);
        }
    };

    // The deposit/withdraw reconnect is the ONE deliberate elevation: it
    // snapshots the pre-grant (trade-only) session so the user can disconnect
    // the payment permission afterwards, returns to this area, and grants the
    // full payment scope set. Everyday logins elsewhere stay trade-only.
    const PAYMENTS_OAUTH_RETURN_PATH = '/home#payments';

    const reconnectWithPaymentPermission = async () => {
        snapshotPrimarySessionForPaymentReconnect();
        setStoredOauthReturnPath(PAYMENTS_OAUTH_RETURN_PATH);
        const oauthUrl = await generateDerivOAuthUrl(PAYMENT_OAUTH_SCOPES);
        window.location.assign(oauthUrl);
    };

    const handleDisconnectPaymentPermission = () => {
        if (restorePrimarySession() === 'restored') {
            // Back on the trade-only session — a reload rehydrates every
            // store from the restored keys.
            window.location.reload();
            return;
        }
        // No restore point (e.g. a session that was already payment-scoped
        // from an older release): the honest downgrade is a fresh primary
        // login, which no longer asks for the payment permission.
        clearAuthData();
        window.location.assign('/home');
    };

    useEffect(() => {
        refreshAgents();
        return () => {
            refreshRequestRef.current += 1;
        };
    }, [client.loginid, client.currency]);

    // The disconnect offer follows the active account: it appears only while
    // the session actually holds the payment permission — granted from this
    // area, or already elevated by an older release.
    useEffect(() => {
        setCanDisconnectPayment(hasActivePaymentPermission());
    }, [account?.loginid]);

    useEffect(() => {
        if (!account?.token || !selectedAgentId) {
            setSelectedAgentDetails(null);
            return;
        }

        let isMounted = true;
        setIsRefreshingAgent(true);
        fetchPaymentAgentDetails(selectedAgentId, account.token, account.currency)
            .then(details => {
                if (isMounted) setSelectedAgentDetails(details);
            })
            .catch(() => {
                if (isMounted) setSelectedAgentDetails(null);
            })
            .finally(() => {
                if (isMounted) setIsRefreshingAgent(false);
            });

        return () => {
            isMounted = false;
        };
    }, [account?.currency, account?.token, selectedAgentId]);

    useEffect(() => {
        setWithdrawCode('');
        setWithdrawChallenge(null);
        setHasRequestedWithdrawCode(false);
        setWithdrawAmountError('');
    }, [account?.loginid, selectedAgentId]);

    useEffect(() => {
        if (!withdrawalReceiptStorageKey) {
            setWithdrawReceipt(null);
            return;
        }

        const storedReceipt = readStoredWithdrawalReceipt(
            withdrawalReceiptStorageKey,
            account?.loginid || '',
            account?.currency || ''
        );
        setWithdrawReceipt(storedReceipt);
        if (storedReceipt) {
            setPaymentMode('withdraw');
            setSelectedAgentId(storedReceipt.agentId);
        }
    }, [account?.currency, account?.loginid, withdrawalReceiptStorageKey]);

    useEffect(() => {
        if (
            !withdrawalReceiptStorageKey ||
            !withdrawReceipt ||
            withdrawReceipt.accountLoginId !== account?.loginid ||
            withdrawReceipt.currency !== account?.currency
        ) {
            return;
        }
        persistWithdrawalReceipt(withdrawalReceiptStorageKey, withdrawReceipt);
    }, [account?.currency, account?.loginid, withdrawReceipt, withdrawalReceiptStorageKey]);

    useEffect(() => {
        if (!favoriteStorageKey) {
            setFavoriteAgentIds([]);
            return;
        }

        try {
            const storedFavorites = JSON.parse(localStorage.getItem(favoriteStorageKey) || '[]');
            setFavoriteAgentIds(
                Array.isArray(storedFavorites) ? storedFavorites.map(String).slice(0, MAX_FAVORITE_AGENTS) : []
            );
        } catch {
            setFavoriteAgentIds([]);
        }
    }, [favoriteStorageKey]);

    const toggleFavoriteAgent = (agentId: string) => {
        setFavoriteAgentIds(current => {
            const isFavorite = current.includes(agentId);
            if (!isFavorite && current.length >= MAX_FAVORITE_AGENTS) {
                botNotification(localize('You can favorite up to 10 payment agents.'), undefined, { type: 'error' });
                return current;
            }

            const nextFavorites = isFavorite ? current.filter(id => id !== agentId) : [...current, agentId];
            if (favoriteStorageKey) localStorage.setItem(favoriteStorageKey, JSON.stringify(nextFavorites));
            return nextFavorites;
        });
    };

    const copyAccountNickname = async () => {
        if (!accountNickname) return;
        try {
            await navigator.clipboard.writeText(accountNickname);
            botNotification(localize('Deriv nickname copied.'), undefined, { type: 'success' });
        } catch {
            setStatus({ tone: 'info', text: localize('Copy is blocked by the browser. Please copy it manually.') });
        }
    };

    const requestCode = async () => {
        if (!account || !activeAgent) return;
        const amountError = validatePaymentAmount(withdrawAmount, activeAgent);
        setWithdrawAmountError(amountError);
        if (amountError) {
            setStatus({ tone: 'error', text: amountError });
            return;
        }

        setIsRequestingCode(true);
        setStatus(null);

        // Send the exact amount string the withdrawal will carry — Deriv binds
        // the verification code to the intended withdrawal's parameters.
        const apiAmount = formatWithdrawalAmount(withdrawAmount);
        if (!apiAmount) {
            const invalidAmount = localize('Enter a valid amount.');
            setWithdrawAmountError(invalidAmount);
            setStatus({ tone: 'error', text: invalidAmount });
            return;
        }

        try {
            const response = await requestWithdrawalVerificationCode(account, activeAgent.id, apiAmount);
            const expiresAt = response.expires_at || null;
            setWithdrawChallenge({
                agentId: `${activeAgent.id}`,
                agentName: getAgentName(activeAgent),
                amount: apiAmount,
                currency: account.currency,
                expiresAt,
                requestId: createPaymentAgentWithdrawalRequestId(account),
            });
            setHasRequestedWithdrawCode(true);
            setStatus({
                tone: 'success',
                text:
                    response.message ||
                    localize('Verification code sent by Deriv. Enter the 6-digit code to confirm your withdrawal.'),
            });
        } catch (error) {
            setStatus({ tone: 'error', text: getErrorMessage(error) });
        } finally {
            setIsRequestingCode(false);
        }
    };

    const submitWithdrawal = async () => {
        if (!account || !activeAgent || !withdrawChallenge || isWithdrawalInFlight) return;
        const amountError = validatePaymentAmount(withdrawAmount, activeAgent);
        setWithdrawAmountError(amountError);
        if (amountError) {
            setStatus({ tone: 'error', text: amountError });
            return;
        }

        if (!/^\d{6}$/.test(withdrawCode.trim())) {
            setStatus({ tone: 'error', text: localize('Enter the 6-digit verification code from Deriv.') });
            return;
        }

        if (
            withdrawChallenge.agentId !== `${activeAgent.id}` ||
            withdrawChallenge.currency !== account.currency ||
            withdrawChallenge.amount !== formatWithdrawalAmount(withdrawAmount)
        ) {
            setHasRequestedWithdrawCode(false);
            setWithdrawChallenge(null);
            setStatus({
                tone: 'error',
                text: localize('The agent or amount changed. Request a new verification code before withdrawing.'),
            });
            return;
        }

        if (withdrawChallenge.expiresAt && Math.floor(Date.now() / 1000) >= withdrawChallenge.expiresAt) {
            setHasRequestedWithdrawCode(false);
            setWithdrawChallenge(null);
            setStatus({ tone: 'error', text: localize('This verification code has expired. Request a new code.') });
            return;
        }

        setIsSubmittingWithdrawal(true);
        setStatus(null);
        const submittedAt = Date.now();
        const pendingReceipt: TWithdrawalReceipt = {
            accountLoginId: account.loginid,
            agentId: withdrawChallenge.agentId,
            agentName: withdrawChallenge.agentName,
            amount: withdrawChallenge.amount,
            currency: withdrawChallenge.currency,
            requestId: withdrawChallenge.requestId,
            status: 'submitting',
            submittedAt,
            updatedAt: submittedAt,
        };
        setWithdrawReceipt(pendingReceipt);
        persistWithdrawalReceipt(withdrawalReceiptStorageKey, pendingReceipt);
        try {
            const response = await submitPaymentAgentWithdrawal(
                account,
                withdrawChallenge.agentId,
                withdrawChallenge.amount,
                withdrawCode.trim(),
                `Payment agent withdrawal to ${withdrawChallenge.agentName}`,
                withdrawChallenge.requestId
            );
            const normalizedStatus = normalizePaymentAgentWithdrawalStatus(response.status);
            setWithdrawReceipt({
                ...pendingReceipt,
                requestId: response.request_id || withdrawChallenge.requestId,
                status: normalizedStatus,
                transactionId: response.transaction_id,
                updatedAt: Date.now(),
            });
            setWithdrawCode('');
            setWithdrawChallenge(null);
            setHasRequestedWithdrawCode(false);
            setStatus({
                tone: normalizedStatus === 'complete' ? 'success' : 'info',
                text:
                    normalizedStatus === 'complete'
                        ? `${localize('Withdrawal completed')}${
                              response.transaction_id ? ` (${response.transaction_id})` : ''
                          }`
                        : localize('Withdrawal accepted by Deriv and is being tracked. Do not submit it again.'),
            });
        } catch (error) {
            // The request id is our own idempotency key: if Deriv answers
            // RequestIDUsed, the identical withdrawal already registered —
            // resume tracking it instead of asking the user to resubmit.
            if (error instanceof PaymentAgentApiError && error.code === 'RequestIDUsed') {
                try {
                    const existing = await fetchWithdrawalStatus(account, withdrawChallenge.requestId);
                    setWithdrawReceipt({
                        ...pendingReceipt,
                        status: normalizePaymentAgentWithdrawalStatus(existing.status),
                        transactionId: existing.transaction_id,
                        updatedAt: Date.now(),
                    });
                    setWithdrawCode('');
                    setWithdrawChallenge(null);
                    setHasRequestedWithdrawCode(false);
                    setStatus({
                        tone: 'info',
                        text: localize('Withdrawal accepted by Deriv and is being tracked. Do not submit it again.'),
                    });
                    return;
                } catch {
                    // The stored request is gone — fall through to the generic handling.
                }
            }

            const isDefinitiveRejection = error instanceof PaymentAgentApiError && error.status < 500;
            if (isDefinitiveRejection) {
                setWithdrawReceipt(null);
                if (withdrawalReceiptStorageKey) localStorage.removeItem(withdrawalReceiptStorageKey);
                setStatus({ tone: 'error', text: getErrorMessage(error) });
            } else {
                setWithdrawReceipt({ ...pendingReceipt, status: 'confirming', updatedAt: Date.now() });
                setStatus({
                    tone: 'info',
                    text: localize(
                        'The response was interrupted. We are checking the same request ID. Do not submit another withdrawal.'
                    ),
                });
            }
        } finally {
            setIsSubmittingWithdrawal(false);
        }
    };

    const checkWithdrawal = async () => {
        if (!account || !withdrawReceipt?.requestId) return;
        setIsCheckingWithdrawal(true);
        setStatus(null);
        try {
            const response = await fetchWithdrawalStatus(account, withdrawReceipt.requestId);
            setWithdrawReceipt(current =>
                current
                    ? {
                          ...current,
                          status: normalizePaymentAgentWithdrawalStatus(response.status),
                          transactionId: response.transaction_id || current.transactionId,
                          updatedAt: Date.now(),
                      }
                    : current
            );
            setStatus({
                tone: normalizePaymentAgentWithdrawalStatus(response.status) === 'complete' ? 'success' : 'info',
                text: `${localize('Withdrawal status')}: ${normalizePaymentAgentWithdrawalStatus(response.status)}${
                    response.transaction_id ? ` (${response.transaction_id})` : ''
                }`,
            });
        } catch (error) {
            if (isUnknownWithdrawalRequest(error)) {
                // Deriv holds no such withdrawal: the submission never
                // registered, so release the receipt and let the user retry —
                // the pending state must never permanently disable withdrawals.
                setWithdrawReceipt(null);
                if (withdrawalReceiptStorageKey) localStorage.removeItem(withdrawalReceiptStorageKey);
                setStatus({
                    tone: 'info',
                    text: localize('We could not find this withdrawal at Deriv. You can safely submit it again.'),
                });
            } else {
                setStatus({ tone: 'error', text: getErrorMessage(error) });
            }
        } finally {
            setIsCheckingWithdrawal(false);
        }
    };

    useEffect(() => {
        if (
            !account ||
            !withdrawReceipt?.requestId ||
            !['pending', 'requested', 'submitting', 'confirming'].includes(withdrawalStatus)
        ) {
            return;
        }

        let isCancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const pollWithdrawal = async () => {
            try {
                const response = await fetchWithdrawalStatus(account, withdrawReceipt.requestId);
                if (isCancelled) return;

                setWithdrawReceipt(current =>
                    current
                        ? {
                              ...current,
                              status: normalizePaymentAgentWithdrawalStatus(response.status),
                              transactionId: response.transaction_id || current.transactionId,
                              updatedAt: Date.now(),
                          }
                        : current
                );

                const normalizedStatus = normalizePaymentAgentWithdrawalStatus(response.status);
                if (isPaymentAgentWithdrawalFinal(normalizedStatus)) {
                    setStatus({
                        tone: normalizedStatus === 'complete' ? 'success' : 'error',
                        text: `${localize('Withdrawal status')}: ${normalizedStatus}${
                            response.transaction_id ? ` (${response.transaction_id})` : ''
                        }`,
                    });
                    return;
                }
            } catch (error) {
                if (isCancelled) return;
                if (isUnknownWithdrawalRequest(error)) {
                    // Definitive: nothing to track — release the form instead
                    // of polling forever with the withdraw button disabled.
                    setWithdrawReceipt(null);
                    if (withdrawalReceiptStorageKey) localStorage.removeItem(withdrawalReceiptStorageKey);
                    setStatus({
                        tone: 'info',
                        text: localize('We could not find this withdrawal at Deriv. You can safely submit it again.'),
                    });
                } else if (!isCancelled) {
                    setStatus({ tone: 'error', text: getErrorMessage(error) });
                }
                return;
            }

            if (!isCancelled) timer = setTimeout(pollWithdrawal, 3000);
        };

        timer = setTimeout(pollWithdrawal, 3000);
        return () => {
            isCancelled = true;
            if (timer) clearTimeout(timer);
        };
    }, [account, withdrawalReceiptStorageKey, withdrawReceipt?.requestId, withdrawalStatus]);

    const downloadWithdrawalScreenshot = () => {
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        if (!context) return;

        const rows = [
            ['Account', account?.loginid || 'Not available'],
            ['Agent', withdrawReceipt?.agentName || 'Not available'],
            ['Agent ID', withdrawReceipt?.agentId || 'Not available'],
            ['Amount', `${withdrawReceipt?.amount || '0'} ${withdrawReceipt?.currency || ''}`.trim()],
            ['Request ID', withdrawReceipt?.requestId || 'Pending'],
            ['Status', withdrawReceipt?.status || 'Submitted'],
            ['Transaction ID', `${withdrawReceipt?.transactionId || 'Not issued yet'}`],
            ['Submitted', withdrawReceipt?.submittedAt ? new Date(withdrawReceipt.submittedAt).toLocaleString() : ''],
            ['Generated', new Date().toLocaleString()],
        ];

        canvas.width = 960;
        canvas.height = 690;
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = '#101722';
        context.fillRect(0, 0, canvas.width, 120);
        context.fillStyle = '#ffffff';
        context.font = '700 34px Arial';
        context.fillText('SMART TRADERS', 48, 52);
        context.font = '600 22px Arial';
        context.fillText(withdrawalStatus === 'complete' ? 'Withdrawal Proof' : 'Withdrawal Request Receipt', 48, 88);
        context.fillStyle = '#111722';
        context.font = '700 24px Arial';
        context.fillText('Payment Agent Withdrawal', 48, 170);
        context.font = '16px Arial';
        context.fillStyle = '#687385';
        context.fillText(
            withdrawalStatus === 'complete'
                ? 'Deriv confirmed this wallet transfer to the selected payment agent.'
                : 'This request is not complete yet. Keep the request ID for status tracking.',
            48,
            198
        );

        rows.forEach(([label, value], index) => {
            const top = 245 + index * 52;
            context.fillStyle = '#f8fbff';
            context.fillRect(48, top - 28, 864, 42);
            context.fillStyle = '#687385';
            context.font = '700 15px Arial';
            context.fillText(label, 70, top);
            context.fillStyle = '#111722';
            context.font = '700 16px Arial';
            context.fillText(value, 260, top);
        });

        const link = document.createElement('a');
        link.href = canvas.toDataURL('image/png');
        link.download = `smart-traders-withdrawal-${account?.loginid || 'account'}-${Date.now()}.png`;
        link.click();
    };

    const renderAgentList = () => (
        <div className='payments-agent-browser'>
            <div className='payments-agent-browser__header'>
                <div>
                    <h2>{localize('Payment Agents')}</h2>
                    <p>
                        {account?.country
                            ? localize('Available Deriv payment agents for your account country and currency.')
                            : localize(
                                  'All active Deriv payment agents for this currency. Confirm the service country before choosing.'
                              )}
                    </p>
                    <span className='payments-agent-browser__favorites'>
                        {localize('Favorites')}: {favoriteAgentIds.length}/{MAX_FAVORITE_AGENTS}
                    </span>
                </div>
                <Search size={20} />
            </div>
            <input
                className='payments-input'
                type='search'
                value={searchTerm}
                placeholder={localize('Search by name, method, or email')}
                onChange={event => setSearchTerm(event.target.value)}
            />
            {isLoading ? (
                <div className='payments-empty'>{localize('Loading payment agents...')}</div>
            ) : (
                <div className='payments-agent-list'>
                    {displayedAgents.map(agent => {
                        const agentId = `${agent.id}`;
                        const isFavorite = favoriteAgentIds.includes(agentId);

                        return (
                            <div
                                className={`payments-agent-card${
                                    agentId === selectedAgentId ? ' payments-agent-card--active' : ''
                                }`}
                                key={agent.id}
                            >
                                <button
                                    className='payments-agent-card__select'
                                    type='button'
                                    onClick={() => selectPaymentAgent(agentId)}
                                >
                                    <div className='payments-agent-card__title'>
                                        <strong>{getAgentName(agent)}</strong>
                                        <span className='payments-agent-card__status'>
                                            {agent.is_listed ? localize('Deriv listed') : localize('Previously used')}
                                        </span>
                                    </div>
                                    <span>
                                        {(agent.payment_methods || []).join(', ') || localize('Local payment methods')}
                                    </span>
                                    {!account?.country && Boolean(agent.countries?.length) && (
                                        <span>
                                            {localize('Countries')}:{' '}
                                            {agent.countries?.map(country => country.toUpperCase()).join(', ')}
                                        </span>
                                    )}
                                    <span>
                                        {localize('Deposit fee')}: {formatCommission(agent.deposit_commission)} |{' '}
                                        {localize('Withdrawal fee')}: {formatCommission(agent.withdrawal_commission)}
                                    </span>
                                </button>
                                <button
                                    aria-label={
                                        isFavorite
                                            ? `${localize('Remove from favorites')}: ${getAgentName(agent)}`
                                            : `${localize('Add to favorites')}: ${getAgentName(agent)}`
                                    }
                                    aria-pressed={isFavorite}
                                    className={`payments-agent-card__favorite${
                                        isFavorite ? ' payments-agent-card__favorite--active' : ''
                                    }`}
                                    title={
                                        isFavorite ? localize('Remove from favorites') : localize('Add to favorites')
                                    }
                                    type='button'
                                    onClick={() => toggleFavoriteAgent(agentId)}
                                >
                                    <Star aria-hidden='true' fill={isFavorite ? 'currentColor' : 'none'} size={18} />
                                </button>
                            </div>
                        );
                    })}
                    {!filteredAgents.length && (
                        <div className='payments-empty'>{localize('No matching agents found.')}</div>
                    )}
                </div>
            )}
        </div>
    );

    const renderAgentDetails = () => (
        <div className='payments-agent-details'>
            <div className='payments-panel__header'>
                <div>
                    <h2>{activeAgent ? getAgentName(activeAgent) : localize('Agent details')}</h2>
                    <p>
                        {isRefreshingAgent
                            ? localize('Refreshing details...')
                            : localize('Confirm the agent details before continuing.')}
                    </p>
                </div>
                <BadgeDollarSign size={22} />
            </div>
            {activeAgent ? (
                <div className='payments-details'>
                    {activeAgent.information && <p className='payments-details__note'>{activeAgent.information}</p>}
                    <div>
                        <span>{localize('Limits')}</span>
                        <strong>
                            {agentBounds.min || agentBounds.max
                                ? `${agentBounds.min || 0} - ${agentBounds.max || localize('No max')} ${account?.currency || ''}`
                                : localize('Not provided')}
                        </strong>
                    </div>
                    <div>
                        <span>{localize('Fees')}</span>
                        <strong>
                            {localize('Deposit')}: {formatCommission(activeAgent.deposit_commission)} |{' '}
                            {localize('Withdraw')}: {formatCommission(activeAgent.withdrawal_commission)}
                        </strong>
                    </div>
                    <div>
                        <span>{localize('Service country')}</span>
                        <strong>
                            {(activeAgent.countries || []).map(country => country.toUpperCase()).join(', ') ||
                                account?.country.toUpperCase() ||
                                localize('Not provided')}
                        </strong>
                    </div>
                    <div>
                        <span>{localize('Methods')}</span>
                        <strong>{(activeAgent.payment_methods || []).join(', ') || localize('Local transfer')}</strong>
                    </div>
                    <div className='payments-contact-actions' aria-label={localize('Agent contact options')}>
                        {activeAgent.email && (
                            <a href={`mailto:${activeAgent.email}`}>
                                <Mail aria-hidden='true' size={16} />
                                {localize('Email')}
                            </a>
                        )}
                        {(activeAgent.phone_numbers || []).map(phone => (
                            <a href={`tel:${phone.replace(/[^+\d]/g, '')}`} key={phone}>
                                <Phone aria-hidden='true' size={16} />
                                {phone}
                            </a>
                        ))}
                        {(activeAgent.urls || []).map(value => {
                            const safeUrl = getSafeAgentUrl(value);
                            return safeUrl ? (
                                <a href={safeUrl} key={safeUrl} rel='noopener noreferrer' target='_blank'>
                                    <ExternalLink aria-hidden='true' size={16} />
                                    {localize('Open contact link')}
                                </a>
                            ) : null;
                        })}
                    </div>
                </div>
            ) : (
                <div className='payments-empty'>{localize('Select a payment agent to continue.')}</div>
            )}
        </div>
    );

    const renderAgentWorkspaceHeader = () => (
        <div className='payments-agent-workspace__navigation'>
            <button type='button' onClick={returnToAgentList}>
                <ArrowLeft aria-hidden='true' size={18} />
                {localize('Back to payment agents')}
            </button>
            <span>
                {paymentMode === 'deposit'
                    ? localize('Deposit with selected agent')
                    : localize('Withdraw with selected agent')}
            </span>
        </div>
    );

    return (
        <section className='payments-page' aria-label={localize('Payments')}>
            <div className='payments-shell'>
                <div className='payments-hero'>
                    <div className='payments-hero__intro'>
                        <span className='payments-hero__badge'>
                            <ShieldCheck size={16} />
                            {localize('Deriv Payment Agents')}
                        </span>
                        <h1>{localize('Deposit and Withdraw')}</h1>
                    </div>
                    <div className='payments-hero__account'>
                        <div className='payments-hero__identity'>
                            <span>{localize('Your Deriv nickname')}</span>
                            <strong>
                                {isLoadingNickname
                                    ? localize('Loading...')
                                    : accountNickname || localize('Not available')}
                            </strong>
                        </div>
                        <div className='payments-hero__actions'>
                            <button
                                aria-label={localize('Copy Deriv nickname')}
                                disabled={!accountNickname}
                                title={localize('Copy Deriv nickname')}
                                type='button'
                                onClick={copyAccountNickname}
                            >
                                <Copy aria-hidden='true' size={18} />
                            </button>
                            <button
                                aria-label={localize('Refresh payment agents')}
                                title={localize('Refresh payment agents')}
                                type='button'
                                onClick={refreshAgents}
                            >
                                <RefreshCw aria-hidden='true' size={18} />
                            </button>
                        </div>
                    </div>
                </div>

                {arePaymentFlagsLoaded && isMobileServicesEnabled && (
                    <div
                        className='payments-service-switch'
                        role='radiogroup'
                        aria-label={localize('Payment service')}
                        data-testid='payments-service-switch'
                    >
                        <button
                            aria-checked={paymentService === 'payment_agent'}
                            className={`payments-service-switch__option${
                                paymentService === 'payment_agent' ? ' payments-service-switch__option--active' : ''
                            }`}
                            data-testid='service-option-payment-agent'
                            role='radio'
                            type='button'
                            onClick={() => setPaymentService('payment_agent')}
                        >
                            <ShieldCheck aria-hidden='true' size={20} />
                            <span>
                                <strong>{localize('Payment Agent')}</strong>
                                <small>{localize('Deriv-listed agents')}</small>
                            </span>
                        </button>
                        <button
                            aria-checked={paymentService === 'mobile_services'}
                            className={`payments-service-switch__option${
                                paymentService === 'mobile_services' ? ' payments-service-switch__option--active' : ''
                            }`}
                            data-testid='service-option-mobile-services'
                            role='radio'
                            type='button'
                            onClick={() => setPaymentService('mobile_services')}
                        >
                            <Smartphone aria-hidden='true' size={20} />
                            <span>
                                <strong>{localize('Mobile Services')}</strong>
                                <small>{localize('Mobile Payments')}</small>
                            </span>
                        </button>
                    </div>
                )}

                {canDisconnectPayment && (
                    <div className='payments-permission-row' data-testid='payments-permission-row'>
                        <span>
                            <ShieldCheck aria-hidden='true' size={15} />
                            {localize('Payment permission is active for this session.')}
                        </span>
                        <button
                            data-testid='payments-permission-disconnect'
                            type='button'
                            onClick={handleDisconnectPaymentPermission}
                        >
                            {localize('Disconnect payment permission')}
                        </button>
                    </div>
                )}

                {paymentService === 'payment_agent' && (
                    <>
                        <div className='payments-mode-tabs' role='tablist' aria-label={localize('Payment action')}>
                            <button
                                aria-controls='payments-panel-deposit'
                                aria-selected={paymentMode === 'deposit'}
                                className={paymentMode === 'deposit' ? 'payments-mode-tabs__active' : ''}
                                id='payments-tab-deposit'
                                role='tab'
                                type='button'
                                onClick={() => selectPaymentMode('deposit')}
                            >
                                <WalletCards aria-hidden='true' size={18} />
                                {localize('Deposit')}
                            </button>
                            <button
                                aria-controls='payments-panel-withdraw'
                                aria-selected={paymentMode === 'withdraw'}
                                className={paymentMode === 'withdraw' ? 'payments-mode-tabs__active' : ''}
                                id='payments-tab-withdraw'
                                role='tab'
                                type='button'
                                onClick={() => selectPaymentMode('withdraw')}
                            >
                                <CheckCircle2 aria-hidden='true' size={18} />
                                {localize('Withdraw')}
                            </button>
                        </div>

                        {status && (
                            <div className={`payments-status payments-status--${status.tone}`}>
                                <span>{status.text}</span>
                                {needsPaymentReconnect && (
                                    <button type='button' onClick={reconnectWithPaymentPermission}>
                                        {localize('Reconnect with payment permission')}
                                    </button>
                                )}
                            </div>
                        )}

                        {paymentMode === 'deposit' && (
                            <div
                                aria-labelledby='payments-tab-deposit'
                                className='payments-mode-content'
                                id='payments-panel-deposit'
                                role='tabpanel'
                            >
                                <div className='payments-flow-card payments-flow-card--deposit'>
                                    {activeAgent ? (
                                        <>
                                            {renderAgentWorkspaceHeader()}
                                            <div className='payments-agent-workspace'>
                                                {renderAgentDetails()}
                                                <aside className='payments-action-panel'>
                                                    <div className='payments-panel__header'>
                                                        <div>
                                                            <h2>{localize('Deposit')}</h2>
                                                            <p>
                                                                {localize(
                                                                    'Share the nickname shown above with this agent.'
                                                                )}
                                                            </p>
                                                        </div>
                                                        <WalletCards aria-hidden='true' size={22} />
                                                    </div>
                                                    <div className='payments-note'>
                                                        <Info aria-hidden='true' size={18} />
                                                        <span>
                                                            {depositEnabled
                                                                ? localize(
                                                                      'Contact the selected agent, agree on the local payment method and fee, then share your Deriv nickname. The agent uses that nickname to send the deposit to your Deriv wallet.'
                                                                  )
                                                                : localize(
                                                                      'Deriv has disabled payment-agent deposits for this account.'
                                                                  )}
                                                        </span>
                                                    </div>
                                                </aside>
                                            </div>
                                        </>
                                    ) : (
                                        renderAgentList()
                                    )}
                                </div>
                            </div>
                        )}

                        {paymentMode === 'withdraw' && (
                            <div
                                aria-labelledby='payments-tab-withdraw'
                                className='payments-mode-content'
                                id='payments-panel-withdraw'
                                role='tabpanel'
                            >
                                <div className='payments-flow-card payments-flow-card--withdraw'>
                                    {activeAgent ? (
                                        <>
                                            {renderAgentWorkspaceHeader()}
                                            <div className='payments-agent-workspace'>
                                                {renderAgentDetails()}
                                                <aside className='payments-action-panel'>
                                                    <div className='payments-panel__header'>
                                                        <div>
                                                            <h2>{localize('Withdraw')}</h2>
                                                            <p>{localize('Enter the amount, verify, and confirm.')}</p>
                                                        </div>
                                                        <Mail aria-hidden='true' size={22} />
                                                    </div>
                                                    <div
                                                        className='payments-withdraw-steps'
                                                        aria-label={localize('Withdrawal steps')}
                                                    >
                                                        <span className='payments-withdraw-steps__item payments-withdraw-steps__item--active'>
                                                            {localize('1. Amount')}
                                                        </span>
                                                        <span
                                                            className={`payments-withdraw-steps__item${
                                                                hasRequestedWithdrawCode
                                                                    ? ' payments-withdraw-steps__item--active'
                                                                    : ''
                                                            }`}
                                                        >
                                                            {localize('2. Code')}
                                                        </span>
                                                        <span
                                                            className={`payments-withdraw-steps__item${
                                                                withdrawReceipt
                                                                    ? ' payments-withdraw-steps__item--active'
                                                                    : ''
                                                            }`}
                                                        >
                                                            {localize('3. Track')}
                                                        </span>
                                                    </div>
                                                    <div className='payments-selected-agent'>
                                                        <span>{localize('Selected agent')}</span>
                                                        <strong>{getAgentName(activeAgent)}</strong>
                                                        {agentBounds.min || agentBounds.max ? (
                                                            <small>
                                                                {localize('Limits')}: {agentBounds.min || 0} -{' '}
                                                                {agentBounds.max || localize('No max')}{' '}
                                                                {account?.currency || ''}
                                                            </small>
                                                        ) : null}
                                                    </div>
                                                    {!withdrawEnabled && (
                                                        <div className='payments-note'>
                                                            <Info aria-hidden='true' size={18} />
                                                            <span>
                                                                {localize(
                                                                    'Deriv has disabled payment-agent withdrawals for this account.'
                                                                )}
                                                            </span>
                                                        </div>
                                                    )}
                                                    <input
                                                        aria-describedby={
                                                            withdrawAmountError
                                                                ? 'payments-withdraw-amount-error'
                                                                : undefined
                                                        }
                                                        aria-invalid={Boolean(withdrawAmountError)}
                                                        className='payments-input'
                                                        disabled={isWithdrawalInFlight}
                                                        inputMode='decimal'
                                                        value={withdrawAmount}
                                                        placeholder={`${localize('Amount')} ${account?.currency || ''}`.trim()}
                                                        onChange={event => {
                                                            setWithdrawAmount(event.target.value);
                                                            setWithdrawAmountError('');
                                                            setWithdrawCode('');
                                                            setWithdrawChallenge(null);
                                                            setHasRequestedWithdrawCode(false);
                                                        }}
                                                        onBlur={() =>
                                                            setWithdrawAmountError(
                                                                validatePaymentAmount(withdrawAmount, activeAgent)
                                                            )
                                                        }
                                                    />
                                                    {withdrawAmountError && (
                                                        <p
                                                            className='payments-field-error'
                                                            id='payments-withdraw-amount-error'
                                                            role='alert'
                                                        >
                                                            {withdrawAmountError}
                                                        </p>
                                                    )}
                                                    <button
                                                        className='payments-secondary-button'
                                                        type='button'
                                                        disabled={
                                                            !account ||
                                                            !withdrawEnabled ||
                                                            !isWithdrawAmountValid ||
                                                            isRequestingCode ||
                                                            isWithdrawalInFlight
                                                        }
                                                        onClick={requestCode}
                                                    >
                                                        {isRequestingCode
                                                            ? localize('Requesting...')
                                                            : localize('Request verification code')}
                                                    </button>
                                                    <input
                                                        aria-label={localize('Withdrawal verification code')}
                                                        className='payments-input'
                                                        disabled={isWithdrawalInFlight}
                                                        inputMode='numeric'
                                                        maxLength={6}
                                                        value={withdrawCode}
                                                        placeholder={localize('6-digit verification code')}
                                                        onChange={event =>
                                                            setWithdrawCode(
                                                                event.target.value.replace(/\D/g, '').slice(0, 6)
                                                            )
                                                        }
                                                    />
                                                    <button
                                                        className='payments-primary-button'
                                                        type='button'
                                                        disabled={
                                                            !account ||
                                                            !withdrawEnabled ||
                                                            !hasRequestedWithdrawCode ||
                                                            !isWithdrawAmountValid ||
                                                            !isWithdrawCodeValid ||
                                                            isSubmittingWithdrawal ||
                                                            isWithdrawalInFlight
                                                        }
                                                        onClick={submitWithdrawal}
                                                    >
                                                        {isSubmittingWithdrawal
                                                            ? localize('Submitting...')
                                                            : localize('Confirm withdrawal')}
                                                    </button>
                                                    {withdrawReceipt && (
                                                        <div className='payments-receipt'>
                                                            <div>
                                                                <span>{localize('Payment agent')}</span>
                                                                <strong>
                                                                    {withdrawReceipt.agentName} (
                                                                    {withdrawReceipt.agentId})
                                                                </strong>
                                                            </div>
                                                            <div>
                                                                <span>{localize('Amount')}</span>
                                                                <strong>
                                                                    {withdrawReceipt.amount} {withdrawReceipt.currency}
                                                                </strong>
                                                            </div>
                                                            <div>
                                                                <span>{localize('Request ID')}</span>
                                                                <strong>{withdrawReceipt.requestId}</strong>
                                                            </div>
                                                            <div>
                                                                <span>{localize('Withdrawal status')}</span>
                                                                <strong>{withdrawReceipt.status}</strong>
                                                            </div>
                                                            {withdrawReceipt.transactionId && (
                                                                <div>
                                                                    <span>{localize('Deriv transaction ID')}</span>
                                                                    <strong>{withdrawReceipt.transactionId}</strong>
                                                                </div>
                                                            )}
                                                            <small>
                                                                {withdrawalStatus === 'complete'
                                                                    ? localize(
                                                                          'Deriv confirmed that the wallet transfer reached this payment agent. Contact the selected agent for the separate off-platform settlement.'
                                                                      )
                                                                    : localize(
                                                                          'This is a tracked request, not proof of completion. Do not submit it again while the status is pending.'
                                                                      )}
                                                            </small>
                                                            <button
                                                                className='payments-secondary-button'
                                                                type='button'
                                                                disabled={!account || isCheckingWithdrawal}
                                                                onClick={checkWithdrawal}
                                                            >
                                                                {isCheckingWithdrawal
                                                                    ? localize('Checking...')
                                                                    : localize('Check status')}
                                                            </button>
                                                            <button
                                                                className='payments-screenshot-button'
                                                                type='button'
                                                                disabled={!account || !withdrawReceipt.requestId}
                                                                onClick={downloadWithdrawalScreenshot}
                                                            >
                                                                <Camera aria-hidden='true' size={16} />
                                                                <Download aria-hidden='true' size={16} />
                                                                {withdrawalStatus === 'complete'
                                                                    ? localize('Download withdrawal proof')
                                                                    : localize('Download request receipt')}
                                                            </button>
                                                        </div>
                                                    )}
                                                </aside>
                                            </div>
                                        </>
                                    ) : (
                                        renderAgentList()
                                    )}
                                </div>
                            </div>
                        )}

                        {statistics && (
                            <div className='payments-footer-note'>
                                {localize(
                                    'Agent directory refreshed from Deriv. Available currencies and countries depend on Deriv availability.'
                                )}
                            </div>
                        )}
                    </>
                )}

                {paymentService === 'mobile_services' && <MobilePaymentsPanel account={account} />}
            </div>
        </section>
    );
};

export default Payments;
