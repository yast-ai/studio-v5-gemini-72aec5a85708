mod apple_transport;
pub mod desktop_install;
mod install;
mod ipa;
pub mod local_storage;
pub mod machine;

use apple_codesign_quick::ProvisioningProfile;

use isideload::{
    anisette::{AnisetteDataGenerator, AnisetteProvider},
    auth::{
        apple_account::{
            AppToken, AppleAccount, TwoFactorCallbackParams, TwoFactorCallbackResponse,
        },
        grandslam::GrandSlam,
    },
    dev::{
        developer_session::DeveloperSession,
        device_type::DeveloperDeviceType,
        devices::DevicesApi,
        teams::{DeveloperTeam, TeamsApi},
    },
    sideload::{
        SideloaderBuilder,
        builder::{ExtensionsBehavior, ExtensionsBehaviorSelection},
    },
    util::{
        callbacks::{ExtensionsBehaviorCallbackBox, MaxCertsCallbackBox},
        plist::PlistDataExtract,
    },
};
use rootcause::Report;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    ffi::{CStr, CString, c_char},
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{Mutex as AsyncMutex, RwLock, mpsc, oneshot};
use zeroize::Zeroizing;

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "lowercase")]
enum Request {
    Check(Connection),
    Authorize(Start),
    Resume(Connection),
    Install(install::Install),
    #[serde(rename = "desktop-install")]
    DesktopInstall(desktop_install::DesktopInstall),
}

type Replies = Arc<AsyncMutex<mpsc::Receiver<Reply>>>;
type Shared = Arc<Mutex<Value>>;

struct Job {
    state: Shared,
    reply: mpsc::Sender<Reply>,
    cancel: Option<oneshot::Sender<()>>,
}

#[derive(Deserialize)]
struct Start {
    email: String,
    password: Zeroizing<String>,
    #[serde(flatten)]
    connection: Connection,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Connection {
    metadata_url: String,
    device_id: String,
    work_directory: PathBuf,
}

#[derive(Deserialize, Serialize)]
struct SigningSession {
    account_id: String,
    token: Zeroizing<String>,
    duration: u64,
    expiry: u64,
}

const SESSION_SERVICE: &str = "dev.disposabl.mobile.apple-session";
const SESSION_SCOPE: &str = "apple-account";
const SESSION_KEY: &str = "authorization";
const MACHINE_SERVICE: &str = "dev.disposabl.mobile.machine.macos";
const MACHINE_SCOPE: &str = "macos-v3";
const SIGNING_KEY_SERVICE: &str = "dev.disposabl.mobile.signing-key";
const OPERATION_TIMEOUT: Duration = Duration::from_secs(240);

impl SigningSession {
    fn expired(&self) -> bool {
        let expiry = match self.expiry {
            seconds @ 1_000_000_000..=9_999_999_999 => seconds,
            millis @ 1_000_000_000_000..=9_999_999_999_999 => millis / 1000,
            _ => return false, // Apple's live check is authoritative.
        };
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .is_ok_and(|now| now.as_secs() >= expiry)
    }

