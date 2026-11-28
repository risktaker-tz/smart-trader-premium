# Auto Pattern Detector Manual Mode + Guided Auto Mode

# Full End-to-End Smart Qualification, Scanning, Execution, Audio, and User Experience Implementation

## Purpose

Implement a new professional **Manual Mode / Auto Mode operating experience** for the existing Auto Pattern Detector.

This must be built as a **safe control and orchestration layer over the current working Auto Pattern Detector**.

It must not replace:

- the existing signal engine;
- existing Over / Under logic;
- current qualification logic;
- current Prediction / Barrier handling;
- current Signal Qualification Digit behavior where already implemented;
- current Digit Trend Intelligence;
- Differs Intelligence;
- current money management;
- current recovery logic;
- execution locks;
- duplicate protection;
- settlement;
- the stabilized canonical market stream;
- the existing execution drawer;
- existing Manual configuration.

The feature introduces:

1. **Manual Mode** — the existing Auto Pattern Detector exactly as the user already knows it.
2. **Auto Mode** — a futuristic simplified operating surface that asks only for essential risk settings, continuously hunts qualified opportunities using the existing Auto Pattern Detector intelligence, and executes through the existing execution pipeline.

## Approved mode-entry correction

Opening Auto Pattern Detector must first show a dedicated mode gateway containing only:

- **Manual Mode**;
- **Auto Mode**.

No mode is silently restored or entered on mount. Choosing Manual opens the existing complete APD workspace. Choosing Auto opens the dedicated guided Auto workspace. Manual and Auto settings remain independently persisted, but the last visible mode is not persisted.

The Auto setup must keep every stage directly revisitable. Users can move backward or forward, edit an earlier decision, and return to later stages without valid later settings being erased. Mode changes are disabled while a run, start, training task, or accepted contract is active, so the UI cannot orphan or cross-contaminate a live session.

The most important Auto Mode principle is:

> **The signal/qualification barrier may intentionally be stricter than the actual purchased execution barrier.**

Auto Mode may therefore:

**hunt a stronger signal**

while:

**purchasing a safer contract barrier**

using the existing Auto Pattern Detector qualification architecture rather than inventing a second signal engine.

---

# 1. ARCHITECTURE FIRST — EDIT SECOND

Before changing code, inspect the current committed application end-to-end.

Document exactly:

- current Auto Pattern Detector page layout;
- current configuration surface;
- existing saved strategy/session restoration;
- existing Over contract flow;
- existing Under contract flow;
- existing Prediction / Barrier field;
- existing Signal Qualification Digit or equivalent qualification-vs-execution mechanism;
- existing Digit Trigger / entry-trigger handling;
- current signal extraction;
- current pattern qualification;
- current Digit Trend Intelligence;
- Differs Intelligence;
- existing user intelligence toggles;
- current money-management methods;
- current recovery modes;
- current recovery thresholds;
- maximum recovery-attempt behavior;
- current stake validation;
- Markets to Monitor;
- canonical market stream;
- current market workers;
- current Start / Stop lifecycle;
- execution locks;
- active-trade protection;
- duplicate protection;
- recovery ledger;
- settlement;
- current execution drawer;
- current Summary / Transaction / Journal views;
- Activity Log;
- current persistence architecture;
- current sound/audio utilities;
- the existing sound effect used by the **Quantum Signal Analyzer** inside the **Signal** tab.

Do not guess.

Produce a concise architecture plan before implementation.

Use the smallest safe extension.

---

# 2. ABSOLUTE PROTECTION OF CURRENT WORK

Everything currently working must remain intact.

Do not rewrite or refactor unrelated Auto Pattern Detector code merely to make Auto Mode easier.

Do not alter existing behavior for:

- Manual strategies;
- Over;
- Under;
- Differs;
- Even;
- Odd;
- pattern extraction;
- signal qualification;
- Prediction / Barrier;
- Signal Qualification Digit;
- stake;
- duration;
- money management;
- recovery;
- execution arbiter;
- duplicate-entry locks;
- active-trade protection;
- settlement;
- intelligence persistence;
- market-stream stabilization;
- existing user settings.

If Auto Mode is OFF or Manual Mode is selected:

the current Auto Pattern Detector must behave like the protected baseline.

---

# 3. TOP-LEVEL MODE SELECTION

Introduce one clean top-level choice:

## Manual

or

## Auto

The gateway is the required initial state. Manual remains the protected baseline after the user selects it.

The user should immediately understand:

### Manual

Full normal Auto Pattern Detector.

### Auto

Simplified intelligent hunting/execution experience.

Do not delete either mode's persisted settings when switching modes.

---

# 4. MANUAL MODE — EXACT CURRENT AUTO PATTERN DETECTOR

When:

**Manual Mode = selected**

show the current normal Auto Pattern Detector.

Do not simplify it.

Do not apply Auto Mode risk restrictions.

Do not change its existing barrier configuration.

Do not change the current UI merely because Auto Mode exists.

Preserve:

- all existing contract controls;
- Prediction / Barrier settings;
- Signal Qualification Digit controls;
- Digit Trigger settings;
- strategy selection;
- money management;
- recovery;
- intelligence toggles;
- Markets to Monitor;
- Start / Stop;
- Live Markets;
- Activity Log;
- execution drawer;
- all other current functionality.

If the user configured a strategy in an earlier session:

restore it using the existing persistence logic.

If the user resets Manual Mode using the existing reset control:

preserve the existing reset semantics.

---

# 5. AUTO MODE — GUIDED PROGRESSIVE EXPERIENCE

When **Auto Mode** is selected, do not show one large form containing every setting at once.

Auto Mode must behave like a **guided intelligent setup on one continuous Auto Mode surface**.

The user completes one important decision at a time. After a valid choice is made, the current step may subtly fade/slide/collapse into a compact editable summary and reveal the next step.

Required guided sequence:

1. **Stake**
2. **Money Management**
3. **Recovery / Risk Tolerance**
4. **Maximum Recovery Attempts / Recovery Threshold** where supported by the existing Auto Pattern Detector
5. **Take Profit / Stop Loss** using the current Auto Pattern Detector implementation where supported
6. **Contract Risk Preference — Low / Medium / High**
7. **Review**
8. **Start**

The user must be able to:

- move Back to a previous step;
- edit a completed value;
- Continue forward without losing valid later settings;
- see a compact progress indicator;
- remain on the same Auto Mode experience throughout.

Do not create a route-per-step wizard.

Do not send the user into the normal Manual Auto Pattern Detector during Auto configuration.

Once **Start** is pressed, keep the user on Auto Mode and transition from configuration into the live scanning experience.

---

# 6. AUTO MODE USER EXPERIENCE PRINCIPLE

Auto Mode should feel:

- premium;
- futuristic;
- guided;
- focused;
- intelligent;
- calm;
- fast;
- professional.

Use lightweight progressive reveal, tasteful motion, clear hierarchy, restrained glow/scan effects, responsive layout, and accessible contrast.

The experience must not feel:

- noisy;
- childish;
- game-like;
- overloaded with technical controls;
- disconnected from the existing Auto Pattern Detector.

Animations must be presentation-only. They must have zero effect on tick processing, qualification, market workers, execution, or intelligence.

Reuse existing product design tokens/components wherever possible.

---

# 7. AUTO MODE CONFIGURATION — STAKE

Use the existing Auto Pattern Detector stake implementation.

Reuse:

- currency handling;
- minimum stake;
- maximum stake;
- validation;
- formatting;
- money-management integration;
- persistence.

Do not create another stake engine.

Auto Mode only exposes the existing stake capability through a simplified surface.

---

# 8. AUTO MODE CONFIGURATION — MONEY MANAGEMENT

Inspect the current committed Auto Pattern Detector and expose the **actual existing money-management choices**.

Do not invent new money-management systems.

If the current application supports multiple methods:

show those same methods.

The current money-management engine remains authoritative.

Auto Mode simply lets the user choose the method before scanning begins.

---

