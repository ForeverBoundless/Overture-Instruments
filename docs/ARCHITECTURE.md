# Architecture notes

## Shared application layers

- `js/engine/`: reusable synthesis primitives and instrument-specific engines/worklets.
- `js/shared/`: theme, MIDI mapping, panel controls, browser storage, PWA registration, audio capture, and MIDI take/export utilities.
- `js/data/`: factory/original Overture sound data and canonical public instrument metadata.
- `js/omni/`: OMNI's module catalogue, patch schema, templates, validation, live graph, and front-panel editor.

## Instrument pages

Every instrument is a self-contained page: `html/<name>.html` loads its own stylesheet(s) from `css/` and one page controller from `js/`, which builds the faceplate and drives that instrument's engine from `js/engine/`. `index.html` is only the site's home page, and `library.html` links to each instrument through the `route` in `js/data/instruments.js`. The Little Phatty, for example, is `html/little-phatty.html`, `js/little-phatty.js`, `js/shared/littlePhattyPanel.js`, `css/little-phatty.css`, and `js/engine/LittlePhattyEngine.js` with its preset manager.

## OMNI lifecycle

`LiveGraph.build()` snapshots a patch, queues the request, and gives it a monotonically increasing generation. If a module creation awaits (for example, an AudioWorklet load) and a newer patch supersedes it, the obsolete build is disposed without replacing the active graph. A successful build reconciles modules by id/type/parameters: unchanged instances survive, changed modules are prepared before commit, and only edges adjacent to replaced modules (or explicitly changed edges) are disconnected/recreated. A failed or superseded preparation is disposed without changing the active graph.

Audio and CV edges become Web Audio connections. Note edges are JavaScript event routes, but sequencers, clocks, arpeggiators, random generators, and note echo dispatch their events immediately with absolute `AudioContext` times. Native modules use those times for AudioParam automation, while the DX7 worklet queues note messages to target sample frames.

## Persistence

`PresetStore` stores `{ version, items }` in `localStorage`. It validates every item, limits imports and library size, and provides single-item and library-level JSON exchange. When a store version is upgraded, it writes a timestamped raw backup before applying an explicitly supplied migration chain. OMNI currently migrates its prior v1 store to v2 without changing patch schema.

## Offline behaviour

The web manifest and service worker provide an installable shell and cache same-origin pages/assets as they are used. Navigation is network-first, with cached pages as fallback, so deployed content updates normally while already-visited pages remain available offline.


## OMNI performance capture

`AudioRecorder` connects an `AudioNode` in parallel to a `MediaStreamAudioDestinationNode`; this leaves the audible output path intact. The browser's `MediaRecorder` chooses the available container/codec, and the UI chooses the file extension from the resulting MIME type.

`LiveGraph` reports note events at sound-producing destination modules, rather than at the keyboard input. This captures events after OMNI note processors (sequencer, clock, arpeggiator, chord, transpose and echo) have transformed them; object-identity deduplication prevents the same event from being recorded twice when it fans out to multiple sound modules. Scheduled event timestamps are retained against the AudioContext clock. `MidiRecorder` writes a format-0 Standard MIDI File with 480 PPQ, 120 BPM tempo metadata, per-channel note-on/off, CC, pitch bend, channel/poly aftertouch and program-change messages. It is clocked by the active audio context and closes held notes when a take ends or audio powers down.

## Offline asset coverage

The versioned service-worker app shell precaches application CSS and ES modules (including AudioWorklet processors), instrument and experiment navigation routes, fonts, logos and project images. Other same-origin GET assets are cached on first successful use. Navigation is network-first and falls back to cached content when offline.


## Advanced OMNI controls

Patch schema v2 adds a backward-compatible `macros` array. Each of up to eight macros has a normalized value and up to sixteen bindings to numeric module parameters. Binding bounds are validated against the destination parameter; logarithmic targets (for example filter cutoff) are interpolated logarithmically. Macro values are available to the existing MIDI mapping provider.

The editor's group selection/copy/move operations work on module ids and preserve internal edges when copying a group. Graph reconciliation keeps unaffected module instances and note-clock modules alive through structural edits when their own type and parameters have not changed.

## Community library and trust boundary

The community prototype uses Supabase Auth (email OTP), a `community_patches` table, and the `community-previews` Storage bucket. The browser contains only the publishable/anon key; the SQL migration enables RLS, limits write/delete access to each authenticated owner, restricts writable columns so download counts and timestamps cannot be changed by clients, and increments download counts through a narrowly scoped security-definer function. Instrument data is stored with a record type and instrument identifier; instrument pages still validate imported JSON with their own schemas. Audio previews are public by design and should not be used for private recordings.


Unlisted records are excluded from ordinary anonymous table reads. Direct-link access uses the narrowly scoped `get_community_patch_by_id(uuid)` function, which returns only the item matching the supplied UUID when it is public/unlisted or owned by the current user. The discovery feed queries public rows only.


## New hybrid instruments

The Sequential Pro 3 and UDO Super 8 each use a dedicated AudioWorklet processor under `js/engine/`. Their panels reuse `WorkletEngine`, the shared keyboard/MIDI plumbing, `PresetStore`, and the MIDI-map registration system. The Pro 3 stores one patch with its sequencer tracks and 32 modulation routes; the Super 8 stores an overall performance with two separately editable layer patches and independent step data. Initial sound examples are authored by Overture and are labelled accordingly rather than being represented as authentic hardware factory banks. Browser-only versions do not claim to provide physical CV, external audio, or separate hardware output connectors.


## OMNI front-panel studio

`js/omni/front-panel.js` provides a front-end design workspace alongside the existing engine graph. Its components use module IDs and parameter keys for optional bindings; they do not own or mutate the audio graph structure. The patch's optional `frontPanel` member contains a validated layout, component stack, styling metrics, material finishes, guides, safe margins, measurement annotations, units and zoom. Component geometry and styling values are bounded; colours and identifiers are sanitized; module/parameter bindings are resolved against the same patch; unsupported component types and stale bindings are discarded. The inspector chooses compatible modules first and parameters second. Numeric controls write through `OmniApp.setParam`, discrete dropdowns preserve the parameter's actual option value, and toggle buttons set a bound numeric parameter to its minimum or maximum. Keyboards, pads and wheels use the existing note and performance APIs. Legacy patches without this member continue to validate and receive an empty editable faceplate when opened. A signature check also migrates the untouched, original twelve-component demo layout to the empty design state without overwriting customized panels. Local workspace snapshots, patch JSON, account patches, and Community patches carry the panel data through the existing patch validator. Design rulers, grids, safe areas, guides, smart alignment and measurements are non-printing overlays. The SVG faceplate export renders the supported component shapes and material treatments as a static graphic; it does not contain executable audio or interactive controls. The on-screen preview parses and mounts the generated SVG directly inside the preview dialog. Front-panel-only JSON imports are validated through the patch validator before replacing the panel. PNG/JPEG exports rasterize the SVG at a selected scale, and the print-sheet workflow delegates PDF creation to the browser's print dialog. Test mode temporarily disables layout editing while keeping live controls interactive. The design check reports geometry, overlap, label and binding findings; the performance report measures only the synchronous DOM build and generated SVG size, not rendering latency or audio performance. See [FRONT-PANEL-STUDIO.md](FRONT-PANEL-STUDIO.md) for the editor structure, export limits and manual checks.
