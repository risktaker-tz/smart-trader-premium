// Bubble Lab premium settlement audio — manager + catalog specs
// (correction 6 revision: the reactive/ambient feature is REMOVED; these
// specs prove the 20 settlement cues survive intact and no reactive surface
// remains in the audio module).
//
// A stub Audio element records play/pause/ended behavior so the bounded
// manager's serialized queue and dedupe registry can be verified without
// real playback.
import { existsSync, readdirSync, statSync } from 'fs';
import path from 'path';
import {
    getSettlementSoundById,
    playBubbleLabPreview,
    playBubbleLabSettlementCue,
    resetBubbleLabAudioManagerForTests,
    SETTLEMENT_LOSS_SOUNDS,
    SETTLEMENT_WIN_SOUNDS,
    stopAllBubbleLabAudio,
    stopBubbleLabPreview,
} from '../bubble-lab-audio';
import * as audioModule from '../bubble-lab-audio';
import { DEFAULT_PREFS, setBubbleLabEnabled, updateBubbleLabPrefs } from '../bubble-lab-preference';

class StubAudio {
    static instances: StubAudio[] = [];
    src: string;
    preload = '';
    volume = 1;
    currentTime = 0;
    paused = true;
    onended: (() => void) | null = null;
    play = jest.fn(() => {
        this.paused = false;
        StubAudio.lastPlayed = this;
        return Promise.resolve();
    });
    pause = jest.fn(() => {
        this.paused = true;
    });
    static lastPlayed: StubAudio | null = null;

    constructor(src?: string) {
        this.src = src || '';
        StubAudio.instances.push(this);
    }
}

const audioFilesDir = path.join(process.cwd(), 'public', 'assets', 'bubble-lab', 'audio');

const settlePlayback = () => {
    const element = StubAudio.lastPlayed;
    if (element?.onended) element.onended();
};

describe('Bubble Lab audio catalog (acceptance test 1 / BL-28)', () => {
    it('contains exactly 10 unique win and 10 unique loss settlement cues, all bundled locally', () => {
        expect(SETTLEMENT_WIN_SOUNDS).toHaveLength(10);
        expect(SETTLEMENT_LOSS_SOUNDS).toHaveLength(10);
        const allIds = [...SETTLEMENT_WIN_SOUNDS, ...SETTLEMENT_LOSS_SOUNDS].map(sound => sound.id);
        expect(new Set(allIds).size).toBe(20);
        const allFiles = [...SETTLEMENT_WIN_SOUNDS, ...SETTLEMENT_LOSS_SOUNDS].map(sound => sound.file);
        expect(new Set(allFiles).size).toBe(20);
        allFiles.forEach(file => {
            const filePath = path.join(audioFilesDir, file);
            expect(existsSync(filePath)).toBe(true);
            expect(statSync(filePath).size).toBeGreaterThan(500);
        });
        // Genuine variety — every settlement cue is distinct by id AND file.
        expect(new Set(SETTLEMENT_WIN_SOUNDS.map(sound => sound.label)).size).toBe(10);
        expect(new Set(SETTLEMENT_LOSS_SOUNDS.map(sound => sound.label)).size).toBe(10);
    });

    it('every catalog entry resolves through the getters', () => {
        expect(getSettlementSoundById('bl-win-01', 'win')?.file).toBe('win-01.mp3');
        expect(getSettlementSoundById('bl-loss-01', 'loss')?.file).toBe('loss-01.mp3');
        expect(getSettlementSoundById('bl-win-01', 'loss')).toBeNull();
    });

    it('the bundled audio directory holds EXACTLY the 20 settlement assets (BL-27/BL-28)', () => {
        const files = readdirSync(audioFilesDir)
            .filter(name => name.endsWith('.mp3'))
            .sort();
        expect(files).toHaveLength(20);
        files.forEach(file => expect(file).toMatch(/^(win|loss)-\d{2}\.mp3$/));
        // Correction 6: no reactive/ambient exports remain on the module.
        expect(audioModule).not.toHaveProperty('REACTIVE_SOUNDS');
        expect(audioModule).not.toHaveProperty('playBubbleLabReactiveCue');
        expect(audioModule).not.toHaveProperty('getReactiveSoundById');
    });
});

