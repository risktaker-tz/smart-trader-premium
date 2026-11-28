import {
    buildAutoMarketMonitorDisqualifiedVoice,
    buildAutoMarketMonitorFoundVoice,
    buildAutoMarketMonitorNotificationBatch,
    buildAutoMarketMonitorSoundBatch,
    buildAutoMarketMonitorVoiceMessage,
    createMonitorNotificationSequencer,
    deriveAutoMarketMonitorEvents,
    filterAutoMarketMonitorEventsByCooldown,
    MONITOR_ANNOUNCE_BUFFER_MAX_PERCENT,
    MONITOR_ANNOUNCE_BUFFER_MIN_PERCENT,
    MONITOR_ANNOUNCE_BUFFER_PERCENT,
    MONITOR_DISQUALIFIED_SOUND_DEFAULT,
    MONITOR_FOUND_SOUND_DEFAULT,
    MONITOR_NOTIFICATION_DEFAULTS,
    MONITOR_NOTIFY_COOLDOWN_MS,
    MONITOR_SOUND_OPTIONS,
    MONITOR_VOICE_MAX_NAMES,
    monitorAnnouncementThresholdFor,
    normalizeMonitorAnnounceBuffer,
    normalizeMonitorSoundId,
    TMonitorNotificationEvent,
    TMonitorSignalObservation,
} from '../auto-market-monitor-sounds';

const row = (symbol: string, overrides: Partial<TMonitorSignalObservation> = {}): TMonitorSignalObservation => ({
    symbol,
    displayName: `Market ${symbol}`,
    qualifies: false,
    side: null,
    // Fixture defaults are DEEP on both sides (worst 8.00 ≤ the 9.8
    // announcement line of the default 9.9 threshold); shallow fixtures
    // override with values between the line and the boundary.
    overPercentages: [5, 6, 7, 8],
    underPercentages: [5, 6, 7, 8],
    ...overrides,
});

const found = (
    symbol: string,
    side: 'over' | 'under',
    displayName = `Market ${symbol}`
): TMonitorNotificationEvent => ({
    symbol,
    displayName,
    side,
    type: 'found',
});

const disqualified = (
    symbol: string,
    side: 'over' | 'under',
    displayName = `Market ${symbol}`
): TMonitorNotificationEvent => ({
    symbol,
    displayName,
    side,
    type: 'disqualified',
});

describe('Auto Market Monitor notifications — sound catalog', () => {
    it('mirrors the site notification sound set and the mounted audio element ids', () => {
        expect(MONITOR_SOUND_OPTIONS.map(option => option.value)).toEqual([
            'silent',
            'announcement',
            'earned-money',
            'job-done',
            'error',
            'severe-error',
        ]);
        expect(MONITOR_SOUND_OPTIONS.map(option => option.label)).toEqual([
            'Silent',
            'Announcement',
            'Earned money',
            'Job done',
            'Error',
            'Severe error',
        ]);
    });

    it('defaults to Announcement on found, Severe error on disqualification and voice for both', () => {
        expect(MONITOR_NOTIFICATION_DEFAULTS).toEqual({
            soundAlerts: true,
            foundSound: 'announcement',
            disqualifiedSound: 'severe-error',
            voiceFound: true,
            voiceDisqualified: true,
        });
        expect(MONITOR_FOUND_SOUND_DEFAULT).toBe('announcement');
        expect(MONITOR_DISQUALIFIED_SOUND_DEFAULT).toBe('severe-error');
    });

    it('normalizes stored sound ids onto the catalog, falling back safely', () => {
        expect(normalizeMonitorSoundId('job-done', MONITOR_FOUND_SOUND_DEFAULT)).toBe('job-done');
        expect(normalizeMonitorSoundId('silent', MONITOR_FOUND_SOUND_DEFAULT)).toBe('silent');
        expect(normalizeMonitorSoundId('not-a-sound', MONITOR_FOUND_SOUND_DEFAULT)).toBe('announcement');
        expect(normalizeMonitorSoundId(undefined, MONITOR_DISQUALIFIED_SOUND_DEFAULT)).toBe('severe-error');
        expect(normalizeMonitorSoundId(42, MONITOR_DISQUALIFIED_SOUND_DEFAULT)).toBe('severe-error');
        expect(normalizeMonitorSoundId(null, 'announcement')).toBe('announcement');
    });
});

