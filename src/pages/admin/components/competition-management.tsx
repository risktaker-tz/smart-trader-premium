import React, { useEffect, useMemo, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { botNotification } from '@/components/bot-notification/bot-notification';
import Button from '@/components/shared_ui/button';
import Text from '@/components/shared_ui/text';
import {
    clearCompetitionRecords,
    exportCompetitionWinners,
    fetchAdminCompetitionConfig,
    fetchAdminCompetitionParticipants,
    finalizeCompetitionWinners,
    saveCompetitionAdminConfig,
    setCompetitionParticipantStatus,
    TAdminCompetitionParticipant,
    TCompetitionAdminConfig,
    TCompetitionParticipantStatus,
    TCompetitionPrize,
    TCompetitionStatus,
    TCompetitionUnit,
} from '@/utils/supabase/competitions';
import { localize } from '@deriv-com/translations';
import '../admin.scss';

const DEFAULT_TERMS =
    'Competition is strictly for real Deriv accounts. Demo accounts are not eligible. By joining, the participant agrees that SMART TRADERS may review real-account trading activity for fair ranking. The first qualifying trade after signup locks the starting balance. Deposits after the starting balance is locked cause automatic disqualification. Withdrawals are allowed and reduce the growth calculation.';

type TDescriptionPreset = {
    id: string;
    label: string;
    status: TCompetitionStatus;
    description: string;
};

const DESCRIPTION_PRESETS: TDescriptionPreset[] = [
    {
        id: 'disabled-preparing',
        label: 'Closed / preparing next challenge',
        status: 'disabled',
        description:
            'Competitions are currently closed. We are preparing the next trading challenge and will announce it here once registration opens.',
    },
    {
        id: 'disabled-no-live-event',
        label: 'No live competition',
        status: 'disabled',
        description:
            'There is no live competition at the moment. Please check this page again for the next official SMART TRADERS challenge.',
    },
    {
        id: 'disabled-maintenance',
        label: 'Paused / improving rewards',
        status: 'disabled',
        description:
            'Competitions are temporarily paused while we prepare a better trading challenge experience, clear rules, and updated rewards.',
    },
    {
        id: 'scheduled-growth',
        label: 'Scheduled growth challenge',
        status: 'scheduled',
        description:
            'Registration is open for the next SMART TRADERS growth competition. Join with a real Deriv account before the start time and compete for the highest percentage growth during the competition period.',
    },
    {
        id: 'scheduled-short',
        label: 'Scheduled short challenge',
        status: 'scheduled',
        description:
            'Registration is open for the next SMART TRADERS short trading challenge. Join with a real Deriv account before the start time and aim for the strongest percentage growth before the timer ends.',
    },
    {
        id: 'scheduled-reward-race',
        label: 'Scheduled reward race',
        status: 'scheduled',
        description:
            'A new SMART TRADERS reward race has been scheduled. Register early, prepare your real account, and compete for the top leaderboard positions when the challenge begins.',
    },
    {
        id: 'active-growth',
        label: 'Live growth competition',
        status: 'active',
        description:
            'The SMART TRADERS growth competition is live. Join with a real Deriv account, trade during the competition period, and climb the leaderboard by growing your starting balance.',
    },
    {
        id: 'active-short',
        label: 'Live short challenge',
        status: 'active',
        description:
            'A SMART TRADERS short trading challenge is live. Join with a real Deriv account and compete for the available rewards by achieving the strongest percentage growth.',
    },
    {
        id: 'active-reward-race',
        label: 'Live reward race',
        status: 'active',
        description:
            'The SMART TRADERS reward race is live. Join with a real account, protect your locked starting balance, and aim for a top reward position.',
    },
    {
        id: 'closed-review',
        label: 'Closed / results review',
        status: 'closed',
        description:
            'This competition is closed. Rankings are being reviewed and eligible winners will be handled from the admin panel.',
    },
    {
        id: 'closed-winners-soon',
        label: 'Closed / winners soon',
        status: 'closed',
        description:
            'This competition has ended. Final results are being checked, and eligible winners will be contacted using the details provided during registration.',
    },
    {
        id: 'closed-results-final',
        label: 'Closed / final results',
        status: 'closed',
        description:
            'This competition is complete. Thank you to everyone who participated, and congratulations to the traders who reached the top positions.',
    },
    {
        id: 'cancelled-default',
        label: 'Cancelled competition',
        status: 'cancelled',
        description: 'This competition has been cancelled. Please wait for the next official SMART TRADERS competition announcement.',
    },
    {
        id: 'cancelled-rescheduled',
        label: 'Cancelled / rescheduling',
        status: 'cancelled',
        description:
            'This competition has been cancelled and will be rescheduled. A new launch notice will be shared once the next challenge is ready.',
    },
    {
        id: 'cancelled-fairness',
        label: 'Cancelled / fairness review',
        status: 'cancelled',
        description:
            'This competition has been cancelled to protect fairness for all traders. Please wait for the next official SMART TRADERS challenge.',
    },
];

const PUBLIC_COMPETITION_STATUSES: TCompetitionStatus[] = ['scheduled', 'active', 'closed'];

const getDescriptionPresetsForStatus = (status: TCompetitionStatus) =>
    DESCRIPTION_PRESETS.filter(preset => preset.status === status);

const findMatchingDescriptionPreset = (status: TCompetitionStatus, description?: string) =>
    getDescriptionPresetsForStatus(status).find(preset => preset.description === description);

const isPresetDescription = (description?: string) =>
    DESCRIPTION_PRESETS.some(preset => preset.description === description);

const toDatetimeLocal = (value?: string | null) => {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

const fromDatetimeLocal = (value: string) => (value ? new Date(value).toISOString() : null);

type TEditablePrize = Omit<TCompetitionPrize, 'prize_amount'> & {
    prize_amount: number | string;
};

type TEditableCompetitionConfig = Omit<TCompetitionAdminConfig, 'duration_value' | 'prize_positions' | 'prizes'> & {
    duration_value?: number | string;
    prize_positions?: number | string;
    prizes: TEditablePrize[];
};

const toBoundedNumber = (value: number | string | undefined, fallback: number, min: number, max?: number) => {
    const parsed = Number(value);
    const safeValue = Number.isFinite(parsed) ? parsed : fallback;
    return Math.min(Math.max(safeValue, min), max ?? safeValue);
};

const addDuration = (startsAt: string | null | undefined, unit?: TCompetitionUnit, durationValue?: number | string) => {
    if (!startsAt) return null;
    const date = new Date(startsAt);
    if (!Number.isFinite(date.getTime())) return null;
    const duration = Math.max(1, Number(durationValue || 1));

    if (unit === 'hourly') date.setHours(date.getHours() + duration);
    if (unit === 'daily') date.setDate(date.getDate() + duration);
    if (unit === 'weekly') date.setDate(date.getDate() + duration * 7);
    if (unit === 'monthly') date.setMonth(date.getMonth() + duration);

    return date.toISOString();
};

const createDefaultPrizes = (count = 3): TEditablePrize[] =>
    Array.from({ length: count }, (_, index) => ({
        rank_position: index + 1,
        prize_amount: 0,
        prize_currency: 'USD',
    }));

const CompetitionManagement = observer(() => {
    const [config, setConfig] = useState<TEditableCompetitionConfig>({
        feature_enabled: false,
        status: 'disabled',
        title: 'Trading Competition',
        description: 'Compete using a real Deriv account and rank by percentage growth during the competition period.',
        competition_type: 'monthly',
        duration_value: 1,
        starts_at: null,
        ends_at: null,
        prize_positions: 3,
        prizes: createDefaultPrizes(),
        terms_version: 'v1',
        terms_text: DEFAULT_TERMS,
    });
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [participants, setParticipants] = useState<TAdminCompetitionParticipant[]>([]);
    const [isParticipantsLoading, setIsParticipantsLoading] = useState(false);
    const [selectedDescriptionPreset, setSelectedDescriptionPreset] = useState('');

    const loadParticipants = async (competitionId?: string) => {
        setIsParticipantsLoading(true);
        try {
            const loadedParticipants = await fetchAdminCompetitionParticipants(competitionId);
            setParticipants(loadedParticipants);
        } finally {
            setIsParticipantsLoading(false);
        }
    };

    useEffect(() => {
        let isMounted = true;

        fetchAdminCompetitionConfig()
            .then(loadedConfig => {
                if (!isMounted) return;
                const prizeCount = Math.min(Math.max(Number(loadedConfig.prize_positions || 3), 1), 10);
                const loadedPrizes = loadedConfig.prizes?.length ? loadedConfig.prizes : createDefaultPrizes(prizeCount);

                const normalizedConfig = {
                    ...loadedConfig,
                    competition_type: loadedConfig.competition_type || 'monthly',
                    duration_value: loadedConfig.duration_value || 1,
                    prize_positions: prizeCount,
                    prizes: createDefaultPrizes(prizeCount).map(defaultPrize => ({
                        ...defaultPrize,
                        ...(loadedPrizes.find(prize => prize.rank_position === defaultPrize.rank_position) || {}),
                    })),
                    terms_text: loadedConfig.terms_text || DEFAULT_TERMS,
                };

                setConfig(normalizedConfig);
                setSelectedDescriptionPreset(
                    findMatchingDescriptionPreset(normalizedConfig.status, normalizedConfig.description)?.id || ''
                );
                loadParticipants(loadedConfig.id);
            })
            .catch(error => {
                console.error('Failed to load competition config:', error);
                botNotification(localize('Failed to load competition settings.'), undefined, { className: 'error-toast' });
            })
            .finally(() => {
                if (isMounted) setIsLoading(false);
            });

        return () => {
            isMounted = false;
        };
    }, []);

    const calculatedEndsAt = useMemo(
        () => addDuration(config.starts_at, config.competition_type, config.duration_value),
        [config.competition_type, config.duration_value, config.starts_at]
    );

    const updateConfig = <K extends keyof TEditableCompetitionConfig>(key: K, value: TEditableCompetitionConfig[K]) => {
        setConfig(currentConfig => ({ ...currentConfig, [key]: value }));
    };

    const updateStatus = (status: TCompetitionStatus) => {
        setConfig(currentConfig => {
            const statusPresets = getDescriptionPresetsForStatus(status);
            const shouldReplaceDescription =
                !currentConfig.description.trim() || isPresetDescription(currentConfig.description);
            const nextPreset = statusPresets[0];
            const nextDescription =
                shouldReplaceDescription && nextPreset ? nextPreset.description : currentConfig.description;

            setSelectedDescriptionPreset(
                findMatchingDescriptionPreset(status, nextDescription)?.id || (shouldReplaceDescription && nextPreset ? nextPreset.id : '')
            );

            return {
                ...currentConfig,
                status,
                feature_enabled: PUBLIC_COMPETITION_STATUSES.includes(status),
                description: nextDescription,
            };
        });
    };

    const applyDescriptionPreset = (presetId: string) => {
        setSelectedDescriptionPreset(presetId);
        const preset = DESCRIPTION_PRESETS.find(item => item.id === presetId);
        if (preset) updateConfig('description', preset.description);
    };

    const resizePrizes = (value: number | string | undefined) => {
        const nextCount = toBoundedNumber(value, 3, 1, 10);
        setConfig(currentConfig => ({
            ...currentConfig,
            prize_positions: nextCount,
            prizes: createDefaultPrizes(nextCount).map(defaultPrize => ({
                ...defaultPrize,
                ...(currentConfig.prizes.find(prize => prize.rank_position === defaultPrize.rank_position) || {}),
            })),
        }));
    };

    const updatePrizeCount = (value: string) => {
        if (value === '') {
            setConfig(currentConfig => ({ ...currentConfig, prize_positions: '' }));
            return;
        }
        resizePrizes(value);
    };

    const updatePrize = (rankPosition: number, field: keyof TCompetitionPrize, value: string) => {
        setConfig(currentConfig => ({
            ...currentConfig,
            prizes: currentConfig.prizes.map(prize =>
                prize.rank_position === rankPosition
                    ? {
                          ...prize,
                          [field]: field === 'prize_amount' ? value : value.toUpperCase(),
                      }
                    : prize
            ),
        }));
    };

    const normalizePrizeAmount = (rankPosition: number) => {
        setConfig(currentConfig => ({
            ...currentConfig,
            prizes: currentConfig.prizes.map(prize =>
                prize.rank_position === rankPosition
                    ? {
                          ...prize,
                          prize_amount: Math.max(0, Number(prize.prize_amount || 0)),
                      }
                    : prize
            ),
        }));
    };

    const handleSave = async (event: React.FormEvent) => {
        event.preventDefault();
        setIsSaving(true);

        try {
            const normalizedDuration = toBoundedNumber(config.duration_value, 1, 1);
            const normalizedPrizePositions = toBoundedNumber(config.prize_positions, 3, 1, 10);
            const normalizedPrizes: TCompetitionPrize[] = createDefaultPrizes(normalizedPrizePositions).map(defaultPrize => {
                const currentPrize = config.prizes.find(prize => prize.rank_position === defaultPrize.rank_position);
                return {
                    rank_position: defaultPrize.rank_position,
                    prize_amount: Math.max(0, Number(currentPrize?.prize_amount || 0)),
                    prize_currency: String(currentPrize?.prize_currency || defaultPrize.prize_currency || 'USD').toUpperCase(),
                };
            });
            const startsAt =
                config.starts_at || (config.status === 'active' ? new Date().toISOString() : config.starts_at);
            const endsAt = addDuration(startsAt, config.competition_type, normalizedDuration);
            const nextConfig: TCompetitionAdminConfig = {
                ...config,
                duration_value: normalizedDuration,
                prize_positions: normalizedPrizePositions,
                feature_enabled: PUBLIC_COMPETITION_STATUSES.includes(config.status),
                starts_at: startsAt,
                ends_at: endsAt,
                prizes: normalizedPrizes,
            };
            const saved = await saveCompetitionAdminConfig(nextConfig);
            if (!saved) throw new Error('Competition save failed');

            setConfig(nextConfig);
            loadParticipants(nextConfig.id);
            botNotification(localize('Competition settings saved successfully.'), undefined, { className: 'success-toast' });
        } catch (error) {
            console.error('Failed to save competition settings:', error);
            botNotification(localize('Failed to save competition settings.'), undefined, { className: 'error-toast' });
        } finally {
            setIsSaving(false);
        }
    };

    const downloadCsv = (filename: string, rows: Record<string, unknown>[]) => {
        if (!rows.length) return;
        const headers = Object.keys(rows[0]);
        const escapeValue = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
        const csv = [headers.join(','), ...rows.map(row => headers.map(header => escapeValue(row[header])).join(','))].join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
    };

    const handleExportParticipants = () => {
        if (!participants.length) {
            botNotification(localize('No participants to export yet.'), undefined, { className: 'error-toast' });
            return;
        }
        downloadCsv('competition-participants.csv', participants as unknown as Record<string, unknown>[]);
    };

    const handleFinalizeWinners = async () => {
        if (!confirm(localize('Finalize winners for this competition? This will close active participants for the current competition.'))) return;

        const winners = await finalizeCompetitionWinners(config.id);
        await loadParticipants(config.id);
        botNotification(
            winners.length
                ? localize('Competition winners finalized successfully.')
                : localize('No eligible winners were found to finalize.'),
            undefined,
            { className: winners.length ? 'success-toast' : 'error-toast' }
        );
    };

    const handleExportWinners = async () => {
        const winners = await exportCompetitionWinners(config.id);
        if (!winners.length) {
            botNotification(localize('No finalized winners to export yet.'), undefined, { className: 'error-toast' });
            return;
        }
        downloadCsv('competition-winners.csv', winners as unknown as Record<string, unknown>[]);
    };

    const handleClearRecords = async () => {
        if (!config.id) return;
        if (!['closed', 'cancelled', 'disabled'].includes(config.status)) {
            botNotification(localize('Close or cancel the competition before deleting participant records.'), undefined, {
                className: 'error-toast',
            });
            return;
        }
        if (!confirm(localize('Delete participant, trade, cash, and winner records for this competition? The competition setup will remain.'))) {
            return;
        }

        const cleared = await clearCompetitionRecords(config.id);
        if (!cleared) {
            botNotification(localize('Failed to delete competition records.'), undefined, { className: 'error-toast' });
            return;
        }

        await loadParticipants(config.id);
        botNotification(localize('Competition records deleted.'), undefined, { className: 'success-toast' });
    };

    const handleParticipantStatus = async (
        participant: TAdminCompetitionParticipant,
        status: TCompetitionParticipantStatus
    ) => {
        const reason =
            status === 'disqualified'
                ? prompt(localize('Reason for disqualification'), participant.disqualification_reason || '') || ''
                : undefined;
        const saved = await setCompetitionParticipantStatus(participant.id, status, reason);
        if (!saved) {
            botNotification(localize('Failed to update participant status.'), undefined, { className: 'error-toast' });
            return;
        }
        await loadParticipants(config.id);
        botNotification(localize('Participant status updated.'), undefined, { className: 'success-toast' });
    };

    if (isLoading) {
        return <div className='admin-management__loading'>{localize('Loading competition settings...')}</div>;
    }

    return (
        <div className='admin-competition'>
            <form className='admin-form' onSubmit={handleSave}>
                <div className='admin-form__section'>
                    <Text as='h2' size='m' weight='bold' className='admin-form__section-title'>
                        {localize('Competition Control')}
                    </Text>
                    <label className='admin-competition__toggle'>
                        <input
                            type='checkbox'
                            checked={config.feature_enabled}
                            onChange={event => updateConfig('feature_enabled', event.target.checked)}
                        />
                        <span>{localize('Enable competition feature')}</span>
                    </label>
                    <p className='admin-competition__note'>
                        {localize('Competitions stay hidden from live entry unless this switch is enabled. Demo accounts are always rejected.')}
                    </p>
                </div>

                <div className='admin-competition__grid'>
                    <label className='admin-login__field'>
                        <Text size='xs' weight='bold'>{localize('Title')}</Text>
                        <input
                            className='admin-login__input-field'
                            value={config.title}
                            onChange={event => updateConfig('title', event.target.value)}
                        />
                    </label>
                    <label className='admin-login__field'>
                        <Text size='xs' weight='bold'>{localize('Status')}</Text>
                        <select
                            className='admin-login__select'
                            value={config.status}
                            onChange={event => updateStatus(event.target.value as TCompetitionStatus)}
                        >
                            <option value='disabled'>{localize('Disabled')}</option>
                            <option value='scheduled'>{localize('Scheduled')}</option>
                            <option value='active'>{localize('Active')}</option>
                            <option value='closed'>{localize('Closed')}</option>
                            <option value='cancelled'>{localize('Cancelled')}</option>
                        </select>
                    </label>
                </div>

                <label className='admin-login__field'>
                    <Text size='xs' weight='bold'>{localize('Quick description')}</Text>
                    <select
                        className='admin-login__select'
                        value={selectedDescriptionPreset}
                        onChange={event => applyDescriptionPreset(event.target.value)}
                    >
                        <option value=''>{localize('Custom description')}</option>
                        {getDescriptionPresetsForStatus(config.status).map(preset => (
                            <option value={preset.id} key={preset.id}>
                                {localize(preset.label)}
                            </option>
                        ))}
                    </select>
                    <p className='admin-competition__description-note'>
                        {localize('Choose a prepared message for this status, then edit the public description if needed.')}
                    </p>
                </label>

                <label className='admin-login__field'>
                    <Text size='xs' weight='bold'>{localize('Public description')}</Text>
                    <textarea
                        className='admin-login__textarea'
                        value={config.description}
                        onChange={event => {
                            setSelectedDescriptionPreset('');
                            updateConfig('description', event.target.value);
                        }}
                    />
                </label>

                <div className='admin-competition__grid admin-competition__grid--four'>
                    <label className='admin-login__field'>
                        <Text size='xs' weight='bold'>{localize('Type')}</Text>
                        <select
                            className='admin-login__select'
                            value={config.competition_type}
                            onChange={event => updateConfig('competition_type', event.target.value as TCompetitionUnit)}
                        >
                            <option value='hourly'>{localize('Hourly')}</option>
                            <option value='daily'>{localize('Daily')}</option>
                            <option value='weekly'>{localize('Weekly')}</option>
                            <option value='monthly'>{localize('Monthly')}</option>
                        </select>
                    </label>
                    <label className='admin-login__field'>
                        <Text size='xs' weight='bold'>{localize('Duration')}</Text>
                        <input
                            className='admin-login__input-field'
                            min='1'
                            type='number'
                            value={config.duration_value ?? ''}
                            onChange={event => updateConfig('duration_value', event.target.value)}
                            onBlur={() => updateConfig('duration_value', toBoundedNumber(config.duration_value, 1, 1))}
                        />
                    </label>
                    <label className='admin-login__field'>
                        <Text size='xs' weight='bold'>{localize('Starts')}</Text>
                        <input
                            className='admin-login__input-field'
                            type='datetime-local'
                            value={toDatetimeLocal(config.starts_at)}
                            onChange={event => updateConfig('starts_at', fromDatetimeLocal(event.target.value))}
                        />
                    </label>
                    <label className='admin-login__field'>
                        <Text size='xs' weight='bold'>{localize('Ends')}</Text>
                        <input className='admin-login__input-field' value={toDatetimeLocal(calculatedEndsAt)} disabled />
                    </label>
                </div>

                <div className='admin-form__section'>
                    <Text as='h3' size='s' weight='bold' className='admin-form__section-title'>
                        {localize('Prize Levels')}
                    </Text>
                    <label className='admin-login__field admin-competition__reward-count'>
                        <Text size='xs' weight='bold'>{localize('Reward places')}</Text>
                        <input
                            className='admin-login__input-field'
                            min='1'
                            max='10'
                            type='number'
                            value={config.prize_positions ?? ''}
                            onChange={event => updatePrizeCount(event.target.value)}
                            onBlur={() => resizePrizes(config.prize_positions)}
                        />
                    </label>
                    <div className='admin-competition__prizes'>
                        {config.prizes.map(prize => (
                            <div className='admin-competition__prize-row' key={prize.rank_position}>
                                <strong>{`${prize.rank_position}${localize(' place')}`}</strong>
                                <input
                                    className='admin-login__input-field'
                                    min='0'
                                    step='0.01'
                                    type='number'
                                    value={prize.prize_amount}
                                    onChange={event => updatePrize(prize.rank_position, 'prize_amount', event.target.value)}
                                    onBlur={() => normalizePrizeAmount(prize.rank_position)}
                                />
                                <input
                                    className='admin-login__input-field'
                                    maxLength={6}
                                    value={prize.prize_currency}
                                    onChange={event => updatePrize(prize.rank_position, 'prize_currency', event.target.value)}
                                />
                            </div>
                        ))}
                    </div>
                </div>

                <div className='admin-competition__grid'>
                    <label className='admin-login__field'>
                        <Text size='xs' weight='bold'>{localize('Terms version')}</Text>
                        <input
                            className='admin-login__input-field'
                            value={config.terms_version || 'v1'}
                            onChange={event => updateConfig('terms_version', event.target.value)}
                        />
                    </label>
                    <label className='admin-login__field'>
                        <Text size='xs' weight='bold'>{localize('Account rule')}</Text>
                        <input className='admin-login__input-field' value={localize('Real accounts only')} disabled />
                    </label>
                </div>

                <label className='admin-login__field'>
                    <Text size='xs' weight='bold'>{localize('Terms and monitoring consent text')}</Text>
                    <textarea
                        className='admin-login__textarea admin-competition__terms'
                        value={config.terms_text}
                        onChange={event => updateConfig('terms_text', event.target.value)}
                    />
                </label>

                <div className='admin-form__actions'>
                    <Button primary type='submit' disabled={isSaving}>
                        {isSaving ? localize('Saving...') : localize('Save Competition Settings')}
                    </Button>
                </div>
            </form>

            <section className='admin-competition__participants'>
                <div className='admin-competition__participants-header'>
                    <div>
                        <Text as='h2' size='m' weight='bold'>
                            {localize('Participants and Rewards')}
                        </Text>
                        <p>{localize('Private contact details are visible only here for reward handling.')}</p>
                    </div>
                    <div className='admin-competition__participants-actions'>
                        <Button secondary type='button' onClick={() => loadParticipants(config.id)} disabled={isParticipantsLoading}>
                            {localize('Refresh')}
                        </Button>
                        <Button secondary type='button' onClick={handleExportParticipants}>
                            {localize('Export Participants')}
                        </Button>
                        <Button secondary type='button' onClick={handleExportWinners}>
                            {localize('Export Winners')}
                        </Button>
                        <Button primary type='button' onClick={handleFinalizeWinners}>
                            {localize('Finalize Winners')}
                        </Button>
                        <Button secondary type='button' onClick={handleClearRecords}>
                            {localize('Delete Records')}
                        </Button>
                    </div>
                </div>

                {isParticipantsLoading ? (
                    <div className='admin-management__loading'>{localize('Loading participants...')}</div>
                ) : participants.length === 0 ? (
                    <div className='admin-management__empty'>{localize('No participants have joined this competition yet.')}</div>
                ) : (
                    <div className='admin-competition__participants-table'>
                        <div className='admin-competition__participants-row admin-competition__participants-row--header'>
                            <span>{localize('Trader')}</span>
                            <span>{localize('Contact')}</span>
                            <span>{localize('Account')}</span>
                            <span>{localize('Growth')}</span>
                            <span>{localize('Status')}</span>
                            <span>{localize('Actions')}</span>
                        </div>
                        {participants.map(participant => (
                            <div className='admin-competition__participants-row' key={participant.id}>
                                <span>
                                    <strong>{participant.display_name}</strong>
                                    <small>{`${participant.country_code} · ${participant.country_name}`}</small>
                                </span>
                                <span>
                                    <strong>{participant.email}</strong>
                                    <small>{participant.phone}</small>
                                </span>
                                <span>
                                    <strong>{participant.deriv_loginid}</strong>
                                    <small>{participant.trading_account_number || localize('No optional account number')}</small>
                                </span>
                                <span>
                                    <strong>{`${Number(participant.growth_percent || 0).toFixed(2)}%`}</strong>
                                    <small>
                                        {`${participant.starting_balance ?? '-'} → ${participant.current_balance ?? '-'} ${
                                            participant.account_currency
                                        }`}
                                    </small>
                                </span>
                                <span>
                                    <strong>{participant.status}</strong>
                                    <small>{participant.disqualification_reason || localize('No issue recorded')}</small>
                                </span>
                                <span className='admin-competition__row-actions'>
                                    <Button
                                        secondary
                                        type='button'
                                        onClick={() => handleParticipantStatus(participant, 'active')}
                                    >
                                        {localize('Reinstate')}
                                    </Button>
                                    <Button
                                        secondary
                                        type='button'
                                        onClick={() => handleParticipantStatus(participant, 'disqualified')}
                                    >
                                        {localize('Disqualify')}
                                    </Button>
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </section>
        </div>
    );
});

export default CompetitionManagement;