    fn app_token(&self) -> AppToken {
        AppToken {
            token: self.token.to_string(),
            duration: self.duration,
            expiry: self.expiry,
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
enum Reply {
    Code {
        code: String,
    },
    Devices,
    Sms {
        #[serde(default, rename = "numberId")]
        number_id: Option<u32>,
    },
    Resend,
    Abort,
    Sign {
        input: PathBuf,
        output: PathBuf,
    },
}

static VERIFICATION_PROMPT_SEQ: AtomicU64 = AtomicU64::new(1);

fn job() -> &'static Mutex<Option<Job>> {
    static JOB: OnceLock<Mutex<Option<Job>>> = OnceLock::new();
    JOB.get_or_init(|| Mutex::new(None))
}

fn status(state: &Shared, phase: &str) {
    *state.lock().unwrap() = json!({ "phase": phase });
}

fn verification_state(params: &TwoFactorCallbackParams, prompt_seq: u64) -> Value {
    json!({
        "phase": "verification",
        "promptSeq": prompt_seq,
        "acceptsCode": !params.unknown,
        "unknown": params.unknown,
        "sms": params.sms,
        "numbers": params.numbers,
        "selectedNumberId": params.selected_number_id,
        "codeRejected": params.last_error.is_some(),
        "lastError": params.last_error,
    })
}

fn map_two_factor_reply(
    reply: Option<Reply>,
    params: &TwoFactorCallbackParams,
) -> TwoFactorCallbackResponse {
    match reply {
        Some(Reply::Code { code }) if !params.unknown => {
            let digits: String = code.chars().filter(char::is_ascii_digit).collect();
            if digits.len() == 6 {
                TwoFactorCallbackResponse::SubmitCode(digits)
            } else {
                TwoFactorCallbackResponse::Abort
            }
        }
        Some(Reply::Sms { number_id }) => {
            let resolved = number_id
                .or(params.selected_number_id)
                .or_else(|| params.numbers.first().map(|n| n.id));
            match resolved {
                Some(id) => TwoFactorCallbackResponse::SendSms(id),
                None => TwoFactorCallbackResponse::SendToDevices,
            }
        }
        Some(Reply::Devices) => TwoFactorCallbackResponse::SendToDevices,
        Some(Reply::Resend) if !params.unknown => TwoFactorCallbackResponse::ResendCode,
        Some(Reply::Resend) => TwoFactorCallbackResponse::SendToDevices,
        _ => TwoFactorCallbackResponse::Abort,
    }
}

async fn verify(
    params: TwoFactorCallbackParams,
    state: Shared,
    replies: Replies,
) -> Result<TwoFactorCallbackResponse, Report> {
    let prompt_seq = VERIFICATION_PROMPT_SEQ.fetch_add(1, Ordering::Relaxed);
    *state.lock().unwrap() = verification_state(&params, prompt_seq);
    let reply = replies.lock().await.recv().await;
    let result = map_two_factor_reply(reply, &params);
    status(&state, "authorizing");
    Ok(result)
}

fn machine_provider(endpoint: &str) -> Result<machine::MachineProvider, &'static str> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    machine::MachineProvider::new(
        endpoint,
        local_storage::device_storage(MACHINE_SERVICE, MACHINE_SCOPE),
    )
    .map_err(|_| "metadata")
}

async fn check_signing_service(connection: Connection) -> Result<(), &'static str> {
    tokio::time::timeout(Duration::from_secs(25), async {
        let provider = machine_provider(&connection.metadata_url)?;
        let info = provider.get_client_info().await.map_err(|_| "metadata")?;
        let apple = GrandSlam::new(info, false, None)
            .await
            .map_err(|_| "apple-service")?;
        let mut generator = AnisetteDataGenerator::new(Arc::new(RwLock::new(provider)));
        generator
            .get_anisette_data(Arc::new(apple))
            .await
            .map_err(|_| "machine-provisioning")?;
        Ok(())
    })
    .await
    .unwrap_or(Err("metadata-timeout"))
}

