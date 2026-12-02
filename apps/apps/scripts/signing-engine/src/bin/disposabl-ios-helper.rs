use install_lab_signing::{
    cancel_current, clear_saved_session_store, current_status,
    desktop_install::{ConnectedDevice, probe_devices},
    has_saved_session_flag, inspect_ipa_file, local_storage, max_ipa_bytes, reply_request_json,
    start_request_json,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    io::{self, BufRead, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::Notify;

const DEFAULT_ANISETTE_V3_URL: &str = "https://ani.iloader.app";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Command {
    #[serde(default)]
    id: u64,
    op: String,
    #[serde(default)]
    slug: String,
    #[serde(default)]
    build_number: i64,
    #[serde(default)]
    artifact_url: String,
    #[serde(default)]
    metadata_url: String,
    #[serde(default)]
    udid: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    password: String,
    #[serde(default)]
    code: String,
}

#[derive(Clone)]
struct PendingInstall {
    slug: String,
    build_number: i64,
    udid: String,
    staged_ipa: Option<PathBuf>,
}

struct HelperState {
    devices: Vec<ConnectedDevice>,
    selected_udid: String,
    devices_loaded: bool,
    scanning: bool,
    endpoint: String,
    phase: String,
    auth_stage: String,
    auth_prompt: String,
    apple_signed_in: bool,
    download_percent: i64,
    install_percent: i64,
    active_slug: String,
    last_error: String,
    installed_builds: BTreeMap<String, i64>,
    work_dir: Option<tempfile::TempDir>,
    output_ipa: Option<PathBuf>,
    active_install: Option<PendingInstall>,
    awaiting_sign_transition: bool,
    worker_awaiting_sign: bool,
    download_cancel: Option<Arc<Notify>>,
    last_query_slug: String,
    last_query_build: i64,
    active_prompt_seq: u64,
    last_handled_prompt_seq: u64,
    last_sms_number_id: Option<u32>,
    last_sms_active: bool,
    trusted_numbers: Vec<(u32, String)>,
}

impl HelperState {
    fn new() -> Self {
        Self {
            devices: Vec::new(),
            selected_udid: String::new(),
            devices_loaded: false,
            scanning: false,
            endpoint: DEFAULT_ANISETTE_V3_URL.to_owned(),
            phase: "idle".to_owned(),
            auth_stage: String::new(),
            auth_prompt: String::new(),
            apple_signed_in: has_saved_session_flag(),
            download_percent: 0,
            install_percent: 0,
            active_slug: String::new(),
            last_error: String::new(),
            installed_builds: load_installed_builds(),
            work_dir: None,
            output_ipa: None,
            active_install: None,
            awaiting_sign_transition: false,
            worker_awaiting_sign: false,
            download_cancel: None,
            last_query_slug: String::new(),
            last_query_build: 0,
            active_prompt_seq: 0,
            last_handled_prompt_seq: 0,
            last_sms_number_id: None,
            last_sms_active: false,
            trusted_numbers: Vec::new(),
        }
    }

    fn effective_device(&self) -> Option<&ConnectedDevice> {
        if !self.selected_udid.is_empty()
            && let Some(dev) = self.devices.iter().find(|d| d.udid == self.selected_udid)
        {
            return Some(dev);
        }
        self.devices.first()
    }

    fn effective_udid(&self) -> Option<String> {
        if let Some(dev) = self.effective_device() {
            return Some(dev.udid.clone());
        }
        if !self.selected_udid.is_empty() {
            return Some(self.selected_udid.clone());
        }
        None
    }

    fn status_payload(&self, slug: &str, build_number: i64) -> Value {
        let query_slug = if !slug.is_empty() {
            slug
        } else {
            &self.last_query_slug
        };
        let query_build = if build_number > 0 {
            build_number
        } else {
            self.last_query_build
        };
        let installed_build = if !query_slug.is_empty() {
            *self.installed_builds.get(query_slug).unwrap_or(&0)
        } else {
            0
        };
        let installed = installed_build > 0;
        let update_available = installed && query_build > 0 && installed_build < query_build;
        let selected = self.effective_device();
        let active_for_slug = query_slug.is_empty()
            || self.active_slug.is_empty()
            || self.active_slug == query_slug;

        json!({
            "supported": true,
            "scanning": self.scanning,
            "devices": self.devices,
            "selectedUdid": selected.map(|d| d.udid.as_str()).unwrap_or(""),
            "selectedName": selected.map(|d| d.name.as_str()).unwrap_or(""),
            "selectedTransport": selected.map(|d| d.transport.as_str()).unwrap_or(""),
            "signing": if active_for_slug { self.phase.as_str() } else { "idle" },
            "signingAvailable": true,
            "appleSignedIn": self.apple_signed_in,
            "downloadPercent": if active_for_slug { self.download_percent } else { 0 },
            "installPercent": if active_for_slug { self.install_percent } else { 0 },
            "installed": installed,
            "installedBuild": installed_build,
            "updateAvailable": update_available,
            "activeSlug": self.active_slug,
            "error": self.last_error,
            "authStage": self.auth_stage,
            "authPrompt": self.auth_prompt,
        })
    }

    fn cancel_active(&mut self) {
        if let Some(notify) = self.download_cancel.take() {
            notify.notify_waiters();
        }
        cancel_current();
        self.active_install = None;
        self.awaiting_sign_transition = false;
        self.worker_awaiting_sign = false;
        self.download_percent = 0;
        self.install_percent = 0;
        self.active_slug.clear();
        self.auth_stage.clear();
        self.auth_prompt.clear();
        self.active_prompt_seq = 0;
        self.last_handled_prompt_seq = 0;
        self.last_sms_number_id = None;
        self.last_sms_active = false;
        self.trusted_numbers.clear();
        self.output_ipa = None;
        self.work_dir = None;
        self.phase = "idle".to_owned();
    }
}

fn installed_builds_path() -> Option<PathBuf> {
    Some(local_storage::store_dir()?.join("installed_builds.json"))
}

fn load_installed_builds() -> BTreeMap<String, i64> {
    let Some(path) = installed_builds_path() else {
        return BTreeMap::new();
    };
    let Ok(text) = fs::read_to_string(path) else {
        return BTreeMap::new();
    };
    serde_json::from_str(&text).unwrap_or_default()
}

fn save_installed_builds(builds: &BTreeMap<String, i64>) {
    let Some(path) = installed_builds_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(text) = serde_json::to_string(builds) {
        let _ = fs::write(path, text);
    }
}

fn emit_line(out: &Arc<Mutex<io::Stdout>>, value: &Value) {
    let mut guard = out.lock().unwrap();
    let _ = writeln!(guard, "{value}");
    let _ = guard.flush();
}

fn push_changed(out: &Arc<Mutex<io::Stdout>>, state: &Arc<Mutex<HelperState>>) {
    let snapshot = {
        let guard = state.lock().unwrap();
        guard.status_payload("", 0)
    };
    emit_line(out, &json!({ "event": "changed", "status": snapshot }));
}

fn format_error(phase: &str, result: &Value) -> String {
    let detail = result
        .get("errorDetail")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    match phase {
        "metadata" | "metadata-timeout" => {
            "Couldn’t reach the Anisette metadata service. Check your internet connection and try again."
                .to_owned()
        }
        "apple-service" => "Couldn’t reach Apple’s signing service. Try again.".to_owned(),
        "machine-provisioning" => {
            "Couldn’t set up Apple machine authentication. Try again.".to_owned()
        }
        "credentials" => "Sign in with your Apple Account to continue.".to_owned(),
        "apple-account" | "invalid-credentials" => {
            if !detail.is_empty() {
                format!("Apple Account sign-in failed: {detail}")
            } else {
                "Apple rejected that email or password. Try again.".to_owned()
            }
        }
        "apple-developer-token" => {
            "Apple sign-in succeeded, but requesting developer signing access failed. Try again."
                .to_owned()
        }
        "team-service" | "team" | "no-team" => {
            "This Apple Account doesn’t have a signing team available.".to_owned()
        }
        "provisioning" | "device-registration" => {
            "Couldn’t register this iPhone with your Apple Account. Make sure Developer Mode is enabled on the iPhone."
                .to_owned()
        }
        "signing-failed" => {
            if !detail.is_empty() {
                format!("Couldn’t sign this build: {detail}")
            } else {
                "Couldn’t sign this build. Free Apple IDs allow up to 3 active sideloaded apps per iPhone — remove one if you hit the limit."
                    .to_owned()
            }
        }
        "install-connect" => {
            "Couldn’t connect to your iPhone. Plug it in via USB (or ensure both devices are on the same Wi-Fi with Wi-Fi Sync enabled) and tap Trust."
                .to_owned()
        }
        "install-failed" => {
            if !detail.is_empty() {
                format!("Install failed: {detail}")
            } else {
                "Couldn’t install onto your iPhone. Unlock the iPhone, trust this computer, and try again."
                    .to_owned()
            }
        }
        "invalid-ipa" => "The downloaded iOS build was invalid or corrupted. Try again.".to_owned(),
        _ => {
            if !detail.is_empty() {
                detail.to_owned()
            } else {
                format!("Install failed ({phase}).")
            }
        }
    }
}

fn begin_worker(state: &mut HelperState, mut payload: Value, initial_phase: &str) -> bool {
    if state.work_dir.is_none() {
        let Ok(dir) = tempfile::tempdir() else {
            return false;
        };
        state.work_dir = Some(dir);
    }
    let work_path = state.work_dir.as_ref().unwrap().path().to_path_buf();
    if let Some(obj) = payload.as_object_mut() {
        obj.insert(
            "workDirectory".to_owned(),
            Value::String(work_path.to_string_lossy().into_owned()),
        );
    }
    state.phase = initial_phase.to_owned();
    state.last_error.clear();
    start_request_json(&payload.to_string())
}

fn stage_ipa_for_signing(state: &mut HelperState, ipa_path: &Path) -> Result<(), String> {
    let Some(_meta) = inspect_ipa_file(ipa_path) else {
        return Err("The downloaded iOS build is invalid or corrupted.".to_owned());
    };
    let dir = tempfile::tempdir().map_err(|_| "Couldn’t create temp directory.".to_owned())?;
    let input_path = dir.path().join("input.ipa");
    let output_path = dir.path().join("signed.ipa");
    fs::copy(ipa_path, &input_path)
        .map_err(|_| "Couldn’t copy downloaded IPA for signing.".to_owned())?;
    state.work_dir = Some(dir);
    state.output_ipa = Some(output_path);
    Ok(())
}

fn start_signing_staged_ipa(state: &mut HelperState, udid: &str) -> bool {
    let endpoint = state.endpoint.clone();
    state.awaiting_sign_transition = true;
    begin_worker(
        state,
        json!({
            "operation": "resume",
            "deviceId": udid,
            "metadataUrl": endpoint,
        }),
        "signing",
    )
}

fn spawn_device_refresh(
    rt: &tokio::runtime::Handle,
    state: Arc<Mutex<HelperState>>,
    out: Arc<Mutex<io::Stdout>>,
) {
    {
        let mut guard = state.lock().unwrap();
        if guard.scanning {
            return;
        }
        guard.scanning = true;
    }
    push_changed(&out, &state);
    rt.spawn(async move {
        let (devices, hint) = probe_devices().await;
        {
            let mut guard = state.lock().unwrap();
            guard.devices = devices;
            guard.devices_loaded = true;
            guard.scanning = false;
            if guard.selected_udid.is_empty()
                || !guard.devices.iter().any(|d| d.udid == guard.selected_udid)
            {
                guard.selected_udid = guard
                    .devices
                    .first()
                    .map(|d| d.udid.clone())
                    .unwrap_or_default();
            }
            if let Some(msg) = hint {
                if guard.phase == "idle" {
                    guard.last_error = msg;
                }
            } else if guard.last_error.contains("usbmuxd")
                || guard.last_error.contains("Apple Mobile Device Service")
            {
                guard.last_error.clear();
            }
        }
        push_changed(&out, &state);
    });
}

fn spawn_download_and_sign(
    rt: &tokio::runtime::Handle,
    state: Arc<Mutex<HelperState>>,
    out: Arc<Mutex<io::Stdout>>,
    url: String,
    udid: String,
    cancel: Arc<Notify>,
) {
    rt.spawn(async move {
        let client = match reqwest::Client::builder()
            .timeout(Duration::from_secs(300))
            .build()
        {
            Ok(c) => c,
            Err(err) => {
                {
                    let mut guard = state.lock().unwrap();
                    guard.phase = "idle".to_owned();
                    guard.active_install = None;
                    guard.last_error = format!("HTTP client error: {err}");
                }
                push_changed(&out, &state);
                return;
            }
        };

        let download_result = tokio::select! {
            _ = cancel.notified() => Err("cancelled".to_owned()),
            res = async {
                let mut resp = client
                    .get(&url)
                    .send()
                    .await
                    .map_err(|e| format!("Download failed: {e}"))?;
                if !resp.status().is_success() {
                    return Err(format!("Download failed (HTTP {}).", resp.status().as_u16()));
                }
                let total = resp.content_length().unwrap_or(0);
                let limit = max_ipa_bytes();
                let mut file = tempfile::NamedTempFile::new()
                    .map_err(|e| format!("Temp file error: {e}"))?;
                let mut written: u64 = 0;
                let mut last_pct: i64 = 0;
                while let Some(chunk) = resp
                    .chunk()
                    .await
                    .map_err(|e| format!("Download interrupted: {e}"))?
                {
                    written += chunk.len() as u64;
                    if written > limit {
                        return Err("Downloaded IPA exceeds the maximum supported size.".to_owned());
                    }
                    file.write_all(&chunk)
                        .map_err(|e| format!("Write failed: {e}"))?;
                    if total > 0 {
                        let pct = ((written * 100) / total).min(99) as i64;
                        if pct != last_pct {
                            last_pct = pct;
                            {
                                let mut guard = state.lock().unwrap();
                                guard.download_percent = pct;
                            }
                            push_changed(&out, &state);
                        }
                    }
                }
                file.flush().map_err(|e| format!("Flush failed: {e}"))?;
                let persisted = file
                    .into_temp_path()
                    .keep()
                    .map_err(|e| format!("Temp persist failed: {e}"))?;
                Ok::<PathBuf, String>(persisted)
            } => res,
        };

        match download_result {
            Ok(ipa_path) => {
                {
                    let mut guard = state.lock().unwrap();
                    guard.download_percent = 100;
                    if let Some(active) = guard.active_install.as_mut() {
                        active.staged_ipa = Some(ipa_path.clone());
                    }
                    match stage_ipa_for_signing(&mut guard, &ipa_path) {
                        Ok(()) => {
                            let _ = fs::remove_file(&ipa_path);
                            if !start_signing_staged_ipa(&mut guard, &udid) {
                                guard.phase = "idle".to_owned();
                                guard.active_install = None;
                                guard.last_error = "Couldn’t start signing this build.".to_owned();
                            }
                        }
                        Err(err) => {
                            let _ = fs::remove_file(&ipa_path);
                            guard.phase = "idle".to_owned();
                            guard.active_install = None;
                            guard.last_error = err;
                        }
                    }
                }
                push_changed(&out, &state);
            }
            Err(err) => {
                if err != "cancelled" {
                    let mut guard = state.lock().unwrap();
                    guard.phase = "idle".to_owned();
                    guard.active_install = None;
                    guard.download_percent = 0;
                    guard.last_error = err;
                }
                push_changed(&out, &state);
            }
        }
    });
}

fn spawn_poller(
    rt: &tokio::runtime::Handle,
    state: Arc<Mutex<HelperState>>,
    out: Arc<Mutex<io::Stdout>>,
) {
    rt.spawn(async move {
        let mut last_raw = String::new();
        loop {
            tokio::time::sleep(Duration::from_millis(250)).await;
            let raw_val = current_status();
            let raw_str = raw_val.to_string();
            if raw_str == last_raw {
                continue;
            }
            last_raw = raw_str;

            let changed: bool;
            {
                let mut guard = state.lock().unwrap();
                let worker_phase = raw_val
                    .get("phase")
                    .and_then(Value::as_str)
                    .unwrap_or("idle");

                // Skip idle when we are actively downloading or idle ourselves.
                if worker_phase == "idle" {
                    continue;
                }

                changed = true;
                match worker_phase {
                    "checking" | "authorizing" | "developer-token" => {
                        guard.phase = if worker_phase == "developer-token" {
                            "authorizing".to_owned()
                        } else {
                            worker_phase.to_owned()
                        };
                        if !guard.auth_stage.is_empty() {
                            guard.auth_stage = "working".to_owned();
                            if worker_phase == "developer-token" {
                                guard.auth_prompt =
                                    "Requesting developer signing access from Apple…".to_owned();
                            }
                        }
                    }
                    "verification" => {
                        let seq = raw_val
                            .get("promptSeq")
                            .and_then(Value::as_u64)
                            .unwrap_or(0);
                        if seq > 0 && seq <= guard.last_handled_prompt_seq {
                            continue;
                        }
                        guard.active_prompt_seq = seq;
                        guard.phase = "two-factor".to_owned();
                        guard.auth_stage = "two-factor".to_owned();
                        let is_sms = raw_val
                            .get("sms")
                            .and_then(Value::as_bool)
                            .unwrap_or(false);
                        let accepts_code = raw_val
                            .get("acceptsCode")
                            .and_then(Value::as_bool)
                            .unwrap_or(true);
                        let selected_id = raw_val
                            .get("selectedNumberId")
                            .and_then(Value::as_u64)
                            .map(|id| id as u32);
                        let numbers: Vec<(u32, String)> = raw_val
                            .get("numbers")
                            .and_then(Value::as_array)
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|item| {
                                        let id = item.get("id").and_then(Value::as_u64)? as u32;
                                        let label = item
                                            .get("numberWithDialCode")
                                            .and_then(Value::as_str)
                                            .map(str::to_owned)
                                            .or_else(|| {
                                                item.get("lastTwoDigits")
                                                    .and_then(Value::as_str)
                                                    .map(|d| format!("••••{d}"))
                                            })
                                            .unwrap_or_else(|| format!("Phone #{id}"));
                                        Some((id, label))
                                    })
                                    .collect()
                            })
                            .unwrap_or_default();
                        let selected_label = selected_id.and_then(|id| {
                            numbers
                                .iter()
                                .find(|(n_id, _)| *n_id == id)
                                .map(|(_, label)| label.clone())
                        });
                        guard.last_sms_active = is_sms;
                        guard.last_sms_number_id = selected_id;
                        guard.trusted_numbers = numbers;

                        let last_err = raw_val
                            .get("lastError")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .trim();
                        let base_prompt = if !accepts_code {
                            "Click Send SMS instead to request a verification code from Apple."
                                .to_owned()
                        } else if is_sms {
                            if let Some(label) = selected_label {
                                format!("Enter the 6-digit SMS verification code sent to {label}.")
                            } else {
                                "Enter the 6-digit SMS verification code Apple sent to your phone."
                                    .to_owned()
                            }
                        } else {
                            "Enter the 6-digit verification code shown on your trusted Apple device, or click Send SMS instead."
                                .to_owned()
                        };
                        guard.auth_prompt = if !last_err.is_empty() {
                            format!("Apple rejected that code ({last_err}). {base_prompt}")
                        } else if raw_val
                            .get("codeRejected")
                            .and_then(Value::as_bool)
                            .unwrap_or(false)
                        {
                            format!("Apple didn’t accept that code. {base_prompt}")
                        } else {
                            base_prompt
                        };
                    }
                    "ready" => {
                        guard.phase = "idle".to_owned();
                        guard.auth_stage = "credentials".to_owned();
                        guard.auth_prompt =
                            "Sign in with your Apple Account (sent directly to Apple, never saved)."
                                .to_owned();
                    }
                    "authorized" => {
                        guard.apple_signed_in = true;
                        guard.auth_stage.clear();
                        guard.auth_prompt.clear();
                        guard.active_prompt_seq = 0;
                        guard.last_handled_prompt_seq = 0;
                        guard.last_error.clear();
                        if guard.awaiting_sign_transition || guard.active_install.is_some() {
                            guard.awaiting_sign_transition = false;
                            let mut started_sign = false;
                            if let (Some(work), Some(output)) =
                                (guard.work_dir.as_ref(), guard.output_ipa.clone())
                            {
                                let input = work.path().join("input.ipa");
                                if input.exists() {
                                    guard.phase = "signing".to_owned();
                                    guard.worker_awaiting_sign = true;
                                    let _ = reply_request_json(
                                        &json!({
                                            "action": "sign",
                                            "input": input.to_string_lossy(),
                                            "output": output.to_string_lossy(),
                                        })
                                        .to_string(),
                                    );
                                    started_sign = true;
                                }
                            }
                            if !started_sign {
                                guard.phase = "idle".to_owned();
                            }
                        } else {
                            guard.phase = "idle".to_owned();
                            let _ = reply_request_json(&json!({ "action": "abort" }).to_string());
                        }
                    }
                    "provisioning-device" | "signing" => {
                        guard.phase = worker_phase.to_owned();
                    }
                    "signed" => {
                        guard.worker_awaiting_sign = false;
                        guard.apple_signed_in = true;
                        if let (Some(active), Some(signed_ipa)) =
                            (guard.active_install.clone(), guard.output_ipa.clone())
                        {
                            guard.phase = "installing".to_owned();
                            guard.install_percent = 5;
                            let started = start_request_json(
                                &json!({
                                    "operation": "desktop-install",
                                    "udid": active.udid,
                                    "ipa": signed_ipa.to_string_lossy(),
                                })
                                .to_string(),
                            );
                            if !started {
                                guard.phase = "idle".to_owned();
                                guard.active_install = None;
                                guard.last_error =
                                    "Couldn’t start installing onto your iPhone.".to_owned();
                            }
                        } else {
                            guard.phase = "idle".to_owned();
                        }
                    }
                    "install-connecting" => {
                        guard.phase = "installing".to_owned();
                    }
                    "installing" => {
                        guard.phase = "installing".to_owned();
                        if let Some(pct) = raw_val.get("percent").and_then(Value::as_i64) {
                            guard.install_percent = pct.clamp(0, 100);
                        }
                    }
                    "installed" => {
                        guard.install_percent = 100;
                        if let Some(active) = guard.active_install.take() {
                            if !active.slug.is_empty() && active.build_number > 0 {
                                guard
                                    .installed_builds
                                    .insert(active.slug, active.build_number);
                                save_installed_builds(&guard.installed_builds);
                            }
                        }
                        guard.phase = "idle".to_owned();
                        guard.active_slug.clear();
                        guard.download_percent = 0;
                        guard.install_percent = 0;
                        guard.output_ipa = None;
                        guard.work_dir = None;
                    }
                    "reauthorize" | "credentials" => {
                        clear_saved_session_store();
                        guard.apple_signed_in = false;
                        guard.awaiting_sign_transition = false;
                        guard.phase = "idle".to_owned();
                        guard.auth_stage = "credentials".to_owned();
                        guard.auth_prompt =
                            "Sign in with your Apple Account (sent directly to Apple, never saved)."
                                .to_owned();
                    }
                    "apple-account" | "invalid-credentials" => {
                        guard.phase = "idle".to_owned();
                        guard.auth_stage = "credentials".to_owned();
                        let err = format_error(worker_phase, &raw_val);
                        guard.auth_prompt = err.clone();
                        guard.last_error = err;
                    }
                    "cancelled" => {
                        guard.phase = "idle".to_owned();
                        guard.auth_stage.clear();
                        guard.auth_prompt.clear();
                        guard.active_prompt_seq = 0;
                        guard.last_handled_prompt_seq = 0;
                        guard.active_install = None;
                        guard.download_percent = 0;
                        guard.install_percent = 0;
                    }
                    other => {
                        guard.phase = "idle".to_owned();
                        guard.auth_stage.clear();
                        guard.auth_prompt.clear();
                        guard.awaiting_sign_transition = false;
                        guard.worker_awaiting_sign = false;
                        guard.active_install = None;
                        guard.download_percent = 0;
                        guard.install_percent = 0;
                        guard.last_error = format_error(other, &raw_val);
                    }
                }
            }
            if changed {
                push_changed(&out, &state);
            }
        }
    });
}

