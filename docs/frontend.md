# Frontend

React 19 + Vite + TypeScript (strict) + Tailwind CSS 4 + Zustand 5. UI primitives are
local shadcn-style components in [`src/components/ui/`](../src/components/ui/).
Use the shared [`Button`](../src/components/ui/Button/Button.tsx) with
`variant="destructive"` for a red background on delete and remove actions,
including their confirmation buttons.

## Pages and bundles

One Vite build ([`vite.config.ts`](../vite.config.ts)) with one HTML entry per page in
[`pages/`](../pages/). The dev server runs on port 1420 (`devUrl` in `tauri.conf.json`).

| Page                                                                                                    | Served by                 | Entry                                                                   |
| ------------------------------------------------------------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------- |
| `index.html` (main window)                                                                              | Tauri                     | [`src/main.tsx`](../src/main.tsx) → `App.tsx`                           |
| `splash.html`                                                                                           | Tauri                     | static                                                                  |
| `settings.html`, `outputs.html`, `presets.html`, `recording.html`, `video-generator.html`, `about.html` | Tauri                     | `src/entries/<Name>/`                                                   |
| `scoreboard-designer.html`                                                                              | Tauri                     | [`entries/ScoreboardDesigner/`](../src/entries/ScoreboardDesigner/)     |
| `scoreboard.html`                                                                                       | LAN (`/scoreboard`)       | [`entries/scoreboard.tsx`](../src/entries/scoreboard.tsx)               |
| `value.html`                                                                                            | LAN (`/value/{property}`) | [`entries/value.tsx`](../src/entries/value.tsx)                         |
| `control.html`                                                                                          | LAN (`/control`)          | [`entries/control.tsx`](../src/entries/control.tsx) → `features/remote` |
| `overlay-*.html`                                                                                        | —                         | placeholders, see [features/overlay.md](features/overlay.md)            |

**LAN bundles must be Tauri-free.** `scoreboard`, `value` and `control` run in ordinary
browsers (OBS, phones) and would throw on load if they pulled in `@tauri-apps/api`. Two
guards enforce it:

- an ESLint `no-restricted-imports` rule on those entries and `src/features/remote/**`
  ([`eslint.config.mjs`](../eslint.config.mjs));
- a CI step that fails if `dist/assets/scoreboard-*.js` or `dist/assets/control-*.js`
  contains `__TAURI__`.

The Rust server embeds `dist/` and injects `window.__SCOREBOARD__` (WS URL, initial
`scoreAnimationEnabled`) into LAN pages, so one bundle works on any host and port.

## Transports

Every surface needs the same two things — read state and dispatch actions — over a
different channel. [`Transport`](../src/lib/transport.ts) abstracts it:

- [`tauriTransport`](../src/lib/tauriTransport.ts) — `invoke("sb_get_state")`,
  `invoke("sb_dispatch", { action })`, `listen("state:changed")`.
  `onScoreAnimation` follows `settings:changed`.
- [`WsTransport`](../src/lib/wsTransport.ts) — reconnecting WebSocket with jittered
  backoff. Seeds `onScoreAnimation` from the bootstrap and follows `score-animation`
  events. Inside an iframe it adds `?internal=1` so the in-app preview is not counted as
  a LAN client.

Because stores and components take a transport, `ScoreboardControl` and the scoreboard
render identically on the desktop and over the LAN.

## Stores

In [`src/lib/stores/`](../src/lib/stores/): `scoreboard`, `desktopScoreboard`, `settings`,
`presets`, `layouts`, `server`, `buzzer`, `window`, `recording`, `video`.

Rules:

- **No optimistic mutation.** Stores dispatch and wait for the state event; the desktop
  round-trip is well under a frame.
- **No `persist` middleware.** Persistence lives in Rust.
- Keep `ServerInfo` (heavy, QR SVG, rarely changes) and `ServerStatus` (light, frequent)
  apart, and subscribe with selectors, so a LAN client connecting does not re-render the
  control block or the QR code.

## Scoreboard visual spec