describe('Bubble Lab audio manager (acceptance tests 3–7, 11, 12, 16)', () => {
    let AudioCtor: unknown;

    beforeEach(() => {
        StubAudio.instances = [];
        StubAudio.lastPlayed = null;
        AudioCtor = window.Audio;
        (window as unknown as { Audio: unknown }).Audio = StubAudio;
        setBubbleLabEnabled(true);
        updateBubbleLabPrefs({ ...DEFAULT_PREFS });
        resetBubbleLabAudioManagerForTests();
    });

    afterEach(() => {
        stopAllBubbleLabAudio();
        (window as unknown as { Audio: unknown }).Audio = AudioCtor;
        setBubbleLabEnabled(false);
        updateBubbleLabPrefs({ ...DEFAULT_PREFS });
        resetBubbleLabAudioManagerForTests();
    });

    it('plays nothing when the settlement toggle is OFF (default)', () => {
        expect(DEFAULT_PREFS.settlementAudioEnabled).toBe(false);
        playBubbleLabSettlementCue('win', 'contract-1');
        expect(StubAudio.instances.filter(instance => instance.play.mock.calls.length)).toHaveLength(0);
    });

    it('plays only the SELECTED win cue once per settlement when enabled', () => {
        updateBubbleLabPrefs({ settlementAudioEnabled: true, winSoundId: 'bl-win-02' });
        playBubbleLabSettlementCue('win', 'contract-1');
        expect(StubAudio.lastPlayed?.src).toContain('win-02.mp3');
        expect(StubAudio.lastPlayed?.play.mock.calls).toHaveLength(1);
    });

    it('never replays the same contract settlement (dedupe by stable identity)', () => {
        updateBubbleLabPrefs({ settlementAudioEnabled: true });
        playBubbleLabSettlementCue('win', 'contract-42');
        settlePlayback();
        playBubbleLabSettlementCue('win', 'contract-42');
        settlePlayback();
        playBubbleLabSettlementCue('loss', 'contract-42');
        const playedElements = StubAudio.instances.filter(instance => instance.play.mock.calls.length);
        expect(playedElements).toHaveLength(1);
        // A DIFFERENT contract still plays.
        playBubbleLabSettlementCue('loss', 'contract-43');
        expect(StubAudio.instances.filter(instance => instance.play.mock.calls.length)).toHaveLength(2);
    });

    it('serializes closely spaced settlements with a bounded queue (no overlaps, no unbounded backlog)', () => {
        updateBubbleLabPrefs({ settlementAudioEnabled: true });
        playBubbleLabSettlementCue('win', 'a');
        playBubbleLabSettlementCue('win', 'b');
        playBubbleLabSettlementCue('win', 'c');
        playBubbleLabSettlementCue('win', 'd');
        playBubbleLabSettlementCue('win', 'e');
        // First plays now; the rest wait — and the queue stays capped at 2.
        expect(StubAudio.lastPlayed?.play.mock.calls).toHaveLength(1);
        settlePlayback();
        settlePlayback();
        settlePlayback();
        settlePlayback();
        const playedElements = StubAudio.instances.filter(instance => instance.play.mock.calls.length);
        expect(playedElements.length).toBeLessThanOrEqual(3); // current + queue cap
    });

    it('previews are user-initiated auditions that work with toggles OFF and stop the previous preview', () => {
        updateBubbleLabPrefs({ settlementAudioEnabled: false });
        playBubbleLabPreview('bl-win-03');
        expect(StubAudio.lastPlayed?.src).toContain('win-03.mp3');
        playBubbleLabPreview('bl-loss-03');
        const elements = StubAudio.instances.filter(instance => instance.src.includes('win-03.mp3'));
        expect(elements[0].pause.mock.calls.length).toBeGreaterThanOrEqual(1);
        expect(StubAudio.lastPlayed?.src).toContain('loss-03.mp3');
        stopBubbleLabPreview();
    });

    it('all 10 win and all 10 loss cues remain selectable AND playable (BL-28)', () => {
        updateBubbleLabPrefs({ settlementAudioEnabled: false }); // previews play regardless
        SETTLEMENT_WIN_SOUNDS.forEach(sound => {
            playBubbleLabPreview(sound.id);
            expect(StubAudio.lastPlayed?.src).toContain(sound.file);
        });
        SETTLEMENT_LOSS_SOUNDS.forEach(sound => {
            playBubbleLabPreview(sound.id);
            expect(StubAudio.lastPlayed?.src).toContain(sound.file);
        });
    });

    it('stopAllBubbleLabAudio stops everything; menu OFF suppresses future Bubble Lab audio', () => {
        updateBubbleLabPrefs({ settlementAudioEnabled: true });
        setBubbleLabEnabled(true);
        playBubbleLabSettlementCue('win', 'stop-all-1');
        const element = StubAudio.lastPlayed;
        stopAllBubbleLabAudio();
        expect(element?.pause.mock.calls.length).toBeGreaterThanOrEqual(1);
        // While Bubble Lab stays enabled, later authoritative settlements still play.
        playBubbleLabSettlementCue('loss', 'stop-all-2');
        settlePlayback();
        let playedElements = StubAudio.instances.filter(instance => instance.play.mock.calls.length);
        expect(playedElements).toHaveLength(2);
        // Close / menu OFF: future Bubble Lab audio is suppressed (§6) while
        // settlement tracking itself keeps running in the canonical pipeline.
        setBubbleLabEnabled(false);
        playBubbleLabSettlementCue('win', 'stop-all-3');
        playedElements = StubAudio.instances.filter(instance => instance.play.mock.calls.length);
        expect(playedElements).toHaveLength(2);
    });

    it('the settlement toggle defaults OFF and persists; removed reactive keys never persist', () => {
        expect(DEFAULT_PREFS.settlementAudioEnabled).toBe(false);
        updateBubbleLabPrefs({ settlementAudioEnabled: true });
        // A stale reactive key left by an older build is scrubbed on load and
        // never written back (correction 6 cleanup).
        window.localStorage.setItem(
            'bubble_lab_prefs',
            JSON.stringify({ ...DEFAULT_PREFS, settlementAudioEnabled: true, reactiveAudioEnabled: true })
        );
        updateBubbleLabPrefs({ winSoundId: 'bl-win-05' });
        const prefs = JSON.parse(window.localStorage.getItem('bubble_lab_prefs') || '{}');
        expect(prefs.settlementAudioEnabled).toBe(true);
        expect(prefs.winSoundId).toBe('bl-win-05');
        expect('reactiveAudioEnabled' in prefs).toBe(false);
        expect('reactiveVolume' in prefs).toBe(false);
    });
});
