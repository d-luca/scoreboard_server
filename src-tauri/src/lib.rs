mod bindings;
pub mod designer_lifecycle;
pub mod layouts;
mod menu;
// `pub` so the `export_bindings` integration test (tests/export_bindings.rs)
// can reach the ts-rs export surface.
pub mod net;
pub mod presets;
pub mod recording;
mod server;
pub mod settings;
pub mod state;
pub mod team_logos;
mod timer;
pub mod video;
pub mod windows;

pub use settings::{Settings, SettingsPatch};
pub use state::{AppPrefs, AppState, Shared};

use layouts::{
    LayoutCommandError, LayoutDefinition, LayoutLibrarySnapshot, LayoutMutationResult,
    SavedLayoutSelection,
};
use presets::{
    MatchPreset, MatchPresetPatch, PresetLibrary, TeamGroup, TeamGroupPatch, TeamPreset,
    TeamPresetPatch,
};
use recording::{RecentRecording, RecordingLogoAsset, RecordingStatus, RecordingStopped, Snapshot};
use settings::SettingsPatch as SettingsPatchInput;
use state::{Action, ScoreboardState, ServerInfo, ServerStatus};
use tauri::Manager;
use video::{GenerationProgress, GenerationStarted, RecordingMetadata, VideoGenerationConfig};
use windows::AppWindow;

/// Start the embedded LAN server. Exposed for the
/// `examples/serve.rs` smoke-test binary; the app calls it from `setup`.
pub async fn start_server(
    shared: Shared,
    preferred_port: u16,
) -> anyhow::Result<(u16, tauri::async_runtime::JoinHandle<()>)> {
    server::start(shared, preferred_port).await
}

#[tauri::command]
async fn sb_get_state(state: tauri::State<'_, Shared>) -> Result<ScoreboardState, String> {
    Ok(state.current().await)
}

#[tauri::command]
async fn sb_dispatch(
    action: Action,
    state: tauri::State<'_, Shared>,
) -> Result<ScoreboardState, String> {
    state
        .dispatch(action)
        .await
        .map_err(|error| error.to_string())
}

/// Run a window-manager operation on the event-loop thread and await it.
///
/// Tauri executes sync commands inline inside the WebView2 IPC callback on
/// Windows, and wry creates the window inline when already on the main
/// thread — so a sync `window_open` builds a WebView2 re-entrantly from
/// inside the browser's own event dispatch. The new webview then never
/// initializes (blank window) and the process dies. The menu handler works
/// because it already runs as a plain event-loop message. Deferring through
/// `run_on_main_thread` gives the command path the same clean context. (The
/// work cannot run directly on the command's tokio thread either:
/// `windows::open` uses `tauri::async_runtime::block_on`, which panics on a
/// runtime thread.)
async fn dispatch_window_op<F>(app: tauri::AppHandle, op: F) -> Result<(), String>
where
    F: FnOnce(&tauri::AppHandle) -> tauri::Result<()> + Send + 'static,
{
    let (tx, rx) = tokio::sync::oneshot::channel();
    let app_in_closure = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(op(&app_in_closure));
    })
    .map_err(|error| error.to_string())?;
    match rx.await {
        Ok(result) => result.map_err(|error| error.to_string()),
        Err(_) => Err("window operation was never executed".into()),
    }
}

#[tauri::command]
async fn window_open(which: AppWindow, app: tauri::AppHandle) -> Result<(), String> {
    dispatch_window_op(app, move |app| windows::open(app, which)).await
}

#[tauri::command]
async fn window_close(which: AppWindow, app: tauri::AppHandle) -> Result<(), String> {
    dispatch_window_op(app, move |app| windows::close(app, which)).await
}