Components: [`src/components/Scoreboard/`](../src/components/Scoreboard/). Geometry
constants shared with the video renderer: [`scoreboardGeometry.ts`](../src/lib/scoreboardGeometry.ts).

- The board is **600 × 80**, skewed **−15°**; every text-bearing child is counter-skewed
  +15°, while the color bars keep the skew so they stay parallelograms.
- Layout widths: team name `w-28` (112 px), color bar `w-2` (8 px), score box `w-16`
  (64 px), divider 2 px at two-thirds height.
- Colors: board `#ffffff`, team strip `#1e1b4b` (indigo-950), divider `#64748b`.
- Fonts: **Anton** for the timer, team names and scores; **Poppins** for the half label
  and app chrome. Both are embedded (`src/assets/`, OFL) and preloaded, so OBS renders
  correctly on machines without them and the first video frame is not in a fallback font.
- The skew widens the bounding box by ~21 px, so the OBS page and the video frame are
  **622 × 80** with the board centred (`BOARD_PAD_X` = 11).
- Timer format is `MM:SS` ([`format.ts`](../src/lib/format.ts)); the half is
  `"<prefix> <n>"`.
- `scoreboard.html` has a transparent background so OBS composites it.

**RollingScore.** When `scoreAnimationEnabled` is on, the whole score rolls as one
block from the previous number to the new number (460 ms; up on increase, down on
decrease). All digits move together, including when the digit count changes. A press
mid-roll retargets from the previous target. At rest the score is plain,
untransformed text, so the OBS frame stays crisp. When off or reduced motion is
preferred, the score is a static readout.

The canvas renderer for video ([`renderScoreboardToCanvas.ts`](../src/lib/renderScoreboardToCanvas.ts))
re-implements this spec; change both together.

## Custom layout renderers

The Tauri-free renderers share a resolved scene. `/scoreboard` renders the
published layout, Outputs uses its dimensions, and Video Generator renders
its selected layout with recorded match data.

Resolve a validated definition once with
[`resolveLayout`](../src/lib/layouts/resolveLayout.ts), then await
[`loadLayoutFonts`](../src/lib/layouts/fonts.ts) before showing a new scene.
Font failures must be surfaced by the caller and block that scene/job, not
substitute a fallback-font frame.

For each input change, call
[`createLayoutFrame`](../src/lib/layouts/renderFrame.ts) with the retained scene
and live/sample/recorded rendering inputs. Geometry objects are reused; strings,
colours and cached text measurements are rebound. The frame includes
informational text-overflow diagnostics with source JSON Pointers.

Pass the same frame to:

- [`ScoreboardLayout`](../src/components/ScoreboardLayout/ScoreboardLayout.tsx):
  an HTML output root with SVG path/text primitives using the shared positions,
  inside-border rings and alphabetic baselines. No flex layout, selection or
  editor viewport state is involved.
- [`renderLayoutToCanvas`](../src/lib/layouts/renderLayoutToCanvas.ts):
  draws into a caller-owned, unclipped Canvas2D context at an explicit uniform
  scale (default 1). The canvas must already contain the scaled root. Extra
  right/bottom pixels are cleared to transparent, not used to stretch the scene.
  Export padding, final bounds and bounded batches are handled by
  [`videoGeneration.ts`](../src/lib/videoGeneration.ts) (P8).

Only the output root clips. Rounded backgrounds do not mask overflowing text or
descendants. Custom score None/Rolling choices are independent; an active roll
has its own vertical transition mask, removed when settled. Canvas scores stay
static. Classic and custom Rolling share
[`useRollingScore`](../src/components/Scoreboard/useRollingScore.ts), not layout
geometry or styling.

The LAN `/scoreboard` page uses the full published snapshot from its bootstrap
as the cold-load baseline and follows complete `layout` WebSocket frames.
Custom fonts must finish loading before a publication replaces the current
scene. If the publication cannot be resolved or its fonts fail, the last valid
scene remains visible; when no valid scene has loaded, the page shows an
explicit unavailable state rather than treating Classic as an implicit fallback.
Classic continues through its existing renderer at 622 × 80. The Outputs window
uses the published Classic/custom dimensions for its iframe, preview wrapper
and OBS instructions. The global score-animation setting controls Classic;
custom live scores use their independent animation choices. The standalone
`/value/*` pages render plain text regardless of layout or animation setting.

