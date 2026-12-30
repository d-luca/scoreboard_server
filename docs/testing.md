# Testing

## Automated

| Command          | What it runs                                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| `pnpm check`     | ESLint, Vitest, `tsc --noEmit` + Vite build, clippy with `-D warnings`, `cargo test`. Run it before every commit. |
| `pnpm test:unit` | Pure TypeScript tests in Node (Vitest); no browser or Tauri runtime.                                              |
| `pnpm rust:test` | Rust unit and integration tests only.                                                                             |
| `pnpm bindings`  | Regenerates `src/bindings/` via the ignored `export_bindings` test, then formats them.                            |

CI (`.github/workflows/build.yml`) additionally fails when:

- `src/bindings/` differs after `pnpm bindings` (generated types must be committed);
- the scoreboard or control bundles contain `__TAURI__` (LAN bundles must not import
  Tauri).

### Rust test coverage

| Area                                                          | Location                                                    |
| ------------------------------------------------------------- | ----------------------------------------------------------- |
| Validation, clamping, patches, reset                          | `src/state.rs`                                              |
| Timer engine (both directions, finish, set, adjust)           | `src/timer.rs`                                              |
| Presets CRUD, apply, file integrity                           | `src/presets.rs`                                            |
| Layout definition contracts and limits                        | `tests/layouts.rs`                                          |
| Layout persistence, publication, recovery and queue lifecycle | `src/layouts/service_tests.rs`, `src/layouts/storage.rs`    |
| Recording timeline and files                                  | `src/recording.rs`                                          |
| Video job state                                               | `src/video.rs`                                              |
| Settings load/save                                            | `src/settings.rs`                                           |
| Window geometry                                               | `src/windows.rs`                                            |
| LAN address detection                                         | `src/net.rs`                                                |
| HTTP routes, `/value`, CORS, auth                             | `src/server/mod.rs`, `routes.rs`, `auth.rs`                 |
| WS auth, revocation, rate limit                               | `src/server/ws.rs`                                          |
| Binding export                                                | `tests/export_bindings.rs`                                  |
| Video generation end to end                                   | `tests/video_generation.rs` (skips when no ffmpeg is found) |
| Cross-surface designer conformance (real server + WS)         | `tests/designer_conformance.rs`                             |
| Export memory across lengths/sizes (opt-in, Linux, ffmpeg)    | `tests/video_memory.rs` (`--ignored`)                       |

