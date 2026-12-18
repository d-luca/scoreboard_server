//! Single source of truth for the scoreboard domain (see docs/architecture.md).
//!
//! Every mutation in the entire program goes through [`AppState::dispatch`].
//! Commands, the WS handler, the REST handler, the hotkey handler and the
//! timer engine all call it.

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::sync::OnceLock;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{broadcast, Mutex, RwLock};
use ts_rs::TS;

use crate::layouts::{LayoutService, LayoutServiceEvent, PublishedLayoutSnapshot};
use crate::net::{self, LanAddress};
use crate::presets::{
    self, MatchPreset, MatchPresetPatch, PresetLibrary, TeamGroup, TeamGroupPatch, TeamPreset,
    TeamPresetPatch,
};
use crate::server::auth::{self, Authorization};
use crate::settings::{self, Settings, SettingsPatch};
use crate::timer::TimerEngine;
use crate::windows::AppWindow;

pub const MAX_NAME_LEN: usize = 32;
pub const MAX_PREFIX_LEN: usize = 24;
pub const MAX_LOADOUT_SECS: u32 = 359_999; // 99:59:59
/// Hard ceiling for the count-up timer; it freezes there and keeps running.
pub const MAX_TIMER_SECS: u32 = MAX_LOADOUT_SECS;

/// Whether the timer counts down to zero (buzzer at 0) or up from zero
/// (frozen at the [`MAX_TIMER_SECS`] cap, no buzzer).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export_to = "../../src/bindings/")]
pub enum TimerDirection {
    Down,
    Up,
}

#[derive(Debug, thiserror::Error)]
pub enum DomainError {
    #[error("validation failed: {0}")]
    Validation(String),
}

/// Broadcast channel capacity for [`ServerEvent`]s.
const EVENT_CHANNEL_CAPACITY: usize = 64;

#[derive(Clone, Debug)]
pub enum ServerEvent {
    State(ScoreboardState),
    TimerFinished,
    Buzzer,
    /// The control secret changed. The payload is a non-secret generation
    /// number used to revoke already-connected authorized WebSockets.
    ControlTokenRegenerated(u64),
    /// A feature window was opened or closed. Payload is the
    /// window label; emitted to all windows as `window:opened` /
    /// `window:closed`.
    Window(AppWindow, bool),
    /// Settings were updated (`settings:changed`).
    Settings(Settings),
    /// The preset library changed (`presets:changed`). Also the
    /// single trigger for rebuilding the native `Presets` menu.
    Presets(PresetLibrary),
    /// Full public frozen selection; never contains the private library or storage status.
    PublishedLayout(PublishedLayoutSnapshot),
}

/// Geometry of one window, persisted in `window-geometry.json` under the
/// window label.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub scale_factor: f64,
}

impl WindowGeometry {
    pub fn logical_size(self) -> Option<tauri::LogicalSize<f64>> {
        (self.scale_factor.is_finite()
            && self.scale_factor > 0.0
            && self.width > 0
            && self.height > 0)
            .then(|| {
                tauri::PhysicalSize::new(self.width, self.height).to_logical(self.scale_factor)
            })
    }
}

/// Small persisted app preferences. Written atomically (tmp + rename) and
/// debounced by the callers that mutate it frequently (window moves).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppPrefs {
    pub window_geometry: std::collections::HashMap<String, WindowGeometry>,
    pub zoom_levels: std::collections::HashMap<String, f64>,
}

impl AppPrefs {
    /// Load from the app config dir; missing or corrupt file yields defaults
    /// (a corrupt file is renamed aside so it is not lost).
    pub fn load(app: &AppHandle) -> Self {
        let path = Self::path(app);
        let Ok(raw) = std::fs::read_to_string(&path) else {
            return Self::default();
        };
        match serde_json::from_str::<Self>(&raw) {
            Ok(prefs) => prefs,
            Err(error) => {
                let backup = path.with_extension("corrupt.json");
                tracing::warn!(
                    ?error,
                    ?backup,
                    "window-geometry.json is corrupt; resetting"
                );
                let _ = std::fs::rename(&path, backup);
                Self::default()
            }
        }
    }

    pub fn save(&self, app: &AppHandle) {
        let path = Self::path(app);
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let tmp = path.with_extension("tmp");
        match serde_json::to_string_pretty(self) {
            Ok(json) => {
                if std::fs::write(&tmp, json).is_ok() {
                    let _ = std::fs::rename(&tmp, &path);
                }
            }
            Err(error) => tracing::warn!(?error, "failed to serialize app prefs"),
        }
    }

    fn path(app: &AppHandle) -> std::path::PathBuf {
        app.path()
            .app_config_dir()
            .unwrap_or_else(|_| std::path::PathBuf::from("."))
            .join("window-geometry.json")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export_to = "../../src/bindings/")]
pub struct ScoreboardState {
    pub team_home_name: String,
    pub team_away_name: String,
    pub team_home_score: u32,
    pub team_away_score: u32,
    pub team_home_color: String,
    pub team_away_color: String,
    pub team_home_logo_id: Option<String>,
    pub team_away_logo_id: Option<String>,
    /// Seconds shown on the board: remaining when counting down, elapsed
    /// when counting up.
    pub timer: u32,
    pub half: u32,
    pub half_prefix: String,
    /// Reserved; unimplemented.
    pub event_logo: Option<String>,
    /// Read-only for clients; only the timer engine sets it.
    pub is_timer_running: bool,
    /// Read-only for clients; mutated only via [`Action::TimerSetDirection`]
    /// (which pauses first) so the running engine can never desync.
    pub timer_direction: TimerDirection,
    pub timer_loadout1: u32,
    pub timer_loadout2: u32,
    pub timer_loadout3: u32,
    /// Monotonic, bumped on every mutation. Never exposed in the UI.
    #[ts(type = "number")]
    pub revision: u64,
}

impl Default for ScoreboardState {
    fn default() -> Self {
        Self {
            team_home_name: "HOME".into(),
            team_away_name: "AWAY".into(),
            team_home_score: 0,
            team_away_score: 0,
            team_home_color: "#00ff00".into(),
            team_away_color: "#ff0000".into(),
            team_home_logo_id: None,
            team_away_logo_id: None,
            timer: 0,
            half: 1,
            half_prefix: "PERIODO".into(),
            event_logo: None,
            is_timer_running: false,
            timer_direction: TimerDirection::Down,
            timer_loadout1: 900,
            timer_loadout2: 2700,
            timer_loadout3: 1200,
            revision: 0,
        }
    }
}