# 9. AUTO MODE CONFIGURATION — RECOVERY / RISK TOLERANCE

The user must be able to define how much recovery risk Auto Mode is allowed to take.

Reuse the current recovery implementation.

Where currently supported, expose:

- Recovery ON / OFF;
- immediate recovery;
- systematic/progressive recovery modes;
- maximum recovery attempts;
- recovery step limit;
- recovery threshold;
- current stop/reset condition;
- other existing user-configurable recovery safety parameters.

Do not build another recovery engine.

Do not bypass the current recovery ledger.

Do not silently increase risk.

---

# 10. MAXIMUM RECOVERY ATTEMPTS

Where supported by current architecture, expose a clear control representing:

**Maximum Recovery Attempts**

The user decides how many recovery attempts Auto Mode is allowed to make after qualifying losses.

The exact semantics must come from the existing recovery engine.

Do not invent a different counting system.

---

# 11. RECOVERY THRESHOLD + TAKE PROFIT / STOP LOSS

Where supported, expose the existing Auto Pattern Detector recovery threshold.

The user remains authoritative over:

- whether recovery is allowed;
- when it activates;
- how aggressive it is;
- how many attempts are allowed;
- when recovery stops.

Auto Mode must obey those constraints exactly.

## Take Profit / Stop Loss

During the guided setup, Auto Mode must also expose the existing:

- **Take Profit**;
- **Stop Loss**;

controls if they are already part of the current Auto Pattern Detector risk/execution architecture.

Reuse their exact existing semantics and lifecycle.

Do not create a second profit/loss monitor.

If the current Auto Pattern Detector does not actually support one of these controls, do not silently invent new live-trading semantics. Report the architectural gap before adding a new execution-risk mechanism.

The final Review step must summarize Recovery, maximum attempts, threshold, Take Profit, and Stop Loss before Start is enabled.

---

# 12. CONTRACT RISK PREFERENCE

Auto Mode includes:

- **Low Risk**
- **Medium Risk**
- **High Risk**

This is a **user risk ceiling / aggressiveness preference**, not an instruction to force the riskiest contract.

Because Auto Mode now uses a stricter **qualification barrier → safer execution barrier** model:

> selecting a higher risk preference gives Auto Mode permission to consider a wider execution envelope, but it may still choose a safer barrier when the market evidence supports that safer purchase.

Do not force a higher-risk purchase merely because High Risk was selected.

The intelligence should prefer the safest valid execution that satisfies the user's selected maximum risk tolerance and the approved qualification mapping.

---

# 13. LOW RISK EXECUTION ENVELOPE

Low Risk allows only:

## Over

- Over 0
- Over 1

## Under

- Under 9
- Under 8

Auto Mode must never exceed this execution risk when Low Risk is selected.

---

# 14. MEDIUM RISK EXECUTION ENVELOPE

Medium Risk permits:

## Over

- Over 0
- Over 1
- Over 2
- Over 3

## Under

- Under 9
- Under 8
- Under 7
- Under 6

Why Low barriers are still included:

the newly approved qualification-to-execution safety model intentionally allows Auto Mode to choose a safer execution barrier even when the user's maximum risk tolerance is Medium.

Medium Risk therefore means:

**up to Medium risk**

not:

**force Medium barrier every time**.

---

# 15. HIGH RISK EXECUTION ENVELOPE

High Risk permits the widest user-approved Auto Mode envelope:

## Over

- Over 0
- Over 1
- Over 2
- Over 3
- Over 4
- Over 5
- Over 6

## Under

- Under 9
- Under 8
- Under 7
- Under 6
- Under 5
- Under 4
- Under 3

High Risk means:

**the user accepts execution barriers up to this risk level.**

It does not mean:

**always buy a high-risk barrier.**

If the evidence says the safer Over 3 is the correct purchase after a very strong Over qualification:

Auto Mode may use Over 3 even in High Risk mode.

Do not invent an automatic qualification mapping for Over 4/5/6 or Under 3/4/5 unless current approved logic already supports it.

The newly approved mapping below remains authoritative for automatic qualification-to-execution selection.

---

# 16. CRITICAL CONCEPT — QUALIFICATION BARRIER IS NOT EXECUTION BARRIER

Auto Mode must understand two separate concepts:

## Qualification / Hunting Barrier

The stronger condition the Auto Pattern Detector hunts/qualifies.

## Execution / Purchase Barrier

The actual contract barrier purchased after qualification.

Example concept:

**Qualify as though looking for Over 6**

but:

**Purchase Over 3**

This intentionally introduces a safety margin.

Do not collapse the two into one field.

---

# 17. REUSE EXISTING SIGNAL QUALIFICATION ARCHITECTURE

The Auto Pattern Detector already supports, where currently implemented, the principle that:

- Prediction / Barrier remains the actual execution barrier;
- Signal Qualification Digit may be different;
- qualification routes through existing signal extraction logic.

Auto Mode must reuse this architecture.

Do not create:

- a second pattern engine;
- a second Over/Under extraction engine;
- a hidden fake qualifier;
- duplicate signal calculations.

If current code uses different field names:

adapt to the actual architecture.

The conceptual rule remains:

**strict signal qualification → safer execution barrier**.

---

# 18. APPROVED OVER QUALIFICATION-TO-EXECUTION MODEL

The approved Auto Mode Over mapping uses **overlapping qualification bands intentionally**.

The overlap gives intelligence room to choose the safest valid execution based on:

- pattern consistency;
- Digit Trend strength;
- signal quality;
- current market context;
- data quality;
- user-selected risk ceiling.

No random choice.

---

# 19. OVER BAND A — QUALIFICATION OVER 3 TO OVER 4

When market conditions and current Auto Pattern Detector pattern qualification support approximately:

**Over 3 → Over 4**

Auto Mode may execute:

- **Over 0**
- **Over 1**

Selection between Over 0 and Over 1 must come from evidence.

Use Over 0 when the context requires the greater safety margin.

Use Over 1 only when the stronger purchase remains supported.

Never choose randomly.

---

# 20. OVER BAND B — QUALIFICATION OVER 4 TO OVER 6

When conditions support approximately:

**Over 4 → Over 6**

Auto Mode may execute:

- **Over 1**
- **Over 2**
- **Over 3**

This overlap is intentional.

The intelligence must rank the execution barrier using:

- signal/pattern consistency;
- current trend quality;
- qualification strength;
- recent stability;
- current evidence;
- applicable intelligence;
- user risk ceiling.

Possible examples:

- good but not exceptional evidence → safer Over 1 / Over 2;
- stronger, stable evidence → Over 2;
- exceptional mature evidence → Over 3.

Examples explain intent only.

Do not hardcode those exact words as trading rules.

---

# 21. OVER BAND C — QUALIFICATION OVER 6 TO OVER 8

When conditions strongly support:

**Over 6 → Over 8**

this represents the strictest approved Over hunting region.

Preferred execution:

**Over 3**

This uses a large qualification-to-execution safety margin.

Even here:

- all existing Auto Pattern Detector qualification must pass;
- user risk ceiling must permit Over 3;
- data quality must be valid;
- execution protection remains active.

---

# 22. OVERLAPPING BANDS ARE DELIBERATE

Qualification bands overlap:

- Over 3–4;
- Over 4–6;
- Over 6–8.

This is intentional.

Do not "clean them up" into mutually exclusive rigid ranges merely for programming convenience.

When a condition fits more than one band:

the decision engine should evaluate all valid candidate execution barriers and choose the safest/highest-quality candidate supported by current evidence.

Use deterministic ranking.

Do not randomly choose.

---

# 23. MIRROR RULE FOR UNDER

Under must mirror the approved Over model around the digit midpoint.

Do not manually invent unrelated Under rules.

Mirror:

**Over barrier b**

to:

**Under barrier 9 - b**

This produces the approved inverse relationship.

---

# 24. UNDER BAND A — MIRROR OF OVER 3 TO OVER 4

Over qualification:

**3 → 4**

mirrors to Under qualification:

**Under 6 → Under 5**