async fn authorize_session(
    endpoint: &str,
    credentials: Option<(String, Zeroizing<String>)>,
    state: &Shared,
    replies: &Replies,
) -> Result<(DeveloperSession, String, DeveloperTeam), &'static str> {
    // The metadata provider receives randomly generated machine requests.
    // Account authentication and the signing token are used only with Apple.
    let provider = machine_provider(endpoint)?;
    let storage = local_storage::device_storage(SESSION_SERVICE, SESSION_SCOPE);
    let resuming = credentials.is_none();
    let (mut developer, session) = if let Some((email, password)) = credentials {
        let mut account = AppleAccount::builder(&email)
            .anisette_provider(provider)
            .err_429_retries(None)
            .build()
            .await
            .map_err(|_| "apple-service")?;
        apple_transport::configure(&mut account.grandslam_client)?;
        account
            .login(&password, {
                let state = state.clone();
                let replies = replies.clone();
                move |params| verify(params, state.clone(), replies.clone())
            })
            .await
            .map_err(|error| apple_failure(state, "apple-account", &error))?;
        drop(password);
        status(state, "developer-token");
        let token = account
            .get_app_token("xcode.auth")
            .await
            .map_err(|error| apple_failure(state, "apple-developer-token", &error))?;
        let account_id = account
            .spd
            .as_ref()
            .and_then(|identity| identity.get_string("adsid").ok())
            .ok_or("apple-developer-token")?;
        let session = SigningSession {
            account_id,
            token: Zeroizing::new(token.token),
            duration: token.duration,
            expiry: token.expiry,
        };
        let developer = DeveloperSession::new(
            session.app_token(),
            session.account_id.clone(),
            account.grandslam_client.clone(),
            account.anisette_generator.clone(),
        );
        (developer, session)
    } else {
        let data = storage
            .retrieve(SESSION_KEY)
            .map_err(|_| "resume-unavailable")?
            .map(Zeroizing::new)
            .ok_or("idle")?;
        let session: SigningSession = serde_json::from_str(&data).map_err(|_| "reauthorize")?;
        if session.expired() {
            let _ = storage.delete(SESSION_KEY);
            return Err("reauthorize");
        }
        let info = provider
            .get_client_info()
            .await
            .map_err(|_| "resume-unavailable")?;
        let mut apple = Arc::new(
            GrandSlam::new(info, false, None)
                .await
                .map_err(|_| "resume-unavailable")?,
        );
        apple_transport::configure(&mut apple)?;
        let generator = AnisetteDataGenerator::new(Arc::new(RwLock::new(provider)));
        let developer = DeveloperSession::new(
            session.app_token(),
            session.account_id.clone(),
            apple,
            generator,
        );
        (developer, session)
    };
    let mut teams = developer.list_teams().await.map_err(|error| {
        apple_failure(
            state,
            if resuming {
                "reauthorize"
            } else {
                "team-service"
            },
            &error,
        )
    })?;
    if teams.is_empty() {
        return Err("team");
    }
    // Prefer a paid / organization team when an Apple Account belongs to multiple teams.
    let preferred_index = teams
        .iter()
        .position(|team| {
            team.r#type
                .as_deref()
                .is_some_and(|kind| !kind.eq_ignore_ascii_case("Individual") && !kind.eq_ignore_ascii_case("Free"))
        })
        .unwrap_or(0);
    let team = teams.remove(preferred_index);
    if !resuming {
        let bytes = Zeroizing::new(serde_json::to_string(&session).map_err(|_| "authorization")?);
        let _ = storage.store(SESSION_KEY, &bytes);
    }
    Ok((developer, session.account_id, team))
}

async fn run(
    connection: Connection,
    credentials: Option<(String, Zeroizing<String>)>,
    state: Shared,
    replies: Replies,
) -> Result<(), &'static str> {
    let (developer, account_id, team) = tokio::time::timeout(
        OPERATION_TIMEOUT,
        authorize_session(&connection.metadata_url, credentials, &state, &replies),
    )
    .await
    .unwrap_or(Err("timeout"))?;

    // File selection is user-paced. Start the signing deadline after selection.
    status(&state, "authorized");
    let (input, output) = match replies.lock().await.recv().await {
        Some(Reply::Sign { input, output }) => (input, output),
        _ => return Err("cancelled"),
    };
    tokio::time::timeout(
        OPERATION_TIMEOUT,
        sign_ipa(
            developer, account_id, team, connection, input, output, &state,
        ),
    )
    .await
    .unwrap_or(Err("signing-timeout"))
}

async fn sign_ipa(
    mut developer: DeveloperSession,
    account_id: String,
    team: DeveloperTeam,
    connection: Connection,
    input: PathBuf,
    output: PathBuf,
    state: &Shared,
) -> Result<(), &'static str> {
    status(state, "signing");
    let (_workspace, app) =
        ipa::unpack(&input, &connection.work_directory).map_err(|_| "invalid-ipa")?;
    status(state, "provisioning-device");
    developer
        .ensure_device_registered(
            &team,
            "iPhone",
            &connection.device_id,
            Some(DeveloperDeviceType::Ios),
        )
        .await
        .map_err(|error| apple_failure(state, "provisioning", &error))?;
    status(state, "signing");
    let mut signer = SideloaderBuilder::<MaxCertsCallbackBox, ExtensionsBehaviorCallbackBox>::new(
        developer, account_id,
    )
    .machine_name("Disposabl".into())
    .extensions_behavior(ExtensionsBehaviorSelection::Fixed(
        ExtensionsBehavior::ReuseMain,
    ))
    .storage(local_storage::device_storage(
        SIGNING_KEY_SERVICE,
        "personal-team",
    ))
    .build();
    let (signed, _) = signer
        .sign_app::<fn(f32) -> std::future::Ready<()>, _>(
            app,
            Some(team),
            false,
            None,
            None, // Signing never takes the pairing record.
            Some(&connection.device_id),
        )
        .await
        .map_err(|error| apple_failure(state, "signing-failed", &error))?;
    ipa::package(&signed, &output).map_err(|_| "output")?;
    Ok(())
}