/// Partial update. Every field except `is_timer_running`, `timer_direction`
/// and `revision` (both engine-owned, set only via dedicated actions).
///
/// `deny_unknown_fields` is deliberate: the Electron server silently swallowed
/// typos in `POST /api/scoreboard`. Return 400 with the offending field.
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
#[ts(export_to = "../../src/bindings/")]
pub struct ScoreboardPatch {
    #[ts(optional)]
    pub team_home_name: Option<String>,
    #[ts(optional)]
    pub team_away_name: Option<String>,
    #[ts(optional)]
    pub team_home_score: Option<u32>,
    #[ts(optional)]
    pub team_away_score: Option<u32>,
    #[ts(optional)]
    pub team_home_color: Option<String>,
    #[ts(optional)]
    pub team_away_color: Option<String>,
    #[serde(default, deserialize_with = "deserialize_nullable_logo_id")]
    #[ts(optional, type = "string | null")]
    pub team_home_logo_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_nullable_logo_id")]
    #[ts(optional, type = "string | null")]
    pub team_away_logo_id: Option<Option<String>>,
    /// Routed to `Action::TimerSet`, never written directly — otherwise a
    /// patch would silently desync the running engine.
    #[ts(optional)]
    pub timer: Option<u32>,
    #[ts(optional)]
    pub half: Option<u32>,
    #[ts(optional)]
    pub half_prefix: Option<String>,
    #[ts(optional)]
    pub event_logo: Option<String>,
    #[ts(optional)]
    pub timer_loadout1: Option<u32>,
    #[ts(optional)]
    pub timer_loadout2: Option<u32>,
    #[ts(optional)]
    pub timer_loadout3: Option<u32>,
}

fn deserialize_nullable_logo_id<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(Some)
}

/// One enum drives local commands, hotkeys and WS commands. Adding a feature
/// means adding a variant, and the compiler finds every place that must
/// handle it.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "action", content = "data", rename_all = "kebab-case")]
#[ts(export_to = "../../src/bindings/")]
pub enum Action {
    Patch(Box<ScoreboardPatch>),
    ScoreHomeInc,
    ScoreHomeDec,
    ScoreAwayInc,
    ScoreAwayDec,
    HalfInc,
    HalfDec,
    TimerStart,
    TimerPause,
    TimerStop,
    TimerSet {
        seconds: u32,
    },
    /// Replaces the four Electron inc/dec second/minute commands.
    TimerAdjust {
        delta: i32,
    },
    /// 1 | 2 | 3 — loadout resolution lives server-side.
    TimerLoadout {
        slot: u8,
    },
    /// Flip countdown/count-up. The engine pauses first and keeps the
    /// displayed value; settings mirror it via `settings_set`.
    TimerSetDirection {
        direction: TimerDirection,
    },
    BuzzerPlay,
    Reset,
}

/// Lightweight, frequently-changing server counters for the status bar.
/// Emitted as `server:status`, coalesced to 2 Hz.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export_to = "../../src/bindings/")]
pub struct ServerStatus {
    pub running: bool,
    pub port: u16,
    /// Currently connected **external** WebSocket clients (OBS sources,
    /// phones, remote dashboards). In-app connections — the Outputs window's
    /// scoreboard-preview iframe — are excluded so the gauge reflects real
    /// LAN viewers, not app plumbing.
    pub ws_clients: u32,
    /// Connected WebSocket clients currently permitted to send commands.
    pub authorized_clients: u32,
    /// [OPTIONAL] Overlay mode; always false, the overlay is not implemented.
    pub overlay_active: bool,
    /// [OPTIONAL] Match recording.
    pub recording_active: bool,
    /// [OPTIONAL] Elapsed recording seconds.
    #[ts(type = "number")]
    pub recording_seconds: u64,
}

/// Heavy server description for the Outputs window: carries
/// the LAN URLs and changes rarely. Emitted as `server:info`.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export_to = "../../src/bindings/")]
pub struct ServerInfo {
    pub running: bool,
    pub port: u16,
    pub addresses: Vec<LanAddress>,
    /// `http://<lan-ip>:<port>/scoreboard` for the first LAN address.
    pub scoreboard_url: String,
    /// `http://localhost:<port>/scoreboard`.
    pub local_url: String,
    /// Token-bearing LAN URL used by the remote-control QR code.
    pub control_url: String,
    /// Inline SVG encoding [`Self::control_url`].
    pub control_qr_svg: String,
    /// Mirrors `settings.require_control_token`.
    pub token_required: bool,
}

struct ControlToken {
    value: String,
    generation: u64,
}

pub struct AppState {
    pub scoreboard: RwLock<ScoreboardState>,
    /// Persisted application settings. Mutations go through
    /// [`AppState::settings_set`].
    pub settings: RwLock<Settings>,
    /// Team & match preset library. Mutations go through the
    /// `*_preset_*` methods; loading one goes through [`AppState::preset_load`].
    pub presets: RwLock<PresetLibrary>,
    pub layouts: LayoutService,
    pub timer: Mutex<TimerEngine>,
    pub events: broadcast::Sender<ServerEvent>,
    /// Persisted window geometry + zoom levels.
    pub prefs: RwLock<AppPrefs>,
    /// Port the HTTP server actually bound (0 until it is up).
    pub server_port: AtomicU32,
    /// Currently connected WebSocket clients.
    pub ws_clients: AtomicU32,
    /// Connected WebSocket clients currently permitted to send commands.
    pub authorized_clients: AtomicU32,
    /// Startup-generated (or pinned) control secret and its revocation
    /// generation.
    control_token: std::sync::RwLock<ControlToken>,
    /// Commands take a read guard; regeneration takes the write guard so no
    /// old authorization can race rotation and mutate after it returns.
    control_mutation_gate: RwLock<()>,
    /// Last emitted `server:status`, to suppress redundant emissions.
    last_status: Mutex<Option<ServerStatus>>,
    /// Active match-recording session; `None` when idle.
    /// std mutex, never held across an `.await` — same discipline as
    /// `control_token`.
    pub recording: std::sync::Mutex<Option<crate::recording::RecordingSession>>,
    /// Active video-generation session; `None` when idle.
    /// Same std-mutex discipline as `recording`.
    pub video: std::sync::Mutex<Option<crate::video::VideoSession>>,
    /// Last emitted `video:progress`; seeds a freshly opened generator
    /// window via the `video_progress` command.
    pub video_progress: std::sync::Mutex<crate::video::GenerationProgress>,
    /// Recording path handed from the recording window to the next opened
    /// video-generator window.
    pub video_pending_recording: std::sync::Mutex<Option<String>>,
    /// Handle of the running HTTP server task, so a port change can restart
    /// it.
    server_task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    /// Number of in-flight `set_timer_and_publish` / state writes queued
    /// behind a settings save; used only to serialize persistence debounces.
    settings_save_serial: AtomicU64,
    /// Serializes the debounced `presets.json` saves, like
    /// `settings_save_serial` does for settings.
    presets_save_serial: AtomicU64,
    /// Set once during setup. Tests never set it, so emits are no-ops there.
    pub app: OnceLock<AppHandle>,
}

