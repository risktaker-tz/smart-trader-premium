import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import React, { useCallback, useEffect, useState } from 'react';
import Autocomplete from '@/components/shared_ui/autocomplete';
import Button from '@/components/shared_ui/button';
import { TItem } from '@/components/shared_ui/dropdown-list';
import Text from '@/components/shared_ui/text';
import { normalizeDerivOAuthScopes } from '@/utils/deriv-oauth';
import { getCurrentAdminUsername, updateAdminPassword, updateAdminUsername } from '@/utils/supabase/adminSettings';
import {
    clearAppSettingsCache,
    DEFAULT_APP_SETTINGS,
    getAllAppSettings,
    upsertAppSetting,
} from '@/utils/supabase/appSettings';
import {
    addCommunityLink,
    AVAILABLE_LINK_TYPES,
    AVAILABLE_PLATFORMS,
    deleteCommunityLink,
    getAllCommunityLinks,
    getDefaultCommunityLinkType,
    LINK_TYPE_CONFIG,
    PLATFORM_CONFIG,
    TCommunityLink,
    TCommunityLinkInput,
    TCommunityLinkType,
    TPlatform,
    updateCommunityLink,
} from '@/utils/supabase/communityLinks';
import { useTranslations } from '@deriv-com/translations';
import './settings-page.scss';

// Autocomplete forwards extra input attributes (e.g. inputMode) to its inner Input via rest props.
const PlatformAutocomplete = Autocomplete as unknown as React.ComponentType<
    React.ComponentProps<typeof Autocomplete> & { inputMode?: string }
>;

// Settings Card Component
const SettingsCard: React.FC<{
    title: string;
    description?: string;
    children: React.ReactNode;
}> = ({ title, description, children }) => (
    <div className='settings-card'>
        <div className='settings-card__header'>
            <Text as='h3' size='s' weight='bold' className='settings-card__title'>
                {title}
            </Text>
            {description && (
                <Text as='p' size='xs' className='settings-card__description'>
                    {description}
                </Text>
            )}
        </div>
        <div className='settings-card__content'>{children}</div>
    </div>
);

// Save Status Indicator
const SaveStatus: React.FC<{ status: 'idle' | 'saving' | 'saved' | 'error'; message?: string }> = ({
    status,
    message,
}) => {
    if (status === 'idle') return null;

    const statusClass = `settings-save-status settings-save-status--${status}`;
    const statusText = {
        saving: 'Saving...',
        saved: 'Saved',
        error: message || 'Error saving',
    };

    return <span className={statusClass}>{statusText[status]}</span>;
};

type TPlatformSettingField = {
    description: string;
    inputType?: 'text' | 'url' | 'number' | 'textarea' | 'select' | 'checkbox';
    key: keyof typeof DEFAULT_APP_SETTINGS;
    label: string;
    max?: number;
    min?: number;
    options?: { label: string; value: string }[];
    placeholder?: string;
    step?: string;
};

type TPlatformSettingGroup = {
    description: string;
    fields: TPlatformSettingField[];
    title: string;
};