describe('Auto Market Monitor notifications — transition detection', () => {
    it('announces a deep signal on first observation and records shallow and watching ones silently', () => {
        const { events, next } = deriveAutoMarketMonitorEvents(
            new Map(),
            [
                row('R_100', { qualifies: true, side: 'over' }), // deep by fixture default (worst 8.00 ≤ 9.8)
                row('R_50', { qualifies: true, side: 'under', underPercentages: [9.5, 9.6, 9.7, 9.85] }), // listed, shallow
                row('R_25', { qualifies: false, side: null }),
            ],
            9.9
        );
        expect(events).toEqual([found('R_100', 'over', 'Market R_100')]);
        expect(next.get('R_100::over')).toBe('announced');
        expect(next.get('R_50::under')).toBe('watching');
        expect(next.get('R_25::over')).toBe('watching');
        expect(next.get('R_25::under')).toBe('watching');
    });

    it('treats a Both row as two signals — both announced when both sides are deep, per side otherwise', () => {
        const bothDeep = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_25', { qualifies: true, side: 'both' })],
            9.9
        );
        expect(bothDeep.events).toEqual([found('R_25', 'over', 'Market R_25'), found('R_25', 'under', 'Market R_25')]);

        // The Under side sits between the announcement line (9.8) and the
        // actual boundary (9.9) — listed, but not announced.
        const shallowUnder = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_25', { qualifies: true, side: 'both', underPercentages: [9.5, 9.6, 9.7, 9.85] })],
            9.9
        );
        expect(shallowUnder.events).toEqual([found('R_25', 'over', 'Market R_25')]);
    });

    it('waits for the announcement line: a listed market announces only once it deepens 0.1% past the boundary', () => {
        // First observation shallow — listed, silent.
        const shallow = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.5, 9.6, 9.7, 9.85] })],
            9.9
        );
        expect(shallow.events).toEqual([]);

        // Deepens to 9.75 — the found alert fires.
        const deepened = deriveAutoMarketMonitorEvents(
            shallow.next,
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.5, 9.6, 9.7, 9.75] })],
            9.9
        );
        expect(deepened.events).toEqual([found('R_100', 'over', 'Market R_100')]);
        expect(deepened.next.get('R_100::over')).toBe('announced');
    });

    it('honours "exactly or below" on the announcement line — with float dust safety', () => {
        const exact = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.5, 9.6, 9.7, 9.8] })],
            9.9
        );
        expect(exact.events).toEqual([found('R_100', 'over', 'Market R_100')]);

        // 9.9 - 0.1 in floating point is 9.799999999999999 — a percentage
        // that prints as 9.80 must still be announced.
        const dusty = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.5, 9.6, 9.7, 9.8 + 1e-14] })],
            9.9
        );
        expect(dusty.events).toEqual([found('R_100', 'over', 'Market R_100')]);

        const aboveLine = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.5, 9.6, 9.7, 9.81] })],
            9.9
        );
        expect(aboveLine.events).toEqual([]);
    });

    it('fires disqualified the moment an announced signal leaves the ACTUAL boundary, and found when it returns deep', () => {
        let state = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over' })],
            9.9
        ).next;

        const lost = deriveAutoMarketMonitorEvents(state, [row('R_100', { qualifies: false, side: null })], 9.9);
        expect(lost.events).toEqual([disqualified('R_100', 'over', 'Market R_100')]);
        expect(lost.next.get('R_100::over')).toBe('watching');

        const regained = deriveAutoMarketMonitorEvents(
            lost.next,
            [row('R_100', { qualifies: true, side: 'over' })],
            9.9
        );
        expect(regained.events).toEqual([found('R_100', 'over', 'Market R_100')]);
        state = regained.next;

        // Steady state — no repeated announcements for an unchanged signal.
        const steady = deriveAutoMarketMonitorEvents(state, [row('R_100', { qualifies: true, side: 'over' })], 9.9);
        expect(steady.events).toEqual([]);
    });

    it('never announces a disqualification for a market that was merely listed and fades out again', () => {
        const shallow = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.5, 9.6, 9.7, 9.85] })],
            9.9
        );
        expect(shallow.events).toEqual([]);

        const faded = deriveAutoMarketMonitorEvents(
            shallow.next,
            [row('R_100', { qualifies: false, side: null })],
            9.9
        );
        expect(faded.events).toEqual([]);
        expect(faded.next.get('R_100::over')).toBe('watching');
    });

    it('keeps the episode through shallow drift — no re-announcement, one disqualification at the true exit', () => {
        const state = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over' })],
            9.9
        ).next;

        // Drifts into the dead zone (9.8–9.9) — still inside the boundary.
        const drift = deriveAutoMarketMonitorEvents(
            state,
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.5, 9.6, 9.7, 9.85] })],
            9.9
        );
        expect(drift.events).toEqual([]);
        expect(drift.next.get('R_100::over')).toBe('announced');

        // Deepens again — the episode is already announced, no chatter.
        const deepAgain = deriveAutoMarketMonitorEvents(
            drift.next,
            [row('R_100', { qualifies: true, side: 'over' })],
            9.9
        );
        expect(deepAgain.events).toEqual([]);

        // Finally leaves the actual boundary — exactly one disqualification.
        const exit = deriveAutoMarketMonitorEvents(
            deepAgain.next,
            [row('R_100', { qualifies: false, side: null })],
            9.9
        );
        expect(exit.events).toEqual([disqualified('R_100', 'over', 'Market R_100')]);
    });

    it('handles side upgrades and downgrades signal by signal', () => {
        let state = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over' })],
            9.9
        ).next;

        // Over → Both: the Under side newly qualifies deep; Over is unchanged.
        const upgraded = deriveAutoMarketMonitorEvents(state, [row('R_100', { qualifies: true, side: 'both' })], 9.9);
        expect(upgraded.events).toEqual([found('R_100', 'under', 'Market R_100')]);
        state = upgraded.next;

        // Both → Under: the Over side is lost; Under is unchanged (already announced).
        const downgraded = deriveAutoMarketMonitorEvents(
            state,
            [row('R_100', { qualifies: true, side: 'under' })],
            9.9
        );
        expect(downgraded.events).toEqual([disqualified('R_100', 'over', 'Market R_100')]);
    });

    it('never announces markets that vanish from the scan — a UI change is not a disqualification', () => {
        const state = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over' }), row('R_50', { qualifies: true, side: 'under' })],
            9.9
        ).next;
        const { events, next } = deriveAutoMarketMonitorEvents(
            state,
            [row('R_100', { qualifies: true, side: 'over' })],
            9.9
        );
        expect(events).toEqual([]);
        expect(next.has('R_50::under')).toBe(false);
        expect(next.has('R_100::over')).toBe(true);
    });

    it('shifts the announcement line with a custom threshold while disqualification stays on the actual boundary', () => {
        expect(monitorAnnouncementThresholdFor(9.9)).toBe(9.8);
        expect(monitorAnnouncementThresholdFor(12)).toBe(11.9);
        expect(monitorAnnouncementThresholdFor(25)).toBe(24.9);

        // Custom threshold 12 → announcement line 11.9: "exactly or below" announces.
        const exact = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [11.5, 11.6, 11.7, 11.9] })],
            12
        );
        expect(exact.events).toEqual([found('R_100', 'over', 'Market R_100')]);

        // Above the line but inside the actual boundary — listed, silent.
        const aboveLine = deriveAutoMarketMonitorEvents(
            exact.next,
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [11.5, 11.6, 11.7, 11.95] })],
            12
        );
        expect(aboveLine.events).toEqual([]);
        expect(aboveLine.next.get('R_100::over')).toBe('announced');

        // Outside the ACTUAL boundary — the announced signal is disqualified.
        const left = deriveAutoMarketMonitorEvents(
            aboveLine.next,
            [row('R_100', { qualifies: false, side: null })],
            12
        );
        expect(left.events).toEqual([disqualified('R_100', 'over', 'Market R_100')]);
    });
});

