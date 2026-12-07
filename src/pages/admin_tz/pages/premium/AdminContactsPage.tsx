import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
    CONTACT_ICON_OPTIONS, getContactIconPreset, PremiumContactIcon, type TPublicContactChannel,
} from '@/components/premium/PremiumContactIcon';
import { normalizeContactIconUpload } from '@/utils/premium/contact-icon-upload';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';

type TChannel = {
    id: string;
    channel_type: string;
    display_label: string;
    description: string | null;
    destination: string;
    icon_name: string | null;
    icon_image?: string | null;
    is_published: boolean;
    is_enabled: boolean;
    is_featured: boolean;
    sort_order: number;
    validation_status: string;
    private_admin_note: string | null;
};

const TYPE_OPTIONS = [
    { value: 'whatsapp', label: 'WhatsApp', hint: 'International phone, e.g. +255712…' },
    { value: 'telegram', label: 'Telegram', hint: '@handle or t.me link' },
    { value: 'phone', label: 'Phone / Call', hint: 'International phone (tel:)' },
    { value: 'email', label: 'Email', hint: 'name@example.com' },
    { value: 'facebook', label: 'Facebook', hint: 'facebook.com page link' },
    { value: 'instagram', label: 'Instagram', hint: 'instagram.com profile link' },
    { value: 'youtube', label: 'YouTube', hint: 'youtube.com channel link' },
    { value: 'tiktok', label: 'TikTok', hint: 'tiktok.com profile link' },
    { value: 'x', label: 'X (Twitter)', hint: 'x.com profile link' },
    { value: 'website', label: 'Website', hint: 'https://…' },
    { value: 'custom', label: 'Custom link', hint: 'https://…' },
];

// Keep the existing named export for any other consumer.
export const channelIcon = (type: string, size = 16) => <PremiumContactIcon type={type} size={size} />;

const emptyDraft = {
    id: '',
    channel_type: 'whatsapp',
    display_label: '',
    description: '',
    destination: '',
    icon_name: '',
    icon_image: null as string | null,
    is_enabled: true,
    is_featured: false,
    private_admin_note: '',
};

