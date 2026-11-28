import { useCallback, useEffect, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import Button from '@/components/shared_ui/button';
import Input from '@/components/shared_ui/input/input';
import Text from '@/components/shared_ui/text';
import {
    type CopyTradingOverview,
    getCopyTradingOverview,
    joinTraderByCode,
    revokeCopySubscription,
    setCopierTraderName,
    setCopySubscriptionEnabled,
} from '@/services/copy-trading-service';
import { Localize, localize } from '@deriv-com/translations';
import CopierJournal from './copier-journal';
import CopyTradingGuidance from './copy-trading-guidance';

/** Stable short identifier for a copy relationship — derived from its DB id
 * so multiple traders/relationships can never be confused. */
const stableRelationshipTag = (id: string) =>
    `CP-${String(id || '').replace(/-/g, '').slice(0, 6).toUpperCase()}`;

/** Overview freshness cadence: sharing status and copy relationships stay
 * current without manual refreshes (visibility-gated, server-cheap). */
const OVERVIEW_REFRESH_MS = 30_000;

const CopierTab = observer(() => {
    const [overview, setOverview] = useState<CopyTradingOverview | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [busyId, setBusyId] = useState('');
    const [error, setError] = useState('');
    // Add-a-trader form: the copier's dedicated Trader Code input plus their
    // own trade-enabled Deriv token (validated + encrypted server-side), and
    // an OPTIONAL display name for the trader — never required for
    // authorization and editable later.
    const [traderCode, setTraderCode] = useState('');
    const [joinToken, setJoinToken] = useState('');
    const [traderName, setTraderName] = useState('');
    const [isJoining, setIsJoining] = useState(false);
    const [success, setSuccess] = useState('');
    // Per-relationship name editing — one relationship at a time, isolated
    // from every other trader and account.
    const [editingNameId, setEditingNameId] = useState('');
    const [editedName, setEditedName] = useState('');

    const refresh = useCallback(async () => {
        setError('');
        try {
            setOverview(await getCopyTradingOverview());
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('Copy trading could not be loaded.'));
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    // Keep the overview live: a trader pausing/resuming sharing or any
    // relationship change reflects without a manual reload (visible view
    // only), so the copier never acts on stale trader state.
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

    const join = async () => {
        if (!traderCode.trim()) {
            setError(localize('Enter the trader code you want to copy.'));
            return;
        }
        if (!joinToken.trim()) {
            setError(localize('Enter your trade-enabled Deriv token.'));
            return;
        }
        setIsJoining(true);
        setError('');
        setSuccess('');
        try {
            await joinTraderByCode(traderCode.trim().toUpperCase(), joinToken.trim(), traderName.trim());
            setTraderCode('');
            setJoinToken('');
            setTraderName('');
            setSuccess(
                localize(
                    'Trader added. Their accepted trades copy to the matching account automatically — demo trades to your demo, real trades to your real — while their sharing stays on.'
                )
            );
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The trader could not be added.'));
        } finally {
            setIsJoining(false);
        }
    };

    const saveName = async (subscriptionId: string) => {
        setBusyId(subscriptionId);
        setError('');
        try {
            await setCopierTraderName(subscriptionId, editedName.trim());
            setEditingNameId('');
            setEditedName('');
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('The trader name could not be updated.'));
        } finally {
            setBusyId('');
        }
    };

    const toggle = async (id: string, enabled: boolean) => {
        setBusyId(id);
        setError('');
        try {
            await setCopySubscriptionEnabled(id, enabled);
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('Copying could not be updated.'));
        } finally {
            setBusyId('');
        }
    };

    const revoke = async (id: string) => {
        if (!window.confirm(localize('Remove this trader? Copying stops and the connection is fully deleted.')))
            return;
        setBusyId(id);
        setError('');
        try {
            await revokeCopySubscription(id);
            await refresh();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : localize('Copy access could not be removed.'));
        } finally {
            setBusyId('');
        }
    };

    const subscriptions = overview?.copying || [];

    return (
        <div className='copy-trading__tab-content'>
            <CopyTradingGuidance
                title='How copying works'
                body='Add a trader with their trader code plus a trade-enabled Deriv token for your own account — Deriv itself executes every copied trade with that token through its official bulk-purchase API, so it cannot be skipped; it is encrypted immediately and is never visible to anyone, not even the trader. Account types always match: when the trader trades on demo, your demo account copies; when they trade on real, your real account copies — never a mix. You can pause or remove each connection at any time; removal fully deletes it, so you can re-add the trader later without stale state.'
            />

            {error && (
                <Text as='p' size='xs' className='copy-trading__error'>
                    {error}
                </Text>
            )}

            <section className='copy-trading__section'>
                <Text as='h3' size='m' weight='bold' className='copy-trading__section-title'>
                    <Localize i18n_default_text='Add a trader' />
                </Text>
                <div className='copy-trading__form'>
                    <div className='copy-trading__form-row'>
                        <Input
                            type='text'
                            label={localize('Trader code')}
                            value={traderCode}
                            onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                                setTraderCode(event.target.value.toUpperCase())
                            }
                            placeholder={localize('The code the trader shared with you')}
                            maxLength={16}
                            className='copy-trading__input'
                        />
                        <Input
                            type='password'
                            autoComplete='new-password'
                            label={localize('Your trade-enabled Deriv token')}
                            value={joinToken}
                            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setJoinToken(event.target.value)}
                            placeholder={localize('Paste once — encrypted immediately')}
                            className='copy-trading__input'
                        />
                        <Input
                            type='text'
                            label={localize('Trader name (optional)')}
                            value={traderName}
                            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setTraderName(event.target.value)}
                            placeholder={localize('A label only you can see')}
                            maxLength={60}
                            className='copy-trading__input'
                        />
                        <Text as='p' size='xs' className='copy-trading__muted'>
                            <Localize i18n_default_text='Required by Deriv: copied trades are placed into your account with your own trade token. It is encrypted on the server and never shown again — the trader only ever sees their own code working. The name is optional and editable anytime.' />
                        </Text>
                    </div>
                    <div className='copy-trading__form-actions'>
                        <Button
                            text={localize('Start copying this trader')}
                            onClick={join}
                            is_loading={isJoining}
                            is_disabled={isJoining}
                            primary
                        />
                    </div>
                    {success && (
                        <Text as='p' size='xs' className='copy-trading__success'>
                            {success}
                        </Text>
                    )}
                </div>
            </section>

            <section className='copy-trading__section'>
                <Text as='h3' size='m' weight='bold' className='copy-trading__section-title'>
                    <Localize i18n_default_text='Traders I copy' />
                </Text>
                {isLoading && subscriptions.length === 0 ? (
                    <div className='copy-trading__empty'>
                        <Text as='p' size='xs' className='copy-trading__empty-text'>
                            <Localize i18n_default_text='Loading your copy relationships…' />
                        </Text>
                    </div>
                ) : subscriptions.length === 0 ? (
                    <div className='copy-trading__empty'>
                        <Text as='p' size='xs' className='copy-trading__empty-text'>
                            <Localize i18n_default_text='You are not copying a trader yet. Add a trader above with their trader code and your trade-enabled Deriv token to start copying them.' />
                        </Text>
                    </div>
                ) : (
                    <div className='copy-trading__relationship-list'>
                        {subscriptions.map((subscription, index) => {
                            const active = subscription.status === 'approved' && subscription.is_enabled;
                            // The trader has paused sharing — copying is set up
                            // but nothing mirrors until they switch it back on.
                            const traderPaused =
                                active && subscription.trader_sharing_enabled === false;
                            return (
                                <div className='copy-trading__relationship' key={subscription.id}>
                                    <div>
                                        <Text as='strong' size='xs'>
                                            {localize('Trader #{{number}}', { number: index + 1 })}
                                            {' · '}
                                            {subscription.trader_name || subscription.trader_code}
                                        </Text>
                                        <Text as='p' size='xs' className='copy-trading__muted'>
                                            {`${subscription.copier_account_type.toUpperCase()} · ${subscription.copier_currency}`}
                                        </Text>
                                        <span className='copy-trading__account-tag' title={subscription.id}>
                                            {stableRelationshipTag(subscription.id)}
                                        </span>
                                    </div>
                                    {editingNameId === subscription.id ? (
                                        <div className='copy-trading__name-edit'>
                                            <Input
                                                type='text'
                                                label={localize('Trader name')}
                                                value={editedName}
                                                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                                                    setEditedName(event.target.value)
                                                }
                                                placeholder={localize('Leave empty to use the trader’s public name')}
                                                maxLength={60}
                                                className='copy-trading__input'
                                            />
                                            <div className='copy-trading__relationship-actions'>
                                                <Button
                                                    text={localize('Save name')}
                                                    onClick={() => saveName(subscription.id)}
                                                    is_loading={busyId === subscription.id}
                                                    primary
                                                />
                                                <Button
                                                    text={localize('Cancel')}
                                                    onClick={() => {
                                                        setEditingNameId('');
                                                        setEditedName('');
                                                    }}
                                                    is_disabled={busyId === subscription.id}
                                                    secondary
                                                />
                                            </div>
                                        </div>
                                    ) : (
                                        <div className='copy-trading__relationship-actions'>
                                            <span
                                                className={classNames('copy-trading__status-badge', {
                                                    'copy-trading__status-badge--active': active && !traderPaused,
                                                    'copy-trading__status-badge--inactive': !active || traderPaused,
                                                })}
                                            >
                                                {traderPaused
                                                    ? localize('Trader sharing paused')
                                                    : active
                                                      ? localize('Copying')
                                                      : subscription.status === 'approved'
                                                        ? localize('Paused')
                                                        : localize(subscription.status)}
                                            </span>
                                            {subscription.status === 'approved' && (
                                                <Button
                                                    text={subscription.is_enabled ? localize('Pause') : localize('Resume')}
                                                    onClick={() => toggle(subscription.id, !subscription.is_enabled)}
                                                    is_loading={busyId === subscription.id}
                                                    secondary={subscription.is_enabled}
                                                    primary={!subscription.is_enabled}
                                                />
                                            )}
                                            <Button
                                                text={localize('Edit name')}
                                                onClick={() => {
                                                    setEditingNameId(subscription.id);
                                                    setEditedName(subscription.copier_trader_name || '');
                                                }}
                                                is_disabled={busyId === subscription.id}
                                                secondary
                                            />
                                            <Button
                                                text={localize('Remove')}
                                                onClick={() => revoke(subscription.id)}
                                                is_disabled={busyId === subscription.id}
                                                secondary
                                            />
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>

            {overview && <CopierJournal copying={overview.copying} />}
        </div>
    );
});

export default CopierTab;