pub type Shared = Arc<AppState>;

impl AppState {
    /// Used by tests; the app uses [`AppState::with_prefs`].
    #[cfg(test)]
    pub fn new() -> Shared {
        Self::build(
            Settings::default(),
            AppPrefs::default(),
            PresetLibrary::empty(),
            Self::test_layouts(),
        )
    }

    /// Test helper when a specific settings value is needed.
    #[cfg(test)]
    pub fn with_settings(settings: Settings, prefs: AppPrefs) -> Shared {
        Self::build(
            settings,
            prefs,
            PresetLibrary::empty(),
            Self::test_layouts(),
        )
    }

    /// Test helper when a specific preset library is needed.
    #[cfg(test)]
    pub fn with_presets(presets: PresetLibrary) -> Shared {
        Self::build(
            Settings::default(),
            AppPrefs::default(),
            presets,
            Self::test_layouts(),
        )
    }

    #[cfg(test)]
    fn test_layouts() -> LayoutService {
        LayoutService::load_from(
            std::env::temp_dir().join(format!("sb-layouts-test-{}.json", uuid::Uuid::new_v4())),
        )
    }

    /// Production constructor (called from `setup` in lib.rs).
    pub fn with_prefs(
        prefs: AppPrefs,
        settings: Settings,
        presets: PresetLibrary,
        layouts: LayoutService,
    ) -> Shared {
        Self::build(settings, prefs, presets, layouts)
    }

    fn build(
        settings: Settings,
        prefs: AppPrefs,
        presets: PresetLibrary,
        layouts: LayoutService,
    ) -> Shared {
        let (events, _rx) = broadcast::channel(EVENT_CHANNEL_CAPACITY);
        // Pinned tokens survive restarts; otherwise a fresh
        // 128-bit token is generated every launch.
        let initial_token = settings
            .pinned_control_token
            .clone()
            .filter(|token| token.len() == auth::TOKEN_HEX_LEN)
            .unwrap_or_else(auth::generate_token);
        // The engine direction must match the persisted setting: the
        // scoreboard already shows it (via `seed_scoreboard`), so a
        // hardcoded default would make the UI say "count up" while the
        // engine counts down.
        let timer_direction = settings.timer_direction;
        let shared = Arc::new(AppState {
            scoreboard: RwLock::new(settings::seed_scoreboard(&settings)),
            settings: RwLock::new(settings),
            presets: RwLock::new(presets),
            layouts,
            timer: Mutex::new(TimerEngine::with_direction(timer_direction)),
            events,
            prefs: RwLock::new(prefs),
            server_port: AtomicU32::new(0),
            ws_clients: AtomicU32::new(0),
            authorized_clients: AtomicU32::new(0),
            control_token: std::sync::RwLock::new(ControlToken {
                value: initial_token,
                generation: 0,
            }),
            control_mutation_gate: RwLock::new(()),
            last_status: Mutex::new(None),
            recording: std::sync::Mutex::new(None),
            video: std::sync::Mutex::new(None),
            video_progress: std::sync::Mutex::new(crate::video::GenerationProgress::idle()),
            video_pending_recording: std::sync::Mutex::new(None),
            server_task: Mutex::new(None),
            settings_save_serial: AtomicU64::new(0),
            presets_save_serial: AtomicU64::new(0),
            app: OnceLock::new(),
        });
        let weak = Arc::downgrade(&shared);
        shared.layouts.set_notifier(move |event| {
            if let Some(shared) = weak.upgrade() {
                shared.publish_layout_event(event);
            }
        });
        shared
    }

    pub fn attach_app(&self, app: AppHandle) {
        let _ = self.app.set(app);
        let status = self.layouts.snapshot().storage_status;
        if status.state == crate::layouts::LayoutStorageState::Blocked {
            self.publish_layout_event(LayoutServiceEvent::StorageWarning(status));
        }
    }

    fn publish_layout_event(&self, event: LayoutServiceEvent) {
        if let LayoutServiceEvent::Published(snapshot) = event {
            self.publish(ServerEvent::PublishedLayout(snapshot));
            return;
        }
        if let Some(app) = self.app.get() {
            let result = match event {
                LayoutServiceEvent::LibraryChanged(change) => {
                    app.emit("layouts:library-changed", change)
                }
                LayoutServiceEvent::StorageWarning(status) => {
                    app.emit("layouts:storage-warning", status)
                }
                LayoutServiceEvent::Published(_) => unreachable!(),
            };
            if let Err(error) = result {
                tracing::warn!(
                    ?error,
                    "cannot emit layout notification; consumers must reload"
                );
            }
        }
    }

    pub async fn current(&self) -> ScoreboardState {
        self.scoreboard.read().await.clone()
    }

    /// Record a window's geometry; the caller debounces and persists.
    pub async fn remember_geometry(&self, label: &str, geometry: WindowGeometry) {
        self.prefs
            .write()
            .await
            .window_geometry
            .insert(label.to_string(), geometry);
    }

    pub async fn geometry_for(&self, label: &str) -> Option<WindowGeometry> {
        self.prefs.read().await.window_geometry.get(label).copied()
    }

    /// Persist a window's zoom level and return the clamped value applied.
    pub async fn set_zoom(&self, label: &str, zoom: f64) -> f64 {
        let zoom = zoom.clamp(0.5, 2.0);
        self.prefs
            .write()
            .await
            .zoom_levels
            .insert(label.to_string(), zoom);
        zoom
    }

    pub async fn zoom_for(&self, label: &str) -> f64 {
        self.prefs
            .read()
            .await
            .zoom_levels
            .get(label)
            .copied()
            .unwrap_or(1.0)
    }

    pub async fn persist_prefs(&self) {
        let prefs = self.prefs.read().await.clone();
        if let Some(app) = self.app.get() {
            prefs.save(app);
        }
    }

    #[cfg(test)]
    pub fn subscribe(&self) -> broadcast::Receiver<ServerEvent> {
        self.events.subscribe()
    }

    /// Snapshot of the live server counters.
    pub fn server_status(&self) -> ServerStatus {
        let port = self.server_port.load(Ordering::Relaxed);
        let recording = self
            .recording
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        ServerStatus {
            running: port != 0,
            port: u16::try_from(port).unwrap_or(0),
            ws_clients: self.ws_clients.load(Ordering::Relaxed),
            authorized_clients: self.authorized_clients.load(Ordering::Relaxed),
            overlay_active: false,
            recording_active: recording.is_some(),
            recording_seconds: recording
                .as_ref()
                .map_or(0, |session| session.duration_secs()),
        }
    }