The [P4 proof page and parity checks](testing.md#custom-layout-renderer-proof-p4)
cover all bundled faces, explicit line breaks/spaces, alignment, alpha, overflow
and portrait/full-frame output. Windows WebView2/Linux WebKitGTK checks were
user-confirmed on 2026-10-25 (engine versions/display scales were not supplied).

## Scoreboard Designer (P5/P6)

**Broadcast → Scoreboard Designer…** opens the desktop-only singleton.
The [shell](../src/entries/ScoreboardDesigner/ScoreboardDesignerWindow.tsx)
keeps private drafts, selection and pending field edits in React. The
[draft reducer](../src/features/scoreboardDesigner/draft.ts) applies atomic tree,
geometry and style edits; production Blank/starter defaults are shared
[templates](../src/lib/layouts/templates.ts), not a Classic-tree conversion.

The [layouts store](../src/lib/stores/layoutsStore.ts) subscribes to library and
storage notifications before reading, rejects older snapshots and performs
revision-checked durable mutations without optimistic updates or conflict retries.
External saved changes never silently rebase the draft; Reload is explicit.
New/duplicate remains private until Save. Save never publishes.

Layers and Properties flank a Fit/checkerboard workspace. The shared
renderer loads exact bundled fonts before showing custom output. Sample edits
are preview-only; Live reads desktop state without dispatching actions. Both
modes use the active teams' logos. Save/Discard/Cancel guards include pending
invalid fields, and modal dialogs isolate keyboard focus. Classic is protected.

The [workspace](../src/features/scoreboardDesigner/Preview.tsx) adds Free move/
eight-handle resize, flow-subtree insertion, pointer cancellation, logical
1/10-pixel nudges, zoom/pan/Fit, grid and snapping. Editor overlays never enter
renderer output. [History](../src/features/scoreboardDesigner/history.ts)
records gestures and committed edits, preserves the saved baseline across
Undo/Redo and survives Save; preview/selection/viewport changes are excluded.
Inputs retain native text editing and undo.

The [lifecycle connection](../src/features/scoreboardDesigner/lifecycle.ts)
installs request/error listeners before the native readiness command.
Designer close, main close and Quit share one native request/prompt with
Save/Discard/Cancel. Save awaits durable completion; failure keeps the draft
and window open. Native authorization waits for the layout queue to drain.
Initialization/timeout failures are visible and never authorize close.
Apply publishes the saved revision after confirmation and is disabled while the
draft is dirty. `/scoreboard` and the Outputs preview follow the published layout.
[Video Generator](features/recording-video.md#video-generator-window) uses a separate
selection of Classic or a saved custom layout; exporting never changes the live
publication.

## Main window

`App.tsx`: `ScoreboardControl` fills the window and `StatusBar` sits at the bottom. No
settings, preview or recording panels — those are separate windows. Designed for 720×560,
usable at 640×480 without a scrollbar.

**ScoreboardControl** ([`components/ScoreboardControl/`](../src/components/ScoreboardControl/)):
home `TeamControl` | `HalfControl` | away `TeamControl`, then `TimerControl` (value,
Start/Pause, Reset, ±1s/±1m, Buzzer, three loadout buttons labelled with their duration)
and a full-width Reset Scoreboard. Team names and colors are displayed here but edited in
Settings. In countdown, Start and Reset are disabled at `00:00`; count-up can start from
`00:00`. Buttons with a hotkey show a `HotkeyBadge` and a tooltip.

Loading a timer preset or resetting the timer asks for confirmation only while the
timer is running. Timer Reset stops it and sets it to `00:00`; a timer preset pauses it
and sets the configured duration. **Reset Scoreboard** always asks before clearing
the scores and timer and returning the period to 1, even when the timer is paused.
Cancelling leaves the match unchanged. The shared store guards these actions for buttons and
shortcuts. Desktop uses the asynchronous native Tauri dialog (`dialog:allow-message`);
the phone remote uses browser confirmation. Further reset and timer-preset requests
are ignored while a confirmation or confirmed action is pending.

**StatusBar** ([`components/StatusBar/`](../src/components/StatusBar/)): one `h-8` strip,
never wrapping; every badge is a real `<button>`.

| Badge         | Shows                                    | Click            |
| ------------- | ---------------------------------------- | ---------------- |
| Connection    | only when the transport is not connected | —                |
| Timer         | ▼/▲ + running / paused                   | —                |
| Server        | `:port` or down                          | Outputs          |
| Clients       | external WS client count                 | Outputs          |
| Control token | protected / open                         | Settings         |
| Auto buzzer   | on / off                                 | Settings         |
| REC           | `● REC MM:SS`, only while recording      | Recording window |

**Hotkeys** ([`hotkeys.ts`](../src/lib/hotkeys.ts), [`useLocalHotkeys`](../src/lib/hooks/useLocalHotkeys.ts)):
window-focused only. Defaults: `Q`/`A` home ±, `E`/`D` away ±, `]`/`[` half ±, `Space`
start, `P` pause, `S` stop, `↑`/`↓` ±1 s, `Shift+↑`/`↓` ±1 min, `Ctrl+1/2/3` loadouts,
`Ctrl+Shift+R` reset. Events from `INPUT`, `TEXTAREA` or `contentEditable` targets are
ignored; the first match calls `preventDefault()` and dispatches. User overrides live in
`Settings.hotkeys` (only the actions that differ from the defaults); `useHotkeys` merges them
over the defaults, and both the listener and the button badges read from it.

## Feature windows

- **Settings** ([`entries/Settings/`](../src/entries/Settings/)) — tabs _Scoreboard_
  (names, colors, optional PNG/JPEG logos, prefix; timer direction toggle and `MM:SS`
  loadouts; Appearance → Classic score animation), _Server_ (port, require token,
  regenerate token, bound addresses), _Buzzer_ (auto
  play, track, default, test), _Key Bindings_ (click a shortcut and press the new combo;
  Esc cancels; per-row Reset and Restore All Defaults; duplicates and the native menu
  accelerators `Ctrl+,` `Ctrl+=` `Ctrl+-` `Ctrl+0` `Ctrl+P` are rejected). No Save button:
  every change is applied immediately.
  Loadout inputs accept digits and one colon, validate on blur against
  `^([0-9]{1,3})(?::([0-5]?[0-9]))?$`, revert when invalid.
- **Outputs & Sharing** ([`entries/Outputs/`](../src/entries/Outputs/)) — live preview
  iframe of `/scoreboard` (internal client), local and LAN URLs (LAN addresses hidden
  behind an eye toggle by default), control URL with QR code and masked token,
  `/value/{property}` URL builder.
- **Presets** — see [features/presets.md](features/presets.md).
- **Recording** and **Video Generator** — see
  [features/recording-video.md](features/recording-video.md).

## LAN remote (`/control`)

[`src/features/remote/RemoteControl/`](../src/features/remote/RemoteControl/): sections
for teams (name, color, score ±), timer (display, ±1m/±1s, Start/Pause, Reset, set
`MM:SS`, loadouts), half, buzzer, and settings (prefix, loadouts, Reset All with confirm).

- **Focused inputs are never overwritten** by incoming state (`DraftInput`); this is what
  makes the remote usable.
- Touch ergonomics: buttons ≥ 48 px, inputs ≥ 44 px, `touch-action: manipulation`,
  safe-area padding, visible focus outlines.
- A **read-only banner** is shown when the socket reports `unauthorized`.
- Buzzer audio (`/buzzer.mp3`) must be armed on the first tap, or iOS Safari silently
  blocks the timer-end sound.

## Quality gates

- `tsc --noEmit` clean with `strict: true`; ESLint clean (including the Tauri-import rule).
- Radix Select hides its scrollbar with an injected rule; override it with a **more
  specific selector**, not a class on the viewport.
