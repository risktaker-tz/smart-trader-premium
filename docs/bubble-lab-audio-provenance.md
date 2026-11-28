# Bubble Lab — Premium Settlement Audio: Provenance Manifest

This directory documents the licensing and provenance of every bundled Bubble
Lab audio asset (`public/assets/bubble-lab/audio/*.mp3`).

> **Revision (correction 6):** the reactive/ambient character-audio feature
> was REMOVED from Bubble Lab. The eight former reactive assets
> (`reactive-think-01/02/03`, `reactive-float-01/02`, `reactive-move-01/02`,
> `reactive-idle-01.mp3`) were deleted from this directory and from the
> runtime catalog; the twenty settlement cues (10 win + 10 loss) are
> untouched and remain fully operational. The manifest below covers the
> current, bundled assets.

## Licensing decision (with online research evidence)

The follow-up required researching real, openly licensed sound sources online.
Candidate sources evaluated (research evidence, retrieved 2026-11):

| Source                                                                | License situation                                                                                                                                                                                                                                                   | Evaluation                                                                                                                                                                                            |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Freesound (freesound.org)                                             | Per-asset licensing: CC0, CC BY, CC BY-NC. CC0 = public domain, commercial OK, no attribution. CC BY requires per-asset credit; CC BY-NC is non-commercial only. Downloading requires a free account; the license of EACH exact file must be verified individually. | Usable but every candidate file needs individual license verification; risk of CC BY-NC contamination in search results; attribution bookkeeping for CC BY files.                                     |
| Kenney (kenney.nl) — Interface Sounds / Sci-fi Sounds / Digital Audio | All packs CC0 (public domain); commercial use and modification allowed; attribution optional; `license.txt` bundled per pack.                                                                                                                                       | Clean licensing, but the packs are generic clicks/lasers — no distinct 10-win/10-loss settlement pairs matching the required "premium futuristic UI" character; would need heavy modification anyway. |
| OpenGameArt (opengameart.org)                                         | Mixed per-asset licensing; CC0 collections exist (e.g. "CC0 Sound Effects", "8-Bit Sound Effect Pack"). Reselling CC0 allowed. Each file's license must be checked.                                                                                                 | Same per-file verification burden as Freesound.                                                                                                                                                       |
| jsfxr / ChipTone (browser generators)                                 | Output owned outright by the user (CC0 per generator docs).                                                                                                                                                                                                         | Retro 8-bit aesthetic — does not match the premium futuristic UI target.                                                                                                                              |

**Decision:** all 20 bundled assets are **original works synthesized
programmatically for this project** (see `scripts/make_bubble_lab_audio.py` at
the repository root of the build environment; additive/FM synthesis, envelope
shaping, soft-knee limiting and loudness normalization implemented in NumPy,
rendered to 44.1 kHz mono WAV and transcoded to MP3 96 kbps mono with ffmpeg).
Because the project authored the sounds, **commercial use, modification and
redistribution rights are inherent to authorship** — stronger and less
ambiguous than any third-party CC BY/CC0 download, with zero attribution
obligations and no risk of unclear or non-commercial licensing. No third-party
streaming or runtime dependency on source sites exists: assets are bundled
locally under `public/assets/bubble-lab/audio/`.

## License

All files in `public/assets/bubble-lab/audio/` are released under
**Creative Commons Zero (CC0 1.0 Universal) — Public Domain Dedication**:
https://creativecommons.org/publicdomain/zero/1.0/

Attribution is not required. The project credits itself as creator for
provenance transparency only.

## Manifest (every asset)

Common fields: format MP3 (MPEG-1 Layer III), mono 44.1 kHz, 96 kbps;
creator "SMART-TRADERS-COM project (original synthesis)"; source: generated in
this repository; license CC0 1.0; license URL
https://creativecommons.org/publicdomain/zero/1.0/; required attribution: none;
modifications: n/a (original works).

| File        | Stable ID  | Category        | Title          | Duration | Size (approx) |
| ----------- | ---------- | --------------- | -------------- | -------- | ------------- |
| win-01.mp3  | bl-win-01  | Settlement win  | Aurora Chime   | 0.62 s   | 8 KB          |
| win-02.mp3  | bl-win-02  | Settlement win  | Twin Spark     | 0.64 s   | 9 KB          |
| win-03.mp3  | bl-win-03  | Settlement win  | Soft Confirm   | 0.50 s   | 6 KB          |
| win-04.mp3  | bl-win-04  | Settlement win  | Rise Pulse     | 0.46 s   | 6 KB          |
| win-05.mp3  | bl-win-05  | Settlement win  | Glass Arpeggio | 0.84 s   | 10 KB         |
| win-06.mp3  | bl-win-06  | Settlement win  | Robot Nod      | 0.52 s   | 7 KB          |
| win-07.mp3  | bl-win-07  | Settlement win  | Coin Light     | 0.52 s   | 7 KB          |
| win-08.mp3  | bl-win-08  | Settlement win  | Prism Bell     | 0.94 s   | 11 KB         |
| win-09.mp3  | bl-win-09  | Settlement win  | Neon Uplink    | 0.74 s   | 9 KB          |
| win-10.mp3  | bl-win-10  | Settlement win  | Warm Crest     | 0.62 s   | 8 KB          |
| loss-01.mp3 | bl-loss-01 | Settlement loss | Soft Descend   | 0.60 s   | 8 KB          |
| loss-02.mp3 | bl-loss-02 | Settlement loss | Low Breath     | 0.84 s   | 11 KB         |
| loss-03.mp3 | bl-loss-03 | Settlement loss | Muted Thud     | 0.42 s   | 6 KB          |
| loss-04.mp3 | bl-loss-04 | Settlement loss | Downlink Blurp | 0.52 s   | 7 KB          |
| loss-05.mp3 | bl-loss-05 | Settlement loss | Fade Step      | 0.66 s   | 8 KB          |
| loss-06.mp3 | bl-loss-06 | Settlement loss | Sub Drop       | 0.74 s   | 9 KB          |
| loss-07.mp3 | bl-loss-07 | Settlement loss | Dim Pulse      | 0.52 s   | 7 KB          |
| loss-08.mp3 | bl-loss-08 | Settlement loss | Cold Pluck     | 0.56 s   | 7 KB          |
| loss-09.mp3 | bl-loss-09 | Settlement loss | Gentle Wobble  | 0.74 s   | 9 KB          |
| loss-10.mp3 | bl-loss-10 | Settlement loss | Quiet Close    | 0.94 s   | 11 KB         |

> The former `reactive-*.mp3` assets (8 files) were removed with the
> reactive/ambient feature (correction 6) and are listed here only for
> provenance history of the removed files: reactive-think-01/02/03,
> reactive-float-01/02, reactive-move-01/02, reactive-idle-01 — also original
> CC0 works synthesized for this project.

## Quality notes

- Settlement alerts: 0.42–0.94 s — inside the 0.2–1.5 s target (max 2 s).
- Win and loss sets are readily distinguishable: wins ascend with bell/sparkle
  timbres; losses descend with muted, dark or sub-heavy timbres. Neither set
  implies guaranteed trading success; no speech, alarms or long passages.
- Perceived loudness normalized (settlement ≈ RMS 0.12, peak −3 dBFS, tanh
  soft limiter); fade-in/out prevents clicks and abrupt tails; no clipping.
- Desktop and mobile playback use the standard HTMLAudioElement path
  (`bubble-lab-audio.ts`); playback errors and autoplay denial are swallowed
  and never retried; trading never awaits audio.
