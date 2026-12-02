use crate::Shared;
#[cfg(target_os = "macos")]
use crate::ipa;
use idevice::{
    IdeviceService,
    lockdown::LockdownClient,
    usbmuxd::{Connection, UsbmuxdAddr, UsbmuxdConnection, UsbmuxdDevice},
    utils::installation::install_package_with_callback,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::BTreeMap, path::PathBuf, time::Duration};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedDevice {
    pub udid: String,
    pub name: String,
    pub transport: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInstall {
    pub udid: String,
    pub ipa: PathBuf,
}

impl DesktopInstall {
    pub fn valid(&self) -> bool {
        !self.udid.is_empty() && self.ipa.is_absolute() && self.ipa.is_file()
    }
}

pub async fn list_devices() -> Vec<ConnectedDevice> {
    probe_devices().await.0
}

pub async fn probe_devices() -> (Vec<ConnectedDevice>, Option<String>) {
    let mut found: BTreeMap<String, ConnectedDevice> = BTreeMap::new();
    let mut mux_hint: Option<String> = None;

    // 1. Cross-platform usbmuxd discovery (USB + Wi-Fi Sync, zero Xcode dependency).
    match tokio::time::timeout(Duration::from_secs(4), UsbmuxdConnection::default()).await {
        Ok(Ok(mut mux)) => {
            if let Ok(Ok(raw_devices)) =
                tokio::time::timeout(Duration::from_secs(4), mux.get_devices()).await
            {
                let mut best: BTreeMap<String, UsbmuxdDevice> = BTreeMap::new();
                for dev in raw_devices {
                    match best.get(&dev.udid) {
                        Some(existing) if matches!(existing.connection_type, Connection::Usb) => {}
                        _ => {
                            best.insert(dev.udid.clone(), dev);
                        }
                    }
                }
                let addr = UsbmuxdAddr::default();
                for (udid, dev) in best {
                    let transport = match dev.connection_type {
                        Connection::Usb => "usb",
                        Connection::Network(_) => "wifi",
                        Connection::Unknown(_) => "unknown",
                    };
                    let provider = dev.to_provider(addr.clone(), "Disposabl");
                    let name = tokio::time::timeout(Duration::from_secs(3), async {
                        let mut lockdown = LockdownClient::connect(&provider).await.ok()?;
                        let val = lockdown.get_value(Some("DeviceName"), None).await.ok()?;
                        val.as_string().map(str::to_owned)
                    })
                    .await
                    .ok()
                    .flatten()
                    .unwrap_or_else(|| "iPhone".to_owned());

                    found.insert(
                        udid.clone(),
                        ConnectedDevice {
                            udid,
                            name,
                            transport: transport.to_owned(),
                        },
                    );
                }
            }
        }
        _ => {
            #[cfg(target_os = "linux")]
            {
                mux_hint = Some(
                    "usbmuxd is not running. Install it with: sudo apt install usbmuxd (then plug in your iPhone and tap Trust).".to_owned(),
                );
            }
            #[cfg(target_os = "windows")]
            {
                mux_hint = Some(
                    "Apple Mobile Device Service not found. Install Apple Devices from the Microsoft Store (or iTunes), then plug in your iPhone and tap Trust.".to_owned(),
                );
            }
        }
    }

    // 2. macOS CoreDevice Wi-Fi / USB discovery via `xcrun devicectl` when available.
    #[cfg(target_os = "macos")]
    for dev in list_devicectl_devices().await {
        found.entry(dev.udid.clone()).or_insert(dev);
    }

    let devices: Vec<ConnectedDevice> = found.into_values().collect();
    if !devices.is_empty() {
        mux_hint = None;
    }
    (devices, mux_hint)
}

#[cfg(target_os = "macos")]
async fn list_devicectl_devices() -> Vec<ConnectedDevice> {
    let Ok(dir) = tempfile::tempdir() else {
        return Vec::new();
    };
    let out_path = dir.path().join("devices.json");
    let status = tokio::time::timeout(
        Duration::from_secs(8),
        tokio::process::Command::new("/usr/bin/xcrun")
            .args(["devicectl", "list", "devices", "--json-output"])
            .arg(&out_path)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status(),
    )
    .await;
    if !matches!(status, Ok(Ok(s)) if s.success()) {
        return Vec::new();
    }
    let Ok(bytes) = std::fs::read(&out_path) else {
        return Vec::new();
    };
    let Ok(root) = serde_json::from_slice::<Value>(&bytes) else {
        return Vec::new();
    };
    let Some(devices) = root
        .get("result")
        .and_then(|r| r.get("devices"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    let mut results = Vec::new();
    for item in devices {
        let hw = item.get("hardwareProperties");
        let conn = item.get("connectionProperties");
        let props = item.get("deviceProperties");
        let reality = hw.and_then(|v| v.get("reality")).and_then(Value::as_str);
        let platform = hw.and_then(|v| v.get("platform")).and_then(Value::as_str);
        let pairing = conn
            .and_then(|v| v.get("pairingState"))
            .and_then(Value::as_str);
        let tunnel_state = conn
            .and_then(|v| v.get("tunnelState"))
            .and_then(Value::as_str);
        let transport_raw = conn
            .and_then(|v| v.get("transportType"))
            .and_then(Value::as_str);
        if reality != Some("physical")
            || platform != Some("iOS")
            || pairing != Some("paired")
            || tunnel_state == Some("unavailable")
            || transport_raw.is_none()
        {
            continue;
        }
        let Some(udid) = hw.and_then(|v| v.get("udid")).and_then(Value::as_str) else {
            continue;
        };
        let name = props
            .and_then(|v| v.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("iPhone");
        let transport = match transport_raw {
            Some("wired") => "usb",
            Some("localNetwork") => "wifi",
            _ => "wifi",
        };
        results.push(ConnectedDevice {
            udid: udid.to_owned(),
            name: name.to_owned(),
            transport: transport.to_owned(),
        });
    }
    results
}

pub async fn run(request: DesktopInstall, state: Shared) -> Result<(), &'static str> {
    // 1. Try direct usbmuxd install first (works over USB and Finder Wi-Fi Sync with zero Xcode dependency).
    if let Ok(Ok(mut mux)) =
        tokio::time::timeout(Duration::from_secs(5), UsbmuxdConnection::default()).await
        && let Ok(Ok(devices)) =
            tokio::time::timeout(Duration::from_secs(5), mux.get_devices()).await
        && let Some(target) = devices
            .iter()
            .filter(|d| d.udid == request.udid)
            .min_by_key(|d| match d.connection_type {
                Connection::Usb => 0,
                Connection::Network(_) => 1,
                Connection::Unknown(_) => 2,
            })
            .cloned()
    {
        let provider = target.to_provider(UsbmuxdAddr::default(), "Disposabl");
        *state.lock().unwrap() = json!({ "phase": "installing", "percent": 5 });
        return install_package_with_callback(
            &provider,
            request.ipa,
            None,
            |(percent, state): (u64, Shared)| async move {
                *state.lock().unwrap() =
                    json!({ "phase": "installing", "percent": percent.min(100) });
            },
            state.clone(),
        )
        .await
        .map_err(|error| {
            record_install_error(&state, &error.to_string());
            "install-failed"
        });
    }

    // 2. Fallback on macOS: install via CoreDevice (`xcrun devicectl`) for Wi-Fi paired devices.
    #[cfg(target_os = "macos")]
    {
        return install_via_devicectl(&request, state).await;
    }

    #[cfg(not(target_os = "macos"))]
    Err("install-connect")
}

#[cfg(target_os = "macos")]
async fn install_via_devicectl(request: &DesktopInstall, state: Shared) -> Result<(), &'static str> {
    let work = tempfile::tempdir().map_err(|_| "install-failed")?;
    *state.lock().unwrap() = json!({ "phase": "installing", "percent": 15 });
    let (_temp, app_dir) = ipa::unpack(&request.ipa, work.path()).map_err(|_| "invalid-ipa")?;
    *state.lock().unwrap() = json!({ "phase": "installing", "percent": 35 });

    let output = tokio::process::Command::new("/usr/bin/xcrun")
        .args(["devicectl", "device", "install", "app", "--device"])
        .arg(&request.udid)
        .arg(&app_dir)
        .output()
        .await
        .map_err(|_| "install-connect")?;

    if output.status.success() {
        *state.lock().unwrap() = json!({ "phase": "installing", "percent": 100 });
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let combined = format!("{stderr}\n{stdout}");
    record_install_error(&state, &combined);
    Err("install-failed")
}

fn record_install_error(state: &Shared, raw: &str) {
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
    *state.lock().unwrap() = json!({ "phase": "install-failed", "errorDetail": detail });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn lists_local_devices() {
        let devices = list_devices().await;
        eprintln!("desktop devices found: {:?}", devices);
    }
}