Equivalent normalized range:

**Under 5 → Under 6**

Execution mirror:

- Over 0 → Under 9
- Over 1 → Under 8

Therefore when Under conditions support approximately:

**Under 5 → Under 6**

Auto Mode may execute:

- **Under 9**
- **Under 8**

Choose using evidence.

---

# 25. UNDER BAND B — MIRROR OF OVER 4 TO OVER 6

Over qualification:

**4 → 6**

mirrors to Under:

**Under 5 → Under 3**

Equivalent normalized range:

**Under 3 → Under 5**

Execution mirror:

- Over 1 → Under 8
- Over 2 → Under 7
- Over 3 → Under 6

Therefore when Under conditions support approximately:

**Under 3 → Under 5**

Auto Mode may execute:

- **Under 8**
- **Under 7**
- **Under 6**

Use deterministic evidence-based ranking.

---

# 26. UNDER BAND C — MIRROR OF OVER 6 TO OVER 8

Over qualification:

**6 → 8**

mirrors to:

**Under 3 → Under 1**

Equivalent normalized range:

**Under 1 → Under 3**

Preferred execution mirror:

- Over 3 → Under 6

Therefore when Under conditions strongly support:

**Under 1 → Under 3**

preferred execution:

**Under 6**

Again, this is a stricter qualification condition being used to justify a safer execution contract.

---

# 27. CENTRAL QUALIFICATION-EXECUTION POLICY

Implement the mapping in one centralized versioned policy.

Do not scatter these mappings across:

- UI;
- runtime;
- intelligence;
- execution;
- tests.

Suggested structure:

- qualification family;
- qualification minimum;
- qualification maximum;
- execution candidate barriers;
- required risk ceiling;
- policy version.

The exact code shape must follow the project architecture.

---

# 28. CANDIDATE RANKING — NEVER RANDOM

When a qualification band permits several execution barriers:

Auto Mode must score/rank them deterministically.

Use existing evidence, such as:

- strength of the underlying Auto Pattern Detector signal;
- pattern consistency;
- Digit Trend strength;
- Digit Trend confidence;
- trend stability;
- current market data quality;
- recent qualification consistency;
- user risk preference.

The ranking must be explainable.

---

# 29. SAFETY-FIRST TIE BREAKER

If two execution candidates are similarly supported:

prefer the safer barrier.

For Over:

the lower eligible Over barrier is safer.

For Under:

the higher eligible Under barrier is safer.

Do not increase risk without stronger evidence.

---

# 30. USER RISK CEILING ALWAYS WINS

After qualification mapping generates candidate execution barriers:

intersect them with:

**the user's selected Auto Mode risk envelope.**

If no mapped execution candidate remains:

**do not trade.**

Continue scanning.

---

# 31. AUTO MODE DOES NOT SILENTLY CHANGE RISK PREFERENCE

Auto Mode may choose a safer barrier than the user's maximum.

It may not choose a riskier barrier than the user's maximum.

Example:

Medium allows up to Over 3.

The system may execute Over 1.

It may not execute Over 4.

---

# 32. CURRENT AUTO CONTRACT SCOPE — OVER / UNDER

This Auto Mode automatic qualification-to-execution mapping applies only to:

- Over;
- Under.

Do not extend this risk mapping to:

- Differs;
- Even;
- Odd;

without a separate approved specification.

Manual Mode preserves those existing contract types exactly as they work now.

---

# 33. INTELLIGENCE MUST SUPPORT — NOT REPLACE — AUTO PATTERN DETECTOR

Conceptually:

**User Auto Settings**

↓

**Risk Ceiling**

↓

**Existing Market Scanning**

↓

**Existing Pattern / Signal Engine**

↓

**Strict Qualification Barrier**

↓

**Digit Trend + Existing Intelligence Context**

↓

**Mapped Safer Execution Candidates**

↓

**Evidence Ranking**

↓

**Existing Qualification / Locks / Recovery / Money Management**

↓

**Existing Purchase Pipeline**

No intelligence layer is allowed to create an independent purchase.

---

# 34. DIGIT TREND INTELLIGENCE

Where available, use Digit Trend Intelligence to understand:

- Strong Over;
- Medium Over;
- Low Over;
- Strong Under;
- Medium Under;
- consolidation;
- trend deterioration;
- confidence.

A high qualification barrier should not be accepted merely because a single short burst occurred.

Digit Trend context must help prove persistence.

---

# 36. DIFFERS INTELLIGENCE

Differs Intelligence remains completely intact.

This Auto Mode specification is currently Over/Under-focused.

Do not route Auto Mode Over/Under barrier mapping through Differs Intelligence.

Do not contaminate stores.

---

# 38. AUTO MODE START + FINAL REVIEW

The final guided **Review** step must show a concise editable summary of:

- stake;
- selected money-management method;
- recovery/risk-tolerance mode;
- maximum recovery attempts;
- recovery threshold;
- Take Profit;
- Stop Loss;
- selected maximum contract-risk preference.

Only show/enable **Start** when every required setting is valid.

When Start is pressed:

- remain on the same Auto Mode surface;
- do not navigate to Manual Mode;
- do not open the execution drawer;
- begin the real Auto scanning session immediately;
- start the approved scanning audio only when the state is genuinely Scanning.

---

# 39. AUTO MODE ACTIVE SCANNING SURFACE

After Start, collapse/minimize configuration details and turn the same Auto Mode surface into a focused live-scanning experience.

Primary information should include:

- **AUTO** mode identity;
- current real scanning state;
- selected maximum risk preference;
- compact stake / money-management summary;
- compact recovery / Take Profit / Stop Loss summary;
- monitored market count;
- currently armed candidate markets where applicable;
- selected qualified market once one wins arbitration;
- concise professional scanning text/animation.

Do not reveal the Summary / Transaction / Journal drawer merely because scanning began.

The drawer remains closed until a real execution occurs.

---

# 40. PRIMARY AUTO MODE STATE MACHINE

Use truthful engine-backed states such as:

1. **Scanning**
2. **Evaluating**
3. **Arming Markets**
4. **Qualified**
5. **Executing**

Optional genuine states:

- Waiting for Data;
- Data Limited;
- Consolidation;
- Fallback;
- Paused;
- Stopped.

The UI may display supporting text such as **Finding Qualified Market** while Scanning/Evaluating, but do not fabricate progress states that do not correspond to real Auto Pattern Detector activity.

---

# 41. SCANNING

**Scanning** begins only after the user presses Start and the Auto Pattern Detector is genuinely monitoring the eligible user-selected markets for qualified opportunities.

During Scanning:

- stay on the Auto Mode surface;
- keep the execution drawer closed;
- run only the existing Auto Pattern Detector market/signal infrastructure;
- play the approved scanning sound as a subtle state cue;
- display a lightweight futuristic scan animation and truthful professional status text;
- do not manufacture a signal;
- do not weaken qualification merely because scanning has taken time.

No active scan = no scanning sound.

---

# 42. EVALUATING

**Evaluating** means one or more real candidate opportunities exist and are being checked against:

- current Auto Pattern Detector pattern qualification;
- strict qualification/hunting barrier;
- mapped safer execution candidates;
- selected risk ceiling;
- Digit Trend Intelligence;
- currently enabled intelligence governance;
- user settings;
- money management;
- recovery;
- Take Profit / Stop Loss constraints;
- execution locks;
- active-trade protection;
- data quality.

The UI may use professional text such as:

- Reading digit structure;
- Evaluating trend persistence;
- Comparing qualified opportunities;
- Validating market quality;
- Ranking safer execution barriers.

Only show wording for analysis the system is genuinely performing.

---

# 43. ARMING MARKETS — SHOW REAL CANDIDATES

If one or more markets have passed enough checks to become serious execution candidates, enter:

**Arming Markets**

Display the actual candidate markets currently armed by the Auto Pattern Detector orchestration.

If multiple markets are armed, show them compactly as real candidate chips/cards/list items.

Armed means:

- candidate only;
- not purchased yet;
- still subject to final qualification and execution arbitration.

