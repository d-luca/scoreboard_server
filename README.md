# Scoreboard Server

A desktop scoreboard for live sports streams. Manage scores and the game timer,
design your own OBS scoreboard, and control the match from your phone.
No cloud, no account: everything stays on your local network.

Available for **Windows and Linux**.

[Download the latest release](../../releases/latest) ·
[Quick start](#quick-start) · [Scoreboard Designer](#custom-scoreboard-layouts) ·
[Screenshots](#screenshots) ·
[Developer docs](docs/README.md)

## Features

- **Match controls**: update home and away scores, track halves or periods,
  and start, pause or stop the timer.
- **Flexible timer**: count down or up, save three timer durations for quick
  access, and sound a buzzer when the countdown reaches zero.
- **[Scoreboard Designer](#custom-scoreboard-layouts)**: start with an editable
  template or a blank canvas. Arrange live scores, timer, team names and logos,
  then publish your layout to OBS.
- **Team and match presets**: organize teams into groups, save their colors and
  logos, and load fixtures without re-entering team details.
- **OBS integration**: a transparent scoreboard that updates live and reconnects
  automatically, plus individual values for custom layouts.
- **Phone remote**: scan a QR code to control the match from a phone or tablet
  on the same network. Access is protected by a token.
- **Recording and video**: save the scoreboard's progress during a match, then
  export it as a transparent video for your recordings or highlights.

## Screenshots

### Main application

![Scoreboard Server main window with score, timer, period and buzzer controls](screenshots/main-window.png)

### Scoreboard Designer

![Scoreboard Designer showing a custom layout with team logos, the layer tree and the Properties panel](screenshots/scoreboard-designer.png)

### In OBS Studio

![Live scoreboard displayed as a browser-source overlay in OBS Studio](screenshots/obs-studio.png)

OBS Studio is shown for demonstration only and is not included with Scoreboard
Server. All rights to OBS Studio belong to their respective owners.

<details>
<summary>More screenshots: settings, presets, recording, video and sharing</summary>

### Outputs & Sharing

![Scoreboard preview, OBS URLs, phone remote and single-value outputs](screenshots/outputs-sharing.png)

### Scoreboard settings

![Team names and colors, period label, timer direction, loadouts and score animation settings](screenshots/settings-scoreboard.png)

### Server settings

![Server port, remote-access protection and network addresses](screenshots/settings-server.png)

### Buzzer settings

![Automatic buzzer playback and custom audio selection](screenshots/settings-buzzer.png)

### Team presets

![Saved teams with their colors in the Presets window](screenshots/presets-teams.png)

### Match presets

![Saved fixtures in the Presets window](screenshots/presets-matches.png)

### Match recording

![Recording controls, output folder and recent recordings](screenshots/recording.png)

### Video generator

![Recording selection, video output, frame rate and scoreboard scale controls](screenshots/video-generator.png)

</details>

## Install

Download an installer from the [latest release](../../releases/latest).
You do not need Node.js or Rust to use the packaged app.

### Windows

Run the `Scoreboard Server_x.y.z_x64-setup.exe` installer or the `.msi`.

- **SmartScreen**: the installer is not code-signed, so Windows may warn
  _"Windows protected your PC"_. If you downloaded it from this repository's
  releases, choose **More info → Run anyway** to continue.
- **Firewall**: on first launch, Windows Firewall asks for network access.
  Allow **Private networks** so phones and other computers on your LAN can
  connect.

### Linux

Download the `.AppImage` (portable, mark executable and run) or install the
`.deb` on Debian/Ubuntu:

```bash
sudo apt install ./scoreboard-server_x.y.z_amd64.deb
```

The AppImage requires the system WebKitGTK 4.1 runtime
(`libwebkit2gtk-4.1-0` on Debian/Ubuntu).

## Quick start

1. Launch **Scoreboard Server** and wait for the server badge in the status bar
   to turn green.
2. Open **Settings → Scoreboard** to set team names, colors, the period label
   and timer durations. Use the built-in Classic scoreboard or
   [design your own](#custom-scoreboard-layouts).
3. Open **Broadcast → Outputs & Sharing** and [add the scoreboard to OBS](#obs-setup)
   using the URL and size shown there.
4. Use the main window's score buttons, period controls and timer to run the
   match. OBS updates automatically.
5. To control the match from a phone, connect it to the same network and scan
   the QR code in **Outputs & Sharing**.

## Running a match

- **Scores and periods**: use `+` and `-` to adjust scores and the current half
  or period.
- **Timer**: use **Start** or **Pause** and choose a saved duration using the
  three preset buttons in the main window (default shortcuts: `Ctrl+1`, `Ctrl+2`,
  `Ctrl+3`). **Reset Timer** stops and clears only the clock. Loading a preset
  or resetting the timer while it's running asks for confirmation.
- **Reset Scoreboard**: after confirmation, clear both scores and the timer and
  return to period 1. Team settings and timer presets are kept.
- **Count down or up**: choose the direction in **Settings → Scoreboard**.
  Countdown can sound the buzzer at `00:00`. Count-up caps the displayed time
  at 99 hours, 59 minutes and 59 seconds without stopping or buzzing.
- **Rolling scores**: use **Settings → Scoreboard → Appearance → Classic score
  animation** for Classic, or set each score's animation in the Designer.
- **Presets**: use **Presets → Manage Presets…** to save teams, organize them
  into groups and create fixtures. Load a fixture from the **Presets** menu
  without clearing the score, period or timer.
- **Shortcuts**: customize the desktop controls in **Settings → Key Bindings**.

## OBS setup

1. In OBS, add a **Browser Source**.
2. In **Broadcast → Outputs & Sharing**, copy the **Local output** URL if OBS
   runs on the same PC, or reveal **LAN outputs** and copy a LAN URL if OBS
   runs on another computer. Paste it into the Browser Source.
3. Set the width and height shown in **Outputs & Sharing**: **622 × 80** for
   Classic, or the published custom layout's size. Classic has a transparent
   background; custom layouts use the background you set in the Designer.
4. Leave **Shutdown source when not visible** off to keep it connected between
   scenes. The page reconnects automatically if the connection drops.

A LAN URL looks like `http://<pc-ip>:<port>/scoreboard`, where `<pc-ip>` is the
scoreboard PC's LAN address. The port defaults to `3001` and can be changed in
**Settings → Server**. Copy the exact URL from **Outputs & Sharing**, which shows
the port the server is actually using.

### Ticker / single-value sources

To build a layout directly in OBS, add individual values as separate browser
sources. Pick a field under **Single-value outputs** in **Outputs & Sharing**,
or use a URL like `http://<pc-ip>:<port>/value/timer`. Other fields include
`teamHomeScore`, `teamAwayScore`, `half` and `teamHomeName`.

## Custom scoreboard layouts

1. Open **Broadcast → Scoreboard Designer…**. Choose **New Starter** for an
   editable scoreboard or **New Blank** to build from scratch.
2. Add live values, labels and shapes in **Elements / Layers**. Position them
   freely or group them in rows and columns. Use **Properties** to set the
   colors, fonts and output size, up to **3840 × 2160** in landscape or
   **2160 × 3840** in portrait.
3. Preview with **Sample** values or switch to **Live** to see your current
   match data. Neither mode changes the match or what OBS sees.
4. **Save** the layout to keep it in your library. Then choose **Apply** and
   confirm to put that saved version on air. OBS switches without a refresh,
   and the match keeps running.

To show team logos, choose PNG or JPEG images in **Settings → Scoreboard →
Teams**, or load a fixture with logos. Add **Home Logo** and **Away Logo**
elements to the layout to show the active teams' images.

**Save does not publish.** The app restores the last applied layout after a
restart, even if you've saved newer edits. The `/scoreboard` URL stays the
same when you apply another layout, but if its size changes, copy the new
width and height from **Outputs & Sharing** into OBS. To go back to the
built-in scoreboard, select and apply **Classic**.

See the [Designer guide](docs/features/scoreboard_designer/scoreboard-designer-editor.md)
for layout rules, editing shortcuts and preview options.

## Phone remote

1. Connect the phone to the same network as the scoreboard PC.
2. Open **Broadcast → Outputs & Sharing** and scan the QR code, or open the
   control link: `http://<pc-ip>:<port>/control?t=<token>`.
3. Use the remote's match controls. The desktop, phones and OBS stay in sync.

Treat the control link like a password: anyone with it on your network can
operate the scoreboard. Regenerate the token in **Outputs & Sharing** to
invalidate old links. Keep token protection enabled unless you trust everyone
on the network.

## Match recording & video

### Record the scoreboard

Open **Broadcast → Recording…** and start a recording. The app saves the
scoreboard state once per second, not your camera feed, audio or live layout.

- The **REC** badge in the main status bar shows that recording is active.
- Closing the recording window does **not** stop recording. Stop it from the
  recording controls when the match ends.
- Files are saved as `.sbrec` in `Documents/ScoreboardRecordings` by default;
  you can choose another folder in the recording window.
- Older `.json` recordings from the Electron app can still be opened.

### Export a transparent video

Open **Broadcast → Video Generator…**, or choose
**Generate Video from Recording…** in the recording window. Select a recording,
the scoreboard layout (Classic or a saved custom layout), the frame rate and
scale, then generate the video. Choosing a layout here does not change your
live output. The final size is shown before you start, up to 4K.

The output is a transparent WebM that you can place over match footage in OBS
or a compatible video editor. Packaged releases include the video encoder.
4K exports need several GB of free memory for the encoder.

## Troubleshooting

**OBS or the phone cannot connect.** Check that both devices are on the same
network, allow **Private networks** in Windows Firewall, and copy a fresh URL
from **Outputs & Sharing**.

**The port is not the configured one.** If the port set in **Settings → Server**
(default `3001`) is occupied, the app uses the next free port. The status bar
and **Outputs & Sharing** show the actual port.

**An old remote link no longer works.** Regenerating the access token invalidates
previous links. Scan the current QR code or copy the new control link.

**Need to reset settings?** Close the app and delete `settings.json` from its
config folder, then reopen it. This restores defaults:

- Windows: `%APPDATA%/dev.dluca.scoreboard-server`
- Linux: `~/.config/dev.dluca.scoreboard-server`

## Development

The app uses **Tauri 2, Rust, React and TypeScript**. To run from source,
install Node.js 20 (20.19+), pnpm 10, Rust stable and the
[platform prerequisites](docs/build-release.md#toolchain), then run:

```bash
pnpm install
pnpm dev
```

For video generation in development, install ffmpeg and make sure it is on
`PATH`.

- `pnpm check`: lint, Vitest unit tests, type-check, build, clippy and Rust tests.
- `pnpm bindings`: regenerate TypeScript bindings from Rust types.
- `pnpm build`: produce installer bundles.

See the [developer documentation](docs/README.md) for architecture and feature
details, the [HTTP API and WebSocket reference](docs/protocol.md) for
integrations, and the [build and release guide](docs/build-release.md) for
packaging. Known development issues, including Linux WebKit errors and Windows
test failures, are covered in [troubleshooting](docs/pitfalls.md#development-troubleshooting).