fn main() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("tokio runtime");

    let state = Arc::new(Mutex::new(HelperState::new()));
    let out = Arc::new(Mutex::new(io::stdout()));

    spawn_poller(rt.handle(), state.clone(), out.clone());
    spawn_device_refresh(rt.handle(), state.clone(), out.clone());

    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let Ok(line) = line else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(cmd) = serde_json::from_str::<Command>(trimmed) else {
            continue;
        };

        let mut response = json!({ "ok": true, "error": "" });
        let mut notify_changed = false;

        match cmd.op.as_str() {
            "status" => {
                let mut guard = state.lock().unwrap();
                if !cmd.metadata_url.is_empty() {
                    guard.endpoint = cmd.metadata_url.clone();
                }
                if !cmd.slug.is_empty() {
                    guard.last_query_slug = cmd.slug.clone();
                }
                if cmd.build_number > 0 {
                    guard.last_query_build = cmd.build_number;
                }
                let payload = guard.status_payload(&cmd.slug, cmd.build_number);
                emit_line(&out, &json!({ "id": cmd.id, "result": payload }));
                continue;
            }
            "refresh-devices" => {
                {
                    let mut guard = state.lock().unwrap();
                    if !cmd.metadata_url.is_empty() {
                        guard.endpoint = cmd.metadata_url.clone();
                    }
                }
                spawn_device_refresh(rt.handle(), state.clone(), out.clone());
            }
            "select-device" => {
                if !cmd.udid.is_empty() {
                    let mut guard = state.lock().unwrap();
                    guard.selected_udid = cmd.udid.clone();
                    notify_changed = true;
                }
            }
            "authorize" => {
                let mut guard = state.lock().unwrap();
                if !cmd.metadata_url.is_empty() {
                    guard.endpoint = cmd.metadata_url.clone();
                }
                if !cmd.udid.is_empty() {
                    guard.selected_udid = cmd.udid.clone();
                }
                if let Some(udid) = guard.effective_udid() {
                    let endpoint = guard.endpoint.clone();
                    guard.auth_stage = "working".to_owned();
                    guard.auth_prompt = "Connecting to Anisette metadata service…".to_owned();
                    if !begin_worker(
                        &mut guard,
                        json!({
                            "operation": "check",
                            "deviceId": udid,
                            "metadataUrl": endpoint,
                        }),
                        "checking",
                    ) {
                        guard.auth_stage.clear();
                        guard.last_error = "Couldn’t start Apple Account sign-in.".to_owned();
                        response = json!({ "ok": false, "error": guard.last_error });
                    }
                    notify_changed = true;
                } else {
                    let err = "Connect your iPhone by USB (or Wi-Fi Sync) and click Refresh first.";
                    guard.last_error = err.to_owned();
                    response = json!({ "ok": false, "error": err });
                    notify_changed = true;
                }
            }
            "submit-credentials" => {
                let mut guard = state.lock().unwrap();
                if cmd.email.trim().is_empty() || cmd.password.is_empty() {
                    let err = "Enter your Apple Account email and password.";
                    guard.auth_prompt = err.to_owned();
                    response = json!({ "ok": false, "error": err });
                    notify_changed = true;
                } else if let Some(udid) = guard.effective_udid() {
                    let endpoint = guard.endpoint.clone();
                    let resuming_install = guard.active_install.is_some();
                    guard.awaiting_sign_transition = resuming_install;
                    guard.active_prompt_seq = 0;
                    guard.last_handled_prompt_seq = 0;
                    guard.auth_stage = "working".to_owned();
                    guard.auth_prompt = "Signing in with Apple…".to_owned();
                    if !begin_worker(
                        &mut guard,
                        json!({
                            "operation": "authorize",
                            "email": cmd.email.trim(),
                            "password": cmd.password,
                            "deviceId": udid,
                            "metadataUrl": endpoint,
                        }),
                        "authorizing",
                    ) {
                        guard.auth_stage = "credentials".to_owned();
                        guard.last_error = "Couldn’t start Apple Account sign-in.".to_owned();
                        response = json!({ "ok": false, "error": guard.last_error });
                    }
                    notify_changed = true;
                } else {
                    let err = "Connect your iPhone first.";
                    guard.last_error = err.to_owned();
                    response = json!({ "ok": false, "error": err });
                    notify_changed = true;
                }
            }
            "submit-code" => {
                let mut guard = state.lock().unwrap();
                let digits: String = cmd.code.chars().filter(|c| c.is_ascii_digit()).collect();
                if digits.len() != 6 {
                    let err = "Enter the 6-digit verification code.";
                    guard.auth_prompt = err.to_owned();
                    response = json!({ "ok": false, "error": err });
                } else {
                    guard.last_handled_prompt_seq = guard.active_prompt_seq;
                    guard.auth_stage = "working".to_owned();
                    guard.auth_prompt = "Verifying code with Apple…".to_owned();
                    if !reply_request_json(&json!({ "action": "code", "code": digits }).to_string())
                    {
                        guard.last_handled_prompt_seq = 0;
                        guard.auth_stage = "two-factor".to_owned();
                        let err = "Could not deliver verification code. Try signing in again.";
                        guard.last_error = err.to_owned();
                        response = json!({ "ok": false, "error": err });
                    }
                }
                notify_changed = true;
            }
            "resend-sms" => {
                let mut guard = state.lock().unwrap();
                let target_id = if guard.last_sms_active && guard.trusted_numbers.len() > 1 {
                    let next = guard
                        .last_sms_number_id
                        .and_then(|cur| {
                            guard
                                .trusted_numbers
                                .iter()
                                .position(|(id, _)| *id == cur)
                                .map(|idx| guard.trusted_numbers[(idx + 1) % guard.trusted_numbers.len()].0)
                        })
                        .or_else(|| guard.trusted_numbers.first().map(|(id, _)| *id));
                    next
                } else {
                    guard
                        .last_sms_number_id
                        .or_else(|| guard.trusted_numbers.first().map(|(id, _)| *id))
                };
                let payload = match target_id {
                    Some(id) => json!({ "action": "sms", "numberId": id }),
                    None => json!({ "action": "sms" }),
                };
                guard.last_handled_prompt_seq = guard.active_prompt_seq;
                guard.auth_stage = "working".to_owned();
                guard.auth_prompt = "Requesting an SMS verification code from Apple…".to_owned();
                if !reply_request_json(&payload.to_string()) {
                    guard.last_handled_prompt_seq = 0;
                    guard.auth_stage = "two-factor".to_owned();
                    let err = "Couldn’t request an SMS verification code. Try again.";
                    guard.last_error = err.to_owned();
                    response = json!({ "ok": false, "error": err });
                }
                notify_changed = true;
            }
            "send-to-devices" => {
                let mut guard = state.lock().unwrap();
                guard.last_handled_prompt_seq = guard.active_prompt_seq;
                guard.auth_stage = "working".to_owned();
                guard.auth_prompt = "Sending verification code to your Apple devices…".to_owned();
                if !reply_request_json(&json!({ "action": "devices" }).to_string()) {
                    guard.last_handled_prompt_seq = 0;
                    guard.auth_stage = "two-factor".to_owned();
                }
                notify_changed = true;
            }
            "install-remote" => {
                let mut start_download: Option<(String, String, Arc<Notify>)> = None;
                {
                    let mut guard = state.lock().unwrap();
                    if !cmd.metadata_url.is_empty() {
                        guard.endpoint = cmd.metadata_url.clone();
                    }
                    if !cmd.udid.is_empty() {
                        guard.selected_udid = cmd.udid.clone();
                    }
                    if !cmd.artifact_url.starts_with("https://") {
                        let err = "No direct iOS build artifact is available yet.";
                        guard.last_error = err.to_owned();
                        response = json!({ "ok": false, "error": err });
                        notify_changed = true;
                    } else if let Some(udid) = guard.effective_udid() {
                        guard.cancel_active();
                        guard.active_slug = cmd.slug.clone();
                        guard.phase = "downloading".to_owned();
                        guard.download_percent = 1;
                        guard.install_percent = 0;
                        guard.last_error.clear();
                        guard.active_install = Some(PendingInstall {
                            slug: cmd.slug.clone(),
                            build_number: cmd.build_number,
                            udid: udid.clone(),
                            staged_ipa: None,
                        });
                        let cancel = Arc::new(Notify::new());
                        guard.download_cancel = Some(cancel.clone());
                        start_download = Some((cmd.artifact_url.clone(), udid, cancel));
                        notify_changed = true;
                    } else {
                        let err = "Connect your iPhone by USB (or Wi-Fi Sync) and click Refresh first.";
                        guard.last_error = err.to_owned();
                        response = json!({ "ok": false, "error": err });
                        notify_changed = true;
                    }
                }
                if let Some((url, udid, cancel)) = start_download {
                    spawn_download_and_sign(rt.handle(), state.clone(), out.clone(), url, udid, cancel);
                }
            }
            "sign-out" => {
                let mut guard = state.lock().unwrap();
                guard.cancel_active();
                clear_saved_session_store();
                guard.apple_signed_in = false;
                guard.last_error.clear();
                notify_changed = true;
            }
            "cancel" => {
                let mut guard = state.lock().unwrap();
                guard.cancel_active();
                guard.last_error.clear();
                notify_changed = true;
            }
            _ => {
                response = json!({ "ok": false, "error": format!("Unsupported operation: {}", cmd.op) });
            }
        }

        emit_line(&out, &json!({ "id": cmd.id, "result": response }));
        if notify_changed {
            push_changed(&out, &state);
        }
    }
}