const PLATFORM_SETTING_GROUPS: TPlatformSettingGroup[] = [
    {
        title: 'Deriv',
        description: 'Public Deriv OAuth values that may need operational updates. Do not add private keys here.',
        fields: [
            {
                key: 'app_id',
                label: 'Deriv OAuth App ID',
                description: 'Current Deriv OAuth App ID used for API authentication.',
                placeholder: DEFAULT_APP_SETTINGS.app_id,
            },
            {
                key: 'redirect_url',
                label: 'Deriv OAuth Callback URL',
                description: 'Must exactly match the redirect URL registered in Deriv developer portal.',
                inputType: 'url',
                placeholder: DEFAULT_APP_SETTINGS.redirect_url,
            },
            {
                key: 'oauth_scopes',
                label: 'OAuth Scopes',
                description: 'Space-separated OAuth scopes requested during login.',
                placeholder: DEFAULT_APP_SETTINGS.oauth_scopes,
            },
            {
                key: 'app_markup_percentage',
                label: 'Markup Percentage',
                description: 'Owner reference value for Deriv markup configuration.',
                inputType: 'number',
                min: 0,
                max: 100,
                step: '0.01',
                placeholder: DEFAULT_APP_SETTINGS.app_markup_percentage,
            },
        ],
    },
    {
        title: 'Brand',
        description: 'Business identity and public wording that should not require a redeploy.',
        fields: [
            {
                key: 'app_name',
                label: 'Website/App Name',
                description: 'Public name shown across app and admin reference screens.',
                placeholder: DEFAULT_APP_SETTINGS.app_name,
            },
            {
                key: 'public_site_url',
                label: 'Public Site URL',
                description: 'Main customer-facing website URL.',
                inputType: 'url',
                placeholder: DEFAULT_APP_SETTINGS.public_site_url,
            },
            {
                key: 'support_contact',
                label: 'Support Contact',
                description: 'Public email, phone, WhatsApp, or support channel shown to users.',
                placeholder: 'support@example.com',
            },
            {
                key: 'risk_disclaimer',
                label: 'Risk Disclaimer',
                description: 'Short public warning shown wherever the app needs owner-controlled risk wording.',
                inputType: 'textarea',
                placeholder: DEFAULT_APP_SETTINGS.risk_disclaimer,
            },
        ],
    },
    {
        title: 'Affiliate',
        description: 'Signup link and call-to-action text used by public buttons.',
        fields: [
            {
                key: 'affiliate_link',
                label: 'Deriv Affiliate Link',
                description: 'Signup redirect URL used throughout the application.',
                inputType: 'url',
                placeholder: DEFAULT_APP_SETTINGS.affiliate_link,
            },
            {
                key: 'signup_cta_text',
                label: 'Signup Button Text',
                description: 'Text shown on signup buttons.',
                placeholder: DEFAULT_APP_SETTINGS.signup_cta_text,
            },
            {
                key: 'signup_new_tab',
                label: 'Open signup in new tab',
                description: 'Keeps users from losing their current app session when signing up.',
                inputType: 'checkbox',
            },
        ],
    },
    {
        title: 'Features',
        description: 'Operational switches for public features. They are lightweight flags, not backend secrets.',
        fields: [
            {
                key: 'free_bots_enabled',
                label: 'Free bots enabled',
                description: 'Controls whether free bot surfaces should be available.',
                inputType: 'checkbox',
            },
            {
                key: 'payment_agents_enabled',
                label: 'Payment agents enabled',
                description: 'Controls whether the Deposit and Withdraw card is visible on the public home page.',
                inputType: 'checkbox',
            },
            {
                key: 'mobile_services_enabled',
                label: 'Mobile services enabled',
                description:
                    'Master switch for the Mobile Services option in Deposit and Withdraw. Turning it off removes the option completely from site users — use it during maintenance.',
                inputType: 'checkbox',
            },
            {
                key: 'ai_bot_enabled',
                label: 'AI bot modal enabled',
                description: 'Controls AI bot launch surfaces.',
                inputType: 'checkbox',
            },
            {
                key: 'community_modal_enabled',
                label: 'Community modal enabled',
                description: 'Controls the public community link modal.',
                inputType: 'checkbox',
            },
            {
                key: 'apk_download_prompt_enabled',
                label: 'App install prompt enabled',
                description: 'Controls app installation prompts shown inside the public app.',
                inputType: 'checkbox',
            },
            {
                key: 'theme_selector_enabled',
                label: 'Theme selector enabled',
                description: 'Controls whether users can open Color Modes & Themes.',
                inputType: 'checkbox',
            },
        ],
    },
    {
        title: 'Security',
        description: 'Safe operational security controls. Sensitive keys remain in environment variables only.',
        fields: [
            {
                key: 'admin_session_timeout_minutes',
                label: 'Admin session timeout',
                description: 'How long an admin session should remain valid, in minutes.',
                inputType: 'number',
                min: 15,
                max: 10080,
                step: '15',
                placeholder: DEFAULT_APP_SETTINGS.admin_session_timeout_minutes,
            },
            {
                key: 'maintenance_mode',
                label: 'Maintenance mode',
                description: 'Owner-controlled public maintenance flag for planned downtime messaging.',
                inputType: 'checkbox',
            },
            {
                key: 'readonly_mode',
                label: 'Emergency read-only mode',
                description: 'Owner-controlled flag for temporarily disabling write-style public actions.',
                inputType: 'checkbox',
            },
        ],
    },
    {
        title: 'Theme Defaults',
        description: 'Default and featured theme choices for new users.',
        fields: [
            {
                key: 'default_theme_preset',
                label: 'Default theme preset',
                description: 'Theme applied for new users when no local preference exists.',
                inputType: 'select',
                options: [
                    { label: 'Default Light', value: 'default-light' },
                    { label: 'Default Dark', value: 'default-dark' },
                    { label: 'Clean Deriv Red', value: 'clean-deriv-red' },
                    { label: 'Black Red Elite', value: 'black-red-elite' },
                    { label: 'Deep Cyan', value: 'deep-cyan' },
                    { label: 'Ice Ruby', value: 'ice-ruby' },
                ],
            },
            {
                key: 'featured_theme_presets',
                label: 'Featured theme presets',
                description: 'Comma-separated preset IDs to promote in future theme UI surfaces.',
                placeholder: DEFAULT_APP_SETTINGS.featured_theme_presets,
            },
        ],
    },
];

