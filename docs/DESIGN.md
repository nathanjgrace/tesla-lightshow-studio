# Tesla Lightshow Studio: Design

_Status: draft v0.1, 2026-10-18. Research behind this doc: [research/01-tesla-lightshow-format.md](research/01-tesla-lightshow-format.md)._

## 1. Goals

1. **A complete novice can make a good show in minutes.** Upload a song, pick a style, press Generate, copy the result to a USB drive.
2. **Experts lose nothing compared with xLights.** Every Tesla-relevant capability of xLights is available: per-channel and per-frame editing, layered effects, value curves, timing tracks, and import of existing `.fseq`/`.xsq` shows.
3. **The app knows the car.** It edits against a specific vehicle's real capabilities, explains rules in plain language, and catches problems before you walk out to the car.
4. **Runs in the browser, no install.** Version 1 needs no server or account. Accounts, sharing and a community gallery come later without rewriting the editor.

**Non-goals for now:** general-purpose holiday lighting (xLights' main use), hardware controllers, and live (real-time) control of the car.

## 2. Key constraint: one file plays on every car

Tesla defines a single 200-channel layout; each car plays what it has and ignores the rest (research §1). So:

- **Export is vehicle-independent.** We always write the same 200-channel FSEQ v2.0 file.
- **The vehicle profile shapes the experience, not the file.** It decides which tracks the editor shows, what the preview draws, what the generator targets and which warnings fire.

## 3. Architecture

```
┌──────────────────────────────── Browser ────────────────────────────────┐
│                                                                         │
│  UI (React)                                                             │
│   ├─ Setup wizard: song → vehicle (VIN / questions) → style             │
│   ├─ Timeline editor (canvas): tracks, effects, waveform, beat grid     │
│   ├─ Car preview (three.js, stylized Model X)                ✅ first   │
│   └─ Problems panel (validator output, click to jump)                   │
│                                                                         │
│  Core (pure TypeScript, no UI; runs in tests and Web Workers)           │
│   ├─ channels      200-channel map, kinds, closure specs      ✅ done   │
│   ├─ encoding      byte values for light & closure commands   ✅ done   │
│   ├─ fseq          FSEQ v2 read/write, byte-exact             ✅ done   │
│   ├─ validate      header + closure rules                     ✅ done   │
│   ├─ vehicles      capability profiles (Model X first)       ✅ first   │
│   ├─ project       document model: tracks, effects, undo                │
│   ├─ compile       project → frames (incl. ch 4–6 ramp leader rules)    │
│   ├─ simulate      frames + profile → what the car will show ✅ done    │
│   ├─ analysis      audio → beats, sections, energy, melody (Worker)     │
│   ├─ choreograph   analysis + profile + style → effects                 │
│   └─ export        .fseq + 44.1 kHz WAV → LightShow.zip                 │
│                                                                         │
│  Storage: IndexedDB (projects, audio), JSON project files               │
└─────────────────────────────────────────────────────────────────────────┘
```

**Rule:** everything in `src/core` is plain TypeScript with no browser UI dependencies, and is covered by unit tests. The UI is a thin layer on top. That keeps the hard logic testable and lets us move heavy work (audio analysis, compiling) into Web Workers so the page stays responsive.

## 4. Data model

The project stores **effects** (intent), not frames. Frames are compiled only for preview and export.

```ts
Project {
  version: 1
  audio: { name, durationMs, sampleRate, hash }   // audio bytes in IndexedDB
  stepTimeMs: 20
  cars: Car[]                                      // 1 for now; Tesla supports up to 8
  timing: TimingTrack[]                            // beats, bars, sections, user marks
  analysis?: AnalysisResult                        // cached music analysis
}
Car { vehicle: VehicleProfileRef, tracks: Track[] }
Track { target: ChannelId | GroupId, layers: Layer[] }   // groups = "both headlights", "all closures"…
Layer { effects: Effect[], blend: 'override' | 'max' }
Effect {
  id, startMs, endMs,
  type: 'on' | 'ramp' | 'strobe' | 'chase' | 'twinkle' | 'closure' | 'baked' | …
  params: {...}                                    // e.g. ramp time, strobe rate, chase order
  curve?: ValueCurve                               // brightness over time (dimmable/RGB)
  source: 'user' | 'generated'                     // regenerating replaces only 'generated'
}
```

- **Groups and mirroring:** a track can target a group (left + right). "Mirror" is an operation, not a duplicate effect.
- **`baked` effects** hold raw per-frame values. Imported `.fseq` files become baked effects, so any existing show can be opened.
- **`source: 'generated'`** lets the user regenerate the parts they haven't touched while keeping their own edits.
- **Undo/redo:** the document is immutable and every edit is a small patch, so undo is cheap and robust.

## 5. Vehicle profiles and VIN lookup

```ts
VehicleProfile {
  id: 'modelX-2021' | …
  channels: { [channelId]: { present: boolean, kind: ChannelKind, orGroup?: string } }
  questions: Question[]          // what we still need the owner to tell us
}
```

- **Kind overrides:** for example, on Model X the signature and front turn lights are boolean, while the superset map lists them as ramping.
- **OR groups:** some cars drive one physical light from several channels. The `simulate` step uses these so the preview shows what the car will really do.

**Getting a profile:**
1. The user enters a VIN (or picks a model). We decode it with NHTSA vPIC (free, public) to get model, year and plant.
2. We look up candidate profiles in our capability table (model, year, serial ranges).
3. If anything is still ambiguous (headlight type, accent lights, region), we ask 1–3 picture-based questions ("Does your car have colored light strips inside?").
4. Later, optional "Sign in with Tesla" (Fleet API) for exact detection.

Model X 2021+ ships first. Open questions about its variants are in research §7 and §11.

## 6. Auto-generation pipeline

```
audio ──▶ analysis (Worker) ──▶ choreograph(style, profile) ──▶ effects ──▶ editor
             beats & tempo              mapping rules              (source: generated)
             onsets (drums)             closure planner
             energy curve               budget/rule checks
             frequency bands
             melody / pitch
             sections (verse/chorus)
```

- **Analysis** (`src/core/analysis.ts`, run in a Web Worker): our own small pipeline instead of essentia.js, which is 10 MB and unmaintained since 2021. Spectral-flux onsets per band; tempo by autocorrelation with a 120 BPM preference, then each tempo look-alike (×2, ×½, ×4⁄3, ×¾) is beat-tracked and the one whose beats land on the strongest onsets wins; dynamic-programming beat tracking (Ellis 2007); 4/4 bar starts from the bass; kick/snare/hi-hat-like hits by dominant band (a kick must also be a real rise in linear bass power); a loudness curve; sections from four-bar phrases (intro, verse, build, chorus, drop, break, outro); and the **melody as notes** (`src/core/melody.ts`: harmonic-sum pitch salience on a whitened spectrum, a smooth pitch path by dynamic programming, voiced only where one pitch clearly stands out, then notes split on pitch changes and re-attacks; a simplified Melodia). A few seconds for a four-minute song.
- **Checked against Tesla's choreography:** Tesla's light changes sit on the beat, so they're a ground truth. On Elevator Music 91% of Tesla's light-ons land on our beat/half-beat grid (6% when the grid is shifted a quarter beat); tempos match Tesla's grid on Auld Lang Syne (140), The Arrival (80) and Ready for Assault (140). Elevator Music is a regression test (fixtures).
- **Not yet:** key, swing, and stereo (panning) cues. Orchestral music with tempo changes (Cyber Symphony) is tracked less well.
- **Choreography** is built so you can *see* the music (findings in `docs/research/04-choreography.md`):
  - **Dark between sounds.** No light is held on as a backdrop; each hit lights up against darkness, the way Tesla's own shows spend 12–67% of the time fully dark.
  - **One sound, one set of lights, for the whole show** (`instruments`): kick → inner main beams and tails (outer beams and brake added on big kicks in choruses; on the Cybertruck the rear light bar fills from the center, wider for harder hits); snare/clap → turn signals and repeaters, left and right in turn; hi-hats → aux park (or fogs, or side markers) in choruses; melody → a ladder of headlight segments (ch 6, 5, 4, signature; Model 3/Y wire 4–6 as one light so their ladder is shorter), or on the Cybertruck the front light bar, mirrored, higher notes further out. Each note's light is held for the note's length and goes dark before the next unless the notes touch. The panel lists this map ("What follows what").
  - **Bass and chords are told from the drums by what the hit leaves behind (December 2026).** A drum is gone within a tenth of a second; a bass note or a chord is still ringing. For each attack we compare the band's power 105–175 ms later with the jump at the attack (`ring`): in the bass (40–250 Hz) a ringing attack is a **bass note** (start, length, rough pitch from the strongest bin); in the mids (300–2500 Hz) it is a **chord** (guitar, piano, horn stab) and no longer sets off the snare's lights. A chord that starts a note of the tune belongs to the tune. When the song has a bass line (a note every other bar or more), the tails leave the kick and hold for each bass note, the rear fog joins on the higher notes, and chords flash the license plate light plus the fogs or side markers (whichever the hi-hats didn't take). Known limits: a soft kick under a held bass note is masked; a snare drowned in long reverb can read as a chord; an 808 that rings is a bass note (fair). Checked on a synthetic band and on Tesla's bossa example (34 bass notes, 94% on the sixteenth grid), not yet on a wide set of real songs.
  - **Silence is darkness.** The analysis lists stretches 45 dB or more under the song's loud parts that last half a second or longer (`silences`); the generator turns every light off for each one, whatever part it falls in.
  - **Real stem separation (vocals / drums / bass / other) is the next step up**, considered and not built: the models that do it well in a browser (Demucs-class, via ONNX or WebGPU) are a 80–170 MB download and tens of seconds to minutes of compute per song. Worth offering as an opt-in "listen more closely" once the cheap separation above shows where it falls short.
  - **Sections change how much plays, not what plays what:** intros and breaks carry the tune alone (a slow breath per two bars if there's no tune); verses add kick and snare; choruses add hi-hats and big kicks; builds chase up the ladder, faster in their second half; a drop lands with every light at once for a beat after half a beat of darkness.
  - **Repetition:** each kind of section is choreographed the same way each time, so the second chorus looks like the first. Variations change the ladder direction and the bar's direction, not the mapping.
  - **Timing:** lights start one frame (20 ms) before the sound, so they read as on the beat.
  - **Measured** on Elevator Music against Tesla's show for the same song (Model S): fully dark 7% of the time (Tesla 12%, our first version 0%), about 4.8 lights on at once (Tesla 3.2, first version 9.1).
- **Closure planner:** schedules the big moves (falcon wings open on the first big build, dance at the peak chorus, close at the outro). It works backward from travel times, stays within command and thermal budgets, and never moves windows while the doors move.
- **Built** (`src/core/generate.ts`): styles Balanced, Party and Smooth; an intensity slider; a closures switch; Variation (a new seed). Layers are painted frame by frame and turned back into ordinary effects, so everything stays editable. No light flashes more than four times a second; strobes stay near three. A song whose loudness barely changes gets its loudest stretch as the peak (`planSections`). Every vehicle and style is tested against our validator; generated shows for Tesla's songs pass Tesla's `validator.py`.
- **In the editor:** analysis starts when a show with a song opens. The timeline shows the beat grid (bars brighter), section labels over the waveform and the BPM. The waveform (`src/core/waveform.ts`) is loudness in three bands, bass, mids and highs, layered in three colors and drawn on a power curve (half as loud draws a third as tall), not min/max peaks: a mastered song's peaks sit near full scale throughout and draw as a solid bar. Effects snap to beats (halves to eighths as you zoom). An empty show offers **Auto-generate from the song**; generating replaces the export range in one undoable step.
- **The arrangement is the user's to shape** (`src/core/arrange.ts`). The song is laid out as parts that cover it end to end: intro, verse, pre-chorus, chorus, bridge, build, drop, breakdown, solo, minimal, dark, finale, outro. Where nothing is placed the part is **dark**: removing a part leaves darkness (side-by-side dark parts join; removing a dark part closes the gap), "Clear every part" empties the arrangement to one dark part, and "Start over from the song" brings back the detected parts. ("Hits" was dropped in December 2026 as one option too many; saved shows that used it open as Minimal.) A new song is detected and generated on its own (owner's decision, 6 December 2026, reversing the day-old "start with no parts"): while the song is analysed a small card says so and offers "Start with an empty arrangement instead" or drawing by hand; then the parts found in the song are placed and the whole show generated, without playing it. "Suggest the parts and generate it for me" on the first card, the wand button, and Auto-generate on an empty arrangement all fill it from the sections found in the song. A show opened with effects already in it gets the detected parts, all marked as made by hand. Nothing plays on its own after loading or generating. The parts bar is the boldest band of the timeline (44 px, solid colour tiles with name and times; dark stretches are dashed empty slots). Parts show as a colored strip under the waveform; drag a kind from the palette onto the song: while paused it starts exactly at the playhead wherever it is dropped (Alt, or while playing: under the pointer), and a click on the kind does the same (it runs from there to the end of the part under it, and a new drop gets a four-bar build in front), drag an edge to move it (to the frame, with a pull toward the playhead, bar lines and beats when within a few pixels; Alt for no pull; a line runs up through the waveform while it moves and turns red on the playhead), click a part for its card (kind, intensity low/medium/high, whether doors may move, another take, remove). Passed to the generator as `GenerateOptions.parts`, which replaces the song's own sections.
  - **What each kind does:** intro = the tune softly plus small lights twinkling; verse = kick, snare, tune; pre-chorus = lighter (kicks on bar starts only); chorus = adds hi-hats and big kicks; bridge = one light after another around the car; build = a chase that speeds up; drop = a beat of darkness, every light at once, big kicks throughout; breakdown = half-time; solo = the tune alone; minimal = the tune and the strongest kicks; dark = off; finale = a chorus that ends on one last hit and a two-second fade; outro = a fade-out: the groove without its big lights, then bar-start kicks under the tune, then the tune alone, then a two-second fade (lights are on or off, so "dimming" means fewer lights and longer fades).
  - **One variation per part.** A part's choreography depends only on its kind, span, variation number, intensity and the show's style, so regenerating the show changes nothing in parts that didn't change. "Try another" gives a part a new variation (snare pattern, which side leads, phrase-end fills, direction of chases). Parts of one kind share a variation, so the second chorus matches the first, until one is unlinked.
  - **Hand edits are kept.** A part whose effects were changed by hand is marked edited; regenerating leaves its lights alone (`keepEdited`) until the user asks for another take of it, which confirms first. Undo and redo bring the arrangement back along with the lights it was generated from.
  - **Doors are planned across the whole show**, because a door opened in one part has to close in a later one and Tesla limits the number of moves: any regeneration re-plans them, around the peaks (chorus, drop, finale) that allow doors. Door moves edited by hand are kept as they are until the whole show is generated again.
  - **Trimming to part of a song.** The export range (red handles on the ruler) decides which stretch becomes the show. The trim menu next to zoom sets a length from the playhead (30 s to 3 min, or the whole song) and zooms to it; dragging a handle or the range shows its length and times. Letting go re-plans a generated show inside the new range, so doors finish closed within it.
  - **Touch.** Fingers get wider grab zones on part edges and trim handles; two fingers pinch to zoom and slide to scroll; in Auto view one finger on the rows scrolls and a tap seeks; parts are dragged from the palette by pointer events (touch screens have no HTML drag-and-drop), with a copy of the chip under the finger.
  - **Locking a part.** The padlock on a part's card sets `locked`: its lights survive every regeneration (another take of its kind, a change next to it, and the Auto-generate button itself) until it's unlocked, and its kind, intensity and removal are disabled meanwhile. A padlock shows on the part in the strip. Locking changes no lights, so it isn't an undo step. Doors are still planned across the whole show.
  - **Auto-regenerate** (on by default) rebuilds after every change to the arrangement; off, changes collect and one "Update show" applies them.
- **Auto and Manual views.** Auto shows the song, its parts and three summary rows (front lights, rear lights, doors and windows) with the palette of parts in place of the drawing tools; Manual is the full editor. A new show from a song opens in Auto; an opened `.fseq` opens in Manual with all its parts marked as made by hand. The choice is saved with the show (V switches).
- **Earlier drop markers** (red markers on the music, `GenerateOptions.drops`) are replaced by drop parts; shows saved with placed drops are converted when opened.
- **Next:** chorus detection by repeated harmony (chroma), stereo-aware hi-hats, and per-part style.

## 7. Editor (expert mode)

- Timeline on canvas: tracks grouped Front / Rear / Closures / Interior, with waveform and beat grid, zoom down to single frames.
- Effects: place, drag, resize and snap to beats; keyboard shortcuts compatible with Tesla's xLights hotkeys (Q/A/Z/F, W/S/X, E/D/C) so xLights users feel at home.
- Light map: a panel in the corner of the car view shows the car from above with its front and rear faces folded out flat, so every lamp is visible at once (`src/app/LightMap.tsx`). Lamps glow as the show lights them; doors, windows, mirrors, liftgate and charge port fill in as they move (purple while dancing), with a caption naming what's moving. It's drawn from the 3D model's own lamp and part positions, so it matches each car. Can be hidden.
- Trim and wheels: the paint panel also offers chrome or black trim and stock, silver, gray or black wheels, on models whose parts are separate (not the Model X, whose model is one textured piece; the Model S and Cybertruck have wheels only).
- Channel previews: each row's name has a thumbnail of what it drives on the chosen car, rendered from the 3D model with only that light lit (or that closure open); hovering a name shows a larger close-up with the show-file channel number, how this car treats it (fades or not, travel times and command limits, channel 4 ramp timing, lights wired together) and any caveat. Rendered in the browser per model, so they always match the car, and nothing of Tesla's is redistributed.
- Closures: their rows are taller and show how far open each closure is as a filled area. **Move to %** (brush or inspector slider; with the brush, click higher on the row to open further) compiles to open/close then stop, timed from where the closure is at that moment.
- Moving: drag effects in time or up/down onto another channel of the same kind (a label shows where they'll land); Ctrl/⌘-drag duplicates; Shift-drag on empty space box-selects; Esc cancels a drag; Alt+←/→ nudge the selection a frame (Shift: a beat), Alt+↑/↓ move it to the channel above/below.
- Autosave: the open show (effects, export range, song details and the audio itself) is kept in the browser's IndexedDB (`src/app/session.ts`) shortly after every change and restored on the next visit, unless the link asks for a different example. One slot; nothing is uploaded.
- Playback: loop the export range (L), full/half/quarter speed for checking timing, and mute, next to the time.
- Checks are per car: a show file plays on any Tesla, so problems that can't happen on the chosen car (falcon-door limits on a Model 3, Model X pinch warnings on a Model S) are counted apart under "on other Teslas".
- Narrow windows (under 760 px) always stack the car above the timeline and wrap the top bar; the app is still desktop-first.
- Right-click on the timeline: on an effect, change its type, duplicate, mirror or delete the selection; on an empty spot, add an effect of any type there.
- Scrubbing: ←/→ step by beat (Shift: by bar) once the song is analyzed, ¼ s (1 s) before; `,`/`.` step one frame; Home/End jump to the ends. A keyboard button in the transport lists every shortcut on hover (pinned with a click or `?`).
- Layers, value curves, copy/paste, mirror L↔R, "fill with pattern".
- A Problems panel that is always visible: validator issues with times, click to jump.
- The preview shows the simulated car, not the raw channels.

## 8. Export

`LightShow/<name>.fseq` plus `LightShow/<name>.wav`, delivered as a zip, with Tesla's USB instructions one click away (the **?** next to Export). Implemented in `src/core/export.ts`, ✅ first pass.
- **Export range:** the user picks which part of the song becomes the show by dragging handles above the waveform, and can slide the whole range along the song. Editing is never limited to the range; only the export is trimmed. Tesla's current limit is 4 hours per show (research §2), so there is no hard length cap.
- Audio is resampled to 44.1 kHz, 16-bit WAV (48 kHz drifts).
- Validator errors are shown in the export dialog (not yet blocking).
- File names must match; the user names the show, and names are made file-safe so several shows can share a drive.
- **Export any time:** "Show file only (.fseq)" saves progress whenever the user wants, finished or not; the app reopens `.fseq` files.
- **Later, a project file.** Once effects are editable (M2), a `.fseq` can't hold the editable effects, layers and settings (it only stores the rendered frames). We'll add a project file then (a zip with project JSON + audio, e.g. `.lsproj`) plus automatic in-browser saving. `.fseq` stays the hand-off format for the car.

## 9. Roadmap

| Milestone | Contents | Status |
|---|---|---|
| **M0 Foundation** | Project setup, FSEQ read/write, validator, file-check page | ✅ done |
| **M1 Playback** | Editor layout (side-by-side / stacked), 3D Model X with working closures, composer timeline with waveform, Tesla example library, audio-synced playback | ✅ first pass |
| **M2 Editor basics** | Project model (effects compiled to frames, lossless import of any .fseq), draw/move/resize/select effects, undo/redo, copy/paste/duplicate, mirror L↔R, xLights hotkeys, snap, inspector, new show from a song | ✅ first pass |
| **M3 Auto-generate v1** | Music analysis, beat grid + snapping, beat-driven lights, style presets, closure planner | ✅ first pass |
| **M4 Vehicle profiles** | All models and versions in a grouped menu, local VIN decoding with version picker, combined-light (OR) and ramp quirks in the simulation | ✅ first pass |
| **M5 Expert parity** | Layers, value curves, timing tracks, `.xsq` import, shortcuts | |
| **M6 More cars** | 3D bodies for Model S, 3, Y, Cybertruck (light bars, RGB); per-version and per-trim lights in the preview | ✅ first pass (stylized) |
| **M7a Multi-car** | Several cars side by side, cross-car sweeps, one file per car | placeholder |
| **M6a HQ assets** | Tesla's own textured Model S and Cybertruck models, with every light and moving part wired from Tesla's xLights layout; Model X, both Model 3s and both Model Ys from rigged Creative Commons community models (§10b). Still to do: models with verified provenance (licensed or commissioned), and the 2021+ Model X front bumper | ✅ first pass |
| **M6b Paint** | Factory paint colors per model version and year, a custom color with finish (gloss, metallic, satin, matte), and a reflections switch | ✅ first pass |
| **M6c Scene** | Wet parking lot at night (mirror reflections streaked by puddles), slow auto-rotate while playing | ✅ first pass |
| **M6d Release polish** | Start screen with a looping demo and the user's saved shows (several shows kept in the browser with their music), a guided first show, export with USB steps, styled tooltips and menus, keyboard-friendly dialogs, a watch mode, repeat-along-the-beat, a phone-friendly start screen, crash screen | ✅ first pass |
| **M3a Arrangement** | The song as draggable parts (14 kinds), each choreographed by kind with its own variation; per-part regeneration that keeps hand edits; Auto and Manual views | ✅ first pass |
| **M7 Community** | Accounts, cloud projects, share/browse shows, multi-car shows | |

## 10. Technology choices

| Area | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) | Catches mistakes early, good editor help |
| UI | React 19 | Widely used, lots of help available |
| Build/dev server | Vite | Fast, simple |
| Tests | Vitest | Same config as Vite |
| Timeline rendering | HTML canvas | Thousands of cells at 50 frames per second |
| 3D preview | three.js (MIT) with bloom post-processing | Standard WebGL library; rotate/zoom via OrbitControls |
| Zip reading | fflate (MIT) | Small, fast; Tesla ships some examples as zips |
| Audio analysis | Our own (`src/core/analysis.ts`) | Small, testable, no 10 MB dependency; essentia.js was the original plan |
| Storage | IndexedDB | Large audio files, works offline |
| Hosting | Static hosting (GitHub Pages or Cloudflare Pages) | Free, no server for v1 |
| License | AGPL-3.0-only | Owner chose open source |

## 10a. Show library

Tesla's official example shows are loaded straight from Tesla's GitHub repo at runtime, pinned to commit `9f94951` (`src/library/catalog.ts`). Tesla publishes them without a license, so we link instead of re-hosting copies; GitHub serves them with CORS enabled, so browsers can fetch them directly. Tesla's single-car zips for *Ready for Assault* and *Cyber Symphony* contain only xLights project files and no `.fseq`, so the library uses the per-car files from the multi-car versions.

Community shows (xlightshows.io, teslalightshare.io) are a later addition. They need permission from those sites or their authors before we pull them in.

## 10b. 3D models

Tesla publishes textured 3D models of the Model S and Cybertruck in its xLights project. The app fetches them from Tesla's repo at a pinned commit (never re-hosted), caches them in the browser, and builds a playable car (`src/app/car/teslaAssets.ts`, `meshBody.ts`). Tesla's xLights layout places every channel on these meshes, so each lens triangle is assigned to its channel automatically, and moving parts come from the OBJ groups (Model S) or regions around the layout's closure positions (Cybertruck). The code-built body shows while the 8.6 MB download runs and if it fails. Details, quirks and confidence: `research/03-tesla-3d-models.md`.

**Model X, Model 3 (2017 – 2023 and 2024+) and Model Y (2020 – 2024 and 2025+) use community models** from Sketchfab under Creative Commons licenses, rigged offline by `scripts/models` into `public/models/<id>.glb` and loaded by `src/app/car/glbAssets.ts` / `glbBody.ts`. A config per car says what each piece is: paint, glass and lamp covers (swapped for the app's own materials), which triangles each light show channel lights (cut with boxes where one mesh spans several lamps), and how doors, windows, mirrors, liftgate and charge port move; doors welded into a body shell are cut out along their shut lines. Lamps are drawn as light added over the lamp covers, so an unlit lamp shows nothing. The author and license appear next to the car; `public/models/CREDITS.md` lists them. Sources, approximations and provenance concerns: `research/05-community-3d-models.md`. This replaced reshaping Tesla's Model S into the other cars.

For the refreshed Model 3 (2024+) and Model Y (2025+), whose slim lamps and light bars differ from the S, the app builds a stylized body in code (`src/app/car/bodies.ts`), sized from published dimensions: Model S, 3, X and Y share one builder with per-model profiles, and the Cybertruck has its own. Each vehicle version carries a `BodyStyle` (in `src/core/vehicles.ts`) for the hardware that differs by version and trim: refreshed slim headlights (2024+ Model 3, 2025+ Model Y), fog lamps, Model Y Premium front and rear light bars, and Cybertruck light bars (individually driven LEDs). Closures are modeled per car: falcon wings and front doors (X), door handles (S), liftgate (S, X, Y), trunk lid (3) and powered frunk (Cybertruck). High-quality models of the Model 3, X and Y (licensed or commissioned) can replace these later through the same mesh pipeline: an OBJ or glTF whose lens materials are named, plus channel positions in the same form as Tesla's layout.

**Paint** (`src/core/paint.ts`, `src/app/PaintPicker.tsx`) lists the factory colors each vehicle version was sold in, with years (sources: `research/02-paint-colors.md`), plus a custom color with a finish. The choice is remembered per version and only affects the preview. **Reflections** is off by default: bright reflections on the body can be mistaken for show lights. The night environment is dim and has no point-like highlights for the same reason.

**Scene** (`src/app/car/lot.ts`): the car is backed into a stall in an empty parking lot after rain, facing the driving aisle, with a planted island and tall lot lights behind it and more rows fading into the dark. The ground is lit asphalt under a `Reflector` mirror whose shader blurs, streaks and fades reflections by a procedural puddle mask, so the car's lights smear across the wet ground. The car gets a sky fill and a high moon strong enough that a black car reads against the asphalt; headlight beams on the ground are kept modest and ground reflections capped, so a lit lamp never washes out the view; only light sources bloom (the glow threshold sits above lit white paint); the bloom is kept tight and gentle so the pixels of a dense light bar stay distinct (the Cybertruck's bars are drawn LED by LED in the shader, with a dark seam between LEDs). Tesla's meshes have no interior, so panel back faces render as dark lining: looking in through an open liftgate shows the inside of the doors, not the lot. While a show plays, the camera slowly circles the car (**Auto-rotate**, on by default); picking a camera view turns it off.

## 10b-2. The 3D view: scenes and drawing on demand (December 2026)

- **Scenes** (`src/app/car/stages.ts`): the car can stand in the night parking lot (default), an open field at dusk, a driveway in the evening, on Mars under its blue sunset, or in snow under the northern lights. All are dusk or night so the show's lights stay the brightest thing in view. Only the lot has the mirrored wet ground; the others are a tinted ground, a painted sky and silhouettes, so they are also cheaper to draw. The choice is remembered per browser (`scene` in localStorage), not per show.
- **Frames are drawn only when something changes** (playback, camera movement, a new car, paint or scene), plus one a second. Before this the scene, its ground mirror and the bloom were redrawn 60 times a second even when paused, which made the whole page feel heavy. (Lowering the 3D view's resolution automatically on slow machines was tried and taken out the same day, 7 December 2026: it looked terrible.)
- **Top-and-bottom layout** puts the play controls in a row above the timeline, next to the song, instead of in the top bar.

## 10c. Single car first

The editor works on one car. A **Single car / Multiple cars** switch is in the toolbar; Multiple cars shows a placeholder for now. Tesla's multi-car example shows play their first car's part.

## 10d. Song search

**Find a song…** (File menu, Ctrl/⌘ K, and the start screen) searches Apple's free iTunes Search API, with Deezer as a fallback, (`itunes.apple.com/search?media=music&entity=song`, no key) as you type, debounced by 250 ms with stale requests cancelled. Each result shows artwork, title, artist, album · year, length, a 30-second preview button (one shared `<audio>` element, one clip at a time, stopped when the dialog closes) and a **Listen on Apple Music** link, which Apple's terms ask for next to previews.

- **Your own copy, or the 30-second clip.** Picking a song shows a drop zone for the user's own copy; that file goes through the same "new show from a song" path as a plain drop. **Use the 30-second clip** instead downloads the song's Deezer preview (an Apple result is matched to the same recording by a plain Deezer search for artist and title and `sameSong`, preferring the same version and length; Deezer's `artist:"…" track:"…"` field search returned nothing when tested) and starts a 30-second show from it; `SongInfo.clip` marks it ("30 s clip" in the top bar, no length warning). This was the owner's decision with known risks: Deezer's terms and the clip's copyright (COMPETITION.md, Decisions). Apple's previews are never downloaded. The show keeps the song's metadata (`SongInfo`: title, artist, album, artwork, Apple Music link, length) for the top bar and the default export name.
- **Length check:** if the user's file differs from the catalog length by more than 5 s, a non-blocking note says so ("That's fine if it's an edit").
- **Plain drops get metadata too:** the file name is turned into a search term (`guessFromFileName`), and if a result's title and artist both appear in the name, its artwork and title are attached, with a one-click "Not this song". This never blocks or changes the audio.
- **Two catalogs** (`src/app/musicSearch.ts`). Apple's API sends `Access-Control-Allow-Origin: *` (checked from GitHub's runners in October 2026), so the app calls it with `fetch`. A refused request then means an ad or content blocker, a privacy extension or a network filter blocked it; HTTP 403/429 means Apple's rate limit (about 20 searches a minute per network). Either way search falls back to **Deezer's public API** (`api.deezer.com/search`, no key, MP3 previews, a "Listen on Deezer" link). Deezer sends no CORS headers, so it's called by JSONP (`output=jsonp&callback=`, `src/app/jsonp.ts`). Results are cached per term; a catalog that fails is skipped for one to five minutes depending on why; typing waits 350 ms before searching. If both fail, the dialog names each catalog and the reason, suggests what to allow, and offers **Try again**.
- **Checked against the real APIs** by `.github/workflows/song-search-check.yml` (weekly, on demand, and when the search code changes). It runs Chromium and WebKit with Apple working, blocked, rate-limited, and both catalogs blocked, and checks that results appear and previews play.
- Pure logic (URL building, defensive parsing, artwork sizes, length check, file-name matching) is in `src/core/songSearch.ts`, tested against a hand-written sample response, since tests never call the network.

### Surprise me (December 2026)

Under the search box: a genre list and a "Surprise me" button. It picks from a hand-kept list of well-known songs per genre (`src/core/songPicks.ts`: titles and artists only), looks the pick up in the catalog like any search, and shows it as the selected song, with "Another song" to roll again and the 30-second clip as the main button. A pick the catalog can't find is skipped for the next (three tries). No repeats until a genre runs out.

## 11. Risks

- **The car is the real spec.** Some rules are documented loosely and Tesla's own examples bend them (research §6). We need real-car testing, especially for Model X variants.
- **Tesla can change things in a software update.** Keep rules in data tables, not scattered through code.
- **Generation quality is subjective.** Ship presets, gather feedback, and make regenerating cheap.
- **Large audio in the browser:** decode once, cache analysis, and do heavy work in Workers.