    /// Record the bound port and announce it (`server:status` +
    /// `server:info`). Called once by the server task after binding.
    pub async fn set_server_port(self: &Arc<Self>, port: u16) {
        self.server_port.store(u32::from(port), Ordering::Relaxed);
        self.publish_server_status().await;
        self.publish_server_info().await;
    }

    /// Bump the connected-client gauges and republish `server:status`.
    /// Authentication registration is serialized with token replacement so an
    /// stale handshake cannot increment the new generation's gauge.
    ///
    /// `internal` clients (e.g. the app's own scoreboard-preview iframe) do
    /// not count toward `ws_clients` — they are app plumbing, not external
    /// viewers — but they still get state and authorization treatment.
    pub async fn ws_client_connected(
        self: &Arc<Self>,
        authorization: Option<Authorization>,
        internal: bool,
    ) -> Option<Authorization> {
        if !internal {
            self.ws_clients.fetch_add(1, Ordering::Relaxed);
        }
        let authorization = {
            let token = self
                .control_token
                .read()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let current =
                authorization.filter(|candidate| token.generation == candidate.generation());
            if current.is_some() {
                self.authorized_clients.fetch_add(1, Ordering::Relaxed);
            }
            current
        };
        self.publish_server_status().await;
        authorization
    }

    pub async fn ws_client_deauthorized(self: &Arc<Self>, authorization: Authorization) {
        self.decrement_authorized_if_current(authorization);
        self.publish_server_status().await;
    }

    /// Mirror of [`ws_client_connected`]: only external clients ever touched
    /// the `ws_clients` gauge, so only they may decrement it.
    pub async fn ws_client_disconnected(
        self: &Arc<Self>,
        authorization: Option<Authorization>,
        internal: bool,
    ) {
        if !internal {
            decrement_gauge(&self.ws_clients);
        }
        if let Some(authorization) = authorization {
            self.decrement_authorized_if_current(authorization);
        }
        self.publish_server_status().await;
    }

    fn decrement_authorized_if_current(&self, authorization: Authorization) {
        let token = self
            .control_token
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if token.generation == authorization.generation() {
            decrement_gauge(&self.authorized_clients);
        }
    }

    /// Emit `server:status` if it changed since the last emission. A
    /// debounce task coalesces bursts (connect storms) to 2 Hz.
    pub async fn publish_server_status(self: &Arc<Self>) {
        let status = self.server_status();
        let changed = {
            let mut last = self.last_status.lock().await;
            if last.as_ref() == Some(&status) {
                false
            } else {
                *last = Some(status.clone());
                true
            }
        };
        if changed {
            self.emit_app("server:status", status);
        }
        self.spawn_status_debounce();
    }

