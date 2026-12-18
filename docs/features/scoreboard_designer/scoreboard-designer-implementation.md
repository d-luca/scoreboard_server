# Scoreboard Designer - proposed implementation plan

> **Status:** P0 approved on 2026-10-20; P1 completed on 2026-10-22;
> P2 implemented and Linux-verified on 2026-10-23; Windows checks user-confirmed
> on 2026-10-25. P3 completed on 2026-10-23. P4 renderers are implemented,
> with Windows WebView2/Linux WebKitGTK checks user-confirmed on 2026-10-25.
> P5 shell, library and numeric editing, and P6 direct manipulation/history/
> guarded lifecycle implemented on 2026-10-25. P7a (publication wire protocol
> and transports), P7b (live renderer and Outputs sizing), and P7c (designer
> Apply and standalone WS smoke) implemented on 2026-10-30. P8
> completed on 2026-10-30: ffmpeg end-to-end verified and in-app Classic and
> custom-layout exports user-confirmed. P9a/b/d (automated cross-surface
> conformance, export-memory measurement, docs and gates) done on 2026-10-31;
> P9c Windows/Linux manual release checks (including P6/P7 interactive OBS/native
> checks) remain outstanding, so P9 is not closed.
> Rust contracts, validation, persistent library commands, backend publication
> events, the pure layout/binding engine and isolated live/canvas renderers exist;
> a private-draft designer UI includes workspace editing and native close guards.
> Public wire synchronization, live rendering and guarded designer Apply are
> implemented.
> Approved requirements are
> defined in the [feature contract](scoreboard-designer.md),
> [editor design](scoreboard-designer-editor.md) and
> [P0 technical contracts](scoreboard-designer-contracts.md).

This plan defines reviewable implementation work packages, their actual
prerequisites, concrete change locations and completion criteria. **P0 and P1 are
complete; P2-P6 are implemented.** P1 adds pure data
contracts and validation. P2 adds durable library/publication storage and desktop
commands. P3 resolves geometry and dynamic bindings without changing Classic
rendering or match state.
P4 adds presentation-only rendering APIs and a development proof page; it does
not activate custom layouts in live output or video.
P5 adds a desktop-only draft editor with durable Save, not publication.
P6 adds workspace manipulation, undo/redo and guarded native close/Quit.

The detailed-design gate is closed by the approvals recorded below. Follow the
approved contracts for subsequent packages; do not treat remaining delivery
recommendations as existing application behaviour.

## Roadmap and dependencies

| Package | Deliverable                                                                                              | Prerequisites |
| ------- | -------------------------------------------------------------------------------------------------------- | ------------- |
| P0      | Approved detailed behaviour and technical contracts - complete                                           | None          |
| P1      | Typed definition model, limits and validation - complete                                                 | P0            |
| P2      | Durable library operations and published snapshots - implemented; platform checks confirmed              | P1            |
| P3      | Deterministic layout and binding engine - complete                                                       | P1            |
| P4      | Custom live/canvas renderers - implemented; platform checks confirmed                                    | P3            |
| P5      | Designer window, library, draft editing and inspector - implemented                                      | P2, P4        |
| P6      | Direct manipulation, history and guarded lifecycle                                                       | P5            |
| P7      | Live publication, reconnect synchronization and Outputs integration - implemented; native checks pending | P2, P4, P5    |
| P8      | Frozen-layout video export with bounded memory - completed (ffmpeg-verified, manual export confirmed)    | P2, P4        |
| P9      | Integrated completion and release readiness                                                              | P6, P7, P8    |

```text
P0 -> P1 -> P2 --------------------+-------------------+
         |                        |                   |
         +-> P3 -> P4 ------------+-> P5 -> P6 -------+-> P9
                    |                 |
                    |                 +-> P7 ---------+
                    +-> P8 (also P2) ------------------+
```

The table is authoritative: package order is not an additional dependency.
Storage and the pure layout engine can progress independently after P1.
Video integration does not depend on drag handles or snapping. Live publication
does not depend on completing all direct-manipulation features.

Keep Classic as the default throughout development. Each package should be a
small series of reviewable changes, not one feature-sized commit. Do not ship
custom-layout activation until both live and video paths are complete.

## Current constraints

The existing application already separates authoritative match state from
presentation, which makes runtime layout changes possible without a restart.

Relevant current surfaces:

| Area                               | Existing source                                                                                                                                             |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live visual scoreboard             | [`Scoreboard.tsx`](../../../src/components/Scoreboard/Scoreboard.tsx), [`scoreboard.tsx`](../../../src/entries/scoreboard.tsx)                              |
| Classic geometry                   | [`scoreboardGeometry.ts`](../../../src/lib/scoreboardGeometry.ts)                                                                                           |
| Canvas video drawing               | [`renderScoreboardToCanvas.ts`](../../../src/lib/renderScoreboardToCanvas.ts)                                                                               |
| Video render loop                  | [`videoGeneration.ts`](../../../src/lib/videoGeneration.ts)                                                                                                 |
| Rust export session and dimensions | [`video.rs`](../../../src-tauri/src/video.rs)                                                                                                               |
| Recording snapshots                | [`recording.rs`](../../../src-tauri/src/recording.rs)                                                                                                       |
| Authoritative state and publishing | [`state.rs`](../../../src-tauri/src/state.rs)                                                                                                               |
| LAN bootstrap and WebSocket        | [`assets.rs`](../../../src-tauri/src/server/assets.rs), [`ws.rs`](../../../src-tauri/src/server/ws.rs), [`wsTransport.ts`](../../../src/lib/wsTransport.ts) |
| Output preview and instructions    | [`OutputsWindow.tsx`](../../../src/entries/Outputs/OutputsWindow.tsx)                                                                                       |
| Window/menu registration           | [`windows.rs`](../../../src-tauri/src/windows.rs), [`menu.rs`](../../../src-tauri/src/menu.rs)                                                              |

Live output is React/HTML, whereas video re-draws the board using Canvas2D.
The current Classic board is 600 x 80 within a 622 x 80 output frame that
accommodates its skew. Multiple surfaces assume this fixed geometry.

Custom layouts must address both rendering paths and every dimension consumer,
not just the designer workspace.

## State ownership and contracts

Follow the existing architecture:

- Rust owns the saved layout library and published selection/snapshot.
- React owns temporary editor drafts, selection, preview samples and interaction
  history. These are not authoritative match or published state.
- Definitions use constrained, validated element/style choices, not arbitrary
  HTML, CSS or JavaScript.
- Define persistent and IPC contracts in Rust and generate TypeScript bindings
  with the existing ts-rs workflow. Do not hand-maintain duplicate types.

