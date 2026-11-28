import { promises as fs } from 'fs';
import path from 'path';
import {
    createMonitorVoiceClipPlayer,
    isKnownMonitorVoiceClip,
    MONITOR_MARKET_CLIP_BY_SYMBOL,
    MONITOR_VOICE_CLIP_IDS,
    MONITOR_VOICE_PACK_BASE,
    MONITOR_VOICE_PAUSE_CLAUSE,
    MONITOR_VOICE_PRELOAD_CLIP_IDS,
    monitorVoiceClipUrl,
    monitorVoiceMoreTailClip,
    monitorVoiceSentenceClip,
} from '../auto-market-monitor-realistic-voice';
import {
    buildAutoMarketMonitorFoundVoice,
    buildAutoMarketMonitorNotificationBatch,
    buildAutoMarketMonitorVoiceClips,
    buildAutoMarketMonitorVoiceMessage,
    createMonitorNotificationSequencer,
    MONITOR_NOTIFICATION_DEFAULTS,
    MONITOR_VOICE_MAX_NAMES,
    type TMonitorNotificationEvent,
    type TMonitorNotificationSettings,
} from '../auto-market-monitor-sounds';

const found = (symbol: string, side: 'over' | 'under', displayName?: string): TMonitorNotificationEvent => ({
    symbol,
    displayName: displayName || symbol,
    side,
    type: 'found',
});

const disqualified = (symbol: string, side: 'over' | 'under', displayName?: string): TMonitorNotificationEvent => ({
    symbol,
    displayName: displayName || symbol,
    side,
    type: 'disqualified',
});

