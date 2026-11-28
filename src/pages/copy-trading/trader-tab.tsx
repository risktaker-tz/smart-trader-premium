import React, { useCallback, useEffect, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import Button from '@/components/shared_ui/button';
import Input from '@/components/shared_ui/input/input';
import Text from '@/components/shared_ui/text';
import {
    type CopyTradingBalance,
    type CopyTradingOverview,
    createTraderProfile,
    getCopierAccountBalances,
    getCopyTradingOverview,
    getTraderExecutionStatus,
    registerTraderExecutionToken,
    registerCopierToken,
    removeCopierToken,
    setCopierCredentialEnabled,
    setTraderSharingEnabled,
    updateTraderCode,
} from '@/services/copy-trading-service';
import { LabelPairedCopySmRegularIcon } from '@deriv/quill-icons/LabelPaired';
import { Localize, localize } from '@deriv-com/translations';
import CopyTradingGuidance from './copy-trading-guidance';
import CopyTradingJournal from './copy-trading-journal';

const TRADER_CODE_PATTERN = /^[A-Z0-9]{8,16}$/;

/** Overview freshness cadence: sharing state, balances, and the copier list
 * stay current without manual refreshes (visibility-gated, server-cheap). */
const OVERVIEW_REFRESH_MS = 30_000;

/** Stable short identifier for a copy account — derived from its DB id so
 * multiple accounts/tokens can never be confused, independent of list order. */
const stableAccountTag = (prefix: string, id: string) =>
    `${prefix}-${String(id || '').replace(/-/g, '').slice(0, 6).toUpperCase()}`;

const TraderTab = observer(() => {
    const [overview, setOverview] = useState<CopyTradingOverview | null>(null);
    const [displayName, setDisplayName] = useState('');
    const [copierToken, setCopierToken] = useState('');
    const [executionToken, setExecutionToken] = useState('');
    const [executionReady, setExecutionReady] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [busyId, setBusyId] = useState('');
    const [error, setError] = useState('');
    const [copied, setCopied] = useState(false);
    // Trader code show/hide + change controls (the code stays masked until
    // the trader explicitly reveals it).
    const [isCodeVisible, setIsCodeVisible] = useState(false);
    const [isChangingCode, setIsChangingCode] = useState(false);
    const [nextCode, setNextCode] = useState('');
    // Balance metadata per credential id — fetched for authorized copy
    // accounts whose token permits the balance read.
    const [balances, setBalances] = useState<Record<string, CopyTradingBalance>>({});

    const refresh = useCallback(async () => {
        setError('');
        try {
            const nextOverview = await getCopyTradingOverview();
            setOverview(nextOverview);
            setExecutionReady(false);
            const executionStatus = await getTraderExecutionStatus();
            setExecutionReady(executionStatus.execution_token_registered === true);
            // Balances load after the overview so they never block the UI;
            // a failed balance read degrades to 'unavailable' per account.
            if (nextOverview.copier_credentials.length) {
                try {
                    const nextBalances = await getCopierAccountBalances();
                    const byId: Record<string, CopyTradingBalance> = {};
                    nextBalances.forEach(item => {
                        byId[item.credential_id] = item;
                    });
                    setBalances(byId);
                } catch {
                    setBalances({});
                }
            } else {
                setBalances({});
            }
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('Copy trading could not be loaded.'));
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    // Keep the overview live: pausing/resuming sharing, balance changes, and
    // credential updates reflect within seconds of switching back to this
    // view, never stale while the tab stays open and visible.
    useEffect(() => {
        const timer = setInterval(() => {
            try {
                if (document.visibilityState === 'hidden') return;
            } catch {
                // Environments without visibilityState just refresh.
            }
            void refresh();
        }, OVERVIEW_REFRESH_MS);
        return () => clearInterval(timer);
    }, [refresh]);

    const createProfile = async () => {
        setIsLoading(true);
        setError('');
        try {
            await createTraderProfile(displayName);
            setDisplayName('');
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('Sharing could not be enabled.'));
            setIsLoading(false);
        }
    };

    const toggleSharing = async () => {
        if (!overview?.profile) return;
        setIsLoading(true);
        setError('');
        try {
            await setTraderSharingEnabled(!overview.profile.is_enabled);
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('Sharing could not be updated.'));
            setIsLoading(false);
        }
    };

    const registerToken = async () => {
        if (!copierToken.trim()) {
            setError(localize("Enter the copier's trade-enabled Deriv token."));
            return;
        }
        setIsLoading(true);
        setError('');
        try {
            await registerCopierToken(copierToken.trim());
            setCopierToken('');
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('Copier access could not be registered.'));
            setIsLoading(false);
        }
    };

    const registerExecutionToken = async () => {
        if (!executionToken.trim()) return;
        setIsLoading(true);
        setError('');
        try {
            await registerTraderExecutionToken(executionToken.trim());
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('Trader PAT could not be registered.'));
        } finally {
            setExecutionToken('');
            setIsLoading(false);
        }
    };

    const toggleCredential = async (id: string, enabled: boolean) => {
        setBusyId(id);
        setError('');
        try {
            await setCopierCredentialEnabled(id, enabled);
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('Copying could not be updated.'));
        } finally {
            setBusyId('');
        }
    };

    const removeToken = async (id: string) => {
        if (!window.confirm(localize('Remove this copier account? Its trades will no longer copy yours.'))) return;
        setBusyId(id);
        setError('');
        try {
            await removeCopierToken(id);
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('Copier access could not be removed.'));
        } finally {
            setBusyId('');
        }
    };

    const copyCode = async () => {
        if (!overview?.profile?.public_code) return;
        await navigator.clipboard.writeText(overview.profile.public_code);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
    };

    const changeCode = async () => {
        const requested = nextCode.trim().toUpperCase();
        if (requested && !TRADER_CODE_PATTERN.test(requested)) {
            setError(localize('Trader codes use 8 to 16 letters and numbers.'));
            return;
        }
        setIsLoading(true);
        setError('');
        try {
            await updateTraderCode(requested);
            setNextCode('');
            setIsChangingCode(false);
            setIsCodeVisible(false);
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The trader code could not be changed.'));
            setIsLoading(false);
        }
    };

    return (
        <div className='copy-trading__tab-content'>
            <CopyTradingGuidance
                title='How sharing works'
                body='Turn sharing on, then paste the trade-enabled Deriv token that each copier privately shares with you. Every registered account copies your trades automatically while sharing stays on — no extra approval step. Tokens are encrypted immediately and are never displayed again.'
            />

            <section className='copy-trading__section'>
                <Text as='h3' size='m' weight='bold' className='copy-trading__section-title'>
                    <Localize i18n_default_text='Share my trades' />
                </Text>
                {error && (
                    <Text as='p' size='xs' className='copy-trading__error copy-trading__error--panel'>
                        {error}
                    </Text>
                )}
                {!overview?.profile ? (
                    <div className='copy-trading__form'>
                        <div className='copy-trading__form-row'>
                            <Input
                                type='text'
                                label={localize('Public trader name')}
                                value={displayName}
                                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                                    setDisplayName(event.target.value)
                                }
                                placeholder={localize('The name copiers will see')}
                                className='copy-trading__input'
                            />
                            <Text as='p' size='xs' className='copy-trading__muted'>
                                <Localize i18n_default_text='This is your public copy-trading name, not your Deriv login.' />
                            </Text>
                        </div>
                        <div className='copy-trading__form-actions'>
                            <Button
                                text={localize('Create trader code and start sharing')}
                                onClick={createProfile}
                                is_loading={isLoading}
                                primary
                            />
                        </div>
                    </div>
                ) : (
                    <div className='copy-trading__access-panel'>
                        <div>
                            <Text as='span' size='xs' className='copy-trading__muted'>
                                <Localize i18n_default_text='Your trader code' />
                            </Text>
                            <div className='copy-trading__code-row'>
                                <Text as='strong' size='m' className='copy-trading__code'>
                                    {isCodeVisible ? overview.profile.public_code : '\u2022\u2022\u2022\u2022 \u2022\u2022\u2022\u2022 \u2022\u2022\u2022\u2022'}
                                </Text>
                                <button
                                    className='copy-trading__copy-btn'
                                    onClick={() => setIsCodeVisible(visible => !visible)}
                                    aria-label={isCodeVisible ? localize('Hide trader code') : localize('Show trader code')}
                                    title={isCodeVisible ? localize('Hide trader code') : localize('Show trader code')}
                                >
                                    {isCodeVisible ? localize('Hide') : localize('Show')}
                                </button>
                                {isCodeVisible && (
                                    <button
                                        className='copy-trading__copy-btn'
                                        onClick={copyCode}
                                        aria-label={localize('Copy trader code')}
                                        title={localize('Copy trader code')}
                                    >
                                        <LabelPairedCopySmRegularIcon fill='var(--text-general)' width={18} height={18} />
                                    </button>
                                )}
                                {isCodeVisible && copied && (
                                    <Text as='span' size='xs'>
                                        <Localize i18n_default_text='Copied' />
                                    </Text>
                                )}
                            </div>
                        </div>
                        <div className='copy-trading__access-actions'>
                            <span
                                className={classNames('copy-trading__status-badge', {
                                    'copy-trading__status-badge--active': overview.profile.is_enabled,
                                    'copy-trading__status-badge--inactive': !overview.profile.is_enabled,
                                })}
                            >
                                {overview.profile.is_enabled ? localize('Sharing on') : localize('Paused')}
                            </span>
                            <Button
                                text={localize('Change code')}
                                onClick={() => setIsChangingCode(changing => !changing)}
                                is_disabled={isLoading}
                                secondary
                            />
                            <Button
                                text={
                                    overview.profile.is_enabled ? localize('Pause sharing') : localize('Resume sharing')
                                }
                                onClick={toggleSharing}
                                is_loading={isLoading}
                                secondary={overview.profile.is_enabled}
                                primary={!overview.profile.is_enabled}
                            />
                        </div>
                        {isChangingCode && (
                            <div className='copy-trading__code-change'>
                                <div className='copy-trading__form-row'>
                                    <Input
                                        type='text'
                                        label={localize('New trader code (optional)')}
                                        value={nextCode}
                                        onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                                            setNextCode(event.target.value.toUpperCase())
                                        }
                                        placeholder={localize('Leave empty to auto-generate')}
                                        maxLength={16}
                                        className='copy-trading__input'
                                    />
                                    <Text as='p' size='xs' className='copy-trading__muted'>
                                        <Localize i18n_default_text='The previous code stops working for new copiers immediately. Existing copy accounts are not affected.' />
                                    </Text>
                                </div>
                                <div className='copy-trading__form-actions'>
                                    <Button
                                        text={nextCode.trim() ? localize('Save new code') : localize('Generate new code')}
                                        onClick={changeCode}
                                        is_loading={isLoading}
                                        is_disabled={isLoading}
                                        primary
                                    />
                                    <Button
                                        text={localize('Cancel')}
                                        onClick={() => {
                                            setIsChangingCode(false);
                                            setNextCode('');
                                        }}
                                        is_disabled={isLoading}
                                        secondary
                                    />
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </section>

            {overview?.profile && (
                <section className='copy-trading__section'>
                    <Text as='h3' size='m' weight='bold' className='copy-trading__section-title'>
                        <Localize i18n_default_text='Shared purchase setup' />
                    </Text>
                    <Text as='p' size='xs' className='copy-trading__muted'>
                        {executionReady ? localize('Trader PAT registered securely.') : localize('Register your own trade-enabled PAT for this signed-in trader account before trading with sharing on.')}
                    </Text>
                    <Text as='p' size='xs' className='copy-trading__muted'>
                        <Localize i18n_default_text='The trader and up to 99 copiers submit each stake-based contract in one Deriv request, even when copiers are offline. Deriv can return partial failures; identical execution spots are not guaranteed. No independent fallback purchase is sent. Refresh other trading tabs after registering your PAT.' />
                    </Text>
                    <div className='copy-trading__form'>
                        <Input type='password' autoComplete='new-password'
                            label={localize('Your trader trade-enabled PAT')}
                            value={executionToken}
                            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setExecutionToken(event.target.value)}
                            className='copy-trading__input' />
                        <Button text={localize('Register trader PAT')} onClick={registerExecutionToken}
                            is_loading={isLoading} is_disabled={!executionToken.trim() || isLoading} primary />
                    </div>
                </section>
            )}

            {overview?.profile && (
                <section className='copy-trading__section'>
                    <Text as='h3' size='m' weight='bold' className='copy-trading__section-title'>
                        <Localize i18n_default_text='Copy accounts' />
                    </Text>
                    <div className='copy-trading__form'>
                        <div className='copy-trading__form-row'>
                            <Input
                                type='password'
                                autoComplete='new-password'
                                label={localize("Copier's trade-enabled Deriv token")}
                                value={copierToken}
                                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                                    setCopierToken(event.target.value)
                                }
                                placeholder={localize('Paste once to register securely')}
                                className='copy-trading__input'
                            />
                            <Text as='p' size='xs' className='copy-trading__muted'>
                                <Localize i18n_default_text="The token identifies the copier's account, is encrypted on the server, and is cleared from this form after registration. Copying starts as soon as the token is registered." />
                            </Text>
                        </div>
                        <div className='copy-trading__form-actions'>
                            <Button
                                text={localize('Add copier account')}
                                onClick={registerToken}
                                is_loading={isLoading}
                                is_disabled={isLoading}
                                primary
                            />
                        </div>
                    </div>

                    {overview.copier_credentials.length === 0 ? (
                        <div className='copy-trading__empty'>
                            <Text as='p' size='xs' className='copy-trading__empty-text'>
                                <Localize i18n_default_text='No copier accounts have been added yet.' />
                            </Text>
                        </div>
                    ) : (
                        <div className='copy-trading__relationship-list'>
                            {overview.copier_credentials.map((credential, index) => {
                                const balance = balances[credential.id];
                                return (
                                    <div className='copy-trading__relationship' key={credential.id}>
                                        <div>
                                            <Text as='strong' size='xs'>
                                                {localize('Copy account #{{number}}', { number: index + 1 })}
                                                {' · '}
                                                {credential.copier_loginid}
                                            </Text>
                                            <Text as='p' size='xs' className='copy-trading__muted'>
                                                {`${credential.copier_account_type.toUpperCase()} · ${credential.copier_currency}`}
                                            </Text>
                                            <span className='copy-trading__account-tag' title={credential.id}>
                                                {stableAccountTag('CA', credential.id)}
                                            </span>
                                            <div className='copy-trading__balance'>
                                                <Text as='p' size='xs' className='copy-trading__balance-text'>
                                                    {balance?.status === 'ok'
                                                        ? localize('Balance: {{amount}} {{currency}}', {
                                                              amount: Number(balance.balance ?? 0).toLocaleString(
                                                                  undefined,
                                                                  { maximumFractionDigits: 2 }
                                                              ),
                                                              currency: balance.currency,
                                                          })
                                                        : balance?.status === 'permission_unavailable'
                                                          ? localize(
                                                                'Balance unavailable — the account token has no balance permission.'
                                                            )
                                                          : localize('Balance unavailable.')}
                                                </Text>
                                            </div>
                                        </div>
                                        <div className='copy-trading__relationship-actions'>
                                            <span
                                                className={classNames('copy-trading__status-badge', {
                                                    'copy-trading__status-badge--active': credential.is_enabled,
                                                    'copy-trading__status-badge--inactive': !credential.is_enabled,
                                                })}
                                            >
                                                {credential.is_enabled
                                                    ? localize('Copying')
                                                    : localize('Paused')}
                                            </span>
                                            <Button
                                                text={credential.is_enabled ? localize('Pause') : localize('Resume')}
                                                onClick={() => toggleCredential(credential.id, !credential.is_enabled)}
                                                is_loading={busyId === credential.id}
                                                secondary={credential.is_enabled}
                                                primary={!credential.is_enabled}
                                            />
                                            <Button
                                                text={localize('Remove')}
                                                onClick={() => removeToken(credential.id)}
                                                is_disabled={busyId === credential.id}
                                                secondary
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>
            )}

            {overview?.profile && (
                <CopyTradingJournal credentials={overview.copier_credentials} />
            )}
        </div>
    );
});

export default TraderTab;