Do not create extra subscriptions for armed markets.

Do not open the execution drawer during Arming.

---

# 44. QUALIFIED MARKET + SINGLE EXECUTION LOCK

Several markets may become armed at the same time.

They must compete through deterministic existing Auto Pattern Detector arbitration.

Only **one best fully qualified opportunity** receives the execution lock for the relevant Auto execution slot.

Final arbitration should respect:

- complete signal qualification;
- qualification strength;
- mapped execution-barrier quality;
- Digit Trend quality;
- current enabled intelligence;
- data quality;
- risk ceiling;
- current execution locks;
- active-trade protection;
- existing arbiter rules.

When one market becomes the final winner:

show:

**Qualified · [actual market]**

At that moment:

- stop the scanning sound immediately;
- lock the winning execution opportunity;
- prevent the other armed candidates from producing duplicate execution for that slot;
- keep existing duplicate-protection semantics authoritative.

No race-to-purchase from multiple armed markets.

---

# 45. EXECUTING

Show **Executing** only when the existing Auto Pattern Detector execution pipeline is actually handing off the approved purchase.

Auto Mode must not contain a second purchase implementation.

The selected market, qualification barrier, mapped actual execution barrier, stake, money-management state, recovery state, and execution lock must all be traceable.

---

# 46. EXECUTION DRAWER — REVEAL ONLY AFTER REAL EXECUTION

The Summary / Transaction / Journal drawer must remain closed while Auto Mode is merely:

- Scanning;
- Evaluating;
- Arming Markets;
- Qualified but not yet purchased.

Only after the trade has genuinely executed through the current Auto Pattern Detector pipeline should Auto Mode reveal/open the existing normal execution drawer.

Reuse the existing:

- Summary;
- Transaction;
- Journal;

or their current committed equivalents.

Do not build a second Auto Mode transaction drawer.

---

# 47. AFTER EXECUTION — RESULT, STOP, OR SCAN AGAIN

After the existing execution/settlement lifecycle reaches the appropriate point:

- WIN uses the existing site WIN notification sound;
- LOSS uses the existing site LOSS notification sound;
- then provide **Stop** and **Scan Again** according to the existing user experience.

### Stop

Stop new Auto scanning safely.

### Scan Again

Return to the Auto scanning surface with the current valid Auto configuration and current authoritative money-management/recovery lifecycle.

Do not make the user repeat the entire guided setup unless they choose to edit it.

---

# 48. MONEY MANAGEMENT AND RECOVERY DURING SCAN AGAIN

Scan Again must preserve:

- selected stake;
- current money management;
- recovery state according to the existing recovery engine;
- recovery attempt count;
- user recovery threshold;
- risk preference.

Do not reset recovery incorrectly.

Do not duplicate recovery state.

---

# 49. FUTURISTIC GUIDED UI / UX

The Manual/Auto selector and Auto Mode experience should look intentionally premium and futuristic while remaining lightweight.

Use, where compatible with the current design system:

- progressive step reveals;
- subtle fade/slide transitions;
- compact completed-step summaries;
- a restrained scan pulse;
- radar/sweep-inspired motion;
- flowing signal indicators;
- subtle glow/energy effects;
- compact armed-market presentation;
- clear Qualified/Execution-lock transition;
- responsive layout;
- accessible contrast.

Do not create a heavy Canvas/WebGL dependency merely for decoration.

Performance and trading stability are more important than spectacle.

---

# 50. MODE SELECTION + EASY ESCAPE ROUTE

Manual / Auto must remain clearly accessible at all times through a professional mode selector.

Suggested intent:

- **MANUAL — Full Control**
- **AUTO — Guided Intelligent Scan**

The user must not feel trapped in either mode.

Mode switching must not require a page reload and must not erase the other mode's saved configuration.

Global application navigation must remain available and visually coherent.

---

# 51. PROFESSIONAL SCANNING VISUAL + TEXT

During active Scanning, show a lightweight futuristic visual and concise text that corresponds to genuine engine state.

Possible presentation examples only:

- Scanning selected markets
- Reading digit structure
- Evaluating trend persistence
- Comparing qualified opportunities
- Waiting for a clean setup
- Validating market quality
- Ranking safer execution barriers

Do not show fake/random text merely for animation.

The animation is UI-only and must never affect:

- market data;
- signal calculation;
- qualification;
- intelligence;
- purchase execution.

---

# 52. SOUND EFFECTS — INVENTORY AND REUSE EXISTING PLATFORM AUDIO

Before implementing Auto Mode audio, inspect the current application sound assets/helpers and identify:

1. the scanning sound already used by the **Quantum Signal Analyzer** in the **Signal** area;
2. the existing WIN notification sound used elsewhere in the application;
3. the existing LOSS notification sound used elsewhere in the application;
4. any current safe audio helper/mute preference that should be reused.

Strict Quantum Signal Analyzer boundary:

> **Reuse the scanning sound asset / safe audio helper only.**

Do not copy or reuse any Quantum Signal Analyzer:

- analysis logic;
- signal logic;
- scanning algorithm;
- worker logic;
- market subscriptions;
- state machine;
- qualification logic;
- trading behavior.

Auto Mode analysis remains entirely Auto Pattern Detector logic.

---

# 53. SOUND IS STATE-BASED, OPTIONAL, AND NON-BLOCKING

Sound must correspond to real Auto Mode lifecycle state.

### Configuration / Idle / Stopped

No scanning sound.

### Scanning

Approved scanning sound may run subtly.

### Final Qualified Signal Found

Stop scanning sound immediately.

### Settlement WIN

Play the existing site WIN notification sound.

### Settlement LOSS

Play the existing site LOSS notification sound.

Respect existing mute/sound preference where available and browser autoplay restrictions.

Audio failure must never affect trading.

---

# 54. SCANNING SOUND BEHAVIOR

The Quantum Signal Analyzer scanning sound may be reused only while the Auto session is genuinely in active Scanning/Evaluating/Arming search states, according to the final audio design.

Do not:

- play sound per tick;
- create overlapping audio instances;
- start scanning audio during configuration;
- leave audio running after a final signal is Qualified;
- use audio as timing logic.

Use restrained repeat/loop behavior appropriate to a professional application.

---

# 55. RESULT NOTIFICATION SOUNDS

Inspect the site and reuse the established notification sounds for actual settlement results.

### WIN

Trigger only from the authoritative real WIN settlement result.

### LOSS

Trigger only from the authoritative real LOSS settlement result.

Do not infer WIN/LOSS from UI state.

Do not add a large new sound library if suitable existing assets already exist.

---

# 56. SOUND / ANIMATION CLEANUP

On relevant lifecycle transitions, clean up all Auto-specific:

- audio handles;
- loops;
- timers;
- intervals;
- animation timers;
- event listeners.

Important cleanup points include:

- Stop;
- final Qualified signal when scan audio should end;
- settlement completion;
- explicit Auto scan termination;
- logout;
- invalidated session;
- page/app lifecycle teardown.

If UI navigation is allowed while Auto scanning persists, do **not** accidentally stop the underlying active session merely because one view unmounted. The session owner and presentation cleanup must be separated professionally.

---

# 57. ACTIVITY LOG

Keep detailed intelligence away from the primary Auto Mode screen.

Use the existing Activity Log for meaningful events such as:

- Auto Mode started;
- selected risk ceiling;
- scanning;
- candidate found;
- strict qualification barrier;
- mapped execution candidates;
- candidate rejected;
- trend insufficient;
- qualification passed;
- execution candidate selected;
- Arming;
- Executing;
- recovery state;
- Stop;
- Scan Again;
- fallback.

Do not log every tick.

---

# 58. QUALIFICATION / EXECUTION EXPLAINABILITY

For an executed Auto Mode trade, retain:

- market;
- contract family;
- user's risk preference;
- strict qualification barrier;
- actual execution barrier;
- eligible execution candidate set;
- why the final execution barrier was selected;
- pattern/setup;
- Digit Trend state;
- applicable intelligence verdict;
- money-management method;
- recovery state.