describe('Auto Market Monitor notifications — adjustable announcement buffer', () => {
    it('defaults to 0.1% and normalizes edited/stored values onto its band', () => {
        expect(MONITOR_ANNOUNCE_BUFFER_PERCENT).toBe(0.1);
        expect(MONITOR_ANNOUNCE_BUFFER_MIN_PERCENT).toBe(0);
        expect(MONITOR_ANNOUNCE_BUFFER_MAX_PERCENT).toBe(2);
        expect(normalizeMonitorAnnounceBuffer(undefined)).toBe(0.1);
        expect(normalizeMonitorAnnounceBuffer('not-a-number')).toBe(0.1);
        expect(normalizeMonitorAnnounceBuffer(-1)).toBe(0);
        expect(normalizeMonitorAnnounceBuffer(5)).toBe(2);
        expect(normalizeMonitorAnnounceBuffer(0)).toBe(0);
        expect(normalizeMonitorAnnounceBuffer(0.15)).toBe(0.15);
        expect(normalizeMonitorAnnounceBuffer(0.125)).toBe(0.13); // two-decimal granularity
    });

    it('moves the announcement line with the buffer — the default derivation is untouched', () => {
        expect(monitorAnnouncementThresholdFor(9.9)).toBe(9.8); // default buffer preserved
        expect(monitorAnnouncementThresholdFor(9.9, 0.2)).toBe(9.7);
        expect(monitorAnnouncementThresholdFor(9.9, 0)).toBe(9.9);

        // Buffer 0.3 → line 9.6: 9.65 sits inside the boundary but above
        // the deeper line — listed, silent.
        const shallow = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.3, 9.4, 9.5, 9.65] })],
            9.9,
            0.3
        );
        expect(shallow.events).toEqual([]);

        // Exactly on the line announces — "exactly or below" holds for any buffer.
        const exact = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.3, 9.4, 9.5, 9.6] })],
            9.9,
            0.3
        );
        expect(exact.events).toEqual([found('R_100', 'over', 'Market R_100')]);

        // Buffer 0 — the announcement line IS the actual boundary: a
        // shallow-but-listed 9.85 announces on first observation.
        const atBoundary = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.5, 9.6, 9.7, 9.85] })],
            9.9,
            0
        );
        expect(atBoundary.events).toEqual([found('R_100', 'over', 'Market R_100')]);
    });

    it('keeps disqualification on the ACTUAL boundary whatever the buffer', () => {
        // Announced with a deep 0.3 buffer (line 9.6).
        const announced = deriveAutoMarketMonitorEvents(
            new Map(),
            [row('R_100', { qualifies: true, side: 'over' })],
            9.9,
            0.3
        ).next;

        // Shallow drift above the line but inside the boundary — the
        // episode holds, no disqualification chatter.
        const drift = deriveAutoMarketMonitorEvents(
            announced,
            [row('R_100', { qualifies: true, side: 'over', overPercentages: [9.5, 9.6, 9.7, 9.85] })],
            9.9,
            0.3
        );
        expect(drift.events).toEqual([]);
        expect(drift.next.get('R_100::over')).toBe('announced');

        // Truly outside the boundary — the disqualification fires.
        const lost = deriveAutoMarketMonitorEvents(
            drift.next,
            [row('R_100', { qualifies: false, side: null })],
            9.9,
            0.3
        );
        expect(lost.events).toEqual([disqualified('R_100', 'over', 'Market R_100')]);
    });
});