    /// After 500 ms of quiet, re-check whether the last emitted status is
    /// still current and emit if not. This bounds the emission rate of
    /// connect/disconnect storms without dropping the final state.
    fn spawn_status_debounce(self: &Arc<Self>) {
        if self.app.get().is_none() {
            return;
        }
        let shared = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let status = shared.server_status();
            let changed = {
                let mut last = shared.last_status.lock().await;
                if last.as_ref() == Some(&status) {
                    false
                } else {
                    *last = Some(status.clone());
                    true
                }
            };
            if changed {
                shared.emit_app("server:status", status);
            }
        });
    }

    /// Heavy server description for the Outputs window.
    pub async fn server_info(&self) -> ServerInfo {
        let status = self.server_status();
        let token_required = self.settings.read().await.require_control_token;
        let addresses = net::lan_addresses();
        let host = addresses
            .first()
            .map(|entry| entry.address.as_str())
            .unwrap_or("127.0.0.1");
        let (token, _) = self.control_token_snapshot();
        let control_url = format!("http://{host}:{}/control?t={token}", status.port);
        let control_qr_svg = if token_required {
            auth::qr_svg(&control_url)
        } else {
            String::new()
        };
        ServerInfo {
            running: status.running,
            port: status.port,
            scoreboard_url: format!("http://{host}:{}/scoreboard", status.port),
            local_url: format!("http://localhost:{}/scoreboard", status.port),
            control_url,
            control_qr_svg,
            token_required,
            addresses,
        }
    }

    pub(crate) fn control_token_snapshot(&self) -> (String, u64) {
        let token = self
            .control_token
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        (token.value.clone(), token.generation)
    }

    pub(crate) fn authorization_is_current(&self, authorization: Authorization) -> bool {
        let token = self
            .control_token
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        token.generation == authorization.generation()
    }

    /// Replace the control secret, revoke old socket authorization, and
    /// publish the newly generated sharing information.
    pub async fn regenerate_control_token(self: &Arc<Self>) -> ServerInfo {
        let generation = {
            let _mutation_guard = self.control_mutation_gate.write().await;
            let mut token = self
                .control_token
                .write()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            token.value = auth::generate_token();
            token.generation = token
                .generation
                .checked_add(1)
                .expect("control token generation overflow");
            self.authorized_clients.store(0, Ordering::Relaxed);
            token.generation
        };
        self.publish(ServerEvent::ControlTokenRegenerated(generation));
        self.publish_server_status().await;
        self.publish_server_info().await;
        self.server_info().await
    }

    /// Current settings snapshot (`settings_get`).
    pub async fn settings_snapshot(&self) -> Settings {
        self.settings.read().await.clone()
    }

    /// Apply a `SettingsPatch`, persist, and project identity fields onto the
    /// live scoreboard so the main window and OBS update immediately — with
    /// no Save button.
    pub async fn settings_set(
        self: &Arc<Self>,
        patch: SettingsPatch,
    ) -> Result<Settings, DomainError> {
        // Whether the HTTP server must be restarted to honour a new port.
        let port_changed = patch.server_port.is_some();
        // Whether the token policy flipped (affects the emitted QR/URLs).
        let token_policy_changed = patch.require_control_token.is_some();
        // Direction is engine-owned: route it so a running timer pauses and
        // keeps its value instead of silently flipping underneath.
        let direction = patch.timer_direction;

        let (updated, identity_changed) = {
            let mut settings = self.settings.write().await;
            let identity_changed = patch.team_home_name.is_some()
                || patch.team_away_name.is_some()
                || patch.team_home_color.is_some()
                || patch.team_away_color.is_some()
                || patch.team_home_logo_id.is_some()
                || patch.team_away_logo_id.is_some()
                || patch.half_prefix.is_some()
                || patch.timer_loadouts.is_some();
            settings::apply_patch(&mut settings, patch).map_err(DomainError::Validation)?;
            (settings.clone(), identity_changed)
        };

        if identity_changed {
            let snapshot = {
                let mut sb = self.scoreboard.write().await;
                settings::apply_to_scoreboard(&updated, &mut sb);
                sb.revision += 1;
                sb.clone()
            };
            self.publish(ServerEvent::State(snapshot));
        }

        if let Some(direction) = direction {
            let snapshot = {
                let mut sb = self.scoreboard.write().await;
                self.timer.lock().await.apply(
                    self,
                    &mut sb,
                    &Action::TimerSetDirection { direction },
                );
                sb.revision += 1;
                sb.clone()
            };
            self.publish(ServerEvent::State(snapshot));
        }

        // Persist (debounced — typing a team name saves 500 ms after the
        // last keystroke, not on every keystroke).
        self.schedule_settings_save();

        self.publish(ServerEvent::Settings(updated.clone()));

        if token_policy_changed {
            self.publish_server_info().await;
        }
        if port_changed {
            self.restart_server(updated.server_port).await;
        }
        Ok(updated)
    }

    /// Debounced settings persistence: coalesces rapid UI edits (typing a
    /// team name) into one atomic write 500 ms after the last edit.
    fn schedule_settings_save(self: &Arc<Self>) {
        let serial = self.settings_save_serial.fetch_add(1, Ordering::Relaxed) + 1;
        let shared = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            if shared.settings_save_serial.load(Ordering::Relaxed) != serial {
                return; // a newer edit superseded this save
            }
            let settings = shared.settings.read().await.clone();
            if let Some(app) = shared.app.get() {
                if let Err(error) = settings::save(app, &settings) {
                    tracing::warn!(?error, "failed to save settings.json");
                }
            }
        });
    }

    /// Record the running server's task so a port change can stop it.
    pub async fn register_server_task(&self, handle: tauri::async_runtime::JoinHandle<()>) {
        let mut slot = self.server_task.lock().await;
        if let Some(previous) = slot.replace(handle) {
            previous.abort();
        }
    }

    /// Current preset library snapshot (`presets_get`).
    pub async fn presets_snapshot(&self) -> PresetLibrary {
        self.presets.read().await.clone()
    }

    pub async fn team_preset_create(
        self: &Arc<Self>,
        name: &str,
        color: &str,
        group_id: Option<&str>,
        logo_id: Option<&str>,
    ) -> Result<TeamPreset, DomainError> {
        let (team, library) = {
            let mut presets = self.presets.write().await;
            let team = presets::create_team(&mut presets, name, color, group_id, logo_id)?;
            (team, presets.clone())
        };
        self.after_presets_mutation(library);
        Ok(team)
    }

    pub async fn team_group_create(self: &Arc<Self>, name: &str) -> Result<TeamGroup, DomainError> {
        let (group, library) = {
            let mut presets = self.presets.write().await;
            let group = presets::create_group(&mut presets, name)?;
            (group, presets.clone())
        };
        self.after_presets_mutation(library);
        Ok(group)
    }

    pub async fn team_group_update(
        self: &Arc<Self>,
        id: &str,
        patch: TeamGroupPatch,
    ) -> Result<TeamGroup, DomainError> {
        let (group, library) = {
            let mut presets = self.presets.write().await;
            let group = presets::update_group(&mut presets, id, patch)?;
            (group, presets.clone())
        };
        self.after_presets_mutation(library);
        Ok(group)
    }

    pub async fn team_group_delete(self: &Arc<Self>, id: &str) -> Result<(), DomainError> {
        let library = {
            let mut presets = self.presets.write().await;
            presets::delete_group(&mut presets, id)?;
            presets.clone()
        };
        self.after_presets_mutation(library);
        Ok(())
    }

    pub async fn team_preset_update(
        self: &Arc<Self>,
        id: &str,
        patch: TeamPresetPatch,
    ) -> Result<TeamPreset, DomainError> {
        let (team, library) = {
            let mut presets = self.presets.write().await;
            let team = presets::update_team(&mut presets, id, patch)?;
            (team, presets.clone())
        };
        self.after_presets_mutation(library);
        Ok(team)
    }

    /// Blocked while any fixture references the team; the error names the
    /// blocking fixtures.
    pub async fn team_preset_delete(self: &Arc<Self>, id: &str) -> Result<(), DomainError> {
        let library = {
            let mut presets = self.presets.write().await;
            presets::delete_team(&mut presets, id)?;
            presets.clone()
        };
        self.after_presets_mutation(library);
        Ok(())
    }

    pub async fn match_preset_create(
        self: &Arc<Self>,
        label: Option<String>,
        home_team_id: &str,
        away_team_id: &str,
    ) -> Result<MatchPreset, DomainError> {
        let (fixture, library) = {
            let mut presets = self.presets.write().await;
            let fixture = presets::create_match(&mut presets, label, home_team_id, away_team_id)?;
            (fixture, presets.clone())
        };
        self.after_presets_mutation(library);
        Ok(fixture)
    }

    pub async fn match_preset_update(
        self: &Arc<Self>,
        id: &str,
        patch: MatchPresetPatch,
    ) -> Result<MatchPreset, DomainError> {
        let (fixture, library) = {
            let mut presets = self.presets.write().await;
            let fixture = presets::update_match(&mut presets, id, patch)?;
            (fixture, presets.clone())
        };
        self.after_presets_mutation(library);
        Ok(fixture)
    }

    pub async fn match_preset_delete(self: &Arc<Self>, id: &str) -> Result<(), DomainError> {
        let library = {
            let mut presets = self.presets.write().await;
            presets::delete_match(&mut presets, id)?;
            presets.clone()
        };
        self.after_presets_mutation(library);
        Ok(())
    }

    /// Load a fixture into `Settings`. That single
    /// `settings_set` call mirrors the identity into the live scoreboard,
    /// persists it, and notifies the Settings window — scores, half and
    /// timer are never touched.
    pub async fn preset_load(self: &Arc<Self>, id: &str) -> Result<Settings, DomainError> {
        let (home, away) = {
            let presets = self.presets.read().await;
            let fixture = presets
                .matches
                .iter()
                .find(|fixture| fixture.id == id)
                .ok_or_else(|| DomainError::Validation(format!("unknown match preset {id:?}")))?;
            (
                presets::find_team(&presets, &fixture.home_team_id)?,
                presets::find_team(&presets, &fixture.away_team_id)?,
            )
        };
        self.settings_set(SettingsPatch {
            team_home_name: Some(home.name),
            team_home_color: Some(home.color),
            team_away_name: Some(away.name),
            team_away_color: Some(away.color),
            team_home_logo_id: Some(home.logo_id),
            team_away_logo_id: Some(away.logo_id),
            ..Default::default()
        })
        .await
    }

    /// Every preset mutation ends here: persist (debounced) and broadcast,
    /// which also triggers the native menu rebuild.
    fn after_presets_mutation(self: &Arc<Self>, library: PresetLibrary) {
        self.schedule_presets_save();
        self.publish(ServerEvent::Presets(library));
    }

    /// Debounced `presets.json` persistence, mirroring
    /// `schedule_settings_save` (500 ms after the last edit).
    fn schedule_presets_save(self: &Arc<Self>) {
        let serial = self.presets_save_serial.fetch_add(1, Ordering::Relaxed) + 1;
        let shared = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            if shared.presets_save_serial.load(Ordering::Relaxed) != serial {
                return; // a newer edit superseded this save
            }
            let presets = shared.presets.read().await.clone();
            if let Some(app) = shared.app.get() {
                if let Err(error) = presets::save(app, &presets) {
                    tracing::warn!(?error, "failed to save presets.json");
                }
            }
        });
    }

    /// Restart the HTTP server on a new preferred port. Old sockets drop,
    /// clients reconnect on their exponential backoff.
    async fn restart_server(self: &Arc<Self>, preferred_port: u16) {
        {
            let mut slot = self.server_task.lock().await;
            if let Some(previous) = slot.take() {
                previous.abort();
            }
        }
        // Mark the server as down while it rebinds.
        self.server_port.store(0, Ordering::Relaxed);
        self.publish_server_status().await;
        self.publish_server_info().await;

        let shared = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            match crate::server::start(shared.clone(), preferred_port).await {
                Ok((port, handle)) => {
                    shared.register_server_task(handle).await;
                    shared.set_server_port(port).await;
                }
                Err(error) => tracing::error!(?error, "HTTP server failed to restart"),
            }
        });
    }

    pub async fn publish_server_info(&self) {
        let info = self.server_info().await;
        self.emit_app("server:info", info);
    }

    #[cfg(test)]
    pub(crate) fn control_token_for_test(&self) -> String {
        self.control_token_snapshot().0
    }

    /// Emit to all webviews when an app handle is attached; no-op in tests.
    fn emit_app<T: Serialize + Clone>(&self, event: &str, payload: T) {
        if let Some(app) = self.app.get() {
            let _ = app.emit(event, payload);
        }
    }

    /// Emit `recording:status` to all windows. Deliberately not
    /// a [`ServerEvent`]: recording control is desktop-only, so nothing is
    /// pushed to LAN sockets.
    pub(crate) fn emit_recording_status(&self, status: crate::recording::RecordingStatus) {
        self.emit_app("recording:status", status);
    }

    /// Emit `video:progress` to all windows and remember it as the latest.
    /// Desktop-only, like recording.
    pub(crate) fn emit_video_progress(&self, progress: crate::video::GenerationProgress) {
        *self
            .video_progress
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = progress.clone();
        self.emit_app("video:progress", progress);
    }

    /// Dispatch only while the supplied control authorization remains valid.
    /// The read barrier closes the check/dispatch race with token rotation.
    pub async fn dispatch_authorized(
        self: &Arc<Self>,
        authorization: Authorization,
        action: Action,
    ) -> Result<Option<ScoreboardState>, DomainError> {
        let _mutation_guard = self.control_mutation_gate.read().await;
        if !self.authorization_is_current(authorization) {
            return Ok(None);
        }
        self.dispatch(action).await.map(Some)
    }

    /// The one mutation path.
    pub async fn dispatch(
        self: &Arc<Self>,
        action: Action,
    ) -> Result<ScoreboardState, DomainError> {
        let mut emit_buzzer = false;
        // A remote identity edit (LAN patch) is persisted so it survives a
        // restart, just like an edit made in the Settings window.
        let persist_identity = matches!(
            &action,
            Action::Patch(patch)
                if patch.team_home_name.is_some()
                    || patch.team_away_name.is_some()
                    || patch.team_home_color.is_some()
                    || patch.team_away_color.is_some()
                    || patch.team_home_logo_id.is_some()
                    || patch.team_away_logo_id.is_some()
                    || patch.half_prefix.is_some()
                    || patch.timer_loadout1.is_some()
                    || patch.timer_loadout2.is_some()
                    || patch.timer_loadout3.is_some()
        );
        let snapshot = {
            let mut sb = self.scoreboard.write().await;
            match action {
                Action::ScoreHomeInc => {
                    sb.team_home_score = sb.team_home_score.saturating_add(1);
                }
                Action::ScoreHomeDec => {
                    sb.team_home_score = sb.team_home_score.saturating_sub(1);
                }
                Action::ScoreAwayInc => {
                    sb.team_away_score = sb.team_away_score.saturating_add(1);
                }
                Action::ScoreAwayDec => {
                    sb.team_away_score = sb.team_away_score.saturating_sub(1);
                }
                Action::HalfInc => {
                    sb.half = sb.half.saturating_add(1);
                }
                Action::HalfDec => {
                    sb.half = sb.half.max(2).saturating_sub(1).max(1);
                }
                Action::Patch(p) => {
                    let mut p = *p;
                    // `timer` in a patch is routed to `TimerSet`, never written
                    // directly — make the Electron desync bug structural.
                    let timer = p.timer.take();
                    let mut next = sb.clone();
                    apply_patch(&mut next, p)?;
                    *sb = next;
                    if let Some(seconds) = timer {
                        self.timer
                            .lock()
                            .await
                            .apply(self, &mut sb, &Action::TimerSet { seconds });
                    }
                }
                Action::TimerLoadout { slot } if !(1..=3).contains(&slot) => {
                    return Err(DomainError::Validation(format!(
                        "invalid timer loadout slot {slot}: expected 1, 2, or 3"
                    )));
                }
                ref timer_action @ (Action::TimerStart
                | Action::TimerPause
                | Action::TimerStop
                | Action::TimerSet { .. }
                | Action::TimerAdjust { .. }
                | Action::TimerLoadout { .. }
                | Action::TimerSetDirection { .. }) => {
                    self.timer.lock().await.apply(self, &mut sb, timer_action);
                }
                Action::BuzzerPlay => {
                    emit_buzzer = true;
                }
                Action::Reset => {
                    // Stop zeroes the timer; names, colors, prefix and
                    // loadouts are preserved [PARITY].
                    self.timer
                        .lock()
                        .await
                        .apply(self, &mut sb, &Action::TimerStop);
                    reset_match(&mut sb);
                }
            }
            // Bumped even for no-op actions so clients can detect liveness.
            sb.revision += 1;
            sb.clone()
        }; // [RISK] write guard dropped HERE, before any emit

        self.publish(ServerEvent::State(snapshot.clone()));
        if emit_buzzer {
            self.publish(ServerEvent::Buzzer);
        }
        if persist_identity {
            {
                let mut settings = self.settings.write().await;
                settings::sync_from_scoreboard(&mut settings, &snapshot);
            }
            self.schedule_settings_save();
        }
        Ok(snapshot)
    }

    /// Timer tick task writes a new displayed second through here.
    pub async fn set_timer_and_publish(&self, value: u32) {
        let snapshot = {
            let mut sb = self.scoreboard.write().await;
            sb.timer = value;
            sb.revision += 1;
            sb.clone()
        };
        self.publish(ServerEvent::State(snapshot));
    }

    /// At zero: pause, set `timer = 0`, publish state, then publish
    /// `TimerFinished`. The buzzer is not played by Rust — the `main` webview
    /// decides based on `buzzerAutoPlay` [PARITY].
    pub async fn timer_reached_zero(&self) {
        {
            let mut engine = self.timer.lock().await;
            engine.on_finished();
        }
        let snapshot = {
            let mut sb = self.scoreboard.write().await;
            sb.timer = 0;
            sb.is_timer_running = false;
            sb.revision += 1;
            sb.clone()
        };
        self.publish(ServerEvent::State(snapshot));
        self.publish(ServerEvent::TimerFinished);
    }

    pub fn publish(&self, ev: ServerEvent) {
        // `send` returns `Err` when there are no receivers — normal when no
        // LAN clients are connected.
        let _ = self.events.send(ev.clone());
        // In tests no app handle is attached, so emits are no-ops.
        if let Some(app) = self.app.get() {
            match ev {
                ServerEvent::State(s) => {
                    let _ = app.emit("state:changed", s);
                }
                ServerEvent::TimerFinished => {
                    let _ = app.emit("timer:finished", ());
                }
                ServerEvent::Buzzer => {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.emit("buzzer:play", ());
                    }
                }
                ServerEvent::ControlTokenRegenerated(_) => {}
                ServerEvent::Settings(settings) => {
                    let _ = app.emit("settings:changed", settings);
                }
                ServerEvent::Presets(library) => {
                    let _ = app.emit("presets:changed", library);
                }
                ServerEvent::PublishedLayout(snapshot) => {
                    if let Err(error) = app.emit("layouts:published", snapshot) {
                        tracing::warn!(
                            ?error,
                            "cannot emit committed layout publication; consumers must reload"
                        );
                    }
                }
                ServerEvent::Window(which, open) => {
                    let event = if open {
                        "window:opened"
                    } else {
                        "window:closed"
                    };
                    let _ = app.emit(event, which.label());
                }
            }
        }
    }
}

