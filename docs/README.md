# Scoreboard Server — developer documentation

Design and reference documentation for the Tauri app. For installing, running and using
the app, see the [project README](../README.md).

| Document                                                                                                       | What it covers                                                                            |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [architecture.md](architecture.md)                                                                             | Process model, source layout, state and event flow, windows, menu                         |
| [protocol.md](protocol.md)                                                                                     | WebSocket, HTTP API, control token, Tauri commands and events                             |
| [timer.md](timer.md)                                                                                           | Timer engine: countdown / count-up, ticking, actions                                      |
| [frontend.md](frontend.md)                                                                                     | Bundles, transports, stores, scoreboard visual spec, windows, remote                      |
| [features/presets.md](features/presets.md)                                                                     | Team and match presets                                                                    |
| [features/recording-video.md](features/recording-video.md)                                                     | `.sbrec` recordings and WebM video generation                                             |
| [features/overlay.md](features/overlay.md)                                                                     | Overlay mode and global hotkeys — **planned, not implemented**                            |
| [Scoreboard Designer: feature contract](features/scoreboard_designer/scoreboard-designer.md)                   | Saved layouts, live publication, OBS sizing and video export                            |
| [Scoreboard Designer: editor guide](features/scoreboard_designer/scoreboard-designer-editor.md)                | Editing workflow, layers, preview data, layout rules and shortcuts                      |
| [Scoreboard Designer: technical contracts](features/scoreboard_designer/scoreboard-designer-contracts.md)      | Model, operations, limits, recovery, rendering and wire contracts                       |
| [Scoreboard Designer: implementation history](features/scoreboard_designer/scoreboard-designer-implementation.md) | Work packages and verification evidence                                             |
| [build-release.md](build-release.md)                                                                           | Toolchain, scripts, CI, packaging, ffmpeg sidecar, release checklist                      |
| [testing.md](testing.md)                                                                                       | Automated tests and the manual regression checklist                                       |
| [pitfalls.md](pitfalls.md)                                                                                     | Known traps and the reasons behind non-obvious code                                       |

Scoreboard Designer is available for live output and video export. The
[manual Windows and Linux release checks](testing.md#cross-surface-conformance-and-release-readiness-p9)
are still pending.

## Conventions

- **Types are not copied into these docs.** Every data contract is a Rust type exported
  to TypeScript by ts-rs; the generated files in [`src/bindings/`](../src/bindings/) are
  the reference. Regenerate them with `pnpm bindings`.
- Planned feature contracts may specify future field responsibilities, explicitly
  marked as unimplemented. They are not substitute bindings or current API references.
- Docs describe design and invariants, and link to the source for details. When
  behaviour changes, update the doc in the same commit.