describe('Auto Market Monitor notifications — flapping cooldown', () => {
    it('allows the first notification, damps repeats inside the window and restores after it', () => {
        const now = 1000000;
        const first = filterAutoMarketMonitorEventsByCooldown([found('R_100', 'over')], new Map(), now);
        expect(first.allowed).toHaveLength(1);
        expect(first.updated.get('R_100::over')).toBe(now);

        // Same signal inside the window — silenced, timestamp untouched.
        const damped = filterAutoMarketMonitorEventsByCooldown(
            [found('R_100', 'over')],
            first.updated,
            now + MONITOR_NOTIFY_COOLDOWN_MS - 1
        );
        expect(damped.allowed).toHaveLength(0);
        expect(damped.updated.get('R_100::over')).toBe(now);

        // After the window the next transition notifies again.
        const restored = filterAutoMarketMonitorEventsByCooldown(
            [disqualified('R_100', 'over')],
            first.updated,
            now + MONITOR_NOTIFY_COOLDOWN_MS
        );
        expect(restored.allowed).toEqual([disqualified('R_100', 'over')]);
        expect(restored.updated.get('R_100::over')).toBe(now + MONITOR_NOTIFY_COOLDOWN_MS);
    });

    it('isolates signals per market and per side', () => {
        const now = 500000;
        const first = filterAutoMarketMonitorEventsByCooldown(
            [found('R_100', 'over'), found('R_100', 'under'), found('R_50', 'over')],
            new Map(),
            now
        );
        expect(first.allowed).toHaveLength(3);

        const second = filterAutoMarketMonitorEventsByCooldown(
            [found('R_100', 'over'), found('R_100', 'under'), found('R_50', 'over'), found('R_75', 'under')],
            first.updated,
            now + 1
        );
        expect(second.allowed).toEqual([found('R_75', 'under')]);
    });
});