This must make it obvious that:

**the signal hunted may be stricter than the contract purchased.**

---

# 59. EXAMPLE ACTIVITY LOG EVENT

Example only:

`Auto Qualified · Over qualification 6 · Purchased Over 3 · Strong Over trend · High-confidence pattern`

Do not hardcode this example as business logic.

---

# 60. MANUAL / AUTO PERSISTENCE ISOLATION

Persist Auto Mode settings without corrupting Manual configuration.

Auto Mode may persist safely:

- guided setup progress where useful;
- stake;
- money management;
- recovery settings;
- maximum recovery attempts;
- recovery threshold;
- Take Profit / Stop Loss;
- risk preference;
- last selected view/mode.

Manual Mode keeps its current existing configuration.

Do not persist stale live execution locks.

Do not pretend a historical `scanning=true` storage value means a real scanner is still active after runtime loss.

---

# 61. MODE SWITCHING + GLOBAL NAVIGATION WITHOUT UNNECESSARY SCAN INTERRUPTION

Provide easy escape routes between Manual and Auto and preserve normal access to the rest of the application.

Latest requirement:

> **changing the visible Auto Pattern Detector mode or navigating elsewhere must not silently destroy a valid active Auto scanning session.**

Treat:

- **visible UI mode/view**

separately from:

- **the single active Auto scanning session**.

If the user views Manual Mode while Auto scanning is active:

- preserve the one active Auto scan unless the user explicitly presses Stop;
- show a clear indication that Auto scanning remains active;
- provide an easy Stop/Return-to-Auto control;
- never create a second Auto scanner;
- preserve existing execution locks so Manual actions and Auto scanning cannot create duplicate/conflicting purchases.

If the user navigates to another allowed area of the app:

- preserve the active Auto session when the existing architecture can safely support route-independent session ownership;
- retain one canonical market feed and one scanning session;
- provide an easy path back to Auto Mode.

If the current architecture cannot safely preserve scanning across navigation without duplicate workers or subscription ownership:

**do not fake it and do not create an uncontrolled daemon.**

Report the lifecycle limitation and implement the smallest safe session-owned architecture required by the product requirement.

---

# 62. CANONICAL MARKET STREAM ONLY

Auto Mode must use the stabilized canonical market stream.

Do not create:

- another WebSocket;
- another market subscription;
- another history service;
- one feed per risk preference;
- one feed per qualification barrier;
- one feed per execution candidate.

All scanning uses existing market data.

---

# 63. MARKETS TO MONITOR

Use existing Auto Pattern Detector market scope.

Do not create another market list.

Respect the existing groups:

- Continuous Indices;
- Include 1s Indices;
- Daily Reset Indices;
- Jump Indices.

Auto Mode continuously hunts only within currently selected markets.

---

# 64. NO RANDOM EXECUTION

If no opportunity fully passes:

continue scanning.

Do not execute because scanning has taken too long.

Do not weaken qualification merely to produce activity.

Do not randomly choose between mapped execution candidates.

---

# 65. CONSOLIDATION / LOW QUALITY

If current Digit Trend / evidence indicates:

- consolidation;
- unstable switching;
- insufficient evidence;
- poor trend;
- stale data;
- invalid data;

continue scanning.

Do not force execution.

---

# 66. FAIL OPEN

If Auto Mode orchestration fails:

the underlying Auto Pattern Detector must remain functional.

Manual Mode must remain functional.

If intelligence cannot provide valid evidence:

fallback according to the existing Auto Pattern Detector/intelligence rules.

Do not crash the page.

---

# 67. IMPLEMENTATION PHASES — BABY STEPS

## Phase 0 — Full Architecture Audit

Understand current Auto Pattern Detector, qualification, intelligence, money management, recovery, Take Profit / Stop Loss, persistence, navigation, sound, execution, and canonical market stream.

## Phase 1 — Protected Baseline

Record current tests and prove Manual baseline behavior.

## Phase 2 — Manual / Auto View Model

Add the mode selector only.

## Phase 3 — Manual Parity

Prove Manual remains unchanged.

## Phase 4 — Guided Auto Step State Machine

Implement progressive one-step-at-a-time setup, Back, Continue, Edit, and Review.

## Phase 5 — Stake

Reuse current stake implementation.

## Phase 6 — Money Management

Reuse current methods.

## Phase 7 — Recovery / Risk Tolerance

Reuse current recovery engine.

## Phase 8 — Recovery Attempts / Threshold

Expose current controls.

## Phase 9 — Take Profit / Stop Loss

Reuse current risk controls and semantics.

## Phase 10 — Risk Preference

Implement Low / Medium / High as maximum execution ceilings.

## Phase 11 — Qualification-to-Execution Mapping

Implement approved overlapping Over mapping and mirrored Under mapping.

## Phase 12 — Existing Signal Qualification Integration

Reuse Signal Qualification Digit/equivalent architecture.

## Phase 13 — Candidate Ranking

Deterministic evidence-based ranking with safety-first ties.

## Phase 14 — Auto Scanning Session

Implement Scanning → Evaluating → Arming Markets → Qualified → Executing.

## Phase 15 — Armed Market Display

Expose real candidate markets only.

## Phase 16 — Single-Execution Arbitration

Guarantee one winning execution lock for the execution slot.

## Phase 17 — Existing Execution Pipeline

No new purchase path.

## Phase 18 — Existing Drawer

Reveal only after actual execution.

## Phase 19 — Stop / Scan Again

Preserve authoritative recovery/money-management state.

## Phase 20 — Futuristic Guided Visuals

Lightweight purposeful animations.

## Phase 21 — Scanning Audio

Reuse Quantum Signal Analyzer sound asset/helper only.

## Phase 22 — WIN / LOSS Audio

Reuse existing site notification sounds.

## Phase 23 — Activity Log

Explain scanning, armed markets, qualification vs execution, selected market, result.

## Phase 24 — Mode Escape / Global Navigation

Separate UI view lifecycle from the single active scanning session safely.

## Phase 25 — Persistence

Keep Manual and Auto configuration isolated.

## Phase 26 — Resource Cleanup

No audio/timer/listener/session leaks.

## Phase 27 — Full Regression

Prove every existing Auto Pattern Detector and intelligence behavior remains intact.

---

# 68. REQUIRED QUALIFICATION MAPPING TESTS — OVER

## Test A

Qualification supports Over 3–4.

Expected execution candidates:

- Over 0;
- Over 1.

## Test B

Qualification supports Over 4–6.

Expected candidates:

- Over 1;
- Over 2;
- Over 3.

## Test C

Qualification strongly supports Over 6–8.

Preferred:

- Over 3.

## Test D

Overlapping qualification fits more than one band.

Expected:

- collect valid mapped candidates;
- deduplicate;
- rank deterministically;
- choose safest candidate supported by evidence.

---

# 69. REQUIRED QUALIFICATION MAPPING TESTS — UNDER

Mirror mathematically.

## Test A

Under qualification approximately 5–6.

Expected:

- Under 9;
- Under 8.

## Test B

Under qualification approximately 3–5.

Expected:

- Under 8;
- Under 7;
- Under 6.

## Test C

Under qualification approximately 1–3.

Preferred:

- Under 6.

Verify the mapping is truly mirrored from Over.

Do not maintain two unrelated hardcoded systems if one mirrored policy can safely express both.

---

# 70. RISK CEILING INTERSECTION TESTS

Test mapped candidates against each user risk preference.

Example:

Qualification Over 4–6 yields:

Over 1 / 2 / 3.

### Low Risk

allowed result:
Over 1 only.

### Medium Risk

allowed:
Over 1 / 2 / 3.

### High Risk

allowed:
Over 1 / 2 / 3.

High Risk does not force a higher barrier.

---

# 71. SAFETY TIE-BREAKER TEST

If Over 2 and Over 3 receive essentially equal evidence:

prefer Over 2.

If Under 7 and Under 6 receive essentially equal evidence:

prefer Under 7.

This preserves the safety-first rule.

---

# 72. MANUAL MODE REGRESSION TEST

Prove:

- Manual UI unchanged;
- Manual barriers unchanged;
- Manual Signal Qualification Digit works;
- Manual saved strategies restore;
- Manual money management unchanged;
- Manual recovery unchanged;
- intelligence controls unchanged;
- existing Start/Stop unchanged;
- existing drawer unchanged.

---

# 73. GUIDED AUTO MODE + LIVE FLOW TESTS

Test end-to-end:

1. select Auto;
2. only the current guided step is emphasized;
3. configure Stake;
4. Continue reveals Money Management;
5. Back returns without losing data;
6. completed step collapses into editable summary;
7. configure Money Management;
8. configure Recovery / Risk Tolerance;
9. configure maximum recovery attempts / threshold;
10. configure Take Profit / Stop Loss where supported;
11. select risk preference;
12. Review summarizes all values;
13. Start remains disabled until required settings are valid;
14. Start stays on Auto Mode;
15. drawer remains closed;
16. Scanning begins;
17. candidate → Evaluating;
18. multiple candidates → Arming Markets with real names;
19. one candidate wins → Qualified;
20. scanning sound stops;
21. one execution only → Executing;
22. existing drawer opens after real execution;
23. WIN/LOSS uses real result sound;
24. Stop works;
25. Scan Again works without unnecessary reconfiguration.

---

# 74. RECOVERY TESTS

Using the actual current recovery methods, test:

- recovery disabled;
- immediate recovery if supported;
- systematic recovery if supported;
- maximum recovery attempts;
- recovery threshold;
- recovery stop condition;
- Scan Again preserves correct recovery lifecycle;
- no second recovery engine.

---

# 75. SOUND / VISUAL TESTS

Test:

- no scanning sound during guided configuration;
- no scanning sound while idle/stopped;
- Start + real Scanning starts the approved scan sound;
- scan audio asset/helper is traced to the existing Quantum Signal Analyzer sound implementation;
- zero Quantum Signal Analyzer analysis/trading logic is copied/imported;
- no sound per tick;
- no overlapping scan loops;
- final Qualified signal stops scanning audio immediately;
- Stop stops scanning audio;
- page/mode presentation changes do not create duplicate audio;
- existing WIN settlement triggers existing WIN sound;
- existing LOSS settlement triggers existing LOSS sound;
- audio failure does not affect execution;
- all sound/timer handles clean up;
- scanning animation reflects real state;
- animation failure has zero trading effect;
- visual effects do not materially degrade market-processing performance.

---

# 76. MARKET STREAM + MODE/NAVIGATION TESTS

Prove:

- zero new WebSockets;
- zero extra history requests;
- one canonical stream per symbol remains intact;
- no listener per risk band;
- no subscription per armed market;
- mode/view changes do not create another scanner;
- Auto → Manual while scanning preserves exactly one active Auto session unless Stop is explicitly selected;
- global navigation while scanning preserves the session only through the approved safe owner;
- returning to Auto reconnects to the existing session instead of creating a new one;
- no duplicate listeners;
- no duplicate subscriptions;
- existing execution locks prevent Manual/Auto duplicate purchases.

---

# 77. INTELLIGENCE TESTS

Prove:

- Digit Trend Intelligence continues normally;
- Differs Intelligence remains isolated;
- Auto Mode cannot bypass Decision Influence;
- Auto Mode cannot invent promoted knowledge;
- Auto Mode cannot use disabled/unapproved mapping.

---

# 78. EXECUTION SAFETY TESTS

Auto Mode must not alter:

- stake beyond current money-management rules;
- duration;
- execution locks;
- duplicate protection;
- active-trade protection;
- recovery keys;
- settlement;
- account selection;
- purchase endpoint behavior.

Qualification barrier and execution barrier must remain correctly distinguishable throughout:

- execution record;
- logs;
- settlement;
- intelligence learning.

---

# 79. FAILURE INJECTION

Inject failures into:

- Auto settings;
- qualification mapping;
- candidate ranking;
- Digit Trend context;
- sound;
- Activity Log;
- persistence;
- UI animation.

Expected:

- no uncontrolled purchase;
- Auto Pattern Detector remains operational;
- Manual remains operational;
- fail-safe fallback.

---

# 80. PERFORMANCE

Measure:

- scanning CPU;
- UI render frequency;
- sound timers;
- listener count;
- subscriptions;
- memory;
- Activity Log growth.

No unbounded growth.

No heavy decorative rendering.

Auto Pattern Detector execution receives priority over visual/audio polish.

---

# 81. FULL REGRESSION

Run:

- current Auto Pattern Detector test suites;
- pattern engine;
- signal routing;
- Signal Qualification Digit tests;
- execution arbiter;
- recovery;
- Digit Trend Intelligence;
- Differs Intelligence;
- canonical market stream stabilization;
- Auto Mode new suites;
- UI tests;
- TypeScript;
- lint;
- production build.

Do not fix unrelated known baseline errors in this task.

Prove remaining unrelated failures are pre-existing.

---

# 82. PRE-COMMIT SELF-CHALLENGE

Before requesting commit permission answer:

1. Is Manual Mode still baseline-equivalent?
2. Is Auto Mode only an orchestration/control layer?
3. Is Auto configuration genuinely guided one step at a time rather than one giant form?
4. Can the user Back/Edit without losing valid progress?
5. Are Stake and Money Management reused rather than duplicated?
6. Is the existing Recovery engine reused?
7. Are maximum recovery attempts and threshold obeyed?
8. Are Take Profit / Stop Loss reused with current semantics?
9. Did I create another signal engine? I must not.
10. Did I create another purchase path? I must not.
11. Did I create another WebSocket/history feed? I must not.
12. Did I preserve Signal Qualification Digit/equivalent behavior?
13. Can qualification safely be stricter than execution?
14. Are Over qualification bands exactly correct?
15. Is Under a true mirror?
16. Are overlapping bands preserved intentionally?
17. Is execution-candidate selection deterministic?
18. Does safer execution win on essentially tied evidence?
19. Is risk preference a maximum ceiling rather than a forced barrier?
20. Can Auto exceed the risk ceiling? It must not.
21. Can High Risk force a high-risk purchase? It must not.
22. Does Start stay on Auto Mode?
23. Does the execution drawer remain closed until a real purchase occurs?
24. Are Scanning/Evaluating/Arming/Qualified/Executing states truthful?
25. Does Arming show actual candidate markets?
26. Can several armed markets produce duplicate purchases? They must not.
27. Does one final candidate receive the execution lock deterministically?
28. Is the Quantum Signal Analyzer reused for scanning sound only?
29. Did I copy zero Quantum Signal Analyzer analysis/trading behavior?
30. Is scanning audio silent during configuration/idle?
31. Does final qualification stop scanning audio?
32. Are WIN/LOSS sounds triggered from authoritative settlement only?
33. Are sound and animation fully non-blocking?
34. Can the user move between Manual/Auto easily?
35. Can normal app navigation remain available?
36. Does changing visible mode/navigation avoid silently killing a valid active scan?
37. Is there still exactly one Auto scanning session?
38. Can Manual activity race Auto into duplicate execution? Existing locks must prevent it.
39. Are Manual/Auto settings isolated?
40. Is Activity Log meaningful and non-noisy?
41. Are all existing intelligence layers intact?
42. Is the canonical market stream intact?
43. Did full regression pass?
44. Is the final diff minimal and feature-scoped?
45. Are unrelated existing features untouched?

Any mandatory failure:

**DO NOT COMMIT.**

Fix it and repeat verification.

---

# 83. REQUIRED FINAL IMPLEMENTATION REPORT

Before commit return:

## Architecture

- files changed;
- protected files;
- Manual/Auto view model;
- single Auto scanning-session owner;
- navigation/session lifecycle;
- reuse of existing qualification logic.

## Manual Mode

- baseline parity proof;
- saved strategy restoration;
- no Auto restriction leakage.