fn decrement_gauge(gauge: &AtomicU32) {
    let _ = gauge.try_update(Ordering::Relaxed, Ordering::Relaxed, |value| {
        value.checked_sub(1)
    });
}

/// `pub(crate)` so `presets.rs` reuses the exact rule — a preset must never
/// hold a value `settings_set` would later reject.
pub(crate) fn validate_name(raw: &str) -> Result<String, DomainError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(DomainError::Validation(
            "team name must not be empty".into(),
        ));
    }
    Ok(trimmed.chars().take(MAX_NAME_LEN).collect())
}

/// Regex-free check: 7 bytes, leading `#`, rest ASCII hex. Normalized to
/// lowercase. `pub(crate)` for `presets.rs`, same reason as
/// [`validate_name`].
pub(crate) fn validate_color(raw: &str) -> Result<String, DomainError> {
    let bytes = raw.as_bytes();
    let valid =
        bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(u8::is_ascii_hexdigit);
    if !valid {
        return Err(DomainError::Validation(format!(
            "invalid color {raw:?}: must match #RRGGBB"
        )));
    }
    Ok(raw.to_ascii_lowercase())
}

fn apply_patch(sb: &mut ScoreboardState, p: ScoreboardPatch) -> Result<(), DomainError> {
    if let Some(name) = p.team_home_name {
        sb.team_home_name = validate_name(&name)?;
    }
    if let Some(name) = p.team_away_name {
        sb.team_away_name = validate_name(&name)?;
    }
    if let Some(score) = p.team_home_score {
        sb.team_home_score = score;
    }
    if let Some(score) = p.team_away_score {
        sb.team_away_score = score;
    }
    if let Some(color) = p.team_home_color {
        sb.team_home_color = validate_color(&color)?;
    }
    if let Some(color) = p.team_away_color {
        sb.team_away_color = validate_color(&color)?;
    }
    if let Some(logo_id) = p.team_home_logo_id {
        if let Some(id) = logo_id.as_deref() {
            crate::team_logos::validate_id(id).map_err(DomainError::Validation)?;
        }
        sb.team_home_logo_id = logo_id;
    }
    if let Some(logo_id) = p.team_away_logo_id {
        if let Some(id) = logo_id.as_deref() {
            crate::team_logos::validate_id(id).map_err(DomainError::Validation)?;
        }
        sb.team_away_logo_id = logo_id;
    }
    if let Some(half) = p.half {
        sb.half = half.max(1);
    }
    if let Some(prefix) = p.half_prefix {
        sb.half_prefix = prefix.trim().chars().take(MAX_PREFIX_LEN).collect();
    }
    if let Some(logo) = p.event_logo {
        sb.event_logo = Some(logo);
    }
    if let Some(loadout) = p.timer_loadout1 {
        sb.timer_loadout1 = loadout.min(MAX_LOADOUT_SECS);
    }
    if let Some(loadout) = p.timer_loadout2 {
        sb.timer_loadout2 = loadout.min(MAX_LOADOUT_SECS);
    }
    if let Some(loadout) = p.timer_loadout3 {
        sb.timer_loadout3 = loadout.min(MAX_LOADOUT_SECS);
    }
    Ok(())
}