describe('Auto Market Monitor notifications — batch builders', () => {
    it('chains the per-event sounds in order: found first, then disqualification', () => {
        const sounds = buildAutoMarketMonitorSoundBatch(
            [disqualified('R_50', 'under'), found('R_100', 'over')],
            MONITOR_NOTIFICATION_DEFAULTS
        );
        expect(sounds).toEqual(['announcement', 'severe-error']);
    });

    it('respects the master switch, per-event Silent picks and eventless batches', () => {
        expect(
            buildAutoMarketMonitorSoundBatch([found('R_100', 'over')], {
                ...MONITOR_NOTIFICATION_DEFAULTS,
                soundAlerts: false,
            })
        ).toEqual([]);
        expect(
            buildAutoMarketMonitorSoundBatch([found('R_100', 'over')], {
                ...MONITOR_NOTIFICATION_DEFAULTS,
                foundSound: 'silent',
            })
        ).toEqual([]);
        expect(
            buildAutoMarketMonitorSoundBatch([disqualified('R_100', 'over')], {
                ...MONITOR_NOTIFICATION_DEFAULTS,
                disqualifiedSound: 'earned-money',
            })
        ).toEqual(['earned-money']);
        expect(buildAutoMarketMonitorSoundBatch([], MONITOR_NOTIFICATION_DEFAULTS)).toEqual([]);
    });

    it('speaks the market name with its signal side, singular and grouped', () => {
        expect(buildAutoMarketMonitorFoundVoice([found('R_100', 'over', 'Volatility 100 Index')])).toBe(
            'Strong Over signal found on Volatility 100 Index'
        );
        expect(
            buildAutoMarketMonitorFoundVoice([
                found('R_100', 'over', 'Volatility 100 Index'),
                found('R_50', 'over', 'Volatility 50 Index'),
                found('R_25', 'under', 'Volatility 25 Index'),
            ])
        ).toBe(
            'Strong Over signals found on Volatility 100 Index and Volatility 50 Index. ' +
                'Strong Under signal found on Volatility 25 Index'
        );
        expect(buildAutoMarketMonitorFoundVoice([])).toBeNull();
        expect(buildAutoMarketMonitorDisqualifiedVoice([disqualified('R_25', 'under', 'Volatility 25 Index')])).toBe(
            'Strong Under signal disqualified on Volatility 25 Index'
        );
    });

    it('caps long voice lists strongest-first with an "and N more" summary', () => {
        const events = Array.from({ length: MONITOR_VOICE_MAX_NAMES + 2 }, (_, index) =>
            found(`M${index}`, 'over', `Market ${index}`)
        );
        const voice = buildAutoMarketMonitorFoundVoice(events);
        expect(voice).toContain('and 2 more');
        expect(voice).not.toContain(`Market ${MONITOR_VOICE_MAX_NAMES + 1}`);
    });

    it('gates each voice channel independently and joins the surviving parts', () => {
        const events = [
            found('R_100', 'over', 'Volatility 100 Index'),
            disqualified('R_50', 'under', 'Volatility 50 Index'),
        ];
        expect(buildAutoMarketMonitorVoiceMessage(events, MONITOR_NOTIFICATION_DEFAULTS)).toBe(
            'Strong Over signal found on Volatility 100 Index. Strong Under signal disqualified on Volatility 50 Index'
        );
        expect(
            buildAutoMarketMonitorVoiceMessage(events, { ...MONITOR_NOTIFICATION_DEFAULTS, voiceFound: false })
        ).toBe('Strong Under signal disqualified on Volatility 50 Index');
        expect(
            buildAutoMarketMonitorVoiceMessage(events, { ...MONITOR_NOTIFICATION_DEFAULTS, voiceDisqualified: false })
        ).toBe('Strong Over signal found on Volatility 100 Index');
        expect(
            buildAutoMarketMonitorVoiceMessage(events, {
                ...MONITOR_NOTIFICATION_DEFAULTS,
                voiceFound: false,
                voiceDisqualified: false,
            })
        ).toBeNull();
    });

    it('builds the complete batch — sounds and voice — from one settings object', () => {
        const batch = buildAutoMarketMonitorNotificationBatch(
            [found('R_100', 'over', 'Volatility 100 Index')],
            MONITOR_NOTIFICATION_DEFAULTS
        );
        expect(batch.sounds).toEqual(['announcement']);
        expect(batch.voice).toBe('Strong Over signal found on Volatility 100 Index');

        const silentBatch = buildAutoMarketMonitorNotificationBatch([found('R_100', 'over')], {
            soundAlerts: false,
            foundSound: 'announcement',
            disqualifiedSound: 'severe-error',
            voiceFound: false,
            voiceDisqualified: false,
        });
        expect(silentBatch.sounds).toEqual([]);
        expect(silentBatch.voice).toBeNull();
    });
});