const CORE_SETTING_KEYS = ['app_name', 'app_id', 'app_markup_percentage', 'redirect_url', 'affiliate_link'] as const;

const CORE_SETTING_FIELDS = CORE_SETTING_KEYS.map(key =>
    PLATFORM_SETTING_GROUPS.flatMap(group => group.fields).find(field => field.key === key)
).filter(Boolean) as TPlatformSettingField[];

const EXTRA_SETTING_GROUPS = PLATFORM_SETTING_GROUPS.map(group => ({
    ...group,
    fields: group.fields.filter(field => !CORE_SETTING_KEYS.includes(field.key as (typeof CORE_SETTING_KEYS)[number])),
})).filter(group => group.fields.length > 0);

const normalizePlatformSettingValue = (field: TPlatformSettingField, value: string) => {
    const trimmed = value.trim();

    if (field.key === 'oauth_scopes') {
        return normalizeDerivOAuthScopes(trimmed);
    }

    if (field.inputType === 'url' && trimmed && !trimmed.startsWith('http')) {
        return `https://${trimmed}`;
    }

    if (field.inputType === 'number') {
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) return null;
        if (typeof field.min === 'number' && parsed < field.min) return null;
        if (typeof field.max === 'number' && parsed > field.max) return null;
        return String(parsed);
    }

    return trimmed;
};