## Guided Auto Setup

- step order;
- progressive reveal;
- Back/Edit behavior;
- stake;
- money management;
- recovery/risk tolerance;
- maximum recovery attempts;
- recovery threshold;
- Take Profit / Stop Loss;
- risk preference;
- Review / Start validation.

## Qualification-to-Execution

- Over mapping;
- mirrored Under mapping;
- overlapping bands;
- candidate ranking;
- safety-first tie breaker;
- interaction with maximum risk ceiling.

## Scanning State Machine

- Scanning;
- Evaluating;
- Arming Markets;
- Qualified;
- Executing;
- truthful state-to-UI mapping.

## Multi-Market Arbitration

- armed candidate display;
- deterministic winner;
- single execution lock;
- duplicate prevention.

## Intelligence

- Digit Trend Intelligence;
- Differs Intelligence;
- governance preservation.

## Execution

- existing purchase pipeline;
- qualification barrier;
- execution barrier;
- locks;
- recovery;
- Take Profit / Stop Loss;
- settlement;
- existing drawer.

## UI / UX

- guided futuristic experience;
- scanning visual/text;
- mode escape;
- global app navigation;
- performance.

## Sound

- exact Quantum Signal Analyzer scanning sound asset/helper reused;
- proof zero analyzer logic copied;
- existing WIN notification sound;
- existing LOSS notification sound;
- audio state lifecycle;
- cleanup/mute behavior.

## Activity Log

- scanning/arming events;
- qualification barrier;
- execution barrier;
- selected market;
- result;
- no tick spam.

## Market Stream / Session

- subscription counts;
- listener counts;
- one Auto scanning session;
- route/mode ownership;
- zero duplicate feeds.

## Regression

- tests;
- TypeScript;
- lint;
- production build;
- baseline parity.

## Verdict

Return exactly:

**GO FOR COMMIT**

or:

**NO-GO — FIX BEFORE COMMIT**

Even after GO:

**DO NOT COMMIT, PUSH, OR DEPLOY UNTIL THE USER EXPLICITLY AUTHORIZES IT.**

---

# FINAL NON-NEGOTIABLE PRODUCT FLOW

**USER OPENS AUTO PATTERN DETECTOR**

↓

**MANUAL / AUTO**

---

## MANUAL

**SHOW THE EXISTING AUTO PATTERN DETECTOR EXACTLY AS IT CURRENTLY WORKS**

No Auto restrictions.

No redesign of Manual trading behavior.

---

## AUTO — GUIDED CONFIGURATION

**STEP 1 — STAKE**

↓ progressive transition

**STEP 2 — EXISTING MONEY MANAGEMENT**

↓

**STEP 3 — EXISTING RECOVERY / RISK TOLERANCE**

↓

**STEP 4 — MAXIMUM RECOVERY ATTEMPTS / RECOVERY THRESHOLD**

↓

**STEP 5 — EXISTING TAKE PROFIT / STOP LOSS**

↓

**STEP 6 — LOW / MEDIUM / HIGH MAXIMUM RISK PREFERENCE**

↓

**REVIEW — EVERY STEP EDITABLE**

↓

**START**

↓

**REMAIN ON THE SAME AUTO MODE SURFACE**

↓

**SCANNING**

- futuristic lightweight scan animation;
- professional truthful scanning text;
- existing Quantum Signal Analyzer scanning sound asset/helper only;
- zero copied Quantum Signal Analyzer analysis logic.

↓

**EVALUATING**

↓

**ARMING MARKETS**

- show actual armed candidate markets;
- several markets may be armed;
- no purchase yet.

↓

**ONE BEST CANDIDATE BECOMES QUALIFIED**

- deterministic arbitration;
- one execution lock;
- no duplicate purchase;
- scanning sound stops immediately.

↓

**STRICT QUALIFICATION BARRIER → SAFER EXECUTION BARRIER**

### OVER

**Qualification Over 3–4**
→ Execute **Over 0 / Over 1**

**Qualification Over 4–6**
→ Execute **Over 1 / Over 2 / Over 3**

**Qualification Over 6–8**
→ Execute **Over 3 / Over 4**

**Qualification Over 7–8**
→ Permit **Over 5** only after the stricter qualification is proven

### UNDER — TRUE MIRROR

**Qualification Under 5–6**
→ Execute **Under 9 / Under 8**

**Qualification Under 3–5**
→ Execute **Under 8 / Under 7 / Under 6**

**Qualification Under 1–3**
→ Execute **Under 6 / Under 5**

**Qualification Under 1–2**
→ Permit **Under 4** only after the stricter qualification is proven

↓

**INTERSECT WITH USER'S MAXIMUM RISK CEILING**

↓

**USE THE EXISTING AUTO PATTERN DETECTOR + DIGIT TREND INTELLIGENCE + CURRENT ENABLED INTELLIGENCE TO RANK VALID CANDIDATES**

↓

**NO RANDOM CHOICE**

↓

**SAFER BARRIER WINS WHEN EVIDENCE IS ESSENTIALLY TIED**

↓

**EXECUTING THROUGH THE EXISTING AUTO PATTERN DETECTOR PIPELINE**

↓

**ONLY NOW REVEAL THE EXISTING SUMMARY / TRANSACTION / JOURNAL DRAWER**

↓

**AUTHORITATIVE SETTLEMENT RESULT**

**WIN → EXISTING SITE WIN SOUND**

or

**LOSS → EXISTING SITE LOSS SOUND**

↓

**STOP / SCAN AGAIN**

---

## MODE / NAVIGATION EXPERIENCE

At any time the user retains an easy route between Manual and Auto and normal access to the rest of the application.

Changing the visible mode or route must not silently destroy a valid active Auto scanning session.

The application must preserve:

- exactly one Auto scanning session;
- one canonical market stream;
- existing execution locks;
- no duplicate workers;
- no duplicate subscriptions;
- no duplicate purchases.

If the current architecture needs a small shared/session-owned lifecycle to safely preserve scanning across navigation, implement it surgically rather than creating an uncontrolled background daemon.

---

The final architecture must always remember:

> **Auto Mode is a guided intelligent operating surface over the current Auto Pattern Detector.**

> **It does not replace the Auto Pattern Detector, signal engine, execution engine, money management, recovery, Take Profit / Stop Loss, intelligence, locks, or settlement.**

> **The qualification barrier can intentionally be stricter than the actual execution barrier.**

> **The user's risk preference is a maximum ceiling, not an instruction to force unnecessary risk.**

> **Several markets may be armed, but only one best qualified opportunity may execute for the execution slot.**

> **Scanning audio belongs only to active scanning, stops on final qualification, and WIN/LOSS audio comes only from real settlement.**

---

# 84. LATEST APPROVED AUTO MODE CLARIFICATIONS

These requirements are part of the implementation contract and override any ambiguous reading elsewhere in this document.

## Auto contract scope

Auto Mode may hunt and execute only:

- Over;
- Under.

Differs, Even, Odd, and every existing Manual contract remain available and unchanged in Manual Mode. Auto Mode must neither enable nor route them.

## Optional Digit Trend Filter

Auto Mode must expose a clear optional **Use Digit Trend Filter** control.

- Default: OFF.
- OFF: Auto qualification uses the protected baseline APD pattern engine without a Trend gate.
- ON: the existing Digit Trend Filter may approve or reject already-qualified Auto opportunities using its current canonical state.
- Skipping or disabling Trend must not prevent Auto Mode from running.
- Auto Mode must not create another Trend engine or subscription.
- During an active Auto session the control may change only while the runtime is warming or scanning with no accepted contract. It reuses each worker's canonical tick history, clears candidates qualified under the prior policy, and never restarts a subscription.
- The live scanner must show an explicit `Active` or `Off` state; the checkbox alone is not sufficient status feedback.

## Continuous Auto session

After every authoritative settlement, Auto Mode returns to **Scanning** automatically using the same active runtime session and the current money-management/recovery state. It continues this cycle until one of the following occurs:

- the user explicitly presses Stop;
- Take Profit is reached;
- Stop Loss is reached;
- Trade Limit is reached when configured;
- an existing authoritative hard-stop condition ends the session.

There is no separate user action required between ordinary settled trades. Recovery remains governed by the existing recovery engine.

## Existing execution drawer remains user-controlled

Auto Mode keeps the existing Summary / Transactions / Journal drawer closed until the first real purchase is accepted. After that purchase:

- reveal the existing drawer once;
- allow the user to fold or unfold it normally;
- never force a drawer tab after the user selects another tab;
- never reopen or refocus the drawer on every settlement or scanning cycle;
- the drawer Stop control remains authoritative and stops the same Auto runtime;
- no separate Auto drawer may be created.

## Focused live scanner

- The final active Auto surface hides guided setup details and presents only the scanning/execution state, compact telemetry, Stop, and the live Trend control.
- Scanning audio plays once when the runtime enters warming, scanning, or evaluating. It pauses for an accepted execution and may play once again only after authoritative settlement returns the runtime to scanning.
- Existing WIN/LOSS notification behavior remains authoritative and unchanged.
- Live Markets remains available beneath the scanner as a collapsed section. Expanding it reveals the canonical runtime table; it performs no duplicate calculation or subscription.
- Market groups are not configured a second time in Auto setup. Auto inherits the existing Manual APD market-group scope and shows that inherited scope on Review.

## Auto risk ceilings (`apd-auto-qualification-v2`)

- Low: `Over 0, 1, 2` and mirrored `Under 9, 8, 7`.
- Medium: `Over 2, 3` and mirrored `Under 7, 6`.
- High: `Over 2, 3, 4` and mirrored `Under 7, 6, 5`.
- `Over 5` / `Under 4` are inside High only and are emitted only from the strictest Over 7-8 / Under 2-1 qualification band.
- Risk remains a maximum eligible envelope. The existing current-signal evidence and execution gates must still prove the selected contract; no risk level forces a trade.

## Fresh-signal one-step recovery

- Systematic recovery may arm only when the selected target's configured money-management trigger actually fires.
- In Auto Mode, when an After Loss Martingale trigger fires while total session P/L remains positive, the next fresh qualified signal receives exactly one Martingale application. Settlement then hard-resets all recovery stake state to current base stake, whether that one recovery contract wins or loses.
- When the triggering loss leaves total session P/L non-positive, the existing cumulative recovery completion rule remains intact.

## Current architecture audit and protected extension boundary

The committed baseline at the start of this implementation has:

- one `APDRuntime` per mounted APD workspace;
- one worker and isolated pattern state per supported market;
- shared socket scheduling and no qualification-specific sockets;
- `collectSignalRouting()` for strict qualification target to execution target routing;
- one `APDExecutionArbiter` for freshness, duplicate, active-trade, and hard-stop gates;
- one `APDRecoveryLedgerStore` backed by Trading Lab money-management calculations;
- one `purchaseDigitContract()` path and authoritative settlement subscriptions;
- persisted Manual configuration under `digit_auto_pattern_detector_config_v2`;
- the existing run-panel drawer driven by `bot.contract`, `contract.status`, and run-panel state;
- the reusable `assets/media/scanning.mp3` asset used by the Quantum Signal Analyzer presentation;
- existing platform notification audio elements for settlement feedback.

The approved implementation boundary is therefore:

1. preserve the current Manual configuration object and runtime path;
2. persist Auto view/setup independently;
3. compile Auto setup into an Over/Under-only APD runtime configuration;
4. centralize qualification-to-execution mapping and deterministic ranking in one Auto policy module;
5. reuse `collectSignalRouting()`, the existing workers, arbiter, recovery ledger, purchase path, settlement path, and canonical feeds;
6. add Auto presentation state from real runtime events and summaries only;
7. add no WebSocket, history feed, pattern engine, recovery engine, or purchase implementation.

Baseline evidence before implementation:

- APD suites: 43 passed;
- APD tests: 384 passed;
- Manual default mode and `trendFilterEnabled: false` confirmed;
- no existing Auto Mode implementation was present.

---

# 85. IMPLEMENTATION STATUS

## Implemented extension boundary

- APD opens on a dedicated Manual/Auto gateway; it does not auto-enter or restore the last visible mode.
- Manual continues to use its existing stored configuration and runtime path after selection.
- Auto uses a dedicated guided workspace with direct step navigation plus Back/Continue controls. Valid configuration survives backward, forward, and mode-gateway navigation.
- Auto setup is stored independently and compiled into an immutable runtime snapshot only when Auto Start is pressed.
- Auto generates Over and Under targets only, with separate qualification and execution barriers.
- Approved overlapping qualification bands, mirrored Under mappings, user risk ceilings, deterministic ranking, and safer-barrier tie breaking are centralized in one Auto policy module.
- Auto reuses the existing market workers, canonical tick stream, pattern engine, arbiter, recovery ledger, proposal/purchase path, settlement subscriptions, and drawer.
- Trend is optional and defaults OFF. When ON, it evaluates the stricter qualification target without changing the purchased execution barrier.
- Auto permits one active contract and one normal execution round per fresh qualification. Authoritative settlement returns the same session to scanning unless Stop, Take Profit, Stop Loss, or an existing hard stop ends it.
- Auto Start keeps the existing execution drawer closed. The first accepted purchase reveals it once; later scanning and settlement events do not reopen or refocus it.
- Auto scanning audio is bound to genuine scanning/evaluating state, while WIN/LOSS audio is emitted only from authoritative settlement.
- The active Auto surface is focused on the scanner, compact telemetry, Stop, and an explicit Trend `Active`/`Off` indicator. Live Markets and Activity Log remain available as collapsed sections.
- The Review surface shows the inherited history size and Manual market-group scope so Auto's scan scope is not hidden or duplicated.
- Auto risk policy `apd-auto-qualification-v2` implements the Low, Medium, and High envelopes and reserves Over 5 / Under 4 for the strictest qualification band.
- Systematic recovery now respects the configured MM activation trigger. A positive-session After Loss Martingale applies once on the next fresh qualified signal and resets to base immediately after that settlement.
- Once opened, the APD workspace remains mounted across non-Home application tabs so its single runtime, workers, subscriptions, recovery state, and accepted-contract settlement ownership survive navigation. Home remains the deliberate teardown boundary.

## Intentionally preserved

- Manual contract configuration, including Differs, Even, and Odd.
- Existing Digit Trend implementation and its default-off baseline behavior.
- Existing money-management calculations, stake calculation timing, recovery semantics, and session limits.
- Existing Stop guards, abort controller, signal freshness checks, activation locks, and accepted-contract settlement behavior.
- Existing market subscription and history architecture; Auto opens no additional feed.

## Validation evidence

- Auto policy tests cover conservative defaults, overlapping qualification bands, mirrored Under mappings, risk-ceiling intersection, runtime compilation, and deterministic safer tie breaking.
- Component tests cover Manual default isolation, guided Auto setup/start, Over/Under-only runtime configuration, inherited history and market scope, drawer opening once after accepted purchase, Trend default-off, and existing Manual controls.
- The final focused gateway and Auto Mode run passed 2 suites and 24 tests, including initial mode isolation, guided navigation, Over/Under-only runtime compilation, active-run mode locking, drawer behavior, and configuration continuity.
- The broad APD run passed 41 of 44 suites and 390 of 393 tests. One component test exceeded the shared host's 20-second suite timeout but passed when run alone; the other two failures were unchanged wall-clock performance ceilings in Trend and Decision Memory modules not modified by this extension.
- The production build completed successfully. Its output contains only the repository's existing Sass deprecation warnings.
- Focused lint reports no Auto Mode errors, and `git diff --check` is clean.
- The wider repository test run remains affected by three unrelated baseline failures in digit-stat rounding, an endpoint hostname expectation, and a missing copy-trading test module. No APD suite is affected.

## Release rule

Commit and push are permitted only after every required gate is green. Deployment remains downstream of the pushed repository revision.