describe('Auto Market Monitor notifications — FIFO sequencer', () => {
    it('plays the sounds first and speaks afterwards, in enqueue order', () => {
        const calls: string[] = [];
        const sequencer = createMonitorNotificationSequencer({
            playSound: (soundId, finished) => {
                calls.push(`sound:${soundId}`);
                finished();
            },
            speak: (text, finished) => {
                calls.push(`voice:${text}`);
                finished();
            },
        });
        sequencer.enqueue({ sounds: ['announcement', 'severe-error'], voice: 'first sentence' });
        sequencer.enqueue({ sounds: ['earned-money'], voice: 'second sentence' });
        expect(calls).toEqual([
            'sound:announcement',
            'sound:severe-error',
            'voice:first sentence',
            'sound:earned-money',
            'voice:second sentence',
        ]);
    });

    it('waits for each primitive to finish — nothing overlaps', () => {
        const calls: string[] = [];
        const pending: Array<() => void> = [];
        const sequencer = createMonitorNotificationSequencer({
            playSound: (soundId, finished) => {
                calls.push(`sound:${soundId}`);
                pending.push(finished);
            },
            speak: (text, finished) => {
                calls.push(`voice:${text}`);
                pending.push(finished);
            },
        });
        sequencer.enqueue({ sounds: ['announcement'], voice: 'sentence' });
        expect(calls).toEqual(['sound:announcement']);
        pending.shift()!();
        expect(calls).toEqual(['sound:announcement', 'voice:sentence']);
        pending.shift()!();
        expect(sequencer.size()).toBe(0);
    });

    it('ignores empty batches and drops the oldest batch when the queue is full', () => {
        const sequencer = createMonitorNotificationSequencer({
            playSound: () => undefined,
            speak: () => undefined,
        });
        sequencer.enqueue({ sounds: [], voice: null });
        expect(sequencer.size()).toBe(0);

        // The first batch is still playing (its finish is never called) —
        // with the cap of 3 the queue keeps the three latest batches.
        const holding = createMonitorNotificationSequencer({
            playSound: () => undefined,
            speak: () => undefined,
        });
        holding.enqueue({ sounds: ['announcement'], voice: null });
        holding.enqueue({ sounds: ['earned-money'], voice: null });
        holding.enqueue({ sounds: ['job-done'], voice: null });
        holding.enqueue({ sounds: ['error'], voice: null });
        expect(holding.size()).toBe(3);
    });

    it('stop() drops pending batches and halts the chain at the next step boundary', () => {
        const calls: string[] = [];
        let finishFirstSound: (() => void) | null = null;
        const sequencer = createMonitorNotificationSequencer({
            playSound: (soundId, finished) => {
                calls.push(`sound:${soundId}`);
                if (!finishFirstSound) finishFirstSound = finished;
            },
            speak: (text, finished) => {
                calls.push(`voice:${text}`);
                finished();
            },
        });
        sequencer.enqueue({ sounds: ['announcement'], voice: 'sentence' });
        sequencer.enqueue({ sounds: ['earned-money'], voice: 'dropped' });
        sequencer.stop();
        expect(sequencer.size()).toBe(0);
        expect(sequencer.isStopped()).toBe(true);
        finishFirstSound!();
        // The running batch halts — the voice never fires and the queued
        // batch is gone.
        expect(calls).toEqual(['sound:announcement']);
        expect(calls).not.toContain('voice:sentence');
    });
});