/// Startup handshake: the main window stays hidden (tauri.conf.json
/// `"visible": false`) and a splash window covers the WebView-initialization
/// gap until the main window's React shell has mounted and invokes this.
/// Shows `main`, closes `splash`.
#[tauri::command]
async fn startup_ready(app: tauri::AppHandle) -> Result<(), String> {
    dispatch_window_op(app, |app| {
        if let Some(main_window) = app.get_webview_window("main") {
            main_window.show()?;
            main_window.set_focus()?;
        }
        if let Some(splash) = app.get_webview_window("splash") {
            splash.close()?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
fn window_list(app: tauri::AppHandle) -> Vec<AppWindow> {
    windows::list_open(&app)
}

#[tauri::command]
async fn server_get_info(state: tauri::State<'_, Shared>) -> Result<ServerInfo, String> {
    Ok(state.server_info().await)
}

#[tauri::command]
async fn server_get_status(state: tauri::State<'_, Shared>) -> Result<ServerStatus, String> {
    Ok(state.server_status())
}

#[tauri::command]
async fn server_regenerate_token(state: tauri::State<'_, Shared>) -> Result<ServerInfo, String> {
    Ok(state.inner().regenerate_control_token().await)
}

#[tauri::command]
async fn settings_get(state: tauri::State<'_, Shared>) -> Result<Settings, String> {
    Ok(state.settings_snapshot().await)
}

#[tauri::command]
async fn settings_set(
    patch: SettingsPatchInput,
    state: tauri::State<'_, Shared>,
) -> Result<Settings, String> {
    state
        .inner()
        .settings_set(patch)
        .await
        .map_err(|error| error.to_string())
}

/// Full preset library snapshot.
#[tauri::command]
async fn presets_get(state: tauri::State<'_, Shared>) -> Result<PresetLibrary, String> {
    Ok(state.presets_snapshot().await)
}

#[tauri::command]
async fn layouts_get(
    state: tauri::State<'_, Shared>,
) -> Result<LayoutLibrarySnapshot, LayoutCommandError> {
    Ok(state.layouts.snapshot())
}

#[tauri::command]
async fn layouts_create(
    name: String,
    definition: LayoutDefinition,
    state: tauri::State<'_, Shared>,
) -> Result<LayoutMutationResult, LayoutCommandError> {
    state.layouts.create(name, definition).await
}

#[tauri::command]
async fn layouts_save(
    id: String,
    expected_revision: u64,
    name: String,
    definition: LayoutDefinition,
    state: tauri::State<'_, Shared>,
) -> Result<LayoutMutationResult, LayoutCommandError> {
    state
        .layouts
        .save(id, expected_revision, name, definition)
        .await
}

#[tauri::command]
async fn layouts_rename(
    id: String,
    expected_revision: u64,
    name: String,
    state: tauri::State<'_, Shared>,
) -> Result<LayoutMutationResult, LayoutCommandError> {
    state.layouts.rename(id, expected_revision, name).await
}

#[tauri::command]
async fn layouts_delete(
    id: String,
    expected_revision: u64,
    state: tauri::State<'_, Shared>,
) -> Result<LayoutMutationResult, LayoutCommandError> {
    state.layouts.delete(id, expected_revision).await
}

#[tauri::command]
async fn layouts_apply(
    selection: SavedLayoutSelection,
    expected_published_revision: u64,
    state: tauri::State<'_, Shared>,
) -> Result<LayoutMutationResult, LayoutCommandError> {
    state
        .layouts
        .apply(selection, expected_published_revision)
        .await
}

#[tauri::command]
async fn layouts_recover(
    expected_recovery_token: String,
    state: tauri::State<'_, Shared>,
) -> Result<LayoutMutationResult, LayoutCommandError> {
    state.layouts.recover(expected_recovery_token).await
}

#[tauri::command]
async fn team_preset_create(
    name: String,
    color: String,
    group_id: Option<String>,
    logo_id: Option<String>,
    state: tauri::State<'_, Shared>,
) -> Result<TeamPreset, String> {
    state
        .inner()
        .team_preset_create(&name, &color, group_id.as_deref(), logo_id.as_deref())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn team_preset_update(
    id: String,
    patch: TeamPresetPatch,
    state: tauri::State<'_, Shared>,
) -> Result<TeamPreset, String> {
    state
        .inner()
        .team_preset_update(&id, patch)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn team_logo_select(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("Team logo", &["png", "jpg", "jpeg"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|error| error.to_string())?;
    team_logos::import(&app, &path).map(Some)
}

#[tauri::command]
async fn team_logo_data(app: tauri::AppHandle, id: String) -> Result<String, String> {
    Ok(team_logos::read(&app, &id)?.data_url())
}

#[tauri::command]
async fn team_preset_delete(id: String, state: tauri::State<'_, Shared>) -> Result<(), String> {
    state
        .inner()
        .team_preset_delete(&id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn team_group_create(
    name: String,
    state: tauri::State<'_, Shared>,
) -> Result<TeamGroup, String> {
    state
        .inner()
        .team_group_create(&name)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn team_group_update(
    id: String,
    patch: TeamGroupPatch,
    state: tauri::State<'_, Shared>,
) -> Result<TeamGroup, String> {
    state
        .inner()
        .team_group_update(&id, patch)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn team_group_delete(id: String, state: tauri::State<'_, Shared>) -> Result<(), String> {
    state
        .inner()
        .team_group_delete(&id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn match_preset_create(
    label: Option<String>,
    home_team_id: String,
    away_team_id: String,
    state: tauri::State<'_, Shared>,
) -> Result<MatchPreset, String> {
    state
        .inner()
        .match_preset_create(label, &home_team_id, &away_team_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn match_preset_update(
    id: String,
    patch: MatchPresetPatch,
    state: tauri::State<'_, Shared>,
) -> Result<MatchPreset, String> {
    state
        .inner()
        .match_preset_update(&id, patch)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn match_preset_delete(id: String, state: tauri::State<'_, Shared>) -> Result<(), String> {
    state
        .inner()
        .match_preset_delete(&id)
        .await
        .map_err(|error| error.to_string())
}

/// Load a fixture into `Settings`: identity only — scores, half
/// and timer are never touched.
#[tauri::command]
async fn preset_load(id: String, state: tauri::State<'_, Shared>) -> Result<Settings, String> {
    state
        .inner()
        .preset_load(&id)
        .await
        .map_err(|error| error.to_string())
}

/// Currently configured buzzer track. `path` is `null` when
/// the built-in default is in use.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BuzzerTrack {
    path: Option<String>,
    file_name: Option<String>,
}

#[tauri::command]
async fn buzzer_get_track(state: tauri::State<'_, Shared>) -> Result<BuzzerTrack, String> {
    let settings = state.settings_snapshot().await;
    Ok(BuzzerTrack {
        file_name: settings.buzzer_track_path.as_deref().map(track_file_name),
        path: settings.buzzer_track_path,
    })
}

/// Open a native file dialog and persist the selection. Audio bytes are
/// not shipped over IPC — the webview plays the file through the asset
/// protocol (`convertFileSrc`).
#[tauri::command]
async fn buzzer_select_track(
    app: tauri::AppHandle,
    state: tauri::State<'_, Shared>,
) -> Result<Option<BuzzerTrack>, String> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .add_filter("Audio", &["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac"])
        .blocking_pick_file();
    let Some(picked) = picked else {
        return Ok(None); // cancelled
    };
    let path = picked
        .into_path()
        .map_err(|error| error.to_string())?
        .to_string_lossy()
        .into_owned();
    // The configured asset-protocol scope starts empty; grant
    // the picked file so `convertFileSrc` can play it.
    if let Err(error) = app.asset_protocol_scope().allow_file(&path) {
        tracing::warn!(?error, path, "failed to grant asset scope for buzzer track");
    }
    let settings = state
        .inner()
        .settings_set(SettingsPatchInput {
            buzzer_track_path: Some(Some(path.clone())),
            ..Default::default()
        })
        .await
        .map_err(|error| error.to_string())?;
    Ok(Some(BuzzerTrack {
        file_name: settings.buzzer_track_path.as_deref().map(track_file_name),
        path: settings.buzzer_track_path,
    }))
}

#[tauri::command]
async fn buzzer_clear_track(state: tauri::State<'_, Shared>) -> Result<(), String> {
    state
        .inner()
        .settings_set(SettingsPatchInput {
            buzzer_track_path: Some(None),
            ..Default::default()
        })
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn track_file_name(path: &str) -> String {
    std::path::Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string())
}

// --- Match recording (docs/features/recording-video.md) ---

#[tauri::command]
async fn recording_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, Shared>,
) -> Result<RecordingStatus, String> {
    let dir = recording::configured_output_dir(&app, state.inner()).await;
    recording::start(state.inner(), dir).await
}

#[tauri::command]
async fn recording_stop(state: tauri::State<'_, Shared>) -> Result<RecordingStopped, String> {
    recording::stop(state.inner()).await
}

#[tauri::command]
async fn recording_status(state: tauri::State<'_, Shared>) -> Result<RecordingStatus, String> {
    Ok(recording::status(state.inner()))
}

#[tauri::command]
async fn recording_get_output_dir(
    app: tauri::AppHandle,
    state: tauri::State<'_, Shared>,
) -> Result<String, String> {
    Ok(recording::configured_output_dir(&app, state.inner())
        .await
        .to_string_lossy()
        .into_owned())
}

/// Folder picker for the recording output directory; persists the choice to
/// `settings.json`. `None` = cancelled.
#[tauri::command]
async fn recording_select_output_dir(
    app: tauri::AppHandle,
    state: tauri::State<'_, Shared>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(picked) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let dir = picked
        .into_path()
        .map_err(|error| error.to_string())?
        .to_string_lossy()
        .into_owned();
    state
        .inner()
        .settings_set(SettingsPatchInput {
            recording_output_dir: Some(Some(dir.clone())),
            ..Default::default()
        })
        .await
        .map_err(|error| error.to_string())?;
    Ok(Some(dir))
}

/// Newest `.sbrec` / legacy `.json` files in the output directory, for the
/// recording window's recent list.
#[tauri::command]
async fn recording_list_recent(
    app: tauri::AppHandle,
    state: tauri::State<'_, Shared>,
) -> Result<Vec<RecentRecording>, String> {
    let dir = recording::configured_output_dir(&app, state.inner()).await;
    Ok(recording::list_recent(&dir))
}

// --- Video generation (docs/features/recording-video.md) ---
//
// Compiled unconditionally like the recording commands (they are
// unreachable when the `video` Cargo feature gates the menu/window), so CI
// type-checks them in every configuration.

/// Parse a `.sbrec` / legacy `.json` recording for the generator window's
/// Recording File card.
#[tauri::command]
async fn video_load_recording(path: String) -> Result<RecordingMetadata, String> {
    video::load_metadata(std::path::Path::new(&path))
}

/// File picker for the input recording. `None` = cancelled.
#[tauri::command]
async fn video_select_recording(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("Scoreboard recordings", &["sbrec", "json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    picked
        .into_path()
        .map(|path| Some(path.to_string_lossy().into_owned()))
        .map_err(|error| error.to_string())
}

/// Save dialog for the WebM output, defaulting to the recording output
/// directory and `<recording name>.webm`. `None` = cancelled.
#[tauri::command]
async fn video_select_output(
    app: tauri::AppHandle,
    state: tauri::State<'_, Shared>,
    default_file_name: String,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let dir = recording::configured_output_dir(&app, state.inner()).await;
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("WebM video", &["webm"])
        .set_directory(dir)
        .set_file_name(&default_file_name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|error| error.to_string())?
        .to_string_lossy()
        .into_owned();
    // The dialog does not append the filter extension on its own.
    Ok(Some(if path.to_lowercase().ends_with(".webm") {
        path
    } else {
        format!("{path}.webm")
    }))
}

/// Validate, parse, spawn ffmpeg and start the render loop's backend.
/// The webview pulls snapshots (`video_frames`) and pushes
/// rendered batches (`video_push_frames`) after this returns.
#[tauri::command]
async fn video_generate(
    config: VideoGenerationConfig,
    app: tauri::AppHandle,
    state: tauri::State<'_, Shared>,
) -> Result<GenerationStarted, String> {
    video::generate(state.inner(), Some(&app), config)
}

/// Snapshots `[start, start + count)` for the next render batch.
#[tauri::command]
async fn video_frames(
    start: u64,
    count: u32,
    state: tauri::State<'_, Shared>,
) -> Result<Vec<Snapshot>, String> {
    video::frames(state.inner(), start, count)
}

#[tauri::command]
async fn video_logo_asset(
    id: String,
    state: tauri::State<'_, Shared>,
) -> Result<RecordingLogoAsset, String> {
    video::logo_asset(state.inner(), &id)
}

/// One rendered batch as a raw IPC body:
/// `[u32 LE start][u32 LE frame_count][frame_count × width × height × 4]`.
/// The frontend passes the `Uint8Array` as the *sole* invoke argument so
/// Tauri transfers it as `application/octet-stream` instead of expanding it
/// into a JSON number array.
#[tauri::command]
async fn video_push_frames(
    state: tauri::State<'_, Shared>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => video::push_frames(state.inner(), bytes).await,
        tauri::ipc::InvokeBody::Json(_) => {
            Err("video_push_frames expects a raw byte payload".into())
        }
    }
}

/// Cancel the active run.
#[tauri::command]
async fn video_cancel(state: tauri::State<'_, Shared>) -> Result<(), String> {
    video::cancel(state.inner())
}

/// Latest progress — seeds a freshly opened generator window.
#[tauri::command]
async fn video_progress(state: tauri::State<'_, Shared>) -> Result<GenerationProgress, String> {
    Ok(video::progress(state.inner()))
}

/// Open the video-generator window with a pre-filled recording path
/// (from the recording window). The path is stashed in state
/// and picked up by the generator on mount via `video_take_pending_recording`.
#[tauri::command]
async fn video_open_with_recording(
    path: Option<String>,
    app: tauri::AppHandle,
    state: tauri::State<'_, Shared>,
) -> Result<(), String> {
    *state
        .video_pending_recording
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = path;
    dispatch_window_op(app, move |app| {
        windows::open(app, AppWindow::VideoGenerator)
    })
    .await
}

/// Take the pending pre-fill path (one-shot).
#[tauri::command]
async fn video_take_pending_recording(
    state: tauri::State<'_, Shared>,
) -> Result<Option<String>, String> {
    Ok(state
        .video_pending_recording
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take())
}

/// Windows first-run firewall explainer: the first `0.0.0.0`
/// bind raises the Windows Firewall prompt, and choosing the wrong network
/// profile silently breaks OBS/phone access. Explain once, then persist the
/// acknowledgement. The app never touches firewall rules itself.
#[cfg(target_os = "windows")]
fn firewall_notice(app: &tauri::AppHandle) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

    app.dialog()
        .message(
            "Scoreboard Server runs a local web server so OBS and phones on your \
             network can reach the scoreboard.\n\nWindows Firewall may ask for \
             permission the first time the server starts. Select \"Private \
             networks\" and allow access — otherwise OBS browser sources and the \
             phone remote on your local network will not connect.",
        )
        .title("Allow network access")
        .kind(MessageDialogKind::Info)
        .blocking_show();

    let shared = app.state::<Shared>().inner().clone();
    tauri::async_runtime::spawn(async move {
        let result = shared
            .settings_set(SettingsPatchInput {
                firewall_notice_shown: Some(true),
                ..Default::default()
            })
            .await;
        if let Err(error) = result {
            tracing::warn!(?error, "failed to persist firewall notice acknowledgement");
        }
    });
}

/// No-op on platforms without a per-app firewall prompt.
#[cfg(not(target_os = "windows"))]
fn firewall_notice(_app: &tauri::AppHandle) {}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let settings = settings::load(app.handle());
            let prefs = AppPrefs::load(app.handle());
            let presets = presets::load(app.handle());
            let layouts = layouts::LayoutService::load(app.handle());
            let server_port = settings.server_port;

            // Re-grant the asset scope for a persisted custom buzzer track
            // (grants are per-session; the configured scope starts empty).
            if let Some(track) = settings.buzzer_track_path.as_deref() {
                if let Err(error) = app.asset_protocol_scope().allow_file(track) {
                    tracing::warn!(
                        ?error,
                        track,
                        "failed to grant asset scope for buzzer track"
                    );
                }
            }
            // Windows first-run firewall explainer.
            let show_firewall_notice =
                cfg!(target_os = "windows") && !settings.firewall_notice_shown;

            let shared = AppState::with_prefs(prefs, settings, presets, layouts);
            shared.attach_app(app.handle().clone());
            app.manage(shared);
            app.manage(designer_lifecycle::DesignerCloseCoordinator::default());

            // Rebuild the native menu whenever a menu-rendered value changes:
            // the preset library or a timer loadout (debounced, main-thread
            // only).
            menu::spawn_menu_rebuilder(app.handle(), app.state::<Shared>().inner().clone());

            // Splash window: a tiny static page (no JS bundle) that covers
            // the gap while the main window's WebView initializes. Closed by
            // the `startup_ready` command once the main window has mounted.
            tauri::WebviewWindowBuilder::new(
                app,
                "splash",
                tauri::WebviewUrl::App("/pages/splash.html".into()),
            )
            .title("Scoreboard Server")
            .inner_size(300.0, 180.0)
            .resizable(false)
            .decorations(false)
            .always_on_top(true)
            .center()
            .build()?;

            // Native menu bar on the main window only — never `app.set_menu`,
            // or the frameless overlay windows grow a menu bar [RISK].
            let menu = menu::build(app.handle())?;
            if let Some(main_window) = app.get_webview_window("main") {
                main_window.set_menu(menu)?;

                // Restore the main window's saved geometry (clamped to a
                // visible monitor) and persist changes, same as feature
                // windows.
                windows::wire_main_window(app.handle(), &main_window);

                // Stays hidden until the frontend invokes `startup_ready`.
            }

            // Embedded LAN server. The bound port is published
            // as `server:status` / `server:info` once known.
            let shared_for_server = app.state::<Shared>().inner().clone();
            tauri::async_runtime::spawn(async move {
                match server::start(shared_for_server.clone(), server_port).await {
                    Ok((port, handle)) => {
                        shared_for_server.register_server_task(handle).await;
                        shared_for_server.set_server_port(port).await;
                    }
                    Err(error) => tracing::error!(?error, "HTTP server failed to start"),
                }
            });

            if show_firewall_notice {
                firewall_notice(app.handle());
            }
            Ok(())
        })
        .on_menu_event(menu::on_menu_event)
        .on_window_event(designer_lifecycle::on_window_event)
        .invoke_handler(tauri::generate_handler![
            sb_get_state,
            sb_dispatch,
            window_open,
            window_close,
            window_list,
            startup_ready,
            server_get_info,
            server_get_status,
            server_regenerate_token,
            settings_get,
            settings_set,
            presets_get,
            layouts_get,
            layouts_create,
            layouts_save,
            layouts_rename,
            layouts_delete,
            layouts_apply,
            layouts_recover,
            designer_lifecycle::designer_ready,
            designer_lifecycle::designer_close_prompt_opened,
            designer_lifecycle::designer_resolve_close,
            team_preset_create,
            team_preset_update,
            team_logo_select,
            team_logo_data,
            team_preset_delete,
            team_group_create,
            team_group_update,
            team_group_delete,
            match_preset_create,
            match_preset_update,
            match_preset_delete,
            preset_load,
            buzzer_get_track,
            buzzer_select_track,
            buzzer_clear_track,
            recording_start,
            recording_stop,
            recording_status,
            recording_get_output_dir,
            recording_select_output_dir,
            recording_list_recent,
            video_load_recording,
            video_select_recording,
            video_select_output,
            video_generate,
            video_frames,
            video_logo_asset,
            video_push_frames,
            video_cancel,
            video_progress,
            video_open_with_recording,
            video_take_pending_recording,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(designer_lifecycle::on_run_event);
}
