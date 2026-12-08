import { useEffect, useRef, useState, type FormEvent } from 'react';
import { saveAdmin, uploadArtwork, type AdminTopic, type Kind, type Theme } from './api';
import './materials.scss';

type Step = 'details' | 'uploads' | 'publish';
const steps = [
    { id: 'details', label: 'Category details' },
    { id: 'uploads', label: 'Gallery uploads' },
    { id: 'publish', label: 'Publishing' },
] as const;

const draft = (position: number): AdminTopic => ({
    slug: '', title: '', description: '', position, published: false, cards: [],
    reader_pages: [], reader_approved: false, version: 0,
});
const labels = (value: string) => value.split('\n').map(label => label.trim()).filter(Boolean);
const slugFor = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');
const btn = 'premium-btn premium-btn--ghost';
const primary = 'premium-btn premium-btn--primary';

export default function AdminLearningMaterials() {
    const [enabled, setEnabled] = useState<boolean | null>(null);
    const [topics, setTopics] = useState<AdminTopic[]>([]);
    const [selected, setSelected] = useState<AdminTopic | null>(null);
    const [saved, setSaved] = useState<AdminTopic | null>(null);
    const [step, setStep] = useState<Step>('details');
    const [cardLabels, setCardLabels] = useState('');
    const [readerLabels, setReaderLabels] = useState('');
    const [slugEdited, setSlugEdited] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [failed, setFailed] = useState(false);
    const [kind, setKind] = useState<Kind>('card');
    const [theme, setTheme] = useState<Theme | 'both'>('light');
    const [index, setIndex] = useState(0);
    const [files, setFiles] = useState<File[]>([]);
    const artworkInput = useRef<HTMLInputElement>(null);
    const workbenchHeading = useRef<HTMLHeadingElement>(null);

    const select = (topic: AdminTopic | null, nextStep: Step = 'details') => {
        setSelected(topic); setSaved(topic); setStep(nextStep);
        setCardLabels(topic?.cards.join('\n') || '');
        setReaderLabels(topic?.reader_pages.join('\n') || '');
        setSlugEdited(false); setKind('card'); setTheme('light'); setIndex(0); setFiles([]);
        if (artworkInput.current) artworkInput.current.value = '';
    };
    const abandon = (topic: AdminTopic | null) => {
        if (selected && saved && (JSON.stringify(selected) !== JSON.stringify(saved) ||
            cardLabels !== saved.cards.join('\n') || readerLabels !== saved.reader_pages.join('\n') || files.length > 0) &&
            !window.confirm('Leave this category and discard unsaved changes or selected files?')) return;
        setMessage(''); setFailed(false);
        select(topic);
        if (topic) window.requestAnimationFrame(() => workbenchHeading.current?.focus({ preventScroll: true }));
    };

    useEffect(() => {
        let mounted = true;
        saveAdmin<{ enabled: boolean; topics: AdminTopic[] }>('list').then(data => {
            if (mounted) { setEnabled(data.enabled); setTopics(data.topics); }
        }).catch(error => { if (mounted) { setFailed(true); setMessage((error as Error).message); } });
        return () => { mounted = false; };
    }, []);

    const execute = async (work: () => Promise<void>, success: string) => {
        setBusy(true); setMessage(''); setFailed(false);
        try { await work(); setMessage(success); }
        catch (error) { setFailed(true); setMessage((error as Error).message); }
        finally { setBusy(false); }
    };

    const saveTopic = (event: FormEvent<HTMLFormElement>, publishing: boolean) => {
        event.preventDefault();
        if (!selected || !saved || busy) return;
        const payload = {
            ...selected,
            ...(publishing ? {} : { published: saved.published, reader_approved: saved.reader_approved }),
            cards: labels(cardLabels), reader_pages: labels(readerLabels),
        };
        if (publishing && (!saved.version || detailsDirty)) return;
        void execute(async () => {
            const { topic } = await saveAdmin<{ topic: AdminTopic }>('save_topic', payload);
            setTopics(current => [...current.filter(item => item.slug !== topic.slug), topic]
                .sort((a, b) => a.position - b.position || a.slug.localeCompare(b.slug)));
            select(topic, saved.version ? step : 'uploads');
        }, publishing ? (payload.published ? 'Category published.' : 'Category saved as a draft.') : 'Category saved.');
    };

    const upload = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!selected?.version || !files.length || busy) return;
        const max = kind === 'card' ? 24 : 60;
        if (!Number.isInteger(index) || index < 0 || index + files.length > max) {
            setFailed(true); setMessage('Choose a starting page with room for the entire batch.'); return;
        }
        if (files.some(file => file.size > 1536000 || !/\.webp$/i.test(file.name))) {
            setFailed(true); setMessage('Each picture must be a WebP file up to 1.5 MB.'); return;
        }
        const themes: Theme[] = theme === 'both' ? ['light', 'dark'] : [theme];
        void execute(async () => {
            let uploaded = 0;
            try {
                for (const [offset, file] of files.entries()) {
                    for (const target of themes) {
                        await uploadArtwork(selected.slug, kind, target, index + offset, file);
                        uploaded++;
                    }
                }
            } catch (error) {
                throw new Error(uploaded + ' of ' + (files.length * themes.length) + ' uploads completed. ' + (error as Error).message);
            }
            setFiles([]);
            if (artworkInput.current) artworkInput.current.value = '';
        }, 'Private pictures uploaded to ' + selected.title + '.');
    };

    const numberedLabels = kind === 'card' ? labels(cardLabels) : labels(readerLabels);
    const detailsDirty = Boolean(saved && selected && (
        saved.title !== selected.title || saved.slug !== selected.slug || saved.position !== selected.position ||
        saved.description !== selected.description || saved.cards.join('\n') !== cardLabels || saved.reader_pages.join('\n') !== readerLabels
    ));
    return <section className='premium-page learning-materials-admin' aria-label='Extra Learning Materials settings'>
        <header className='premium-page__header'>
            <div><h2>Extra Learning Materials</h2><p className='premium-page__hint'>Manage member categories, pictures, and publishing.</p></div>
            <button className={primary} type='button' disabled={busy || enabled === null}
                onClick={() => abandon(draft(Math.min(10000, Math.max(-1, ...topics.map(topic => topic.position)) + 1)))}>
                Add category
            </button>
        </header>
        <section className='premium-card learning-materials-admin__panel' aria-labelledby='materials-visibility-heading'>
            <div><h3 id='materials-visibility-heading'>Member visibility</h3>
                <p className='premium-page__hint'>Turning this off hides every category and blocks member access to the pictures.</p></div>
            {enabled === null ? <p role='status'>Loading visibility settings…</p> : <div className='learning-materials-admin__visibility'>
                <span className='learning-materials-admin__badge' data-published={enabled}>{enabled ? 'Materials on' : 'Materials off'}</span>
                <label className='learning-materials-admin__check'>
                    <input type='checkbox' checked={enabled} disabled={busy}
                        onChange={event => {
                            const next = event.target.checked;
                            void execute(async () => {
                                const result = await saveAdmin<{ enabled: boolean }>('set_enabled', { enabled: next });
                                setEnabled(result.enabled);
                            }, next ? 'Materials are available for members.' : 'Materials are hidden from members.');
                        }} />
                    Enable Extra Learning Materials
                </label>
            </div>}
        </section>
        <section className='premium-card learning-materials-admin__panel' aria-labelledby='materials-categories-heading'>
            <h3 id='materials-categories-heading'>Categories</h3>
            <p className='premium-page__hint'>Select a category to edit just that slideshow.</p>
            <div className='learning-materials-admin__topic-controls' role='group' aria-label='Material categories'>
                {topics.map(topic => <button disabled={busy} type='button' key={topic.slug} aria-pressed={selected?.slug === topic.slug}
                    aria-label={topic.title + (topic.published ? ' (Published)' : ' (Draft)')}
                    className='learning-materials-admin__category' onClick={() => {
                        if (selected?.slug !== topic.slug) abandon(topic);
                    }}>
                    <strong>{topic.title}</strong>
                    <span className='learning-materials-admin__badge' data-published={topic.published}>{topic.published ? 'Published' : 'Draft'}</span>
                    <span className='learning-materials-admin__muted'>{topic.cards.length} {topic.cards.length === 1 ? 'slide' : 'slides'}</span>
                </button>)}
            </div>
            {enabled !== null && !topics.length && <p>No categories yet.</p>}
        </section>
        {message && <p className={'premium-alert premium-alert--' + (failed ? 'error' : 'info')} role={failed ? 'alert' : 'status'}>{message}</p>}
        {selected && <section className='premium-card learning-materials-admin__panel' aria-labelledby='materials-workbench-heading'>
            <header className='learning-materials-admin__workbench-header'>
                <div><h3 id='materials-workbench-heading' ref={workbenchHeading} tabIndex={-1}>{saved?.title || 'New category'}</h3>
                    <p className='premium-page__hint'>Only this category is affected by the settings below.</p></div>
                <button type='button' className={btn} disabled={busy} onClick={() => abandon(null)}>Close category settings</button>
            </header>
            <div className='learning-materials-admin__steps' role='group' aria-label='Category setup steps'>
                {steps.map((item, i) => <button type='button' key={item.id} aria-pressed={step === item.id} className={btn}
                    disabled={busy || (!selected.version && item.id !== 'details')} onClick={() => setStep(item.id)}>
                    <span aria-hidden='true'>{i + 1}. </span>{item.label}
                </button>)}
            </div>
            {step === 'details' && <form onSubmit={event => saveTopic(event, false)}>
                <fieldset disabled={busy}>
                    <legend>Category settings</legend>
                    <div className='learning-materials-admin__fields'>
                        <label>Title <input required value={selected.title} maxLength={120}
                            onChange={event => setSelected({ ...selected, title: event.target.value,
                                ...(!selected.version && !slugEdited ? { slug: slugFor(event.target.value) } : {}),
                            })} /></label>
                        <label>Category ID <input required value={selected.slug} maxLength={64} pattern='[a-z0-9]+(?:\x2D[a-z0-9]+)*'
                            readOnly={selected.version > 0} onChange={event => {
                                setSlugEdited(true); setSelected({ ...selected, slug: event.target.value });
                            }} /></label>
                    </div>
                    <label>Description <textarea rows={2} value={selected.description} maxLength={700}
                        onChange={event => setSelected({ ...selected, description: event.target.value })} /></label>
                    <label>Gallery card names, one per line <textarea rows={Math.min(14, Math.max(4, labels(cardLabels).length + 1))}
                        value={cardLabels} onChange={event => setCardLabels(event.target.value)} /></label>
                    <p className='premium-page__hint'>Each line matches the picture at that slide number.</p>
                    <details>
                        <summary>Advanced: display order and reading edition</summary>
                        <label>Position <input type='number' min={0} max={10000} required value={selected.position}
                            onChange={event => setSelected({ ...selected, position: Number(event.target.value) })} /></label>
                        <label>Reading edition page names, one per line <textarea rows={3} value={readerLabels}
                            onChange={event => setReaderLabels(event.target.value)} /></label>
                    </details>
                    <button className={primary} type='submit'>Save category</button>
                </fieldset>
            </form>}
            {step === 'uploads' && selected.version > 0 && <form onSubmit={upload}>
                <fieldset disabled={busy}>
                    <legend>Upload pictures to {saved?.title}</legend>
                    <p className='premium-page__hint'>Choose pictures in slide order. The file list shows which positions will be updated. Uploading does not publish a draft.</p>
                    <div className='learning-materials-admin__fields'>
                        <label>Artwork type <select value={kind} onChange={event => { setKind(event.target.value as Kind); setIndex(0); }}>
                            <option value='card'>Gallery card</option><option value='reader'>Reading page</option>
                        </select></label>
                        <label>Theme <select value={theme} onChange={event => setTheme(event.target.value as Theme | 'both')}>
                            <option value='light'>Light</option><option value='dark'>Dark</option>
                            <option value='both'>Same artwork for light and dark</option>
                        </select></label>
                        <label>Starting page number <input required type='number' min={1} max={kind === 'card' ? 24 : 60} value={index + 1}
                            onChange={event => setIndex(Number(event.target.value) - 1)} /></label>
                        <label>WebP pictures (up to 1.5 MB each) <input type='file' ref={artworkInput} accept='.webp,image/webp' multiple
                            onChange={event => setFiles(Array.from(event.target.files ?? []))} /></label>
                    </div>
                    {files.length > 0 && <ol start={index + 1} className='learning-materials-admin__order' aria-label='Picture upload order'>
                        {files.map((picture, i) => <li key={i + ':' + picture.name}>
                            <span>{picture.name}</span><span className='learning-materials-admin__muted'>{numberedLabels[index + i] || 'No slide name yet'}</span>
                        </li>)}
                    </ol>}
                    {busy && <p role='status'>Uploading private pictures…</p>}
                    <div className='learning-materials-admin__actions'>
                        <button className={primary} type='submit' disabled={!files.length}>Upload pictures</button>
                        <button className={btn} type='button' disabled={busy} onClick={() => setStep('publish')}>Review publishing</button>
                    </div>
                </fieldset>
            </form>}
            {step === 'publish' && selected.version > 0 && <form onSubmit={event => saveTopic(event, true)}>
                <fieldset disabled={busy}>
                    <legend>Publish to members</legend>
                    <p className='premium-page__hint'>This category has {labels(cardLabels).length} gallery names. Every named slide needs both light and dark artwork before it can go live.</p>
                    {enabled === false && <p className='premium-page__hint'>Materials are off. Published categories stay hidden until you turn materials back on.</p>}
                    <label className='learning-materials-admin__check'><input type='checkbox' checked={selected.published}
                        onChange={event => setSelected({ ...selected, published: event.target.checked })} />Publish category</label>
                    {(labels(readerLabels).length > 0 || selected.reader_approved) && <label className='learning-materials-admin__check'>
                        <input type='checkbox' checked={selected.reader_approved}
                            onChange={event => setSelected({ ...selected, reader_approved: event.target.checked })} />Publish approved reading edition
                    </label>}
                    {detailsDirty && <p className='premium-page__hint'>Save your category details before changing publishing.</p>}
                    <button type='submit' className={primary} disabled={detailsDirty}>Save publishing</button>
                </fieldset>
            </form>}
        </section>}
    </section>;
}