const AdminContactsPage = () => {
    const { localize } = useTranslations();
    const [channels, setChannels] = useState<TChannel[]>([]);
    const [publicPreview, setPublicPreview] = useState<TPublicContactChannel[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);
    const [uploadingIcon, setUploadingIcon] = useState(false);
    const [iconError, setIconError] = useState('');
    const [draft, setDraft] = useState(emptyDraft);
    const [showForm, setShowForm] = useState(false);
    const [previewPublic, setPreviewPublic] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const [adminResponse, publicResponse] = await Promise.all([
                premiumAdminAction<{ channels: TChannel[] }>('contact_list'),
                fetch('/premium/api/premium/contacts').then(r => r.json()).catch(() => null),
            ]);
            if (!adminResponse.ok) throw new Error(adminResponse.error || 'Failed to load channels');
            setChannels(adminResponse.data?.channels || []);
            setPublicPreview(publicResponse?.channels || []);
        } catch (err) {
            setError((err as Error)?.message || 'Failed to load channels');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const act = async (fn: () => Promise<{ ok: boolean; data: any; error?: string }>, successMessage: string) => {
        if (uploadingIcon) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const response = await fn();
            if (!response.ok) throw new Error(response.error || 'Action failed');
            setNotice(successMessage);
            setDraft(emptyDraft);
            setShowForm(false);
            await load();
        } catch (err) {
            setError((err as Error)?.message || 'Action failed');
        } finally {
            setBusy(false);
        }
    };

    const selectIconFile = async (file?: File) => {
        if (!file) return;
        setUploadingIcon(true);
        setIconError('');
        try {
            const image = await normalizeContactIconUpload(file);
            setDraft(current => ({ ...current, icon_image: image }));
        } catch (err) {
            setIconError(localize((err as Error)?.message || 'This icon could not be uploaded.'));
        } finally {
            setUploadingIcon(false);
        }
    };

    const saveDraft = () => {
        if (uploadingIcon) return;
        const isEdit = Boolean(draft.id);
        const payload = { ...draft, reason: isEdit ? 'channel edited' : 'channel created' };
        return act(
            () => premiumAdminAction(isEdit ? 'contact_update' : 'contact_create', payload),
            isEdit ? localize('Channel updated.') : localize('Channel created (unpublished). Publish it when ready.')
        );
    };

    const editChannel = (channel: TChannel) => {
        setDraft({
            id: channel.id,
            channel_type: channel.channel_type,
            display_label: channel.display_label,
            description: channel.description || '',
            destination: channel.destination,
            icon_name: channel.icon_name || '',
            icon_image: channel.icon_image || null,
            is_enabled: channel.is_enabled,
            is_featured: channel.is_featured,
            private_admin_note: channel.private_admin_note || '',
        });
        setIconError('');
        setShowForm(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const toggleField = (channel: TChannel, field: 'is_published' | 'is_enabled' | 'is_featured') =>
        act(
            () =>
                premiumAdminAction('contact_update', {
                    id: channel.id,
                    [field]: !channel[field],
                    reason: `${field} → ${!channel[field]}`,
                }),
            localize('Channel updated.')
        );

    const removeChannel = (channel: TChannel) => {
        if (!window.confirm(localize(`Delete "${channel.display_label}"? This cannot be undone.`))) return;
        return act(
            () => premiumAdminAction('contact_delete', { id: channel.id, reason: 'deleted by admin' }),
            localize('Channel deleted.')
        );
    };

    const move = (index: number, direction: -1 | 1) => {
        const next = [...channels];
        const target = index + direction;
        if (target < 0 || target >= next.length) return;
        [next[index], next[target]] = [next[target], next[index]];
        setChannels(next);
        return act(
            () => premiumAdminAction('contact_reorder', { ordered_ids: next.map(c => c.id), reason: 'reordered' }),
            localize('Order saved.')
        );
    };

    const publicNow = useMemo<TPublicContactChannel[]>(
        () => channels.filter(c => c.is_published && c.is_enabled && c.validation_status === 'approved').map(c => ({
            id: c.id, type: c.channel_type, label: c.display_label, href: c.destination,
            description: c.description, featured: c.is_featured, icon: c.icon_name, icon_image: c.icon_image,
        })),
        [channels]
    );
    const previewChannels = previewPublic ? publicPreview : publicNow;

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>{localize('Contact Channels')}</h2>
                    <p className='premium-page__hint'>
                        {localize(
                            'Public contact methods shown on the Contact page. Multiple entries of the same type are allowed; every destination is validated server-side before it can go live.'
                        )}
                    </p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                    <button className='premium-btn premium-btn--primary' disabled={busy || uploadingIcon} onClick={() => { setDraft(emptyDraft); setIconError(''); setShowForm(!showForm); }}>
                        <Plus size={14} /> {localize('Add channel')}
                    </button>
                    <button className='premium-btn premium-btn--ghost' onClick={load} disabled={busy}>
                        <RefreshCw size={14} /> {localize('Refresh')}
                    </button>
                </div>
            </div>
            {notice && <div className='premium-alert premium-alert--info'>{notice}</div>}
            {error && <div className='premium-alert premium-alert--error'>{error}</div>}

            {showForm && (
                <div className='premium-card' style={{ maxWidth: '100%', marginBottom: 16 }}>
                    <h3>{draft.id ? localize('Edit channel') : localize('New channel')}</h3>
                    <div className='premium-grid-2'>
                        <label className='premium-field'>
                            <span>{localize('Type')}</span>
                            <select value={draft.channel_type} onChange={e => setDraft({ ...draft, channel_type: e.target.value })}>
                                {TYPE_OPTIONS.map(option => (
                                    <option key={option.value} value={option.value}>{option.label}</option>
                                ))}
                            </select>
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Destination')}</span>
                            <input
                                value={draft.destination}
                                onChange={e => setDraft({ ...draft, destination: e.target.value })}
                                placeholder={TYPE_OPTIONS.find(o => o.value === draft.channel_type)?.hint}
                            />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Display label')}</span>
                            <input value={draft.display_label} onChange={e => setDraft({ ...draft, display_label: e.target.value })} />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Public description (optional)')}</span>
                            <input value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} />
                        </label>
                    </div>
                    <fieldset className='premium-section' style={{ minWidth: 0, margin: '12px 0' }}>
                        <legend>{localize('Channel icon')}</legend>
                        <div className='premium-grid-2'>
                            <label className='premium-field'>
                                <span>{localize('Icon style')}</span>
                                <select
                                    value={getContactIconPreset(draft.icon_name)}
                                    disabled={busy || uploadingIcon}
                                    onChange={e => setDraft({ ...draft, icon_name: e.target.value, icon_image: null })}
                                >
                                    <option value=''>{localize('Platform default')}</option>
                                    {CONTACT_ICON_OPTIONS.map(([value, label]) => (
                                        <option key={value} value={value}>{localize(label)}</option>
                                    ))}
                                </select>
                            </label>
                            <label className='premium-field'>
                                <span>{localize('Upload custom icon')}</span>
                                <input
                                    type='file'
                                    accept='image/png,image/jpeg,image/webp'
                                    disabled={busy || uploadingIcon}
                                    aria-describedby='premium-contact-icon-help'
                                    onChange={event => {
                                        const file = event.currentTarget.files?.[0];
                                        event.currentTarget.value = '';
                                        void selectIconFile(file);
                                    }}
                                />
                            </label>
                        </div>
                        <p id='premium-contact-icon-help' className='premium-page__hint'>
                            {localize('PNG, JPEG or WebP, up to 1 MB. The image replaces the chosen icon until you remove it.')}
                        </p>
                        <div className='premium-card__actions'>
                            <PremiumContactIcon type={draft.channel_type} icon={draft.icon_name} image={draft.icon_image} size={28} />
                            <span>{localize(uploadingIcon ? 'Processing icon…' : 'Icon preview')}</span>
                            {draft.icon_image && (
                                <button
                                    type='button'
                                    className='premium-btn premium-btn--ghost'
                                    disabled={busy || uploadingIcon}
                                    onClick={() => setDraft(current => ({ ...current, icon_image: null }))}
                                >
                                    {localize('Remove uploaded icon')}
                                </button>
                            )}
                        </div>
                        {iconError && <p role='alert'>{iconError}</p>}
                    </fieldset>
                    <label className='premium-field' style={{ maxWidth: 420 }}>
                        <span>{localize('Private admin note (never shown publicly)')}</span>
                        <textarea rows={2} value={draft.private_admin_note} onChange={e => setDraft({ ...draft, private_admin_note: e.target.value })} />
                    </label>
                    <div className='premium-filters' style={{ marginTop: 10 }}>
                        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.84rem' }}>
                            <input type='checkbox' checked={draft.is_enabled} onChange={e => setDraft({ ...draft, is_enabled: e.target.checked })} />
                            {localize('Enabled')}
                        </label>
                        {draft.channel_type === 'whatsapp' && (
                            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.84rem' }}>
                                <input type='checkbox' checked={draft.is_featured} onChange={e => setDraft({ ...draft, is_featured: e.target.checked })} />
                                {localize('Featured WhatsApp')}
                            </label>
                        )}
                    </div>
                    <div className='premium-card__actions'>
                        <button className='premium-btn premium-btn--primary' disabled={busy || uploadingIcon} onClick={saveDraft}>
                            {draft.id ? localize('Save changes') : localize('Create channel')}
                        </button>
                        <button className='premium-btn premium-btn--ghost' disabled={busy || uploadingIcon} onClick={() => { setDraft(emptyDraft); setIconError(''); setShowForm(false); }}>
                            {localize('Cancel')}
                        </button>
                    </div>
                </div>
            )}

            <div className='premium-table-wrap'>
                <table className='premium-table'>
                    <thead>
                        <tr>
                            <th>{localize('Order')}</th>
                            <th>{localize('Channel')}</th>
                            <th>{localize('Destination')}</th>
                            <th>{localize('State')}</th>
                            <th>{localize('Live?')}</th>
                            <th>{localize('Actions')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading && <tr><td colSpan={6}>{localize('Loading…')}</td></tr>}
                        {!loading && channels.length === 0 && (
                            <tr><td colSpan={6}>{localize('No channels yet — add the first one.')}</td></tr>
                        )}
                        {!loading &&
                            channels.map((channel, index) => {
                                const live = channel.is_published && channel.is_enabled && channel.validation_status === 'approved';
                                return (
                                    <tr key={channel.id}>
                                        <td>
                                            <button className='premium-btn premium-btn--ghost' disabled={busy || index === 0} onClick={() => move(index, -1)} aria-label={localize('Move up')}>
                                                <ArrowUp size={12} />
                                            </button>{' '}
                                            <button className='premium-btn premium-btn--ghost' disabled={busy || index === channels.length - 1} onClick={() => move(index, 1)} aria-label={localize('Move down')}>
                                                <ArrowDown size={12} />
                                            </button>
                                        </td>
                                        <td>
                                            <PremiumContactIcon type={channel.channel_type} icon={channel.icon_name} image={channel.icon_image} size={16} />{' '}
                                            <strong>{channel.display_label}</strong>
                                            {channel.is_featured && <span className='premium-chip premium-chip--approved'> {localize('featured')}</span>}
                                        </td>
                                        <td className='premium-page__hint'>{channel.destination}</td>
                                        <td>
                                            <span className={`premium-chip ${channel.is_published ? 'premium-chip--approved' : 'premium-chip--pending'}`}>
                                                {channel.is_published ? localize('published') : localize('draft')}
                                            </span>{' '}
                                            <span className={`premium-chip ${channel.is_enabled ? 'premium-chip--active' : 'premium-chip--stopped'}`}>
                                                {channel.is_enabled ? localize('enabled') : localize('disabled')}
                                            </span>
                                        </td>
                                        <td>
                                            <span className={`premium-chip ${live ? 'premium-chip--active' : 'premium-chip--pending'}`}>
                                                {live ? localize('visible to public') : localize('hidden')}
                                            </span>
                                        </td>
                                        <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                            <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => toggleField(channel, 'is_published')}>
                                                {channel.is_published ? localize('Unpublish') : localize('Publish')}
                                            </button>
                                            <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => toggleField(channel, 'is_enabled')}>
                                                {channel.is_enabled ? localize('Disable') : localize('Enable')}
                                            </button>
                                            <button className='premium-btn premium-btn--ghost' disabled={busy || uploadingIcon} onClick={() => editChannel(channel)}>
                                                <Eye size={12} /> {localize('Edit')}
                                            </button>
                                            <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => removeChannel(channel)}>
                                                <Trash2 size={12} /> {localize('Delete')}
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                    </tbody>
                </table>
            </div>

            <section className='premium-section'>
                <div className='premium-page__header' style={{ marginBottom: 8 }}>
                    <h3>{localize('Public preview')}</h3>
                    <button className='premium-btn premium-btn--ghost' onClick={() => setPreviewPublic(!previewPublic)}>
                        {previewPublic ? localize('Show admin view') : localize('Show live endpoint data')}
                    </button>
                </div>
                <p className='premium-page__hint'>
                    {previewPublic
                        ? localize('Exactly what an anonymous visitor of the Contact page receives from the public endpoint right now.')
                        : localize('Preview based on current published channels in Admin.')}
                </p>
                <div className='premium-filters' style={{ marginTop: 8 }}>
                    {previewChannels.length === 0 && (
                        <span className='premium-page__hint'>{localize('Nothing published yet — visitors see the friendly empty state.')}</span>
                    )}
                    {previewChannels.map(channel => (
                        <a key={channel.id} className='premium-btn premium-btn--ghost' href={channel.href} target={channel.href.startsWith('http') ? '_blank' : undefined} rel='noopener noreferrer'>
                            <PremiumContactIcon type={channel.type} icon={channel.icon} image={channel.icon_image} size={16} /> {channel.label}{channel.featured ? ' ★' : ''}
                        </a>
                    ))}
                </div>
            </section>
        </div>
    );
};

export default AdminContactsPage;
