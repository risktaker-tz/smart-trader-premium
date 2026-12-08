import { useEffect, useRef, useState, type FormEvent } from 'react';
import { saveAdmin, uploadArtwork, type AdminTopic, type Kind, type Theme } from './api';
import './materials.scss';

const draft = (position: number): AdminTopic => ({
    slug: '', title: '', description: '', position, published: false, cards: [],
    reader_pages: [], reader_approved: false, version: 0,
});
const labels = (value: string) => value.split('\n').map(label => label.trim()).filter(Boolean);

export default function AdminLearningMaterials() {
    const [enabled, setEnabled] = useState<boolean | null>(null);
    const [topics, setTopics] = useState<AdminTopic[]>([]);
    const [selected, setSelected] = useState<AdminTopic | null>(null);
    const [cardLabels, setCardLabels] = useState('');
    const [readerLabels, setReaderLabels] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [kind, setKind] = useState<Kind>('card');
    const [theme, setTheme] = useState<Theme | 'both'>('light');
    const [index, setIndex] = useState(0);
    const [files, setFiles] = useState<File[]>([]);
    const artworkInput = useRef<HTMLInputElement>(null);
    const select = (topic: AdminTopic | null) => {
        setSelected(topic);
        setCardLabels(topic?.cards.join('\n') || '');
        setReaderLabels(topic?.reader_pages.join('\n') || '');
        setKind('card'); setTheme('light'); setIndex(0); setFiles([]);
        if (artworkInput.current) artworkInput.current.value = '';
    };
    const refresh = async () => {
        const data = await saveAdmin<{ enabled: boolean; topics: AdminTopic[] }>('list');
        setEnabled(data.enabled);
        setTopics(data.topics);
    };
    useEffect(() => {
        let mounted = true;
        saveAdmin<{ enabled: boolean; topics: AdminTopic[] }>('list').then(data => {
            if (mounted) { setEnabled(data.enabled); setTopics(data.topics); }
        }).catch(error => { if (mounted) setMessage((error as Error).message); });
        return () => { mounted = false; };
    }, []);
    const execute = async (work: () => Promise<void>, success: string) => {
        setBusy(true);
        setMessage('');
        try { await work(); setMessage(success); }
        catch (error) { setMessage((error as Error).message); }
        finally { setBusy(false); }
    };
    const saveTopic = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!selected || busy) return;
        void execute(async () => {
            const { topic } = await saveAdmin<{ topic: AdminTopic }>('save_topic', {
                ...selected, cards: labels(cardLabels), reader_pages: labels(readerLabels),
            });
            select(topic);
            await refresh();
        }, 'Category saved.');
    };
    return <section className='learning-materials-admin' aria-label='Extra Learning Materials settings'>
        <h2>Extra Learning Materials</h2>
        <p>Turning this off hides the Home card and blocks material access for members.</p>
        {enabled !== null && <label className='learning-materials-admin__check'>
            <input type='checkbox' checked={enabled} disabled={busy}
                onChange={event => {
                    const next = event.target.checked;
                    void execute(async () => {
                        const result = await saveAdmin<{ enabled: boolean }>('set_enabled', { enabled: next });
                        setEnabled(result.enabled);
                    }, next ? 'Materials are available for members.' : 'Materials are hidden from members.');
                }} />
            Enable Extra Learning Materials
        </label>}
        <div className='learning-materials-admin__topic-controls' role='group' aria-label='Material categories'>
            {topics.map(topic => <button disabled={busy} type='button' key={topic.slug} aria-pressed={selected?.slug === topic.slug}
                onClick={() => select(topic)}>
                {topic.title} ({topic.published ? 'Published' : 'Draft'})
            </button>)}
            <button type='button' disabled={busy || enabled === null} onClick={() => select(draft(Math.min(10000, Math.max(-1, ...topics.map(topic => topic.position)) + 1)))}>Add category</button>
        </div>
        {selected && <>
            <form onSubmit={saveTopic}>
                <fieldset disabled={busy}>
                    <legend>Category settings</legend>
                    <label>Category ID <input required value={selected.slug} maxLength={64} pattern='[a-z0-9]+(?:\x2D[a-z0-9]+)*' readOnly={selected.version > 0}
                        onChange={event => setSelected({ ...selected, slug: event.target.value })} /></label>
                    <label>Title <input required value={selected.title} maxLength={120}
                        onChange={event => setSelected({ ...selected, title: event.target.value })} /></label>
                    <label>Description <textarea value={selected.description} maxLength={700}
                        onChange={event => setSelected({ ...selected, description: event.target.value })} /></label>
                    <label>Position <input type='number' min={0} max={10000} required value={selected.position}
                        onChange={event => setSelected({ ...selected, position: Number(event.target.value) })} /></label>
                    <label>Gallery card names, one per line <textarea value={cardLabels} onChange={event => setCardLabels(event.target.value)} /></label>
                    <label>Reading edition page names, one per line <textarea value={readerLabels} onChange={event => setReaderLabels(event.target.value)} /></label>
                    <label className='learning-materials-admin__check'><input type='checkbox' checked={selected.published}
                        onChange={event => setSelected({ ...selected, published: event.target.checked })} />Publish category</label>
                    <label className='learning-materials-admin__check'><input type='checkbox' checked={selected.reader_approved}
                        onChange={event => setSelected({ ...selected, reader_approved: event.target.checked })} />Publish approved reading edition</label>
                    <button type='submit'>Save category</button>
                </fieldset>
            </form>
            {selected.version > 0 && <form key={selected.slug} onSubmit={event => {
                event.preventDefault();
                if (!files.length || busy) return;
                const max = kind === 'card' ? 24 : 60;
                if (!Number.isInteger(index) || index < 0 || index + files.length > max) {
                    setMessage('Choose a starting page with room for the entire batch.');
                    return;
                }
                if (files.some(file => file.size > 1536000 || !/\.webp$/i.test(file.name))) {
                    setMessage('Each picture must be a WebP file up to 1.5 MB.');
                    return;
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
            }}>
                <fieldset disabled={busy}>
                    <legend>Upload pictures to {selected.title}</legend>
                    <p>Choose one picture or a batch in slide order. For each new slide, add its name on its own line above. Both themes are required before publishing. Reading pages also use WebP, not the original PDF.</p>
                    <label>Artwork type <select value={kind} onChange={event => { setKind(event.target.value as Kind); setIndex(0); }}>
                        <option value='card'>Gallery card</option><option value='reader'>Reading page</option>
                    </select></label>
                    <label>Theme <select value={theme} onChange={event => setTheme(event.target.value as Theme | 'both')}>
                        <option value='light'>Light</option><option value='dark'>Dark</option><option value='both'>Same artwork for light and dark</option>
                    </select></label>
                    <label>Starting page number <input required type='number' min={1} max={kind === 'card' ? 24 : 60} value={index + 1}
                        onChange={event => setIndex(Number(event.target.value) - 1)} /></label>
                    <label>WebP pictures (up to 1.5 MB each) <input type='file' ref={artworkInput}
                        accept='.webp,image/webp' multiple onChange={event => setFiles(Array.from(event.target.files ?? []))} /></label>
                    {files.length > 0 && <ol start={index + 1} aria-label='Picture upload order'>
                        {files.map((picture, i) => <li key={i + ':' + picture.name}>{picture.name}</li>)}
                    </ol>}
                    <button type='submit' disabled={!files.length}>Upload pictures</button>
                </fieldset>
            </form>}
            <button type='button' disabled={busy} onClick={() => select(null)}>Close category settings</button>
        </>}
        {message && <p role='status'>{message}</p>}
    </section>;
}