fn apple_failure(state: &Shared, phase: &'static str, error: &Report) -> &'static str {
    let raw = error.to_string();
    let detail: String = raw
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .take(2)
        .collect::<Vec<_>>()
        .join(" — ")
        .chars()
        .take(180)
        .collect();
    if let Some((kind, code)) = apple_transport::token_diagnostic(error) {
        *state.lock().unwrap() = json!({
            "phase": phase,
            "errorKind": kind,
            "errorCode": code,
            "errorDetail": detail,
        });
    } else if !detail.is_empty() {
        *state.lock().unwrap() = json!({
            "phase": phase,
            "errorDetail": detail,
        });
    }
    phase
}

fn valid_device_id(value: &str) -> bool {
    let hex = |part: &str| part.bytes().all(|byte| byte.is_ascii_hexdigit());
    match value.split_once('-') {
        Some((left, right)) => left.len() == 8 && right.len() == 16 && hex(left) && hex(right),
        None => value.len() == 40 && hex(value),
    }
}

fn valid(connection: &Connection) -> bool {
    let Ok(parsed) = url::Url::parse(&connection.metadata_url) else {
        return false;
    };
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    !host.is_empty()
        && host.contains('.')
        && host
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-' || byte == b'.')
        && valid_device_id(&connection.device_id)
        && connection.work_directory.is_absolute()
        && connection.work_directory.is_dir()
}

fn profile_device_id(profile: &Path) -> Option<String> {
    // iOS has already verified this app's own embedded profile. Use its
    // device list only when it identifies exactly one device.
    let data = fs::read(profile).ok()?;
    let profile = ProvisioningProfile::parse(&data).ok()?;
    let devices = profile.plist().get("ProvisionedDevices")?.as_array()?;
    let [only] = devices.as_slice() else {
        return None;
    };
    let value = only.as_string().filter(|value| valid_device_id(value))?;
    Some(value.to_owned())
}

/// Reads the device identifier locally from the app's own development profile.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn il_profile_device_id(path: *const c_char) -> *mut c_char {
    if path.is_null() {
        return std::ptr::null_mut();
    }
    let Ok(path) = unsafe { CStr::from_ptr(path) }.to_str() else {
        return std::ptr::null_mut();
    };
    profile_device_id(Path::new(path))
        .and_then(|value| CString::new(value).ok())
        .map_or(std::ptr::null_mut(), CString::into_raw)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn il_inspect_ipa(path: *const c_char) -> *mut c_char {
    if path.is_null() {
        return std::ptr::null_mut();
    }
    let Ok(path) = (unsafe { CStr::from_ptr(path) }).to_str() else {
        return std::ptr::null_mut();
    };
    ipa::inspect(Path::new(path))
        .ok()
        .and_then(|app| serde_json::to_string(&app).ok())
        .and_then(|json| CString::new(json).ok())
        .map_or(std::ptr::null_mut(), CString::into_raw)
}

#[unsafe(no_mangle)]
pub extern "C" fn il_max_ipa_bytes() -> u64 {
    ipa::MAX_IPA_BYTES
}

#[unsafe(no_mangle)]
pub extern "C" fn il_has_saved_session() -> i32 {
    let storage = local_storage::device_storage(SESSION_SERVICE, SESSION_SCOPE);
    let Ok(Some(data)) = storage.retrieve(SESSION_KEY) else {
        return 0;
    };
    let Ok(session) = serde_json::from_str::<SigningSession>(&data) else {
        return 0;
    };
    i32::from(!session.expired())
}

#[unsafe(no_mangle)]
pub extern "C" fn il_clear_saved_session() {
    let storage = local_storage::device_storage(SESSION_SERVICE, SESSION_SCOPE);
    let _ = storage.delete(SESSION_KEY);
}

#[unsafe(no_mangle)]
pub extern "C" fn il_list_devices() -> *mut c_char {
    let devices = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map(|rt| rt.block_on(desktop_install::list_devices()))
        .unwrap_or_default();
    let json = serde_json::to_string(&devices).unwrap_or_else(|_| "[]".into());
    CString::new(json).unwrap().into_raw()
}

unsafe fn decode<T: serde::de::DeserializeOwned>(value: *const c_char) -> Option<T> {
    if value.is_null() {
        return None;
    }
    serde_json::from_slice(unsafe { CStr::from_ptr(value) }.to_bytes()).ok()
}

/// Starts a single in-process job. Input is UTF-8 JSON and valid for the duration of the call.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn il_sign_start(input: *const c_char) -> i32 {
    let Some(request) = (unsafe { decode::<Request>(input) }) else {
        return 0;
    };
    let phase = match &request {
        Request::Check(connection) if valid(connection) => "checking",
        Request::Authorize(start)
            if valid(&start.connection)
                && !start.email.is_empty()
                && !start.password.is_empty() =>
        {
            "authorizing"
        }
        Request::Resume(connection) if valid(connection) => "authorizing",
        Request::Install(install) if install.valid() => "install-connecting",
        Request::DesktopInstall(install) if install.valid() => "install-connecting",
        _ => return 0,
    };
    let mut active = job().lock().unwrap();
    if let Some(previous) = active.take() {
        if let Some(cancel) = previous.cancel {
            let _ = cancel.send(());
        }
    }
    let state = Arc::new(Mutex::new(json!({ "phase": phase })));
    let worker_state = state.clone();
    let (reply, receive) = mpsc::channel(1);
    let (cancel, cancelled) = oneshot::channel();
    let worker = std::thread::Builder::new()
        .name("Install Lab signing".into())
        .spawn(move || {
            let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
            else {
                status(&worker_state, "unavailable");
                return;
            };
            let work = async {
                match request {
                    Request::Check(connection) => {
                        check_signing_service(connection).await?;
                        Ok("ready")
                    }
                    Request::Authorize(start) => {
                        run(
                            start.connection,
                            Some((start.email, start.password)),
                            worker_state.clone(),
                            Arc::new(AsyncMutex::new(receive)),
                        )
                        .await?;
                        Ok("signed")
                    }
                    Request::Resume(connection) => {
                        run(
                            connection,
                            None,
                            worker_state.clone(),
                            Arc::new(AsyncMutex::new(receive)),
                        )
                        .await?;
                        Ok("signed")
                    }
                    Request::Install(request) => {
                        tokio::time::timeout(
                            OPERATION_TIMEOUT,
                            install::run(request, worker_state.clone()),
                        )
                        .await
                        .unwrap_or(Err("install-timeout"))?;
                        Ok("installed")
                    }
                    Request::DesktopInstall(request) => {
                        tokio::time::timeout(
                            OPERATION_TIMEOUT,
                            desktop_install::run(request, worker_state.clone()),
                        )
                        .await
                        .unwrap_or(Err("install-timeout"))?;
                        Ok("installed")
                    }
                }
            };
            let result = runtime.block_on(async {
                tokio::select! {
                    _ = cancelled => Err("cancelled"),
                    result = work => result,
                }
            });
            let phase = result.unwrap_or_else(|phase| phase);
            let mut current = worker_state.lock().unwrap();
            if current["phase"] != phase {
                *current = json!({ "phase": phase });
            }
        });
    if worker.is_err() {
        return 0;
    }
    *active = Some(Job {
        state,
        reply,
        cancel: Some(cancel),
    });
    1
}