// Platform Settings Section
const PlatformSettingsSection: React.FC = () => {
    const { localize } = useTranslations();
    const [settings, setSettings] = useState<Record<string, string>>({});
    const [statuses, setStatuses] = useState<Record<string, 'idle' | 'saving' | 'saved' | 'error'>>({});
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);

    const loadSettings = useCallback(async () => {
        setLoading(true);
        setLoadError(false);
        try {
            const fields = PLATFORM_SETTING_GROUPS.flatMap(group => group.fields);
            const storedSettings = await getAllAppSettings();
            const storedByKey = new Map(storedSettings.map(setting => [setting.key, setting.value]));
            const entries = fields.map(field => {
                const settingValue = storedByKey.get(field.key) || DEFAULT_APP_SETTINGS[field.key] || '';
                return [
                    field.key,
                    field.key === 'oauth_scopes' ? normalizeDerivOAuthScopes(settingValue) : settingValue,
                ];
            });
            setSettings(Object.fromEntries(entries));
        } catch (error) {
            console.error('Error loading settings:', error);
            setLoadError(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadSettings();
    }, [loadSettings]);

    const setFieldStatus = (key: string, status: 'idle' | 'saving' | 'saved' | 'error') => {
        setStatuses(current => ({ ...current, [key]: status }));
    };

    const updateSettingValue = (field: TPlatformSettingField, value: string) => {
        setSettings(current => ({ ...current, [field.key]: value }));
        setFieldStatus(field.key, 'idle');
    };

    const saveSetting = async (field: TPlatformSettingField, rawValue?: string) => {
        const currentValue = rawValue ?? settings[field.key] ?? '';
        const normalizedValue = normalizePlatformSettingValue(field, currentValue);

        if (normalizedValue === null || (!normalizedValue && field.inputType !== 'checkbox')) {
            setFieldStatus(field.key, 'error');
            return;
        }

        setSettings(current => ({ ...current, [field.key]: normalizedValue }));
        setFieldStatus(field.key, 'saving');
        try {
            const success = await upsertAppSetting(field.key, normalizedValue, field.description);
            if (success) {
                if (field.key === 'app_id') localStorage.setItem(premiumDerivKey('config.app_id'), normalizedValue);
                if (field.key === 'redirect_url') localStorage.setItem(premiumDerivKey('config.redirect_url'), normalizedValue);
                if (field.key === 'oauth_scopes') localStorage.setItem(premiumDerivKey('config.oauth_scopes'), normalizedValue);
                clearAppSettingsCache();
                setFieldStatus(field.key, 'saved');
                setTimeout(() => setFieldStatus(field.key, 'idle'), 2000);
            } else {
                setFieldStatus(field.key, 'error');
            }
        } catch {
            setFieldStatus(field.key, 'error');
        }
    };

    const renderSettingField = (field: TPlatformSettingField, showLabel = true) => {
        const value = settings[field.key] ?? '';
        const status = statuses[field.key] || 'idle';

        return (
            <div className='platform-setting-field' key={field.key}>
                {showLabel && (
                    <>
                        <label className='platform-setting-field__label' htmlFor={`platform-setting-${field.key}`}>
                            {localize(field.label)}
                        </label>
                        <Text as='p' size='xxs' className='platform-setting-field__description'>
                            {localize(field.description)}
                        </Text>
                    </>
                )}
                <div className='platform-setting-field__control'>
                    {field.inputType === 'textarea' ? (
                        <textarea
                            id={`platform-setting-${field.key}`}
                            className='settings-field__input platform-setting-field__textarea'
                            value={value}
                            onChange={event => updateSettingValue(field, event.target.value)}
                            onBlur={() => saveSetting(field)}
                            placeholder={field.placeholder}
                        />
                    ) : field.inputType === 'select' ? (
                        <select
                            id={`platform-setting-${field.key}`}
                            className='settings-field__input'
                            value={value}
                            onChange={event => {
                                updateSettingValue(field, event.target.value);
                                saveSetting(field, event.target.value);
                            }}
                        >
                            {field.options?.map(option => (
                                <option key={option.value} value={option.value}>
                                    {option.label}
                                </option>
                            ))}
                        </select>
                    ) : field.inputType === 'checkbox' ? (
                        <label className='platform-setting-field__toggle'>
                            <input
                                id={`platform-setting-${field.key}`}
                                type='checkbox'
                                checked={value === 'true'}
                                onChange={event => {
                                    const nextValue = event.target.checked ? 'true' : 'false';
                                    updateSettingValue(field, nextValue);
                                    saveSetting(field, nextValue);
                                }}
                            />
                            <span>{value === 'true' ? localize('Enabled') : localize('Disabled')}</span>
                        </label>
                    ) : (
                        <input
                            id={`platform-setting-${field.key}`}
                            type={field.inputType || 'text'}
                            min={field.min}
                            max={field.max}
                            step={field.step}
                            className='settings-field__input'
                            value={value}
                            onChange={event => updateSettingValue(field, event.target.value)}
                            onBlur={() => saveSetting(field)}
                            placeholder={field.placeholder}
                        />
                    )}
                    <SaveStatus
                        status={status}
                        message={field.inputType === 'number' ? localize('Check the allowed number range') : undefined}
                    />
                </div>
            </div>
        );
    };

    if (loading) {
        return <div className='settings-loading'>{localize('Loading platform settings...')}</div>;
    }

    if (loadError) {
        return (
            <div className='settings-loading'>
                <Text as='p' size='xs'>
                    {localize('Platform settings could not be loaded securely. Please retry before making changes.')}
                </Text>
                <Button onClick={loadSettings} text={localize('Retry')} primary small />
            </div>
        );
    }

    return (
        <section className='platform-settings'>
            {CORE_SETTING_FIELDS.map(field => (
                <SettingsCard key={field.key} title={localize(field.label)} description={localize(field.description)}>
                    <div className='settings-field'>
                        {renderSettingField(field, false)}
                        {field.key === 'redirect_url' && (
                            <>
                                <Text as='p' size='xxs' className='settings-field__hint'>
                                    {localize(
                                        'Required format: https://your-domain.com/callback. The public website URL can stay as the bare domain, but OAuth must use /callback.'
                                    )}
                                </Text>
                                <div className='settings-field__summary'>
                                    <Text as='span' size='xxs' weight='bold'>
                                        {localize('Current OAuth start:')}
                                    </Text>
                                    <code>
                                        {`https://auth.deriv.com/oauth2/auth?response_type=code&client_id=${settings.app_id || DEFAULT_APP_SETTINGS.app_id}&redirect_uri=${encodeURIComponent(settings.redirect_url || DEFAULT_APP_SETTINGS.redirect_url)}&scope=${encodeURIComponent(settings.oauth_scopes || DEFAULT_APP_SETTINGS.oauth_scopes)}&state=...&code_challenge=...&code_challenge_method=S256`}
                                    </code>
                                    <Text as='p' size='xxs' className='settings-field__hint'>
                                        {localize(
                                            'Only the current Deriv OAuth API flow is supported for account authentication.'
                                        )}
                                    </Text>
                                </div>
                            </>
                        )}
                    </div>
                </SettingsCard>
            ))}

            <SettingsCard
                title={localize('Extra Settings')}
                description={localize(
                    'Additional non-sensitive operational controls kept here for future testing and refinement.'
                )}
            >
                <details className='extra-settings-menu'>
                    <summary>{localize('Open Extra Settings')}</summary>
                    <div className='platform-settings__grid'>
                        {EXTRA_SETTING_GROUPS.map(group => (
                            <section className='extra-settings-group' key={group.title}>
                                <div className='extra-settings-group__header'>
                                    <Text as='h4' size='xs' weight='bold' className='extra-settings-group__title'>
                                        {localize(group.title)}
                                    </Text>
                                    <Text as='p' size='xxs' className='extra-settings-group__description'>
                                        {localize(group.description)}
                                    </Text>
                                </div>
                                <div className='platform-settings__fields'>
                                    {group.fields.map(field => renderSettingField(field))}
                                </div>
                            </section>
                        ))}
                    </div>
                </details>
            </SettingsCard>
        </section>
    );
};

// ───────────── Community links ─────────────
const MAX_COMMUNITY_ICON_BYTES = 256 * 1024;
const COMMUNITY_ICON_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const readCommunityIcon = (file: File): Promise<string> => {
    if (!COMMUNITY_ICON_TYPES.has(file.type)) {
        return Promise.reject(new Error('Use a PNG, JPEG, or WebP image.'));
    }
    if (file.size > MAX_COMMUNITY_ICON_BYTES) {
        return Promise.reject(new Error('Icon must be 256 KB or smaller.'));
    }

    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read the selected icon.'));
        reader.readAsDataURL(file);
    });
};