The integration tests live in `tests/` so that the Windows manifest from `build.rs` is
linked in; see [pitfalls.md](pitfalls.md#platform).

Focused layout checks:

```bash
cargo test --manifest-path src-tauri/Cargo.toml --lib layouts
cargo test --manifest-path src-tauri/Cargo.toml --test layouts
```

P2 tests inject write, sync, replacement and backup failures, cancel a requester
after disk replacement, drain queued work at shutdown, and verify that publishing
revision 1 survives saving revision 2 and restarting. They also cover blocked
storage/recovery identity checks, bounded file reads and separation from match
state/public library exposure. Linux replacement of an existing file is covered;
the user confirmed the Windows tests/checks passed on 2026-10-25, closing
the previously outstanding replacement/failure platform gate.

### Pure TypeScript layout coverage

The [layout resolver](../src/lib/layouts/resolveLayout.test.ts) and
[binding adapter](../src/lib/layouts/bindings.test.ts) tests share the approved
[fixtures](../src/lib/layouts/testFixtures.ts). They cover exact starter/nested
geometry, Row/Column alignment, equal fractional Fill, visibility/gaps, overflow
diagnostics, degenerate boxes, root-only clipping instructions, paint order,
full-frame/portrait dimensions, independent value/colour bindings and
live/sample/recorded equivalence. Timer cases retain the existing `MM:SS`
semantics through and beyond 3600 seconds. Dynamic rebinding preserves geometry
object identity; no DOM, font loading or IPC is involved.

```bash
pnpm test:unit src/lib/layouts/resolveLayout.test.ts src/lib/layouts/bindings.test.ts
pnpm exec tsc --project tsconfig.node.json --noEmit
```

The separate [Vitest configuration](../vitest.config.ts) avoids loading the app's
Vite/Tauri plugins and is included in the Node TypeScript project. Actual
live/canvas drawing, font/text measurements and pixel parity use the P4 checks
below rather than Node-only geometry tests.

### Custom layout renderer proof (P4)

The isolated [proof page](../scripts/layout-parity.html) uses the actual
[React renderer](../src/components/ScoreboardLayout/ScoreboardLayout.tsx) and
[Canvas2D renderer](../src/lib/layouts/renderLayoutToCanvas.ts) with the same
resolved/bound frame. It has no Tauri, match-state or editor dependencies and is
not a production Vite entry. Production selection follows the published layout;
Apply is available in the designer after saving a custom layout.

```bash
pnpm test:unit src/lib/layouts
pnpm vite:dev
# Open http://localhost:1420/scripts/layout-parity.html
```

The [renderer fixtures](../src/lib/layouts/renderFixtures.ts) cover Blank,
starter, nested/hidden flow, overflow, degenerate content, full-frame/portrait,
every supported font weight, repeated spaces, empty/trailing static lines,
all nine alignment combinations, team-bound background/border/text colours,
alpha 0/0.5/1, both separator orientations, root-edge clipping and independent
score animations. Toggle sample/alternate values to include long names,
`OVERTIME`, `60:00` and scores 12/105.

Using a Playwright `page` supplied by browser automation, at DPR 1 / 100% zoom:

```js
const { checkLayoutParity } = await import("./scripts/layout-parity-check.mjs");
await page.goto("http://localhost:1420/scripts/layout-parity.html");
const report = await checkLayoutParity(page);
```

The helper captures the **actual live DOM** and canvas independently with
transparent backgrounds; it does not use Canvas2D to simulate the live renderer.
It returns all 24 fixture/input results and throws if dimensions differ or any
pixel lies outside the [one-pixel common-edge criterion](../src/lib/layouts/pixelParity.ts).
Comparison uses premultiplied RGBA (one channel unit for quantization); visible
differences must be within one device pixel of a transition in **both** images.
Interior colour/alpha differences and two-pixel shifts fail its
[focused tests](../src/lib/layouts/pixelParity.test.ts). Shared numerical
geometry/path/baseline tests remain mandatory: the raster tolerance is not
permission to move boxes or change bindings.

Also exercise:

- **Styles:** repeatedly increment home during a roll, then decrement.
  Home Rolling must retarget from the previous target; away None updates
  immediately without a transition. Ordinary oversized text stays visible.
- **Rolling-both:** update each score separately and together. Independent
  transition masks disappear when settled; only one root clip remains.
  Canvas updates immediately to the new static score during a live transition.
- Reload with `prefers-reduced-motion: reduce`: both Classic and custom scores
  remain static. Classic keeps its original markup/CSS when motion is enabled.
- Block a required font request (for example `Poppins-Black.ttf`) and reload:
  initialization shows an error and exposes no custom scene. Unblock/reload
  to recover; a fallback font is not an acceptable first frame.

Evidence on 2026-10-23: Linux Chromium 150 / Electron 43, HTTP proof page,
DPR 1, all 24 screenshot comparisons passed. Eighteen were pixel-identical;
degenerate, style and alignment fixtures had only permitted glyph-edge
rasterization differences. Rapid/directional/independent Rolling, reduced
motion, immediate static canvas changes and blocked font initialization also
passed.

**Platform gate closed by user confirmation on 2026-10-25:** Windows checks and
Linux WebKitGTK verification passed. This is user-reported native evidence,
separate from the agent-run Chromium checks above. Engine versions and display
scale were not supplied. Re-run native checks when changing renderer behaviour;
Chromium alone does not prove native-webview parity.

### Live publication and Outputs (P7)

Focused publication and transport coverage:

```bash
pnpm test:unit src/lib/layouts/publication.test.ts src/lib/wsTransport.test.ts
cargo test --manifest-path src-tauri/Cargo.toml --lib server::
```

These tests cover Classic/custom dimensions, publication validation and ordering,
the connect-time layout snapshot, Apply fan-out, cold connections and protocol
errors. The scoreboard entry must remain Tauri-free; `pnpm lint` and the
production bundle check are part of `pnpm check`.

Interactive OBS/native checks (automated P7 evidence does not replace these):

- Confirm Classic remains 622 × 80, retains its skew padding and appearance, and
  still receives timer/score updates.
- Apply a custom fixture with different dimensions. Confirm the already-open
  scoreboard changes without refresh, loads its bundled font before swapping,
  and responds to live timer, score, team name and colour changes.
- Confirm Outputs identifies the published source, scales the preview without
  clipping, and shows the exact source dimensions for OBS. Reopen Outputs and
  reconnect the preview after Apply.
- Apply Classic again and confirm the iframe bounds/instructions return to
  622 × 80. Verify `/value/*` and phone `/control` remain independent of layout.
- Check that the global animation setting affects Classic but not a custom
  layout's per-score animation, and that `/value/*` score pages stay static.

### Designer workflows (P5)

```bash
pnpm test:unit src/features/scoreboardDesigner src/lib/stores/layoutsStore.test.ts
cargo test --manifest-path src-tauri/Cargo.toml --lib windows::tests
```

The [draft tests](../src/features/scoreboardDesigner/draft.test.ts) cover private
new/duplicate ids, saved baselines, tree mutations/locks, hidden binding uniqueness,
limits, Free/flow conversions, actual Fill-to-Fixed sizes, zero-size rejection,
reparenting and appearance-only comparison.
The [store tests](../src/lib/stores/layoutsStore.test.ts) cover subscribe-before-read,
concurrent snapshot ordering, notifications, conflicts, durable results and failures.

For browser UI proof with an existing Playwright `page` and Vite running:

```js
const { checkDesignerWorkflow } = await import("./scripts/designer-smoke.mjs");
await checkDesignerWorkflow(page, "http://localhost:1420/pages/scoreboard-designer.html");
```

The [helper](../scripts/designer-smoke.mjs) installs a revisioned **IPC double**
before navigation; it is not a production fallback or proof of native persistence.
It uses isolated browser storage key `__scoreboard_designer_p5_smoke__`.
It checks the preview footer at 960, 1200 and 1400 CSS pixels: compact collapsed
and expanded heights, unclipped sample fields, Sample/Live switching and
keyboard-accessible help that does not resize the workspace.
It checks dark styling for the native Layout selector and its options,
pending/invalid inputs, guards, durable-response Save/reopen,
private duplication with fresh ids, Rename/Delete, Sample/Live isolation,
failed Save/retry, stale revisions/explicit Reload, Apply confirmation/cancel,
stale confirmation, metadata-only publication, no-op Apply, Classic transition,
and tree reparent/hide/lock/add/remove. Its command log spans reloads and rejects
match dispatch. Actual file transaction/recovery semantics are covered by P2
Rust tests.

Evidence on 2026-10-25: the browser workflow helper passed against the production
Vite build, including exact
numeric/style/text persistence in the double, modal focus/Escape, guarded Save/Discard/Cancel and
no match/publication mutation. Both CSS sidebar handles resized independently
by 60 pixels. Validation passed with 143 TypeScript tests and all enabled Rust
tests; the existing graphical geometry test is opt-in. Binding export was
separately executed successfully. This does not replace native P5 interaction checks.

Native P5 manual checks (distinct from the already confirmed P2/P4 gates):

- Open **Broadcast → Scoreboard Designer…** twice: one window should focus;
  resize it and both sidebars, close/reopen after saving, and check geometry.
- Create Blank/starter, edit numeric geometry/styles/colours, Save and reopen;
  Duplicate is private until Save and Classic stays protected.
- Invalid pending input survives Cancel; Escape restores its committed value.
  Test Save/Discard/Cancel, failed Save and modal keyboard focus isolation.
- Run the real timer while changing Sample values and switching to Live:
  the match, live output and publication must stay unchanged.
- Check recovery warnings against an isolated test configuration, not a live
  operator's library. No automatic retry/overwrite is permitted after conflicts.
- Apply is explicit and never saves a draft implicitly. Check confirmation,
  cancellation, stale revision refusal and OBS size guidance with an isolated
  library before applying to an operator's live output.

### Designer interactions and lifecycle (P6)

```bash
pnpm test:unit src/features/scoreboardDesigner src/lib/stores/layoutsStore.test.ts
cargo test --manifest-path src-tauri/Cargo.toml --lib designer_lifecycle::tests
cargo test --manifest-path src-tauri/Cargo.toml --lib close_barrier
```

[Workspace tests](../src/features/scoreboardDesigner/workspace.test.ts) measure
exact logical coordinates at 25/50/100/200/400% zoom, anchored zoom/Fit,
nested content origins, all eight resize directions, positive minimum sizes,
the inclusive `6 / zoom` snap threshold, active resize edges, edge/grid/tree
ties, hidden/subtree exclusions, locks and flow-subtree insertion.
[History tests](../src/features/scoreboardDesigner/history.test.ts) cover
one-entry edits, no-ops, redo invalidation, Save baseline preservation and
undo/redo dirtiness. [Lifecycle tests](../src/features/scoreboardDesigner/lifecycle.test.ts)
verify listener-before-ready ordering and cleanup on handshake failure.
Rust tests cover request coalescing/upgrades, timeout/acknowledgement, stale
ids, one-shot authorization and an ordered queue barrier that leaves storage usable.

With an existing Playwright `page` and a production Vite preview running:

```js
const { checkDesignerInteractions } = await import("./scripts/designer-interactions.mjs");
await checkDesignerInteractions(page, "http://127.0.0.1:1423/pages/scoreboard-designer.html");
```

The [interaction helper](../scripts/designer-interactions.mjs) first runs the
entire P5 workflow. It then checks actual pointer capture/drag/resize and
Escape cancellation, one-step gesture Undo/Redo after Save, exact 50%/200%
movement, 60 × 40 CSS-pixel middle-button pan, grid/viewport isolation, snapping
guides, locks, whole flow-subtree reorder, exact nudges and native input undo.
It also exercises clean close, repeat/upgraded requests, invalid pending input,
failed close Save, Cancel, successful Save, Discard and timeout/error handling.
Native close resolutions are an **IPC double**: the helper deliberately keeps
the browser open. It does not prove OS close interception or actual Save storage.
The helper passed against the production build on 2026-10-25; full checks passed
with 172 TypeScript tests and all enabled Rust suites.

The opt-in Linux native test uses **real Tauri windows and production event
hooks**, with no browser mock. Run it separately from other graphical tests:

```bash
xvfb-run -a env -u GSETTINGS_SCHEMA_DIR GDK_BACKEND=x11 \
  XDG_CURRENT_DESKTOP=XFCE GDK_SCALE=2 \
  cargo test --manifest-path src-tauri/Cargo.toml --lib \
  designer_lifecycle::tests::native_close_and_quit_wait_for_permission \
  -- --ignored --test-threads=1
```

It passed on 2026-10-25: initialization blocks until ready; designer/main/Quit
requests upgrade one id; Cancel preserves both windows and skips shutdown;
authorized designer close destroys only that window, resets readiness and
keeps storage usable; reopening then authorizing Quit exits and stops storage.
The isolated X11 desktop environment avoids inherited desktop schema mismatch.
This test calls the Rust response commands directly, not the real WebView UI.

Remaining **interactive native checks on Windows and Linux**, distinct from the
already user-confirmed P2/P4 renderer/storage gates:

- Repeat drag/resize, flow reorder, snaps, cancellation and Undo/Redo at
  multiple OS display scales and 25/50/100/200% workspace zoom. Verify overlays
  do not appear in output and fields retain native selection/undo.
- With dirty or invalid pending input, test designer title-bar close, main
  close and normal Quit. Repeating/upgrading the request must keep one prompt.
  Cancel preserves raw input and a running timer/recording; failed Save keeps
  the window open; successful Save and Discard close only as requested.
- Delay frontend readiness or leave the designer unresponsive: after 10 seconds,
  close is cancelled with a native error. An acknowledged prompt may remain
  open longer without automatic close.
- Verify accepted Save/library writes complete before authorized shutdown,
  and an active recording receives its final flush only after permission.
  Crash, force-kill and power-loss draft recovery are not promised.

### Cross-surface conformance and release readiness (P9)

```bash
cargo test --manifest-path src-tauri/Cargo.toml --test designer_conformance
cargo test --manifest-path src-tauri/Cargo.toml --test video_generation
pnpm test:unit src/lib/videoGeneration.test.ts
```

Automated evidence for the
[feature scenarios](features/scoreboard_designer/scoreboard-designer.md#behavioural-examples):

| Scenario                              | Automated evidence                                                                                                                                                 |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Away score omitted                    | `designer_conformance`: remote `score-away-inc` and name patches reach WS state and `/api/scoreboard/*` under a partial custom layout; the recording captures them |
| Save an edited published source       | `service_tests.rs` revision tests; designer smoke script (IPC double)                                                                                              |
| Restart after that Save without Apply | `published_revision_one_survives_saved_revision_two_and_restart`, `p2_exit_gate_restores_published_one_while_saved_revision_is_exactly_two`                        |
| Cancel Apply                          | `scripts/designer-smoke.mjs` (Apply confirmation/cancel, no publication or match mutation)                                                                         |
| Apply while timer runs                | `designer_conformance`: countdown and count-up keep running and ticking through a custom Apply over a real server and read-only WS                                 |
| Hide a Row child                      | `resolveLayout.test.ts` visibility/gap cases; bindings stay in match state                                                                                         |
| Long text extends beyond a container  | `resolveLayout.test.ts` root-only clipping; P4 renderer parity fixtures                                                                                            |
| Choose a different export layout      | `custom_layout_exports_padded_frozen_frames_end_to_end`: a different live layout is Applied first and `published()` is unchanged by the export                     |
| Save or Apply during video generation | Same test: a mid-job Save **and** live Apply of the new revision leave the frozen 622×80 job intact                                                                |
| Request oversized scaled video        | `custom_layout_rejections_happen_before_ffmpeg`                                                                                                                    |

Also covered: layout changes are not written into recordings
(`recording_captures_omitted_fields_and_ignores_layout_changes`), persistence
failure/recovery/shutdown drain (`service_tests.rs`), reconnect/cold connect
(`scripts/ws-layout-smoke.mjs`) and per-score animation choices
(`bindings.test.ts`). [videoGeneration.test.ts](../src/lib/videoGeneration.test.ts)
proves the frontend loop reuses one buffer of at most 32 MiB, keeps exactly one
push in flight, requests frames in order (FHD batches of 4, 4K/portrait batches
of 1) and stops on cancellation.

**Export memory.** The opt-in Linux test drives the real encoder with the
frontend's batch sizes and samples VmRSS of the process and its ffmpeg child:

```bash
cargo test --manifest-path src-tauri/Cargo.toml --release --test video_memory \
  -- --ignored --nocapture --test-threads=1
# optional: SB_MEMORY_SECONDS=10,60,300 SB_MEMORY_SIZES=full-hd,4k-landscape,4k-portrait SB_MEMORY_FPS=1
```

It asserts that process growth stays within two raw batches plus 48 MiB, that
it does not vary with recording length by more than one batch (allocator arena
retention), and that the ffmpeg peak plateaus. Measured on Linux on 2026-10-31
(release, 1 fps, 10 / 60 / 300 s recordings):

| Output              | Process peak above start | ffmpeg peak RSS        |
| ------------------- | ------------------------ | ---------------------- |
| 1920×1080 (4/batch) | +64 MiB at every length  | 734 / 887 / 938 MiB    |
| 3840×2160 (1/batch) | +64 MiB at every length  | 2279 / 3033 / 3170 MiB |
| 2160×3840 (1/batch) | +64 MiB at every length  | 2284 / 3069 / 3238 MiB |

Long Full HD recordings (300 / 1200 / 2700 s): process +64 / +65 / +96 MiB,
ffmpeg 946 / 953 / 954 MiB. The occasional extra 32 MiB is one retained
batch-sized block, not growth.

The app's own buffering is bounded (one reused frontend buffer plus the
backend copy). The VP9-with-alpha encoder dominates total memory: plan for
roughly 1 GB at Full HD and 3.3 GB at 4K. The 32 MiB budget is not a total
memory claim.

**Manual release checks (P9).** Run on **Windows and Linux**, each at 100% and
at a HiDPI display scale (150% or 200%). Use an isolated configuration, not an
operator's live library, for recovery and failure cases. Layout import is not
available, so build each fixture in the designer:

- _Full-frame_: Blank, root 1920×1080; _portrait_: Blank, root 1080×1920. Add a
  Row with the clock and both scores, and a Free label near the bottom-right.
- _Long text_: a fixed 120-pixel container holding a team-name value and a
  long static label; set a long team name in Settings → Scoreboard.
- _Hidden flow child_: a Row with home name, home score and away score; hide
  the middle child.
- _Independent animations_: home score Rolling, away score None.

Checks:

- [ ] Each fixture looks the same in the designer preview, the OBS browser
      source and an exported video. Text overflows its container but is
      clipped only at the root edge; a hidden Row child leaves no gap and its
      field still updates elsewhere (e.g. `/value/teamHomeScore`).
- [ ] Home and away scores animate independently; Classic still uses the
      global animation setting.
- [ ] Save an edit to the published layout without Apply: live output does
      not change. Restart the app: the older published snapshot is restored.
- [ ] Cancel the Apply confirmation: output and all match values are
      unchanged. Apply with the countdown running, then again counting up: the
      appearance changes and the timer never stops or jumps.
- [ ] With a layout that omits away fields, phone `/control` and hotkeys still
      change those values; they appear in `/value/*` and in a recording.
- [ ] Reconnect OBS (refresh the source) and restart the app while a custom
      layout is published: the source shows the custom layout at its size.
- [ ] Corrupt `layouts.json` in the isolated config: the designer shows the
      blocked/recovery state, Classic output still works, and backup-and-reset
      recovers without touching match state.
- [ ] Quit during an active recording: after any designer close prompt is
      resolved, the recording receives its final flush. Quit during an export: no
      ffmpeg process remains afterwards (Quit does not explicitly cancel the
      job, so note whether a partial file is left).
- [ ] Export Full HD and 4K (landscape and portrait) of a long (≥ 20 min)
      recording; watch memory in the OS monitor and check alpha in OBS.
- [ ] The open P6 interactive native checks and P7 OBS/Outputs checks above.

### Smoke scripts

Run the axum stack without the Tauri shell, then the scripts against it:

```bash
cargo run --manifest-path src-tauri/Cargo.toml --example serve
# prints: control: http://<lan-ip>:3001/control?t=<token>
node scripts/ws-smoke.mjs "<control URL>"        # auth, fan-out, ping, 1003, 1008
node scripts/ws-timer-smoke.mjs "<control URL>"  # 3 s countdown, ticks, timer-finished
```

The scripts accept the control URL or the bare token (also via `SB_TOKEN`); the port is
taken from the URL, else `SB_PORT`, else 3001. Both exit non-zero on failure. The token
changes on every `serve` start.

Run the layout publication smoke independently; it starts and stops its own
standalone server, uses a temporary layout library and does not require a token:

```bash
node scripts/ws-layout-smoke.mjs
```

It checks Classic bootstrap parity, Apply fan-out, the custom bootstrap/cold
connection, reconnect synchronization and return-to-Classic fan-out. The example
accepts `apply smoke`, `apply classic`, and `apply id <saved-id>` on stdin, plus
`quit` for clean shutdown.

The standalone server initializes layout persistence from `SB_LAYOUTS_PATH`, or
`scoreboard-server-smoke/layouts.json` under the system temporary directory by
default. It does not read the desktop app's private layout library implicitly.

## Definition of done

- `pnpm check` passes (clippy clean, tests pass, tsc and ESLint clean).
- Bindings regenerated and committed if a Rust type changed.
- No `console.log`, `dbg!` or `println!` left behind; use `tracing` in Rust.
- New windows are listed in `capabilities/default.json`.
- Verified on Windows and Linux when touching windows, menus, paths or ffmpeg.
- Docs in `docs/` updated.

## Manual regression checklist

Run before a release (see [build-release.md](build-release.md#release-checklist)).

### Match state

- [ ] Scores never go below 0; half never below 1.
- [ ] Stop zeroes the timer; Pause keeps the value.
- [ ] Reset Scoreboard asks for confirmation even while paused. Cancel leaves the
      match unchanged; confirming clears scores and timer, returns the half to 1,
      and keeps team names, colors, logos, prefix and loadouts.
- [ ] Reset Timer and the three timer preset buttons ask for confirmation only
      while the timer is running.
- [ ] In countdown, a timer at 0 disables Start and Reset.
- [ ] Defaults: loadouts 900 / 2700 / 1200 s, half prefix `PERIODO`, colors `#00ff00` /
      `#ff0000`.
- [ ] Hotkeys are ignored while typing in a field.
- [ ] A shortcut changed in Settings → Key Bindings works at once in the main window,
      updates its button badge, and survives an app restart.

### Outputs

- [ ] Classic `/scoreboard` renders within its 622×80 output frame and updates
      live in OBS. P7 custom-layout cases are listed above.
- [ ] `/value/timer` shows `MM:SS`; unknown properties return 404.
- [ ] CORS headers are present on `/value` and the API.
- [ ] LAN addresses are hidden by default.

### LAN remote

- [ ] `/control?t=…` sets the cookie and redirects to `/control`.
- [ ] Regenerating the token revokes connected remotes.
- [ ] A focused input is not overwritten by incoming state.
- [ ] Buttons are at least 48 px tall, inputs at least 44 px.
- [ ] The buzzer plays on iOS after the first tap.

### Presets

- [ ] Create, rename and delete team and match presets; deleting a referenced team fails.
- [ ] Loading a fixture sets both team names, colors and logos, leaves score, half
      and timer untouched, and survives a restart and a Reset. A team without a
      logo clears that side's active logo.
- [ ] Deleting a team group moves its teams to Ungrouped without breaking fixtures.
- [ ] The `Presets` menu updates after every change.

### Recording and video

- [ ] Recording starts at `t = 0` and writes a snapshot every second.
- [ ] Stopping lists the recording under recent recordings.
- [ ] Classic video keeps the 622×80 scale-1 frame, alpha in OBS and existing appearance.
- [ ] The Video Generator defaults to the published custom source only if that exact
      saved revision still exists; otherwise it selects Classic.
- [ ] Select a custom layout and verify recorded names, colours and period prefix are
      used without changing live output.
- [ ] Export a recording that contains a team logo using a saved layout with the
      corresponding logo element. The export uses the embedded logo even if the
      active team now has a different logo.
- [ ] Odd custom root dimensions scale uniformly and add only transparent right/bottom
      padding; displayed dimensions match the final even output.
- [ ] 1920×1080 uses four-frame batches; landscape/portrait 4K uses one frame per batch.
- [ ] A layout Save, Delete or live Apply after generation starts does not change that
      job's frozen definition.
- [ ] Oversized final dimensions and stale/deleted saved revisions fail visibly rather
      than silently changing scale or selection.
- [ ] Cancelling a generation kills ffmpeg and removes the partial file.

### Windows

- [ ] Every feature window is a singleton: opening it again focuses it.
- [ ] Window size, position and zoom are restored after a restart, including on HiDPI.
- [ ] Menu accelerators work; `Ctrl+R` opens Recording in release builds only.