fn apply_reply(job: &Job, value: Reply) -> bool {
    let mut state = job.state.lock().unwrap();
    let current_phase = state.get("phase").and_then(Value::as_str).unwrap_or("");
    let next_phase = match &value {
        Reply::Code { .. } | Reply::Devices | Reply::Sms { .. } | Reply::Resend => {
            if current_phase != "verification" {
                return false;
            }
            Some("authorizing")
        }
        Reply::Sign { .. } => {
            if current_phase != "authorized" {
                return false;
            }
            Some("signing")
        }
        Reply::Abort => {
            if current_phase != "verification" && current_phase != "authorized" {
                return false;
            }
            None
        }
    };
    if job.reply.try_send(value).is_err() {
        return false;
    }
    if let Some(phase) = next_phase {
        *state = json!({ "phase": phase });
    }
    true
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn il_sign_reply(input: *const c_char) -> i32 {
    let Some(value) = (unsafe { decode::<Reply>(input) }) else {
        return 0;
    };
    i32::from(
        job()
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|job| apply_reply(job, value)),
    )
}

#[unsafe(no_mangle)]
pub extern "C" fn il_sign_status() -> *mut c_char {
    let active = job().lock().unwrap();
    let value = active
        .as_ref()
        .map(|job| job.state.lock().unwrap().to_string())
        .unwrap_or_else(|| "{\"phase\":\"idle\"}".into());
    CString::new(value).unwrap().into_raw()
}