A definition needs stable identity, a display name, versioning and an element
tree. Nodes need stable identity so selection, history and reordering do not
depend on array indices. Exact fields and variants are specified in the
[P0 contracts](scoreboard-designer-contracts.md#definition-and-saved-state);
P1 implements them in Rust and generates the TypeScript binding declarations.

Distinguish three kinds of versioning:

| Version/revision          | Purpose                                                 |
| ------------------------- | ------------------------------------------------------- |
| Storage schema version    | Migrate or reject incompatible persisted data           |
| Saved definition revision | Identify which saved content a draft/export refers to   |
| Published revision        | Order activation updates and reject stale live messages |

Presentation revisions must not reuse or mutate the match state's revision.

## Persistence and publication

Approved storage is a versioned `layouts.json` under `app_config_dir()`,
holding the local custom library and the published selection/snapshot. A single
document permits an atomic write of related layout state.

The published selection must distinguish Classic from a custom snapshot. For a
custom layout, retain enough source identity/revision metadata to show the
relationship to its saved definition, alongside the actual frozen definition.
Persisting only the source id is insufficient:

```text
Saved A, revision 1 -> Apply -> Published A, revision 1
Edit A -> Save revision 2  -> Published A stays at revision 1
Restart                  -> Published A must still be revision 1
```

Recommended mutation flow:

1. Validate the proposed library or activation change.
2. Persist the complete next state atomically.
3. Commit the authoritative in-memory layout state.
4. Publish the appropriate library/activation event.

Serialize concurrent mutations appropriately so disk and in-memory state cannot
be reordered. Do not hold state locks while emitting events. Save/Apply success
must mean the requested durable state exists; this explicit-save feature should
not simply acknowledge a scheduled debounced write.

Reuse existing persistence practices: temporary file, flush/sync and atomic
replacement. Preserve corrupt data for recovery and surface a useful warning.
The [approved recovery policy](scoreboard-designer-contracts.md#persistence-recovery-and-transaction-completion)
blocks writes and preserves the original for corrupt/unreadable/newer-schema
files, with temporary Classic output and explicit backed-up reset.

Approved desktop operations cover loading the library/published snapshot,
creating, saving, renaming, duplicating and deleting custom definitions, and
applying a saved definition or Classic. Implemented command/event names are
defined in the [operation contract](scoreboard-designer-contracts.md#desktop-operations-and-event-boundary);
P2 registers the desktop commands. Public wire synchronization remains P7.

Layout editing and publication are desktop features. LAN consumers need the
published snapshot, not write access to the private library or editor drafts.

## Shared layout and rendering

Recommended architecture:

```text
Definition
    |
Shared layout resolver
    |
Positioned scene + styling/binding instructions
    |                                  |
Live match data                  Recorded snapshot
    |                                  |
React/HTML renderer              Canvas2D renderer
```

The shared resolver calculates parent-relative geometry, nested Free/Row/Column
placement, padding, gaps, equal fill allocation, visibility and painting order.
Use one set of rules, rather than browser flex layout on one path and a
separately reimplemented layout algorithm for video.

For custom live output, render the resolved geometry with React/HTML. For export,
draw the same resolved geometry with Canvas2D. Share style/binding resolution and
text-placement helpers wherever possible. Match values and bound colours remain
dynamic; they do not become constants in the saved scene.

Preserve Classic as its existing live/canvas compatibility paths rather than
forcing its skew into the first custom-layout schema.

Renderer invariants:

- Clip at the rendering root, not every container/value rectangle.
- Rounded backgrounds and borders must not imply clipping of descendants.
- Keep editor overlays entirely outside output rendering.
- Resolve bundled fonts before text measurement/rendering; avoid fallback-font
  frames or disagreement between live and video placement.
- Use consistent text alignment, line metrics, border geometry and alpha.
- Bind period prefix and number separately.
- Reuse the existing Rolling effect where suitable, with independent per-score
  selection and only its required internal transition mask.
- Keep LAN renderer dependencies free of Tauri imports.

A small proof of the shared scene model should precede rich editing interaction.
It must cover nested layouts, overflowing text, team-bound colours and both
renderers before the editor is built around the geometry.

## Live synchronization and app wiring

Published layout changes are separate from match actions. Applying one must not
call reset, rebuild the timer, restart the HTTP server or recreate the app.

Provide a complete published snapshot on initial page/socket synchronization,
on activation, and when a lagging or reconnecting consumer resynchronizes.
Receiving only future change events is insufficient: a reconnect could otherwise
keep an old layout until another Apply.

A consumer should swap the complete published definition, not expose a series
of partially rebuilt element updates. Use publication ordering independently
of match-state ordering.

Integration includes:

- A singleton designer window following the existing window-manager pattern.
- A native-menu entry, HTML/React entry, Vite input, window permissions and
  generated window bindings.
- Library and published-layout stores with a Tauri-facing persistence boundary.
- Dirty-work navigation/close handling, including normal application exit.
- Runtime layout selection in the `/scoreboard` page.
- Bootstrap/WebSocket support and transport handling for published state.
- Dynamic root/page styling, output preview sizing and OBS size instructions.
- Clear animation-setting wording: custom selections versus Classic and
  single-value outputs.

Do not connect layout visibility to desktop/remote control availability. Do not
add a second match-mutation path or change recording contents based on the
visible element tree.

## Video integration and memory limits

Add a saved-layout selector to Video Generator, including Classic. Resolve and
freeze the chosen definition at generation start. The backend session and
frontend render loop must agree on that exact snapshot and output dimensions,
not independently fetch the current library later.

Keep recording formats and their existing timing semantics unchanged. Convert
each recorded snapshot into the rendering inputs, using recorded identity,
colours and prefix. Score updates are static in exported video initially.

Replace fixed Classic frame-size assumptions with selected-layout dimensions.
Continue handling the codec's even-dimension requirement, displaying the exact
resulting video dimensions. Custom layouts use uniform scaling and transparent
right/bottom padding to the next even dimensions; Classic keeps its existing
rounding. Never stretch a custom design to fill padding.

The current render loop batches 30 raw RGBA frames. Approximate payloads before
additional browser/IPC/Rust copies are:

| Frame               | One frame | 30 frames |
| ------------------- | --------- | --------- |
| Classic 622 x 80    | 0.20 MB   | 5.97 MB   |
| Full HD 1920 x 1080 | 8.29 MB   | 248.83 MB |
| 4K 3840 x 2160      | 33.18 MB  | 995.33 MB |

Values above use decimal MB. The first release therefore requires byte-budgeted
batches, possibly one frame per batch at large resolutions. Keep a bounded
number of buffers and preserve the existing awaited encoder backpressure and
cancellation behaviour.

Validate dimensions and arithmetic on both sides of the boundary before
allocation. Check the final scaled output against landscape/portrait 4K bounds.
An oversized request must fail visibly, not silently reduce scale or resolution.
The existing export-scale options need dynamic availability/error handling when
combined with larger roots.

## Proposed code organization

These paths identify implementation responsibilities; files marked new do not
exist yet. Do not create placeholder modules before their package needs them.
Split further only if the implementation actually becomes unwieldy.

| Location                                                                                                              | Responsibility                                                                         |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `src-tauri/src/layouts.rs` (new)                                                                                      | Rust contracts, validation, library service, atomic storage and publication operations |
| `src-tauri/src/state.rs`, `lib.rs`                                                                                    | Own/initialize the layout service; register commands and published events              |
| `src-tauri/src/bindings.rs`, `tests/export_bindings.rs`                                                               | Export the new Rust contracts                                                          |
| `src/lib/layouts/` (new)                                                                                              | Tauri-free resolver, binding adapter, shared drawing/text helpers and canvas renderer  |
| `src/components/ScoreboardLayout/` (new)                                                                              | Custom React/HTML renderer using resolved scene geometry                               |
| `src/features/scoreboardDesigner/` (new)                                                                              | Draft state, tree operations, history, selection and editor interaction                |
| `src/entries/ScoreboardDesigner/` and `pages/scoreboard-designer.html` (new)                                          | Designer window shell, layers, inspector and workspace composition                     |
| `src/lib/stores/layoutsStore.ts` (new)                                                                                | Desktop library/published-state IPC and errors; not imported by LAN entries            |
| `src/lib/transport.ts`, `tauriTransport.ts`, `wsTransport.ts`                                                         | Published-layout synchronization without exposing library writes over LAN              |
| `src-tauri/src/server/`, `src/entries/scoreboard.tsx`, `src/scoreboard.css`, `pages/scoreboard.html`                  | Bootstrap, live events, renderer selection and dynamic output bounds                   |
| `src/entries/Outputs/`                                                                                                | Published layout dimensions, iframe preview and OBS instructions                       |
| `src-tauri/src/video.rs`, `src/lib/videoGeneration.ts`, `src/lib/stores/videoStore.ts`, `src/entries/VideoGenerator/` | Frozen export selection, custom rendering, dimensions and bounded batches              |
| `src-tauri/src/windows.rs`, `menu.rs`, `capabilities/default.json`, `vite.config.ts`                                  | Singleton window registration, menu, permissions and build input                       |

Retain `Scoreboard.tsx`, `scoreboardGeometry.ts` and the existing Classic canvas
path as compatibility implementations. Do not turn match controls or recording
into designer modules.

## Work packages

### P0 - close the detailed-design gate

**Prerequisites:** none. **Application changes:** none.
**Status:** completed and approved on 2026-10-20.

Deliverables:

- Close the user-visible choices in the
  [decision register](#decision-register-and-stop-conditions), including
  Save-before-Apply, fill-axis behaviour, reparenting and defaults.
- Write down the exact border/padding box model, alignment math, overflow
  diagnostics and mode-conversion rules before coding the resolver.
- Specify the Rust contracts, operation names, revision conflict responses,
  storage recovery policy and published-wire ordering.
- Set concrete bounds for node count, nesting, text length, geometry and file
  size. Explain any user-visible restriction before approving it.
- Choose the smallest automated setup for the new pure TypeScript logic. The
  repository has Rust tests and smoke scripts but no frontend unit-test runner;
  dev-only Vitest is approved for introduction with the first P3 tests, not an
  existing dependency.
- Define representative fixtures for Blank, the editable starter, nested flow
  layouts, overflow, hidden children and full-frame/portrait output.

**Exit gate:** product-affecting defaults are approved and technical contracts
are recorded. No unresolved choice is hidden behind an implementation constant.

Completion evidence:

- User approved lifecycle/recovery, layout/editor defaults, Blank/starter with
  None animations, resource limits, font/export policy and dev-only Vitest.
- Follow-up approval closed zero-size conversion rejection, explicit static-text
  line breaks, initial window/sidebar sizes and snapping rules.
- [Feature contract](scoreboard-designer.md): Save-before-Apply, private drafts,
  saved editor state, visible resource restrictions and non-destructive recovery.
- [Editor contract](scoreboard-designer-editor.md#approved-p0-editor-contract):
  box/alignment math, degenerate boxes, mode/reparent conversions, history and
  keyboard behaviour, initial property values and exact fixtures.
- [Technical contracts](scoreboard-designer-contracts.md): future Rust shapes,
  commands/events, revision/conflict ordering, serialized durable transactions,
  storage recovery, font/border placement, native close/Quit coordination and
  byte-budget/test boundaries.

P0 was documentation-only. No dependency, generated binding, application module
or runtime behaviour changed as part of P0. P1's later completion is recorded
below. P4 parity (subsequently user-confirmed) and P9 platform/memory evidence
are implementation gates, not missing P0 approvals.

### P1 - implement definition contracts and validation

**Prerequisites:** P0.
**Status:** completed on 2026-10-22.

Tasks:

- Add the Rust element variants, sizing/layout/style choices, bindings and
  animation identifiers. Model Classic selection separately from custom trees.
- Add saved metadata, stable node/layout identity, saved revisions and published
  revisions without modifying `ScoreboardState` or `Action`.
- Validate one root, unique ids, unique bound values, permitted nesting,
  supported style/font/animation choices, finite geometry and all approved
  resource limits.
- Define validation diagnostics with an element/property reference so the
  inspector can show actionable errors.
- Export contracts using the existing ts-rs path and regenerate bindings.
- Add focused Rust cases for duplicate values/ids, invalid nesting/sizes,
  unsupported choices and boundary dimensions.

**Primary files:** new `layouts.rs`; binding export surfaces; generated bindings.

**Exit gate:** a valid definition round-trips and an invalid one is rejected
before storage, publication or allocation. Hidden instances still count toward
unique-value constraints.

Completion evidence:

- [Rust contracts](../../../src-tauri/src/layouts.rs) cover the complete element
  tree, styles, editor metadata, saved/frozen selections, independent revisions,
  storage/snapshot shapes and structured diagnostics/errors.
- [Pure validation](../../../src-tauri/src/layouts/validation.rs) checks strict
  fields, UUID v4 ids, unique bindings (including hidden nodes), parent-specific
  sizing, metadata order, supported choices, finite geometry and all approved
  model/serialized-size limits. JSON decoders check input length and nesting
  before recursive decoding; file-length checks and bounded disk reads remain P2.
- Complete proposed storage documents and frozen published roots are validated
  independently, including source references and JavaScript-safe revisions.
- [Focused Rust tests](../../../src-tauri/tests/layouts.rs) cover round-trips,
  invalid definitions, inclusive resource boundaries, frozen snapshot independence
  and generated TypeScript wire shapes. `pnpm bindings` exports the new contracts
  through the existing ts-rs integration test.

No layout service, command/event registration, frontend runner or runtime
activation is introduced in P1. Canonicalization during Save and durable writes
remain P2; invalid input is never silently repaired by the decoders.

### P2 - implement the persistent library and publication service

**Prerequisites:** P1.
**Status:** implemented and Linux-verified on 2026-10-23; Windows checks,
including the previously outstanding replacement gate, user-confirmed on 2026-10-25.

Tasks:

- Load `layouts.json` during startup, using Classic when no layout file exists.
  Update `AppState` construction, test helpers and the standalone server example.
- Implement serialized create/save, rename, duplicate, delete and Apply
  operations with explicit durable completion.
- Keep an independent published snapshot, not a reference that follows saved
  edits. Protect Classic and the currently published source from deletion.
- Require an expected saved revision on conflicting mutations and custom Apply;
  report conflicts rather than silently overwriting a newer definition.
- Preserve the transaction sequence: validate, persist, commit memory, emit.
  Complete the transaction consistently even if its initiating UI disappears.
- Expose desktop library-change notifications separately from the public
  published-layout event. Never broadcast private draft/library content as live
  layout state.
- Surface load/recovery/write failures. Preserve newer unsupported schemas
  without destructive rewrites.
- Cover write failure, revision conflict, protected deletion, concurrent
  mutations and exact published-snapshot restoration in Rust tests.

**Proposed operation responsibilities:** read library/published state; create
on first Save; update with expected revision; delete with expected revision;
Apply Classic or a saved id/revision. Duplication reuses the create path.
Use the exact names and response shapes in the
[approved operation contract](scoreboard-designer-contracts.md#desktop-operations-and-event-boundary).

**Primary files:** `layouts.rs`, `state.rs`, `lib.rs`, `examples/serve.rs`,
relevant constructor call sites and binding exports.

**Exit gate:** save revision 2 after publishing revision 1, restart, and still
read published revision 1. Failed writes leave the previous authoritative state
and appearance intact.

Implementation evidence:

- [Layout service](../../../src-tauri/src/layouts/service.rs) owns a serialized
  worker queue. Accepted transactions survive requester cancellation; normal
  application exit stops admission and drains the queue. Mutations validate,
  flush/sync and atomically replace storage before installing memory and emitting
  events. Normalized no-ops do not increment revisions or write.
- [Storage](../../../src-tauri/src/layouts/storage.rs) bounds file reads, restores
  the exact frozen root and preserves corrupt/unreadable/unsupported/oversized
  originals in blocked mode. Confirmed recovery checks file identity before and
  after an exclusive, synced backup, then installs an empty document with advanced
  runtime revisions.
- [Desktop wiring](../../../src-tauri/src/lib.rs) registers the layout commands.
  The seven approved value bindings and both team-logo elements use the shared
  published renderer. [AppState](../../../src-tauri/src/state.rs) owns the service and
  publishes desktop library/status events separately from the public frozen
  publication event. Only the latter enters the server event channel.
- Duplicate preparation returns an unpublished draft with fresh node/metadata ids
  and a bounded copy name; only explicit create persists it. The editor-facing
  duplicate interaction remains P5.
- [Service tests](../../../src-tauri/src/layouts/service_tests.rs) cover exact
  frozen restoration after newer saves/renames, independent revision conflicts,
  protected deletion, canonicalization/no-ops, concurrent writes, requester
  cancellation, shutdown draining, file limits, recovery conflicts and injected
  write/sync/replacement/backup failures. AppState tests verify that library
  changes do not enter the public channel and publication leaves match state
  and settings unchanged.

Linux tests exercise replacing an existing file and preserving it on failure.
The user confirmed the Windows checks passed on 2026-10-25. No designer window,
custom renderer, HTTP/WS layout frame or frontend transport is enabled by P2;
those remain their designated later packages.

### P3 - implement the pure layout and binding engine

**Prerequisites:** P1. Does not depend on persistent storage or an editor window.
**Status:** completed and Linux-verified on 2026-10-23.

Tasks:

- Resolve the rendering root and nested containers into a positioned scene with
  stable node ids, parent relationships, painting order and diagnostics.
- Implement parent-relative Free positioning and deterministic Row/Column
  layout using the approved border, padding, gap, alignment and equal-fill rules.
- Remove hidden subtrees from painting and hidden children from flow/gap
  calculations. Keep fixed-size overflow visible and report space constraints.
- Keep geometry resolution separate from dynamic match values and colour
  bindings, so a timer tick need not rebuild unrelated layout geometry.
- Provide adapters from live state and recorded snapshots to one rendering-input
  shape. Preserve existing timer/value semantics and separate prefix/period.
- Define explicit root clipping and no implicit descendant clipping.
- Add table-driven pure TypeScript cases for nested positioning, fill, gaps,
  hidden children, paint order, bindings and insufficient-space diagnostics.

**Primary files:** new `src/lib/layouts/` and its focused tests.

**Exit gate:** the agreed fixtures resolve identically regardless of whether
their values came from the live match, sample preview or a recording.

Implementation evidence:

- [Pure resolver](../../../src/lib/layouts/resolveLayout.ts) accepts a
  P1-validated rendering root, with no match-state, editor, DOM or Tauri inputs.
  It returns visible nodes in depth-first paint order with stable ids,
  parent ids, global border/content boxes, effective border/radius geometry,
  a single root clip and generated-contract diagnostics. Definitions are
  immutable inputs; resolve again when the definition changes.
- Free positioning and Row/Column flow follow the approved signed alignment,
  fractional equal-Fill, gap, border and padding math. Hidden subtrees produce
  neither geometry nor ordinary warnings. Overflowing fixed boxes remain in
  the scene; empty content and exhausted Fill never introduce NaN or resizing.
  Diagnostic JSON Pointers retain original tree indices after visibility filtering.
- [Binding adapters](../../../src/lib/layouts/bindings.ts) map live state and
  each recorded snapshot to `LayoutRenderInputs`; preview samples use that
  same shape. Dynamic value/background/border/text/separator bindings retain
  every resolved geometry object across ticks and frames. Period prefix and
  number remain separate, and recorded identity/colour changes are not replaced
  by current live data.
- [Shared test fixtures](../../../src/lib/layouts/testFixtures.ts) and focused
  [geometry](../../../src/lib/layouts/resolveLayout.test.ts) /
  [binding](../../../src/lib/layouts/bindings.test.ts) tests cover Blank, the
  exact 13-node starter, nested/hidden flow, every alignment in both axes,
  overflow, degenerate content, full-frame/portrait output, paint order, style
  alpha, static line breaks and live/sample/recorded parity.
- Dev-only Vitest runs in Node through `pnpm test:unit`, separately from app
  Vite/Tauri plugins, and is included in `pnpm check`. Its configuration is
  covered by the Node TypeScript project.

Timer bindings reuse the existing formatter: seconds stay in `MM:SS`, including
`3600 -> 60:00`, not an hours format. No renderer, font measurement, text-overflow
measurement, score animation playback or custom-layout activation is enabled by
P3; these remain P4 and later package responsibilities. P2's independent Windows
storage replacement gate was subsequently user-confirmed on 2026-10-25.

### P4 - implement both renderers and prove the scene model

**Prerequisites:** P3.
**Status:** implemented and Linux Chromium-verified on 2026-10-23.
Windows WebView2/Linux WebKitGTK exit-gate checks user-confirmed on 2026-10-25.

Tasks:

- Add the custom React renderer using resolved positions rather than an
  independently calculated browser flex layout.
- Add canvas drawing for the same rectangles, borders, rounded backgrounds,
  separators, text and team-bound colours.
- Establish bundled-font loading and shared text/border placement rules before
  building inspector controls around them.
- Reuse/adapt Rolling without coupling the two score choices or clipping
  ordinary overflowing text. Keep canvas score changes static.
- Separate editor selection/guides from the renderer API.
- Add Blank and starter fixtures plus full-frame and portrait compositions.
- Compare representative live/canvas results on supported browser/webview
  engines, including transparency and root-edge clipping.

**Primary files:** new `src/components/ScoreboardLayout/`,
`src/lib/layouts/`; existing Rolling/font resources where integration requires.

**Exit gate:** nested geometry, alignment, alpha, bound colours and overflowing
text agree in both paths. Classic still follows its original paths.

**Stop condition:** if reliable text or border parity cannot be achieved with
the proposed renderer split, resolve that architecture before building the
interactive workspace. Do not compensate with unrelated renderer-specific
layout constants.

Implementation evidence:

- [Font loading](../../../src/lib/layouts/fonts.ts) explicitly loads each visible
  bundled face under a custom-renderer alias. Loading is deduplicated; failures
  reject visibly rather than exposing fallback-font frames. Frame measurement
  is blocked until its exact face is loaded.
- [Shared text placement](../../../src/lib/layouts/text.ts) caches measurements
  by font/weight/size/string with a bounded cache. Both paths use the reference
  ascent/descent, 1.25 line height, signed block alignment and advance-width
  anchors. Static empty/trailing lines and repeated spaces are preserved;
  bound values stay single-line. Overflow becomes informational diagnostics,
  not truncation, wrapping or geometry changes.
- [Frame binding](../../../src/lib/layouts/renderFrame.ts) retains P3 geometry,
  binds current live/sample/recorded inputs and supplies the same text placement
  and colours to both renderers.
- [React renderer](../../../src/components/ScoreboardLayout/ScoreboardLayout.tsx)
  uses an HTML root containing positioned SVG path/text primitives. This avoids
  CSS baseline offsets and browser flex calculations. Its
  [shared paths](../../../src/lib/layouts/paths.ts) also drive
  [Canvas2D](../../../src/lib/layouts/renderLayoutToCanvas.ts): outer rounded
  backgrounds, even-odd inside border rings and solid separators. Only the root
  clips ordinary output; editor selection/guides are not renderer inputs.
- The extracted [Rolling timing hook](../../../src/components/Scoreboard/useRollingScore.ts)
  preserves Classic's markup/CSS and supports independent custom score choices.
  Only active transitions add a vertical mask; resting text remains unmasked.
  Canvas scores are always static. Uniform canvas scale leaves extra
  right/bottom allocation transparent, without stretching or reallocating it.
- [Renderer unit tests](../../../src/lib/layouts/rendering.test.tsx),
  [text tests](../../../src/lib/layouts/text.test.ts) and the
  [pixel criterion tests](../../../src/lib/layouts/pixelParity.test.ts) accompany
  the existing P3 cases. The pixel checker rejects two-pixel displacement and
  interior colour/alpha changes; shared numerical geometry remains mandatory.
- The [development proof page](../../../scripts/layout-parity.html) and
  [browser check](../../../scripts/layout-parity-check.mjs) exercise 12 fixtures
  with sample and alternate inputs. Actual live/canvas screenshots on Linux
  Chromium 150 / Electron 43 at DPR 1 passed all 24 comparisons: 18 were
  pixel-identical, and six differed only within one-pixel glyph-edge bands.
  Rapid retargeting, increase/decrease, mixed/both Rolling choices, reduced
  motion, immediate static canvas scores and blocked font initialization were
  also exercised. See [reproduction and platform checks](../../testing.md#custom-layout-renderer-proof-p4).

The Chromium evidence alone does not establish native-webview conformance.
On 2026-10-25 the user confirmed the Windows checks and Linux WebKitGTK
verification passed, closing P5's prerequisite gate. Engine versions and display
scales were not supplied; this is user-reported evidence, not an additional
agent-run native test. Classic, runtime publication and the existing export route remain
unchanged; production activation is still P7/P8.

### P5 - implement the designer shell, library and numeric editing

**Prerequisites:** P2, P4.

**Status:** implemented on 2026-10-25. P2/P4 platform prerequisites were
explicitly confirmed by the user before implementation.

Tasks:

- Register the singleton designer window, page, Vite entry, native-menu item,
  permissions and generated window binding.
- Add the proposed three-region workspace using existing UI primitives.
- Add library selection, New from Blank/starter, Rename, Duplicate and Delete.
  Keep new/duplicated work private until the agreed Save point.
- Build draft tree operations: add, remove, rename, reorder, reparent, hide and
  lock. Enforce constraints before presenting invalid persistent operations.
- Implement the selection-specific inspector with numeric geometry, container
  mode/sizing, supported styling, colour bindings and score animation choices.
- Add editable sample data and read-only live preview using the shared renderer.
- Show dirty, saved, published and unapplied-appearance status separately.
- Connect durable Save and inline error reporting. Keep Apply unavailable until
  P7 supplies its complete workflow.
- Establish Save/Discard/Cancel navigation guards and reducer coverage for the
  new draft operations.

**Primary files:** new designer feature/entry/page, desktop layouts store,
window/menu/capability/build registration and generated bindings.

**Exit gate:** a user can create, numerically edit, save, reopen and duplicate a
custom layout without changing live output or the real match via sample data.

Implementation and verification:

- [Native singleton](../../../src-tauri/src/windows.rs), Broadcast menu,
  capability, generated binding and production HTML/Vite entry are wired.
  The window starts at 1280 × 800, minimum 1000 × 640, with independently
  resizable 240/300-pixel sidebars and an automatic Fit preview.
- The [draft reducer](../../../src/features/scoreboardDesigner/draft.ts) owns
  private Blank/starter/duplicate definitions, fresh node ids, saved baselines,
  tree changes and numeric validation. Mode/reparent conversions freeze resolved
  geometry; Fill-to-Fixed freezes its actual size and rejects zero-size
  conversion atomically. Rust validates every durable mutation.
- The [desktop library store](../../../src/lib/stores/layoutsStore.ts)
  subscribes before reading, orders snapshots by session/revision, reports
  structured failures and never automatically retries conflicts.
  External changes preserve the draft and require explicit Reload.
- The [shell](../../../src/entries/ScoreboardDesigner/ScoreboardDesignerWindow.tsx)
  supports protected Classic, New, Rename, private Duplicate, confirmed Delete,
  explicit Save, recovery and Save/Discard/Cancel navigation guards. Pending
  invalid fields remain visible and count as unsaved work. Dialogs use native
  modal focus isolation. Failed Save preserves the draft.
- The inspector exposes numeric Free/flow geometry, container layout, bundled
  fonts, colours/alpha/bindings, box styles, text and independent score animation.
  Shared-renderer preview uses editable Sample or read-only Live values; sample
  changes do not dirty the definition or dispatch match actions.
- [Reducer tests](../../../src/features/scoreboardDesigner/draft.test.ts) and
  [store tests](../../../src/lib/stores/layoutsStore.test.ts) cover private
  identity/baselines, limits, locks, conversions, subscription ordering,
  revision conflicts and durable mutation responses.
  The [browser workflow proof](../../../scripts/designer-smoke.mjs) exercises
  create/edit/Save/reopen/duplicate, pending invalid input, guards, errors,
  stale revisions and tree operations using a revisioned IPC double.
  The final workflow passed against the production Vite build. This is browser
  UI evidence, not native interactive P5 verification.
- Linux validation: `pnpm check` and final checks passed (143 TypeScript tests, production build,
  lint, clippy and Rust suites); binding regeneration and Tauri-free LAN bundle
  checks passed. The existing graphical window-geometry test remains opt-in.
  Browser checks also verified both sidebar resize handles and modal focus
  isolation. Native P5 manual checks are listed in [testing](../../testing.md#designer-workflows-p5).
- At the P5 boundary, direct manipulation, history, viewport controls and native
  close guards were deferred to P6, implemented below. Apply remains visibly
  disabled (P7). Live output, Outputs, match state and video remain unchanged.

### P6 - implement direct manipulation and guarded lifecycle

**Status:** implemented on 2026-10-25. Production-build browser interaction proof
and Linux native close/Quit integration test passed. Interactive Windows/Linux
platform checks remain in [testing](../../testing.md#designer-interactions-and-lifecycle-p6).

**Prerequisites:** P5.

Tasks:

- Add selection overlays and pointer-capture move/resize in Free mode. Convert
  pointer positions through the viewport transform into logical coordinates.
- Add Row/Column insertion/reorder affordances and tree reparenting, with cycle
  prevention and the approved geometry/sizing conversions.
- Add one-history-entry gestures, coherent numeric/text commits, undo/redo and
  correct dirty-state comparison after Save, Undo and Redo.
- Add keyboard nudging, zoom/pan/Fit, grid, edge/center snapping and toggle
  controls. Preserve ordinary text editing and window-local shortcut scope.
- Enforce effective ancestor hide/lock rules while keeping tree selection and
  unlocking possible. Confirm non-empty subtree deletion.
- Intercept native designer close, main close and normal Quit before destroying
  the draft window. Coordinate one asynchronous Save/Discard/Cancel flow.
- Preserve existing recording flush and process shutdown ordering after the
  guard permits exit. A failed Save must not let shutdown continue.

**Primary files:** designer interaction/history modules, entry lifecycle hooks,
`windows.rs`, `lib.rs` and menu exit handling only where required.

**Exit gate:** interaction is predictable at different zoom/display scales;
one drag is one undo step; all normal dirty-close paths can be cancelled without
losing the draft or changing the running match.

Implementation and verification:

- The [workspace](../../../src/features/scoreboardDesigner/Preview.tsx) keeps
  its viewport and SVG selection/handle/guide overlay separate from rendered
  output. It supports Free dragging/eight resize handles, Row/Column subtree
  insertion, pointer capture and cancellation, exact logical nudges, Fit,
  anchored zoom, pan, an optional 8-pixel grid and edge/center snapping.
  Locks inherited from ancestors prevent manipulation; hidden nodes stay
  accessible through Layers. Root dimensions remain numeric-only.
- [Pure workspace math](../../../src/features/scoreboardDesigner/workspace.ts)
  converts viewport coordinates and snaps within `6 / zoom` logical pixels.
  Active-edge-only resize snapping, edge/grid/tree-order ties, nested content
  origins and flow insertion with hidden siblings have exact unit tests.
- [History](../../../src/features/scoreboardDesigner/history.ts) records one
  completed gesture or committed field/tree change per entry. Escape/pointer
  cancellation restores the starting draft. Save retains history and advances
  the saved baseline; Undo/Redo recompute dirtiness against it. Selection,
  preview data, grid and viewport changes are excluded. Native text editing
  retains its own undo and keyboard shortcuts.
- The [native coordinator](../../../src-tauri/src/designer_lifecycle.rs)
  owns request ids, readiness, acknowledgements, upgrades, timeout and close
  authorization. Shared production window/exit hooks guard designer close,
  main close and Quit before closing windows or flushing recordings.
  The frontend installs both listeners before declaring readiness, shows one
  Save/Discard/Cancel prompt, and never authorizes a failed Save.
- The [layout queue](../../../src-tauri/src/layouts/service.rs) has a drain
  barrier: accepted writes finish before authorized close without stopping the
  service when only the designer closes. Normal application exit then shuts
  down the service and flushes recording once. Cancel authorizes neither.
- Validation passed with 172 TypeScript tests, production build, lint and Rust
  checks. The [browser interaction proof](../../../scripts/designer-interactions.mjs)
  runs the full P5 regression and verifies real pointer/keyboard interaction,
  one-step gesture history, zoom-scaled movement, pan/grid isolation, snapping,
  locks, subtree reorder and close-prompt failure/retry/Cancel/Discard behavior
  against the built UI using a revisioned IPC double.
- The opt-in Linux native test uses real Tauri windows and the production
  event hooks under Xvfb at `GDK_SCALE=2`. It verifies initialization readiness,
  close/main-close/Quit upgrades, cancellation without shutdown, designer-only
  destruction, reopening and authorized Quit. This is distinct from browser
  evidence and does not replace Windows or interactive native-platform checks.
- Apply/publication, selected custom live output and custom video are still
  deferred to P7/P8. No designer action dispatches match mutations.

### P7 - wire publication into live output and Outputs

**Prerequisites:** P2, P4, P5.

Tasks:

- Implement the approved Save-before-Apply rule and appearance-change
  confirmation. Disable duplicate in-flight requests and revalidate the saved
  revision after confirmation before publishing it.
- Publish the complete frozen layout with its own ordering metadata; exclude
  editor-only changes from the appearance comparison.
- Deliver current publication on cold load, socket connect, reconnect and lag
  recovery. Subscribe/read in an order that cannot miss a concurrent Apply.
- Scope publication ordering by the approved runtime session id plus revision.
  A new process establishes a new session/baseline; a previous process's higher
  revision must not suppress the new snapshot.
- Select Classic/custom rendering in `/scoreboard` and replace all relevant
  hardcoded page/root dimensions without introducing Tauri imports.
- Update Outputs iframe dimensions, scaled wrapper bounds, published-layout
  identification and OBS size instructions.
- Keep `/value/*` and the phone remote independent of layout selection.
  Clarify the existing animation setting's Classic/single-value scope.
- Extend the existing standalone-server/smoke approach to cover publication
  fan-out and cold/reconnected clients.

**Primary files:** `state.rs`, server bootstrap/WS, transports/stores,
`scoreboard.tsx`, scoreboard page/CSS, Outputs and animation-setting wording.

**Exit gate:** applying a saved layout updates connected and newly connected
outputs without refreshing or restarting; a running timer and omitted fields
continue operating normally. Failed/cancelled Apply changes nothing.

**Delivery split** (agreed 2026-10-30; one reviewable session each):

| Step | Scope                                                                                                                                                                                                                                                                                                                                      | Depends on |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| P7a  | `/scoreboard` bootstrap `publishedLayout`; WS `layout` frame on connect/publication/lag with subscribe-then-read duplicate suppression; required `getPublishedLayout`/`subscribePublishedLayout` on both transports; pure session/revision ordering and wire validation; Rust WS/bootstrap and Vitest cases; `protocol.md`                 | P2         |
| P7b  | Classic/custom selection in `/scoreboard`, dynamic page/root bounds, font-gated atomic swap and explicit unavailable state; Outputs iframe/wrapper bounds, published-layout identification and OBS size; animation-setting wording; LAN-bundle isolation                                                                                   | P7a, P4    |
| P7c  | `layoutsStore.apply`; designer Apply with Save-before-Apply, in-flight guard, appearance confirmation (names, dimensions, OBS warning, captured revisions), conflict re-confirmation, metadata-only updates and Classic; dev-only stdin Apply in `examples/serve.rs` plus a WS layout smoke for fan-out/cold/reconnect; exit gate and docs | P5, P7a/b  |

P7a implementation (2026-10-30):

- [Bootstrap](../../../src-tauri/src/server/assets.rs) builds `window.__SCOREBOARD__`
  from one script-safe JSON object; `/scoreboard` alone carries `publishedLayout`.
- [WebSocket](../../../src-tauri/src/server/ws.rs) reads the publication after
  subscribing and sends `layout` after `authorization` on connect, on each newer
  publication revision and on lag resync. Match frames never wait on it.
- [Publication helpers](../../../src/lib/layouts/publication.ts) validate the
  envelope and rendering-root shape and order by session plus revision. Deep tree
  failures surface when P7b resolves the root and must also be protocol errors.
- [WsTransport](../../../src/lib/wsTransport.ts) uses the bootstrap as cold
  baseline, lets each socket's first valid frame establish the session, ignores
  retired sockets and keeps the last valid snapshot on protocol errors.
  [TauriTransport](../../../src/lib/tauriTransport.ts) listens before reading.
- Evidence: Rust bootstrap/escaping tests and a WS test covering Classic connect
  frames, Apply fan-out, cold connections and absence of state frames; Vitest
  [publication](../../../src/lib/layouts/publication.test.ts) and
  [transport](../../../src/lib/wsTransport.test.ts) cases cover duplicates, new
  sessions at lower revisions, retired sockets and invalid frames/bootstrap.

P7b implementation (2026-10-30):

- The LAN-safe [scoreboard entry](../../../src/entries/scoreboard.tsx) validates
  and resolves each published root, loads all required bundled fonts before
  swapping scenes, and keeps the previous valid output if preparation fails.
  Custom roots use live state bindings and their own dimensions; Classic retains
  the existing compatibility renderer and 622 × 80 skew frame. Invalid cold
  output shows an explicit unavailable state instead of silently choosing Classic.
- The [page](../../../pages/scoreboard.html) and root bounds follow the active
  frame. The [Outputs window](../../../src/entries/Outputs/OutputsWindow.tsx)
  reads the publication, sizes the iframe and scaled checkerboard from the
  current selection, identifies the published source and gives its OBS dimensions.
- [Score animation wording](../../../src/entries/Settings/Tabs/ScoreboardTab.tsx)
  now distinguishes the Classic/single-value global toggle from per-score custom
  layout choices.
- [Published dimension tests](../../../src/lib/layouts/publication.test.ts)
  cover Classic compatibility and custom root sizes. LAN entry import isolation
  is enforced by lint and the production build.
- Automated Linux checks passed with 197 Vitest tests, lint, production build,
  clippy and Rust tests. P7's actual OBS rendering/size and native-webview checks
  remain manual release evidence; they have not been claimed as complete.

P7c implementation (2026-10-30):

- [Layouts store](../../../src/lib/stores/layoutsStore.ts) exposes Apply as a
  revision-checked mutation and returns the committed publication. The designer
  keeps Apply disabled for dirty, pending, stale or blocked drafts; it does not
  implicitly Save.
- Appearance-changing Apply presents the prior/target source and dimensions,
  OBS size guidance and captured publication/saved revisions. Confirmation
  refreshes and revalidates both revisions before the backend's authoritative
  check; conflicts require explicit review and are never retried. Metadata-only
  changes publish without an appearance prompt, and an identical selection is
  a no-op. Classic transitions use the same flow.
- The [designer browser proof](../../../scripts/designer-smoke.mjs) exercises
  cancellation, stale confirmation, custom and Classic Apply, dirty-state
  disabling, metadata-only publication and no-op behavior using an IPC double.
- The standalone [serve example](../../../src-tauri/examples/serve.rs) accepts
  dev-only stdin Apply commands, with a reusable validated 320 × 120 fixture.
  The [WS smoke](../../../scripts/ws-layout-smoke.mjs) launches it against an
  isolated library and verifies connected-client fan-out, bootstrap parity,
  cold connection, reconnect and a return to Classic.
- Automated checks cover the Apply store contract and standalone WS workflow.
  Actual OBS source updates, Outputs sizing and native-webview behavior remain
  manual platform evidence.

### P8 - integrate video selection, dimensions and bounded batches

**Prerequisites:** P2, P4. Does not depend on interactive editor completion.

Tasks:

- Add the saved-layout/Classic selector and resulting output-size display to
  Video Generator.
- Resolve the selected saved revision in Rust at generation start and retain
  the immutable definition in the job. Return the same definition and dimensions
  to the frontend loop; do not re-read the library for each frame.
- Route custom snapshots through the shared renderer inputs and canvas path.
  Use recorded names, colours and prefix; keep all existing recording formats
  and timing semantics unchanged.
- Replace Classic-only dimension calculations with the approved scale and
  even-dimension policy. Validate the final padded/scaled landscape or portrait
  frame before allocating or starting ffmpeg.
- Use the approved raw-payload ceiling of 32 MiB with a maximum of 30 frames:
  batch count is the smaller of 30 and the number of whole frames fitting the
  budget. A valid 4K frame fits once. The budget is not a claim about total
  process memory, which also includes copies and renderer/encoder buffers.
- Preserve one awaited batch in flight, raw binary IPC, cancellation,
  encoder-error propagation and partial-file cleanup.
- Keep a generation job unchanged by later library saves/deletes or live Apply.
- Extend existing video integration cases for custom geometry, recorded colour
  bindings, portrait/4K boundaries, stable job selection and cancellation.

**Primary files:** `video.rs`, generated video config/start bindings,
`videoGeneration.ts`, `videoStore.ts` and Video Generator UI.

**Exit gate:** the same recording exports with Classic or a selected custom
layout, preserving alpha and duration. 4K uses bounded batches rather than
30-frame allocations, and requests beyond the supported final bounds fail
explicitly.

**Delivery split** (agreed 2026-10-30; one reviewable session each):

| Step | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Depends on |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| P8a  | Rust: `VideoGenerationConfig.layout` (serde/ts optional, omitted = Classic) and `scoreboardScale` as `f64`; pure export geometry (Classic `frame_dimensions`, custom `2·ceil(root·scale/2)`, final 4K landscape/portrait predicate, checked `frameBytes`, `batchFrames = min(30, ⌊32 MiB / frameBytes⌋) ≥ 1`); resolve and clone the saved root at job start (unknown id, stale revision, blocked storage or invalid root fail before ffmpeg); extended `GenerationStarted`; batch-count/length/remaining-frame ceiling in `push_frames`/`frames`; frontend loop uses `batchFrames`; Rust unit/e2e cases; bindings | P2         |
| P8b  | Frontend: Tauri-free export-geometry mirror with the same table cases; validate the `GenerationStarted` response before allocation; custom loop resolves the frozen root once, gates on `loadLayoutFonts`, binds each recorded snapshot via `inputsFromSnapshot` and draws with `renderLayoutToCanvas` at the exact scale (transparent padding); reusable bounded batch buffer; Classic path unchanged; Vitest geometry/response tests and shared renderer tests                                                                                                                                                   | P8a, P4    |
| P8c  | Video Generator: Classic/saved-layout selector defaulting to the published source when still saved at that revision (else Classic), live library/published updates, deleted/blocked handling, exact output/content size display, incompatible scale options disabled with an explanation (no silent override), selection locked and frozen source shown during a job; stale-revision error refresh; `recording-video.md`, `testing.md` manual cases and P8 evidence/status                                                                                                                                         | P8a, P8b   |

P8 implementation (2026-10-30):

- Rust accepts an optional saved-layout selection (omitted means Classic),
  freezes the exact saved root and revision at job start, and returns it with
  f64 scale, content/output dimensions and the derived batch count. Stale,
  deleted, blocked or invalid custom selections fail before ffmpeg starts.
- Custom output dimensions use exact uniform scale plus transparent even
  padding; Classic keeps its existing renderer and even rounding. Final
  landscape/portrait 4K bounds are checked before encoder startup. Rust enforces
  frame order, whole-frame payload size, remaining job frames and the 32 MiB
  raw batch ceiling before copying/writing payload bytes.
- The custom render loop uses recorded snapshot bindings and the shared Canvas2D
  renderer, loads required fonts before allocation, validates the backend job
  response, and reuses one bounded batch buffer with one awaited push in flight.
  A client-side render failure cancels the accepted backend job.
- Video Generator defaults to the current published source only when the exact
  saved revision is present, otherwise Classic. It follows library updates,
  surfaces blocked/stale/deleted states, shows exact content/output dimensions,
  explains disabled scales, and locks selection during generation.
- Rust tests cover frozen revision resolution, omitted-selection compatibility,
  odd/even sizing, landscape/portrait 4K bounds, batch counts and raw-batch
  validation. Vitest covers matching geometry, dimension boundaries,
  generation-response validation and published-layout defaults. `pnpm test:unit`
  (209 tests), `pnpm rust:test` (147 passed, 2 ignored), `pnpm rust:clippy`,
  `pnpm lint` and `pnpm vite:build` passed.
- ffmpeg end-to-end (`cargo test --test video_generation`, real ffmpeg/ffprobe
  with libvpx-vp9 on Linux): 6 passed. Classic export and cancellation, plus
  custom cases: a 621×79 saved layout exports 622×80 frames (content
  621×79, `batchFrames` 30) with ~3 s duration and alpha preserved; a Save
  mid-job does not affect the frozen export and the old revision is then
  rejected as stale; a 3840×2160 layout reports `batchFrames` 1, rejects a
  two-frame batch and encodes 3840×2160; oversized scale, unknown id and
  wrong revision fail before any session or output exists; custom cancel
  deletes the partial file.
- Manual (see `docs/testing.md`): in-app video generation with a custom saved
  layout and with Classic was user-confirmed working on 2026-10-30.

### P9 - complete cross-surface conformance and release readiness

**Prerequisites:** P6, P7, P8.

Tasks:

- Exercise the feature-contract scenarios across editor, live output, restart
  and video, rather than considering a working workspace sufficient.
- Cover Save versus Apply, stale revisions, persistence failure, reconnect,
  library corruption/recovery and shutdown cancellation.
- Confirm Classic and `/value/*` behaviour, both timer directions, remote score
  controls and recording remain unchanged when custom elements are omitted.
- Check portrait/full-frame output, long text, hidden flow children and
  independent animation choices on Windows and Linux, including HiDPI.
- Measure export memory at Full HD and 4K to verify bounded buffering across
  recording lengths, not just the batch-count calculation.
- Run the repository's existing completion gates, including generated-binding
  consistency and LAN-bundle isolation. Update feature-specific manual cases
  in `docs/testing.md` when the implementation exists.
- Change planning-status documentation only as capabilities actually become
  available; keep incomplete/deferred items explicitly marked.

**Exit gate:** all three output surfaces are complete, regression expectations
hold, and no planned capability is presented as implemented prematurely.

**Delivery split** (agreed 2026-10-31):

| Step | Scope                                                                                                                                                                                                                                           | Owner / status     |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| P9a  | Automated cross-surface conformance: real server + WS Apply while each timer direction runs, omitted fields via remote/API, recordings unaffected by layout changes, export unaffected by live Apply; map every behavioural example to evidence | Agent — done       |
| P9b  | Export memory: frontend loop proof (one reused ≤ 32 MiB buffer, one push in flight) and an opt-in real-ffmpeg RSS measurement at Full HD and 4K landscape/portrait across recording lengths                                                     | Agent — done       |
| P9c  | Manual Windows/Linux release checks at 100% and HiDPI: fixtures, OBS, restart, recovery, shutdown, open P6/P7 native checks (`docs/testing.md`)                                                                                                 | **User — pending** |
| P9d  | Status/usage documentation, release checklist, full gates (`pnpm check`, bindings, LAN-bundle isolation)                                                                                                                                        | Agent — done       |

P9 implementation (2026-10-31):

- `tests/designer_conformance.rs` starts the real HTTP/WS server on an ephemeral
  port with an isolated library. While a countdown or count-up runs, it Saves
  and Applies a layout that omits away fields; the layout frame arrives, the
  timer keeps ticking in its direction and scores are unchanged. Remote
  `score-away-inc` and an away-name patch still reach WS state and
  `/api/scoreboard/*`. A recording spanning custom and Classic Apply captures the
  omitted fields and contains no layout data.
- The custom video e2e test now Applies a different live layout before export
  and Applies the mid-job saved revision; `published()` is untouched by the
  export, and the frozen job completes.
- `videoGeneration.test.ts` proves the frontend loop reuses one buffer of
  `8 + batchFrames × frameBytes` bytes, never has more than one push in flight,
  requests frames in order (FHD 4/4/2, 4K and portrait 1 per batch), stops on
  cancellation and rejects short snapshot batches.
- `tests/video_memory.rs` (opt-in, Linux) measures process and ffmpeg VmRSS.
  App-side growth is +64 MiB (frontend-equivalent buffer plus the backend copy)
  at 10/60/300 s for every size, and at most one extra retained batch for 45 min
  Full HD. ffmpeg's VP9-with-alpha encoder dominates: about 0.7-0.95 GB at Full
  HD (flat at ~953 MiB from 20 to 45 min) and 2.3-3.2 GB at 4K, rising with
  look-ahead fill and then flattening. See `docs/testing.md` for the table.
  `pnpm check` (214 Vitest, all Rust suites), binding regeneration (no diff),
  LAN-bundle isolation and `scripts/ws-layout-smoke.mjs` passed.
- Every behavioural example is mapped to automated evidence in
  `docs/testing.md`; native/OBS/HiDPI parity remains manual.
- Status docs (README, feature/editor/contracts docs, `frontend.md`,
  `docs/README.md`) and the release checklist were updated; the README now
  documents Classic as 622 × 80 and custom sizes from Outputs.

**P9 exit gate status:** automated evidence complete; **not closed** until the
P9c manual checks pass on Windows and Linux (including HiDPI and OBS).

## Review and verification strategy

Use the smallest checks covering each package while implementing it:

| Work  | Focused evidence                                                                  |
| ----- | --------------------------------------------------------------------------------- |
| P1/P2 | Rust model/service/persistence tests and regenerated bindings                     |
| P3    | Pure geometry/binding fixtures with no browser or Tauri dependency                |
| P4    | Shared fixtures rendered live and to canvas, including root clipping              |
| P5/P6 | Draft/tree/history cases plus actual pointer, keyboard and native-close behaviour |
| P7    | Standalone-server/WS publication cases and actual Outputs/OBS rendering           |
| P8    | Existing video integration path extended with custom selected layouts             |
| P9    | Full repository gates and Windows/Linux cross-surface regression                  |

Use existing commands (`pnpm bindings`, `pnpm lint`, `pnpm vite:build`,
`pnpm rust:clippy`, `pnpm rust:test`, and final `pnpm check`) rather than adding
another build pipeline. P3 introduced the approved dev-only Vitest runner and
`test:unit` command with the first pure-logic cases, and included them in
`pnpm check`. P0 itself added no dependency or command.

## Behavioural completion criteria

The feature is not complete if only the designer preview supports custom layouts.
The [feature scenarios](scoreboard-designer.md#behavioural-examples) must hold
across live output, app restart, preview and export.

In particular, preserve current Classic appearance and control behaviour; keep
Save separate from Apply; restore the exact published snapshot; maintain match
updates for omitted fields; and use the same layout geometry, overflow and
recorded-data bindings in video.

## Decision register and stop conditions

The following defaults were **approved on 2026-10-20**. Authoritative details are
recorded in the feature/editor sections and technical contracts linked below.
They describe future implementation, not currently available behaviour.

| Topic                    | Approved decision                                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Applying a dirty draft   | Disable Apply until Save succeeds; no implicit Save-and-Apply                                                                                       |
| New and duplicate        | Open a private draft; create the persistent entry on first Save                                                                                     |
| Box model                | Width/height include border and padding; layout uses the remaining content box                                                                      |
| Fill axes                | Row/Column allow fixed or Fill on each axis; Free children use fixed dimensions; main-axis Fill is shared equally                                   |
| Insufficient space       | Fixed children keep sizes; main-axis Fill can resolve to zero; show a warning; never hide, wrap or shrink automatically                             |
| Alignment                | Start/center/end use 0/0.5/1 times signed remaining space, including negative overflow offsets                                                      |
| Reparenting into Free    | Preserve computed global bounds by converting into the new parent's coordinates                                                                     |
| Reparenting into flow    | Keep computed pixel size initially and use the chosen insertion order; Fill can be selected afterward                                               |
| Editable starter         | 622 x 80 transparent Free root; exact clock/home/away rectangles and all seven values are specified in the editor fixtures                          |
| Score animation defaults | Both manually added values and starter scores start at None independently                                                                           |
| Preview default          | Sample mode; Live remains read-only                                                                                                                 |
| Keyboard                 | Ctrl+S Save, Ctrl+Z Undo, Ctrl+Shift+Z/Ctrl+Y Redo, arrows 1 px, Shift+arrows 10 px; text fields retain native editing                              |
| Grid and snapping        | 8 logical-pixel grid initially off; snapping initially on, threshold 6 screen pixels converted through zoom; edge/center wins grid ties             |
| Saved editor state       | Save layer names/lock metadata; exclude selection, sample values and viewport from the published appearance                                         |
| Video even dimensions    | Uniformly scale the custom layout and add transparent right/bottom padding to reach even dimensions; do not stretch; preserve Classic compatibility |

Engineering decisions closed by the
[P0 technical contracts](scoreboard-designer-contracts.md):

- Exact future Rust fields, command/event names and structured revision conflicts.
- Independent storage/publication ordering plus a process-lifetime session id.
- Serialized atomic persistence, requester-cancellation safety and blocked,
  non-destructive recovery with an explicit backup-and-reset operation.
- Inclusive node/depth/text/geometry/file limits and pre-allocation validation.
- Shared inside-border and font-baseline math, with measurable P4 parity criteria.
- Vitest in P3 and exact frontend/backend raw-frame byte-budget enforcement.
- One native close/Quit coordinator before window destruction/recording flush.

Zero-size/out-of-bounds conversions are rejected atomically rather than clamped.
Explicit static-label line breaks are supported without automatic wrapping.
The editor specifies the approved initial window/sidebar geometry and defaults.

**P0's approval gate is closed.** If a new user-visible ambiguity emerges during
implementation, clarify it before implementing that behaviour. **Stop after P4**
if the shared render model cannot meet the agreed overflow/parity requirements.
**Do not release after P7 alone:** custom layouts also require P8.