const CommunityIcon: React.FC<{ link: Pick<TCommunityLink, 'icon_url' | 'platform'> }> = ({ link }) =>
    link.icon_url ? (
        <img className='community-link-item__custom-icon' src={link.icon_url} alt='' />
    ) : (
        <i className={PLATFORM_CONFIG[link.platform].icon}></i>
    );

// Community Link Item
const CommunityLinkItem: React.FC<{
    link: TCommunityLink;
    onUpdate: (link: TCommunityLink, updates: Partial<TCommunityLinkInput>) => Promise<void>;
    onDelete: (id: string) => Promise<void>;
}> = ({ link, onUpdate, onDelete }) => {
    const [draft, setDraft] = useState<TCommunityLinkInput>({
        platform: link.platform,
        url: link.url,
        link_type: link.link_type || getDefaultCommunityLinkType(link.platform),
        label: link.label || '',
        icon_url: link.icon_url || '',
        display_order: link.display_order,
        is_active: link.is_active,
    });
    const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const [statusMessage, setStatusMessage] = useState('');
    const [deleting, setDeleting] = useState(false);

    const platformConfig = PLATFORM_CONFIG[link.platform];

    const updateDraft = <K extends keyof TCommunityLinkInput>(key: K, value: TCommunityLinkInput[K]) => {
        setDraft(current => ({ ...current, [key]: value }));
        setStatus('idle');
        setStatusMessage('');
    };

    const handleSave = async () => {
        if (!draft.url.trim()) {
            setStatus('error');
            setStatusMessage('A link is required.');
            return;
        }

        setStatus('saving');
        try {
            await onUpdate(link, {
                ...draft,
                label: draft.label?.trim() || null,
                icon_url: draft.icon_url?.trim() || null,
            });
            setStatus('saved');
            setTimeout(() => setStatus('idle'), 2000);
        } catch (error) {
            setStatus('error');
            setStatusMessage(error instanceof Error ? error.message : 'Could not save link.');
        }
    };

    const handleIconUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;

        try {
            updateDraft('icon_url', await readCommunityIcon(file));
        } catch (error) {
            setStatus('error');
            setStatusMessage(error instanceof Error ? error.message : 'Could not load icon.');
        }
    };

    const handleDelete = async () => {
        if (deleting) return;
        setDeleting(true);
        try {
            await onDelete(link.id);
        } finally {
            setDeleting(false);
        }
    };

    return (
        <div className='community-link-item'>
            <div className='community-link-item__header'>
                <div className='community-link-item__platform'>
                    <CommunityIcon link={{ platform: link.platform, icon_url: draft.icon_url }} />
                    <span>{platformConfig.label}</span>
                </div>
                <label className='community-link-item__active'>
                    <input
                        type='checkbox'
                        checked={draft.is_active !== false}
                        onChange={event => updateDraft('is_active', event.target.checked)}
                    />
                    <span>{draft.is_active !== false ? 'Visible' : 'Hidden'}</span>
                </label>
            </div>
            <div className='community-link-item__fields'>
                <label>
                    <span>Link type</span>
                    <select
                        className='community-link-item__input'
                        value={draft.link_type}
                        onChange={event => updateDraft('link_type', event.target.value as TCommunityLinkType)}
                    >
                        {AVAILABLE_LINK_TYPES.map(type => (
                            <option key={type} value={type}>
                                {LINK_TYPE_CONFIG[type].label}
                            </option>
                        ))}
                    </select>
                </label>
                <label>
                    <span>Public label</span>
                    <input
                        type='text'
                        className='community-link-item__input'
                        value={draft.label || ''}
                        onChange={event => updateDraft('label', event.target.value)}
                        maxLength={120}
                        placeholder={`e.g. ${platformConfig.label} VIP group`}
                    />
                </label>
                <label className='community-link-item__url-field'>
                    <span>Link</span>
                    <input
                        type='text'
                        className='community-link-item__input'
                        value={draft.url}
                        onChange={event => updateDraft('url', event.target.value)}
                        placeholder={`Enter ${platformConfig.label} link`}
                    />
                </label>
            </div>
            <div className='community-link-item__actions'>
                <label className='community-link-item__upload'>
                    <i className='fas fa-image'></i>
                    <span>{draft.icon_url ? 'Replace icon' : 'Upload icon'}</span>
                    <input type='file' accept='image/png,image/jpeg,image/webp' onChange={handleIconUpload} />
                </label>
                {draft.icon_url && (
                    <button
                        type='button'
                        className='community-link-item__clear-icon'
                        onClick={() => updateDraft('icon_url', null)}
                    >
                        Use platform icon
                    </button>
                )}
                <button
                    type='button'
                    className='community-link-item__save'
                    onClick={handleSave}
                    disabled={status === 'saving'}
                >
                    <i className='fas fa-floppy-disk'></i>
                    <span>Save</span>
                </button>
                <SaveStatus status={status} message={statusMessage} />
                <button
                    type='button'
                    className='community-link-item__delete'
                    onClick={handleDelete}
                    disabled={deleting}
                    title='Delete link'
                >
                    <i className='fas fa-trash'></i>
                </button>
            </div>
        </div>
    );
};