/// `Reset` preserves names, colors, prefix, direction and loadouts [PARITY].
fn reset_match(sb: &mut ScoreboardState) {
    sb.team_home_score = 0;
    sb.team_away_score = 0;
    sb.half = 1;
    sb.timer = 0;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn score_decrement_saturates_at_zero() {
        let state = AppState::new();
        state.dispatch(Action::ScoreHomeDec).await.unwrap();
        assert_eq!(state.current().await.team_home_score, 0);
        state.dispatch(Action::ScoreHomeInc).await.unwrap();
        state.dispatch(Action::ScoreHomeInc).await.unwrap();
        state.dispatch(Action::ScoreHomeDec).await.unwrap();
        assert_eq!(state.current().await.team_home_score, 1);
    }

    #[tokio::test]
    async fn away_score_actions_saturate_at_bounds() {
        let state = AppState::new();
        state.dispatch(Action::ScoreAwayDec).await.unwrap();
        assert_eq!(state.current().await.team_away_score, 0);

        state
            .dispatch(Action::Patch(Box::new(ScoreboardPatch {
                team_away_score: Some(u32::MAX),
                ..Default::default()
            })))
            .await
            .unwrap();
        state.dispatch(Action::ScoreAwayInc).await.unwrap();
        assert_eq!(state.current().await.team_away_score, u32::MAX);
    }

    #[tokio::test]
    async fn half_never_goes_below_one() {
        let state = AppState::new();
        state.dispatch(Action::HalfDec).await.unwrap();
        assert_eq!(state.current().await.half, 1);
        state.dispatch(Action::HalfInc).await.unwrap();
        state.dispatch(Action::HalfDec).await.unwrap();
        assert_eq!(state.current().await.half, 1);
    }

    #[tokio::test]
    async fn reset_preserves_team_identity() {
        let state = AppState::new();
        state
            .dispatch(Action::Patch(Box::new(ScoreboardPatch {
                team_home_name: Some("LIONS".into()),
                team_away_color: Some("#0000FF".into()),
                team_home_logo_id: Some(Some("00000000-0000-4000-8000-000000000001".into())),
                half_prefix: Some("TEMPO".into()),
                timer_loadout1: Some(600),
                ..Default::default()
            })))
            .await
            .unwrap();
        state.dispatch(Action::ScoreHomeInc).await.unwrap();
        state.dispatch(Action::HalfInc).await.unwrap();
        state
            .dispatch(Action::TimerSet { seconds: 300 })
            .await
            .unwrap();

        state.dispatch(Action::Reset).await.unwrap();
        let sb = state.current().await;
        assert_eq!(sb.team_home_score, 0);
        assert_eq!(sb.team_away_score, 0);
        assert_eq!(sb.half, 1);
        assert_eq!(sb.timer, 0);
        assert!(!sb.is_timer_running);
        // Identity preserved.
        assert_eq!(sb.team_home_name, "LIONS");
        assert_eq!(sb.team_away_color, "#0000ff"); // normalized to lowercase
        assert_eq!(
            sb.team_home_logo_id.as_deref(),
            Some("00000000-0000-4000-8000-000000000001")
        );
        assert_eq!(sb.half_prefix, "TEMPO");
        assert_eq!(sb.timer_loadout1, 600);
    }

    #[tokio::test]
    async fn patch_trims_and_truncates_names() {
        let state = AppState::new();
        state
            .dispatch(Action::Patch(Box::new(ScoreboardPatch {
                team_home_name: Some(format!("  {}  ", "X".repeat(50))),
                ..Default::default()
            })))
            .await
            .unwrap();
        assert_eq!(state.current().await.team_home_name.len(), MAX_NAME_LEN);
    }

    #[tokio::test]
    async fn patch_rejects_empty_name() {
        let state = AppState::new();
        let err = state
            .dispatch(Action::Patch(Box::new(ScoreboardPatch {
                team_home_name: Some("   ".into()),
                ..Default::default()
            })))
            .await
            .unwrap_err();
        assert!(matches!(err, DomainError::Validation(_)));
        assert_eq!(state.current().await.team_home_name, "HOME");
    }

    #[tokio::test]
    async fn patch_validates_colors() {
        let state = AppState::new();
        for bad in ["00ff00", "#00ff0", "#00ff000", "#gggggg", ""] {
            let err = state
                .dispatch(Action::Patch(Box::new(ScoreboardPatch {
                    team_home_color: Some(bad.into()),
                    ..Default::default()
                })))
                .await
                .unwrap_err();
            assert!(matches!(err, DomainError::Validation(_)), "input {bad:?}");
        }
    }

    #[tokio::test]
    async fn invalid_patch_is_atomic() {
        let state = AppState::new();
        let before = state.current().await;
        let result = state
            .dispatch(Action::Patch(Box::new(ScoreboardPatch {
                team_home_name: Some("LIONS".into()),
                team_home_color: Some("not-a-color".into()),
                ..Default::default()
            })))
            .await;

        assert!(matches!(result, Err(DomainError::Validation(_))));
        let after = state.current().await;
        assert_eq!(after.team_home_name, before.team_home_name);
        assert_eq!(after.team_home_color, before.team_home_color);
        assert_eq!(after.revision, before.revision);
    }

    #[tokio::test]
    async fn invalid_loadout_slot_is_rejected() {
        let state = AppState::new();
        let result = state.dispatch(Action::TimerLoadout { slot: 4 }).await;

        assert!(matches!(result, Err(DomainError::Validation(_))));
        assert_eq!(state.current().await.revision, 0);
    }

    #[tokio::test]
    async fn patch_clamps_half_and_loadouts() {
        let state = AppState::new();
        state
            .dispatch(Action::Patch(Box::new(ScoreboardPatch {
                half: Some(0),
                timer_loadout2: Some(u32::MAX),
                ..Default::default()
            })))
            .await
            .unwrap();
        let sb = state.current().await;
        assert_eq!(sb.half, 1);
        assert_eq!(sb.timer_loadout2, MAX_LOADOUT_SECS);
    }

    #[tokio::test]
    async fn patch_timer_routes_through_engine() {
        let state = AppState::new();
        state
            .dispatch(Action::Patch(Box::new(ScoreboardPatch {
                timer: Some(42),
                ..Default::default()
            })))
            .await
            .unwrap();
        assert_eq!(state.current().await.timer, 42);
        // Engine must agree with the state, otherwise Start would jump.
        assert_eq!(state.timer.lock().await.displayed(), 42);
    }

    #[test]
    fn patch_rejects_unknown_fields() {
        let err = serde_json::from_str::<ScoreboardPatch>(r#"{"teamHomeScre": 3}"#);
        assert!(err.is_err());
    }

    #[tokio::test]
    async fn revision_bumps_on_every_dispatch() {
        let state = AppState::new();
        let r0 = state.current().await.revision;
        state.dispatch(Action::ScoreHomeInc).await.unwrap();
        // Even a no-op action bumps, so clients can detect liveness.
        state.dispatch(Action::TimerStart).await.unwrap();
        assert_eq!(state.current().await.revision, r0 + 2);
    }

    #[tokio::test]
    async fn dispatch_publishes_state_event() {
        let state = AppState::new();
        let mut rx = state.subscribe();
        state.dispatch(Action::ScoreAwayInc).await.unwrap();
        match rx.recv().await {
            Ok(ServerEvent::State(sb)) => assert_eq!(sb.team_away_score, 1),
            other => panic!("expected state event, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn buzzer_play_emits_buzzer_event_and_keeps_state() {
        let state = AppState::new();
        let mut rx = state.subscribe();
        let before = state.current().await;
        state.dispatch(Action::BuzzerPlay).await.unwrap();
        assert!(matches!(rx.recv().await, Ok(ServerEvent::State(_))));
        assert!(matches!(rx.recv().await, Ok(ServerEvent::Buzzer)));
        let after = state.current().await;
        assert_eq!(after.team_home_name, before.team_home_name);
        assert_eq!(after.revision, before.revision + 1);
    }
}