const voiceFile = (clipId: string): string =>
    path.join(process.cwd(), 'public', monitorVoiceClipUrl(clipId).replace(/^\//, ''));

describe('Auto Market Monitor realistic voice — clip manifest', () => {
    it('maps every preloaded opener clip id to a real file in public/assets/media/voice', async () => {
        // The openers are the only eagerly preloaded clips — they start
        // every multi-name sentence.
        expect(MONITOR_VOICE_PRELOAD_CLIP_IDS).toHaveLength(8);
        for (const clipId of MONITOR_VOICE_PRELOAD_CLIP_IDS) {
            expect(isKnownMonitorVoiceClip(clipId)).toBe(true);
            await expect(fs.access(voiceFile(clipId))).resolves.toBeUndefined();
        }
        await expect(fs.access(path.join(process.cwd(), 'public', 'assets', 'media', 'voice'))).resolves.toBeUndefined();
    });

    it('records every monitor symbol with whole sentences and its reachable name variants', async () => {
        // The monitor's four groups (continuous, 1s, daily reset, jump)
        // can discover exactly these symbols — each must have the
        // zero-stitch whole-sentence gold path AND its list variants.
        const monitorSymbols = Object.keys(MONITOR_MARKET_CLIP_BY_SYMBOL).filter(
            symbol => monitorVoiceSentenceClip('over', 'found', symbol) !== null
        );
        expect(monitorSymbols.length).toBeGreaterThanOrEqual(26);
        for (const symbol of monitorSymbols) {
            for (const side of ['over', 'under'] as const) {
                for (const type of ['found', 'disqualified'] as const) {
                    const sentence = monitorVoiceSentenceClip(side, type, symbol);
                    expect(isKnownMonitorVoiceClip(sentence!)).toBe(true);
                    await expect(fs.access(voiceFile(sentence!))).resolves.toBeUndefined();
                }
            }
            const base = MONITOR_MARKET_CLIP_BY_SYMBOL[symbol];
            // Singles always use the whole sentence, so a monitor symbol
            // needs only the list variants (no plain final -f).
            for (const variant of ['-c', '-and-c', '-and-f']) {
                expect(isKnownMonitorVoiceClip(`${base}${variant}`)).toBe(true);
                await expect(fs.access(voiceFile(`${base}${variant}`))).resolves.toBeUndefined();
            }
            expect(isKnownMonitorVoiceClip(`${base}-f`)).toBe(false);
        }
    });

    it('gives every other site symbol its list variants for future monitor groups', async () => {
        const otherSymbols = Object.keys(MONITOR_MARKET_CLIP_BY_SYMBOL).filter(
            symbol => monitorVoiceSentenceClip('over', 'found', symbol) === null
        );
        expect(otherSymbols.length).toBeGreaterThanOrEqual(90);
        for (const symbol of otherSymbols) {
            const base = MONITOR_MARKET_CLIP_BY_SYMBOL[symbol];
            for (const variant of ['-c', '-f', '-and-f']) {
                expect(isKnownMonitorVoiceClip(`${base}${variant}`)).toBe(true);
                await expect(fs.access(voiceFile(`${base}${variant}`))).resolves.toBeUndefined();
            }
        }
    });

    it('records all "and N more" tails and refuses impossible counts', () => {
        expect(monitorVoiceMoreTailClip(1)).toBe('tail-1');
        expect(monitorVoiceMoreTailClip(9)).toBe('tail-9');
        expect(monitorVoiceMoreTailClip(30)).toBe('tail-30');
        expect(monitorVoiceMoreTailClip(31)).toBeNull();
        expect(monitorVoiceMoreTailClip(0)).toBeNull();
        expect(monitorVoiceMoreTailClip(Number.NaN)).toBeNull();
        expect(monitorVoiceMoreTailClip(2.6)).toBe('tail-3');
    });

    it('keeps the whole pack on disk exactly as promised and small enough for the free Vercel Hobby plan', async () => {
        const voiceDir = path.join(process.cwd(), 'public', 'assets', 'media', 'voice');
        const files = await fs.readdir(voiceDir);
        // Every promised clip exists as an .mp3 file — no strays, none missing.
        expect(MONITOR_VOICE_CLIP_IDS.length).toBeGreaterThan(400);
        expect(files.length).toBe(MONITOR_VOICE_CLIP_IDS.length);
        const promised = new Set(MONITOR_VOICE_CLIP_IDS.map(id => `${id}.mp3`));
        files.forEach(file => expect(promised.has(file)).toBe(true));
        let total = 0;
        for (const file of files) total += (await fs.stat(path.join(voiceDir, file))).size;
        // Static, HTTP-cached, fetched clip-by-clip on demand — a few MB
        // of CDN assets, never a per-user model download or server compute.
        expect(total).toBeLessThan(8 * 1024 * 1024);
    });

    it('exposes pack URLs under the stable public assets path', () => {
        expect(MONITOR_VOICE_PACK_BASE).toBe('/assets/media/voice/');
        expect(monitorVoiceClipUrl('market-R_10-c')).toBe('/assets/media/voice/market-R_10-c.mp3');
        expect(isKnownMonitorVoiceClip(MONITOR_VOICE_PAUSE_CLAUSE)).toBe(false);
        expect(isKnownMonitorVoiceClip('opener-over-signal-found')).toBe(true);
        expect(isKnownMonitorVoiceClip('phrase-over-signal-found')).toBe(false);
        expect(isKnownMonitorVoiceClip('market-R_10-unknown')).toBe(false);
        expect(isKnownMonitorVoiceClip('market-BOOM500-f')).toBe(true);
        expect(isKnownMonitorVoiceClip('market-R_10-f')).toBe(false);
    });
});

describe('Auto Market Monitor realistic voice — clip sentence grammar', () => {
    const settings: TMonitorNotificationSettings = { ...MONITOR_NOTIFICATION_DEFAULTS };

    it('speaks a single found market as ONE whole recorded sentence (no stitching)', () => {
        expect(buildAutoMarketMonitorVoiceClips([found('R_100', 'over')], settings)).toEqual([
            'sent-over-found-R_100',
        ]);
        expect(buildAutoMarketMonitorVoiceClips([disqualified('JD50', 'under')], settings)).toEqual([
            'sent-under-disqualified-JD50',
        ]);
    });

    it('groups several markets with continuation clips exactly like the text sentence', () => {
        const events = [
            found('R_100', 'over', 'Volatility 100 Index'),
            found('R_50', 'over', 'Volatility 50 Index'),
            found('R_25', 'under', 'Volatility 25 Index'),
        ];
        expect(buildAutoMarketMonitorVoiceClips(events, settings)).toEqual([
            'opener-over-signals-found',
            'market-R_100-c',
            'market-R_50-and-f',
            MONITOR_VOICE_PAUSE_CLAUSE,
            'sent-under-found-R_25',
        ]);
        const text = buildAutoMarketMonitorVoiceMessage(events, settings);
        expect(text).toBe(
            'Strong Over signals found on Volatility 100 Index and Volatility 50 Index. ' +
                'Strong Under signal found on Volatility 25 Index'
        );
    });

    it('caps long lists strongest-first with the recorded "and N more" tail', () => {
        const known = ['R_10', 'R_25', 'R_50', 'R_75', 'R_100', '1HZ10V', '1HZ25V'];
        const recorded = known.map(symbol => found(symbol, 'over'));
        expect(recorded.length).toBe(MONITOR_VOICE_MAX_NAMES + 2);
        expect(buildAutoMarketMonitorVoiceClips(recorded, settings)).toEqual([
            'opener-over-signals-found',
            'market-R_10-c',
            'market-R_25-c',
            'market-R_50-c',
            'market-R_75-c',
            'market-R_100-and-c',
            'tail-2',
        ]);
        expect(buildAutoMarketMonitorFoundVoice(recorded)).toContain('and 2 more');
    });

    it('mirrors the disqualified grammar with its own clips', () => {
        expect(buildAutoMarketMonitorVoiceClips([disqualified('RDBULL', 'over'), disqualified('RDBEAR', 'over')], settings)).toEqual([
            'opener-over-signals-disqualified',
            'market-RDBULL-c',
            'market-RDBEAR-and-f',
        ]);
    });

    it('composes a single NON-monitor market from the singular opener and a plain final name clip', () => {
        // A symbol without a whole-sentence clip still gets fluent audio:
        // continuation opener ("…found on,") + plain final name variant —
        // exactly the sentence text, no stray "and".
        expect(buildAutoMarketMonitorVoiceClips([found('BOOM500', 'over')], settings)).toEqual([
            'opener-over-signal-found',
            'market-BOOM500-f',
        ]);
    });

    it('gates each voice channel independently and joins the parts with a clause pause', () => {
        const events = [found('R_100', 'over'), disqualified('JD10', 'under')];
        expect(buildAutoMarketMonitorVoiceClips(events, settings)).toEqual([
            'sent-over-found-R_100',
            MONITOR_VOICE_PAUSE_CLAUSE,
            'sent-under-disqualified-JD10',
        ]);
        expect(
            buildAutoMarketMonitorVoiceClips(events, { ...settings, voiceFound: false })
        ).toEqual(['sent-under-disqualified-JD10']);
        expect(
            buildAutoMarketMonitorVoiceClips(events, { ...settings, voiceDisqualified: false })
        ).toEqual(['sent-over-found-R_100']);
        expect(
            buildAutoMarketMonitorVoiceClips(events, { ...settings, voiceFound: false, voiceDisqualified: false })
        ).toBeNull();
    });

    it('degrades the WHOLE sentence to synthesis when any market has no recorded clip', () => {
        expect(buildAutoMarketMonitorVoiceClips([found('UNKNOWN_SYM', 'over')], settings)).toBeNull();
        // One unknown name inside a group breaks only that sentence.
        expect(
            buildAutoMarketMonitorVoiceClips([found('R_100', 'over'), found('FUTURE_MARKET', 'over')], settings)
        ).toBeNull();
        expect(buildAutoMarketMonitorVoiceClips([], settings)).toBeNull();
    });

    it('keeps the batch contract — voice text and clips are coherent', () => {
        const batch = buildAutoMarketMonitorNotificationBatch([found('R_75', 'under', 'Volatility 75 Index')], settings);
        expect(batch.voice).toBe('Strong Under signal found on Volatility 75 Index');
        expect(batch.voiceClips).toEqual(['sent-under-found-R_75']);

        const unmapped = buildAutoMarketMonitorNotificationBatch([found('NEW_MARKET_X', 'over')], settings);
        expect(unmapped.voice).toBe('Strong Over signal found on NEW_MARKET_X');
        expect(unmapped.voiceClips).toBeNull();

        const silent = buildAutoMarketMonitorNotificationBatch([found('R_10', 'over')], {
            ...settings,
            voiceFound: false,
            voiceDisqualified: false,
        });
        expect(silent.voice).toBeNull();
        expect(silent.voiceClips).toBeNull();
    });
});

describe('Auto Market Monitor realistic voice — clip chain player', () => {
    type FakeAudioMode = 'ended' | 'reject' | 'wedge';

    class FakeAudio {
        static instances: FakeAudio[] = [];
        url: string;
        preload = '';
        currentTime = 0;
        onended: (() => void) | null = null;
        onerror: (() => void) | null = null;
        played = 0;
        paused = false;
        mode: FakeAudioMode = 'ended';

        constructor(url: string) {
            this.url = url;
            FakeAudio.instances.push(this);
        }

        play(): Promise<void> | undefined {
            this.played += 1;
            if (this.mode === 'reject') return Promise.reject(new Error('play blocked'));
            return undefined;
        }

        pause() {
            this.paused = true;
        }

        end() {
            this.onended?.();
        }
    }

    const makePlayer = (mode: FakeAudioMode = 'ended') => {
        FakeAudio.instances = [];
        return createMonitorVoiceClipPlayer({
            audioFactory: (url: string) => {
                const audio = new FakeAudio(url);
                audio.mode = mode;
                return audio as unknown as HTMLAudioElement;
            },
        });
    };

    it('plays clips in order — pauses are baked into the clips, only the clause pause is timed', () => {
        jest.useFakeTimers();
        try {
            const chain = makePlayer();
            const calls: string[] = [];
            const handle = chain.play(['market-R_10-c', MONITOR_VOICE_PAUSE_CLAUSE, 'market-R_25-and-f'], {
                onDone: () => calls.push('done'),
                onClipError: () => calls.push('error'),
            });
            expect(calls).toEqual([]);
            let audio = FakeAudio.instances.find(instance => instance.url.endsWith('market-R_10-c.mp3'));
            expect(audio?.played).toBe(1);
            audio!.end();
            // Continuation clips butt-join (no artificial gap); the
            // 300ms clause pause is the only timed gap.
            jest.advanceTimersByTime(300);
            audio = FakeAudio.instances.find(instance => instance.url.endsWith('market-R_25-and-f.mp3'));
            expect(audio?.played).toBe(1);
            audio!.end();
            expect(calls).toEqual(['done']);
            expect(() => handle.abort()).not.toThrow();
        } finally {
            jest.useRealTimers();
        }
    });

    it('falls back on a clip error exactly once and never completes afterwards', () => {
        jest.useFakeTimers();
        try {
            const chain = makePlayer();
            const calls: string[] = [];
            chain.play(['market-R_10-c', 'market-R_25-and-f'], {
                onDone: () => calls.push('done'),
                onClipError: () => calls.push('error'),
            });
            FakeAudio.instances[0].onerror?.();
            expect(calls).toEqual(['error']);
            jest.runAllTimers();
            expect(calls).toEqual(['error']);
        } finally {
            jest.useRealTimers();
        }
    });

    it('treats a rejected play() (autoplay block) as a clip error', async () => {
        jest.useFakeTimers();
        try {
            const chain = makePlayer('reject');
            const calls: string[] = [];
            chain.play(['market-R_50-c'], {
                onDone: () => calls.push('done'),
                onClipError: () => calls.push('error'),
            });
            // The play() rejection surfaces on a microtask.
            await Promise.resolve();
            expect(calls).toEqual(['error']);
            jest.runAllTimers();
            expect(calls).toEqual(['error']);
        } finally {
            jest.useRealTimers();
        }
    });

    it('abort stops the chain: no further clips play and nothing completes', () => {
        jest.useFakeTimers();
        try {
            const chain = makePlayer();
            const calls: string[] = [];
            const handle = chain.play(['market-R_10-c', 'market-R_25-and-f'], {
                onDone: () => calls.push('done'),
                onClipError: () => calls.push('error'),
            });
            FakeAudio.instances[0].end();
            handle.abort();
            jest.runAllTimers();
            expect(calls).toEqual([]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('per-clip watchdog advances a wedged clip so the FIFO queue never stalls', () => {
        jest.useFakeTimers();
        try {
            const chain = makePlayer('wedge');
            const calls: string[] = [];
            chain.play(['market-R_10-c'], {
                onDone: () => calls.push('done'),
                onClipError: () => calls.push('error'),
            });
            // 'ended' never fires — the 12s per-clip safety net must advance.
            jest.advanceTimersByTime(12000);
            expect(calls).toEqual(['done']);
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('Auto Market Monitor realistic voice — sequencer integration', () => {
    it('passes the pre-recorded clip sequence to the speak primitive', () => {
        const calls: Array<{ text: string; clips: string[] }> = [];
        const sequencer = createMonitorNotificationSequencer({
            playSound: (_soundId, finished) => finished(),
            speak: (text, finished, voiceClips) => {
                calls.push({ text, clips: voiceClips || [] });
                finished();
            },
        });
        const batch = buildAutoMarketMonitorNotificationBatch(
            [found('R_10', 'over', 'Volatility 10 Index')],
            MONITOR_NOTIFICATION_DEFAULTS
        );
        sequencer.enqueue(batch);
        expect(calls).toEqual([
            { text: 'Strong Over signal found on Volatility 10 Index', clips: ['sent-over-found-R_10'] },
        ]);
    });

    it('hands empty clips to the speak primitive when the sentence cannot be mapped', () => {
        const clips: Array<string[] | undefined> = [];
        const sequencer = createMonitorNotificationSequencer({
            playSound: (_soundId, finished) => finished(),
            speak: (_text, finished, voiceClips) => {
                clips.push(voiceClips);
                finished();
            },
        });
        sequencer.enqueue(buildAutoMarketMonitorNotificationBatch([found('Mystery_Market', 'over')], MONITOR_NOTIFICATION_DEFAULTS));
        expect(clips).toEqual([[]]);
    });
});