// Community Links Section
const CommunityLinksSection: React.FC = () => {
    const { localize } = useTranslations();
    const [links, setLinks] = useState<TCommunityLink[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedPlatform, setSelectedPlatform] = useState<TPlatform | ''>('');
    const [newLinkType, setNewLinkType] = useState<TCommunityLinkType>('page');
    const [newLinkLabel, setNewLinkLabel] = useState('');
    const [newLinkUrl, setNewLinkUrl] = useState('');
    const [newIconUrl, setNewIconUrl] = useState('');
    const [addError, setAddError] = useState('');
    const [adding, setAdding] = useState(false);

    const platformOptions: TItem[] = AVAILABLE_PLATFORMS.map(platform => ({
        text: PLATFORM_CONFIG[platform].label,
        value: platform,
    }));

    const loadLinks = useCallback(async () => {
        try {
            const data = await getAllCommunityLinks();
            setLinks(data);
        } catch (error) {
            console.error('Error loading community links:', error);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadLinks();
    }, [loadLinks]);

    const handlePlatformSelect = (item: TItem) => {
        const platform = (item as Exclude<TItem, string>).value as TPlatform;
        setSelectedPlatform(platform);
        setNewLinkType(getDefaultCommunityLinkType(platform));
        setAddError('');
    };

    const handleAddLink = async () => {
        if (!selectedPlatform || !newLinkUrl.trim() || adding) return;

        setAdding(true);
        try {
            const newLink = await addCommunityLink({
                platform: selectedPlatform,
                url: newLinkUrl.trim(),
                link_type: newLinkType,
                label: newLinkLabel.trim() || null,
                icon_url: newIconUrl || null,
                display_order: links.length,
            });
            if (newLink) {
                setLinks([...links, newLink]);
                setSelectedPlatform('');
                setNewLinkType('page');
                setNewLinkLabel('');
                setNewLinkUrl('');
                setNewIconUrl('');
                setAddError('');
            } else {
                setAddError('Could not add this link. Check the fields and try again.');
            }
        } catch (error) {
            console.error('Error adding link:', error);
            setAddError(error instanceof Error ? error.message : 'Could not add this link.');
        } finally {
            setAdding(false);
        }
    };

    const handleUpdateLink = async (link: TCommunityLink, updates: Partial<TCommunityLinkInput>) => {
        const success = await updateCommunityLink(link.id, updates);
        if (success) {
            setLinks(
                links.map(currentLink =>
                    currentLink.id === link.id ? ({ ...currentLink, ...updates } as TCommunityLink) : currentLink
                )
            );
            return;
        }
        throw new Error('Community link update failed');
    };

    const handleDeleteLink = async (id: string) => {
        const success = await deleteCommunityLink(id);
        if (success) {
            setLinks(links.filter(link => link.id !== id));
        }
    };

    if (loading) {
        return <div className='settings-loading'>Loading community links...</div>;
    }

    const selectedPlatformText = selectedPlatform ? PLATFORM_CONFIG[selectedPlatform].label : '';

    return (
        <SettingsCard
            title={localize('Community Links')}
            description={localize('Social media and contact links displayed in the community modal.')}
        >
            <div className='community-links'>
                {/* Existing links */}
                {links.length > 0 ? (
                    <div className='community-links__list'>
                        {links.map(link => (
                            <CommunityLinkItem
                                key={link.id}
                                link={link}
                                onUpdate={handleUpdateLink}
                                onDelete={handleDeleteLink}
                            />
                        ))}
                    </div>
                ) : (
                    <Text as='p' size='xs' className='community-links__empty'>
                        {localize('No community links added yet.')}
                    </Text>
                )}

                {/* Add new link */}
                <div className='community-links__add'>
                    <Text as='p' size='xs' weight='bold' className='community-links__add-title'>
                        {localize('Add New Link')}
                    </Text>
                    <div className='community-links__add-form'>
                        <div className='community-links__platform-select'>
                            <PlatformAutocomplete
                                autoComplete='off'
                                className='community-links__dropdown'
                                inputMode='none'
                                readOnly
                                value={selectedPlatformText}
                                list_items={platformOptions}
                                onItemSelection={handlePlatformSelect}
                                data_testid='dt_platform_selector'
                                historyValue=''
                                input_id='platform-selector-input'
                                dropdown_offset='0px'
                                list_height='200px'
                                list_portal_id=''
                                not_found_text='No platforms available'
                                onHideDropdownList={() => {}}
                                should_filter_by_char={false}
                                is_alignment_top={false}
                                placeholder={localize('Select Platform')}
                            />
                        </div>
                        <select
                            className='community-links__field'
                            value={newLinkType}
                            onChange={event => setNewLinkType(event.target.value as TCommunityLinkType)}
                            disabled={!selectedPlatform}
                            aria-label={localize('Link type')}
                        >
                            {AVAILABLE_LINK_TYPES.map(type => (
                                <option key={type} value={type}>
                                    {LINK_TYPE_CONFIG[type].label}
                                </option>
                            ))}
                        </select>
                        <input
                            type='text'
                            className='community-links__field'
                            value={newLinkLabel}
                            onChange={event => setNewLinkLabel(event.target.value)}
                            maxLength={120}
                            placeholder={localize('Public label (optional)')}
                            disabled={!selectedPlatform}
                        />
                        <input
                            type='text'
                            className='community-links__field community-links__url-input'
                            value={newLinkUrl}
                            onChange={e => setNewLinkUrl(e.target.value)}
                            placeholder={localize('Enter URL')}
                            disabled={!selectedPlatform}
                        />
                        <label className='community-links__icon-upload'>
                            <i className='fas fa-image'></i>
                            <span>{newIconUrl ? localize('Icon selected') : localize('Custom icon')}</span>
                            <input
                                type='file'
                                accept='image/png,image/jpeg,image/webp'
                                disabled={!selectedPlatform}
                                onChange={async event => {
                                    const file = event.target.files?.[0];
                                    event.target.value = '';
                                    if (!file) return;
                                    try {
                                        setNewIconUrl(await readCommunityIcon(file));
                                        setAddError('');
                                    } catch (error) {
                                        setAddError(error instanceof Error ? error.message : 'Could not load icon.');
                                    }
                                }}
                            />
                        </label>
                        <Button
                            onClick={handleAddLink}
                            text={localize('Add')}
                            primary
                            small
                            disabled={!selectedPlatform || !newLinkUrl.trim() || adding}
                        />
                    </div>
                    {addError && (
                        <Text as='p' size='xxs' className='community-links__error'>
                            {addError}
                        </Text>
                    )}
                </div>
            </div>
        </SettingsCard>
    );
};

// Admin Credentials Section
const AdminCredentialsSection: React.FC = () => {
    const { localize } = useTranslations();
    const currentUsername = getCurrentAdminUsername() || sessionStorage.getItem('admin_username') || '';

    // Password change state
    const [oldPassword, setOldPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [passwordError, setPasswordError] = useState('');
    const [passwordSuccess, setPasswordSuccess] = useState('');
    const [changingPassword, setChangingPassword] = useState(false);

    // Username change state
    const [newUsername, setNewUsername] = useState('');
    const [usernamePassword, setUsernamePassword] = useState('');
    const [usernameError, setUsernameError] = useState('');
    const [usernameSuccess, setUsernameSuccess] = useState('');
    const [changingUsername, setChangingUsername] = useState(false);

    const handlePasswordChange = async () => {
        setPasswordError('');
        setPasswordSuccess('');

        if (!oldPassword || !newPassword || !confirmPassword) {
            setPasswordError(localize('All fields are required'));
            return;
        }

        if (newPassword !== confirmPassword) {
            setPasswordError(localize('New passwords do not match'));
            return;
        }

        if (newPassword.length < 8) {
            setPasswordError(localize('Password must be at least 8 characters'));
            return;
        }

        setChangingPassword(true);
        try {
            const result = await updateAdminPassword(currentUsername, oldPassword, newPassword);
            if (result.success) {
                setPasswordSuccess(localize('Password updated successfully'));
                setOldPassword('');
                setNewPassword('');
                setConfirmPassword('');
                setTimeout(() => setPasswordSuccess(''), 3000);
            } else {
                setPasswordError(result.error || localize('Failed to update password'));
            }
        } catch {
            setPasswordError(localize('An error occurred'));
        } finally {
            setChangingPassword(false);
        }
    };

    const handleUsernameChange = async () => {
        setUsernameError('');
        setUsernameSuccess('');

        if (!newUsername || !usernamePassword) {
            setUsernameError(localize('All fields are required'));
            return;
        }

        if (newUsername === currentUsername) {
            setUsernameError(localize('New username must be different'));
            return;
        }

        setChangingUsername(true);
        try {
            const result = await updateAdminUsername(currentUsername, newUsername, usernamePassword);
            if (result.success) {
                setUsernameSuccess(localize('Username updated successfully. Please log in again.'));
                // Update session storage with new username
                sessionStorage.setItem('admin_username', newUsername);
                sessionStorage.setItem('adminUser', newUsername);
                setNewUsername('');
                setUsernamePassword('');
                setTimeout(() => setUsernameSuccess(''), 3000);
            } else {
                setUsernameError(result.error || localize('Failed to update username'));
            }
        } catch {
            setUsernameError(localize('An error occurred'));
        } finally {
            setChangingUsername(false);
        }
    };

    return (
        <SettingsCard
            title={localize('Admin Credentials')}
            description={localize('Update your admin username and password.')}
        >
            <div className='admin-credentials'>
                {/* Current username display */}
                <div className='admin-credentials__current'>
                    <Text as='span' size='xs' className='admin-credentials__label'>
                        {localize('Current Username:')}
                    </Text>
                    <Text as='span' size='xs' weight='bold'>
                        {currentUsername}
                    </Text>
                </div>

                {/* Change Password */}
                <div className='admin-credentials__section'>
                    <Text as='h4' size='xs' weight='bold' className='admin-credentials__section-title'>
                        {localize('Change Password')}
                    </Text>
                    <div className='admin-credentials__form'>
                        <input
                            type='password'
                            className='admin-credentials__input'
                            value={oldPassword}
                            onChange={e => setOldPassword(e.target.value)}
                            placeholder={localize('Current Password')}
                        />
                        <input
                            type='password'
                            className='admin-credentials__input'
                            value={newPassword}
                            onChange={e => setNewPassword(e.target.value)}
                            placeholder={localize('New Password')}
                        />
                        <input
                            type='password'
                            className='admin-credentials__input'
                            value={confirmPassword}
                            onChange={e => setConfirmPassword(e.target.value)}
                            placeholder={localize('Confirm New Password')}
                        />
                        {passwordError && (
                            <Text as='p' size='xs' className='admin-credentials__error'>
                                {passwordError}
                            </Text>
                        )}
                        {passwordSuccess && (
                            <Text as='p' size='xs' className='admin-credentials__success'>
                                {passwordSuccess}
                            </Text>
                        )}
                        <Button
                            onClick={handlePasswordChange}
                            text={changingPassword ? localize('Updating...') : localize('Update Password')}
                            primary
                            small
                            disabled={changingPassword}
                        />
                    </div>
                </div>

                {/* Change Username */}
                <div className='admin-credentials__section'>
                    <Text as='h4' size='xs' weight='bold' className='admin-credentials__section-title'>
                        {localize('Change Username')}
                    </Text>
                    <div className='admin-credentials__form'>
                        <input
                            type='text'
                            className='admin-credentials__input'
                            value={newUsername}
                            onChange={e => setNewUsername(e.target.value)}
                            placeholder={localize('New Username')}
                        />
                        <input
                            type='password'
                            className='admin-credentials__input'
                            value={usernamePassword}
                            onChange={e => setUsernamePassword(e.target.value)}
                            placeholder={localize('Current Password')}
                        />
                        {usernameError && (
                            <Text as='p' size='xs' className='admin-credentials__error'>
                                {usernameError}
                            </Text>
                        )}
                        {usernameSuccess && (
                            <Text as='p' size='xs' className='admin-credentials__success'>
                                {usernameSuccess}
                            </Text>
                        )}
                        <Button
                            onClick={handleUsernameChange}
                            text={changingUsername ? localize('Updating...') : localize('Update Username')}
                            primary
                            small
                            disabled={changingUsername}
                        />
                    </div>
                </div>
            </div>
        </SettingsCard>
    );
};

// Main Settings Page
const SettingsPage: React.FC = () => {
    const { localize } = useTranslations();

    return (
        <div className='settings-page'>
            <Text as='h2' size='m' weight='bold' className='settings-page__title'>
                {localize('Settings')}
            </Text>
            <Text as='p' size='xs' className='settings-page__subtitle'>
                {localize('Manage application configuration and admin credentials.')}
            </Text>

            <div className='settings-page__sections'>
                <PlatformSettingsSection />
                <CommunityLinksSection />
                <AdminCredentialsSection />
            </div>
        </div>
    );
};

export default SettingsPage;