#[unsafe(no_mangle)]
pub extern "C" fn il_sign_cancel() {
    if let Some(cancel) = job()
        .lock()
        .unwrap()
        .as_mut()
        .and_then(|job| job.cancel.take())
    {
        let _ = cancel.send(());
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn il_sign_free(value: *mut c_char) {
    if !value.is_null() {
        drop(unsafe { CString::from_raw(value) });
    }
}

pub fn start_request_json(json_str: &str) -> bool {
    let Ok(cstr) = CString::new(json_str) else {
        return false;
    };
    unsafe { il_sign_start(cstr.as_ptr()) == 1 }
}

pub fn reply_request_json(json_str: &str) -> bool {
    let Ok(cstr) = CString::new(json_str) else {
        return false;
    };
    unsafe { il_sign_reply(cstr.as_ptr()) == 1 }
}

pub fn current_status() -> Value {
    let active = job().lock().unwrap();
    active
        .as_ref()
        .map(|job| job.state.lock().unwrap().clone())
        .unwrap_or_else(|| json!({ "phase": "idle" }))
}

pub fn cancel_current() {
    il_sign_cancel();
}

pub fn has_saved_session_flag() -> bool {
    il_has_saved_session() == 1
}

pub fn clear_saved_session_store() {
    il_clear_saved_session();
}

pub fn inspect_ipa_file(path: &Path) -> Option<Value> {
    let meta = ipa::inspect(path).ok()?;
    serde_json::to_value(meta).ok()
}

pub fn max_ipa_bytes() -> u64 {
    ipa::MAX_IPA_BYTES
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn sample(directory: &Path, bundle_id: &str, extra_path: &str) -> PathBuf {
        let source = directory.join("fixture.ipa");
        let mut archive = zip::ZipWriter::new(fs::File::create(&source).unwrap());
        archive
            .start_file(
                "Payload/ExactSample.app/Info.plist",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        let info = plist::Dictionary::from_iter([
            (
                String::from("CFBundleIdentifier"),
                plist::Value::String(bundle_id.into()),
            ),
            (
                String::from("CFBundleExecutable"),
                plist::Value::String("ExactSample".into()),
            ),
            (
                String::from("CFBundleVersion"),
                plist::Value::String("3.02".into()),
            ),
        ]);
        plist::to_writer_xml(&mut archive, &info).unwrap();
        archive
            .start_file(
                "Payload/ExactSample.app/ExactSample",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        archive.write_all(b"fixture").unwrap();
        archive
            .start_file(extra_path, zip::write::SimpleFileOptions::default())
            .unwrap();
        archive.write_all(b"asset").unwrap();
        archive.finish().unwrap();
        source
    }

    #[test]
    fn round_trips_app_metadata_executable_and_resources() {
        let directory = tempfile::tempdir().unwrap();
        let bundle_id = "dev.disposabl.test-other-app";
        let resource = "Resources/tile.png";
        let source = sample(
            directory.path(),
            bundle_id,
            &format!("Payload/ExactSample.app/{resource}"),
        );
        let metadata = ipa::inspect(&source).unwrap();
        assert_eq!(metadata.bundle_id, bundle_id);
        assert_eq!(metadata.build, "3.02");
        let (_workspace, app) = ipa::unpack(&source, directory.path()).unwrap();
        let repacked = directory.path().join("repacked.ipa");
        ipa::package(&app, &repacked).unwrap();
        let (_workspace, app) = ipa::unpack(&repacked, directory.path()).unwrap();
        assert_eq!(fs::read(app.join("ExactSample")).unwrap(), b"fixture");
        assert_eq!(fs::read(app.join(resource)).unwrap(), b"asset");
    }

    #[test]
    fn rejects_an_archive_that_escapes_payload() {
        let directory = tempfile::tempdir().unwrap();
        let source = sample(
            directory.path(),
            "dev.disposabl.test",
            "Payload/ExactSample.app/../escape",
        );
        assert!(ipa::inspect(&source).is_err());
        assert!(ipa::unpack(&source, directory.path()).is_err());
    }

    #[test]
    fn round_trips_external_ipa_when_available() {
        let Some(path) = std::env::var_os("INSTALL_LAB_TEST_IPA") else {
            return;
        };
        let path = PathBuf::from(path);
        let metadata = ipa::inspect(&path).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let (_workspace, app) = ipa::unpack(&path, directory.path()).unwrap();
        let repacked = directory.path().join("repacked.ipa");
        ipa::package(&app, &repacked).unwrap();
        let result = ipa::inspect(&repacked).unwrap();
        assert_eq!(metadata.bundle_id, result.bundle_id);
        assert_eq!(metadata.name, result.name);
        assert_eq!(metadata.build, result.build);
        eprintln!(
            "Validated and repackaged {} ({})",
            result.name, result.bundle_id
        );
    }

    #[test]
    fn apply_reply_transitions_state_atomically_and_rejects_duplicates() {
        let state = Arc::new(Mutex::new(json!({
            "phase": "verification",
            "promptSeq": 7,
            "acceptsCode": true,
            "sms": true,
        })));
        let (tx, mut rx) = mpsc::channel(1);
        let job = Job {
            state: state.clone(),
            reply: tx,
            cancel: None,
        };

        assert!(apply_reply(
            &job,
            Reply::Code {
                code: "123 456".into(),
            }
        ));
        assert_eq!(state.lock().unwrap()["phase"], "authorizing");
        // A duplicate reply arriving while authorizing must be rejected so it
        // cannot sit buffered for a subsequent prompt.
        assert!(!apply_reply(
            &job,
            Reply::Code {
                code: "654321".into(),
            }
        ));
        assert!(matches!(rx.try_recv(), Ok(Reply::Code { code }) if code == "123 456"));
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn maps_two_factor_replies_and_serializes_trusted_numbers() {
        let params = TwoFactorCallbackParams {
            last_error: Some("-21669 - Incorrect Verification Code".into()),
            unknown: false,
            sms: false,
            numbers: vec![
                isideload::auth::apple_account::TrustedNumber {
                    number_with_dial_code: "+1 (•••) •••-••42".into(),
                    last_two_digits: "42".into(),
                    push_mode: "sms".into(),
                    id: 1,
                },
                isideload::auth::apple_account::TrustedNumber {
                    number_with_dial_code: "+1 (•••) •••-••99".into(),
                    last_two_digits: "99".into(),
                    push_mode: "sms".into(),
                    id: 2,
                },
            ],
            selected_number_id: None,
        };

        let payload = verification_state(&params, 42);
        assert_eq!(payload["phase"], "verification");
        assert_eq!(payload["promptSeq"], 42);
        assert_eq!(payload["acceptsCode"], true);
        assert_eq!(payload["sms"], false);
        assert_eq!(payload["codeRejected"], true);
        assert_eq!(payload["lastError"], "-21669 - Incorrect Verification Code");
        assert_eq!(payload["numbers"].as_array().unwrap().len(), 2);

        assert!(matches!(
            map_two_factor_reply(Some(Reply::Code { code: " 123-456\n".into() }), &params),
            TwoFactorCallbackResponse::SubmitCode(code) if code == "123456"
        ));
        assert!(matches!(
            map_two_factor_reply(Some(Reply::Sms { number_id: Some(2) }), &params),
            TwoFactorCallbackResponse::SendSms(2)
        ));
        assert!(matches!(
            map_two_factor_reply(Some(Reply::Sms { number_id: None }), &params),
            TwoFactorCallbackResponse::SendSms(1)
        ));
        assert!(matches!(
            map_two_factor_reply(Some(Reply::Resend), &params),
            TwoFactorCallbackResponse::ResendCode
        ));
        assert!(matches!(
            map_two_factor_reply(Some(Reply::Devices), &params),
            TwoFactorCallbackResponse::SendToDevices
        ));
    }
}
