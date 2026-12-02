use isideload::util::storage::SideloadingStorage;
#[cfg(any(target_os = "ios", not(test)))]
use rootcause::Report;
#[cfg(all(not(target_os = "ios"), not(test)))]
use std::{collections::BTreeMap, fs, path::PathBuf};

pub fn device_storage(service: &'static str, scope: &str) -> Box<dyn SideloadingStorage> {
    #[cfg(target_os = "ios")]
    {
        Box::new(DeviceKeychain {
            service,
            scope: scope.to_owned(),
        })
    }
    #[cfg(not(target_os = "ios"))]
    {
        #[cfg(test)]
        {
            let _ = (service, scope);
            Box::new(isideload::util::storage::InMemoryStorage::new())
        }
        #[cfg(not(test))]
        {
            Box::new(DesktopFileStorage {
                service,
                scope: scope.to_owned(),
            })
        }
    }
}

#[cfg(all(not(target_os = "ios"), not(test)))]
struct DesktopFileStorage {
    service: &'static str,
    scope: String,
}

#[cfg(not(target_os = "ios"))]
pub fn store_dir() -> Option<std::path::PathBuf> {
    if let Ok(custom) = std::env::var("DISPOSABL_SIGNING_STORE_DIR")
        && !custom.trim().is_empty()
    {
        return Some(std::path::PathBuf::from(custom));
    }
    if cfg!(target_os = "macos") {
        let home = std::env::var("HOME").ok()?;
        Some(
            std::path::PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("Disposabl")
                .join("signing"),
        )
    } else if cfg!(target_os = "windows") {
        let base = std::env::var("LOCALAPPDATA")
            .or_else(|_| std::env::var("APPDATA"))
            .ok()?;
        Some(std::path::PathBuf::from(base).join("Disposabl").join("signing"))
    } else {
        if let Ok(xdg) = std::env::var("XDG_DATA_HOME")
            && !xdg.trim().is_empty()
        {
            return Some(std::path::PathBuf::from(xdg).join("disposabl").join("signing"));
        }
        let home = std::env::var("HOME").ok()?;
        Some(
            std::path::PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("disposabl")
                .join("signing"),
        )
    }
}

#[cfg(all(not(target_os = "ios"), not(test)))]
impl DesktopFileStorage {
    fn file_path(&self) -> Result<PathBuf, Report> {
        let base = store_dir().ok_or_else(|| rootcause::report!("Signing store directory unavailable"))?;
        fs::create_dir_all(&base)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&base, fs::Permissions::from_mode(0o700));
        }
        let safe_service: String = self
            .service
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' })
            .collect();
        let safe_scope: String = self
            .scope
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' })
            .collect();
        Ok(base.join(format!("{safe_service}__{safe_scope}.json")))
    }

    fn load_map(&self) -> Result<BTreeMap<String, String>, Report> {
        let path = self.file_path()?;
        if !path.exists() {
            return Ok(BTreeMap::new());
        }
        let data = fs::read_to_string(&path)?;
        Ok(serde_json::from_str(&data).unwrap_or_default())
    }

    fn save_map(&self, map: &BTreeMap<String, String>) -> Result<(), Report> {
        let path = self.file_path()?;
        let tmp = path.with_extension("tmp");
        let serialized = serde_json::to_string(map)?;
        fs::write(&tmp, serialized)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
        }
        fs::rename(&tmp, &path)?;
        Ok(())
    }
}

#[cfg(all(not(target_os = "ios"), not(test)))]
impl SideloadingStorage for DesktopFileStorage {
    fn store(&self, key: &str, value: &str) -> Result<(), Report> {
        let mut map = self.load_map()?;
        map.insert(key.to_owned(), value.to_owned());
        self.save_map(&map)
    }

    fn retrieve(&self, key: &str) -> Result<Option<String>, Report> {
        let map = self.load_map()?;
        Ok(map.get(key).cloned())
    }

    fn delete(&self, key: &str) -> Result<(), Report> {
        let mut map = self.load_map()?;
        map.remove(key);
        self.save_map(&map)
    }
}

#[cfg(target_os = "ios")]
struct DeviceKeychain {
    service: &'static str,
    scope: String,
}

#[cfg(target_os = "ios")]
impl DeviceKeychain {
    fn options(&self, key: &str) -> security_framework::passwords::PasswordOptions {
        use security_framework::passwords::PasswordOptions;
        let mut options =
            PasswordOptions::new_generic_password(self.service, &format!("{}/{key}", self.scope));
        options.set_access_synchronized(Some(false));
        options
    }
}

#[cfg(target_os = "ios")]
impl SideloadingStorage for DeviceKeychain {
    fn store(&self, key: &str, value: &str) -> Result<(), Report> {
        use security_framework::{
            access_control::{ProtectionMode, SecAccessControl},
            passwords::set_generic_password_options,
        };
        let _ = self.delete(key);
        let mut options = self.options(key);
        let protection = SecAccessControl::create_with_protection(
            Some(ProtectionMode::AccessibleAfterFirstUnlockThisDeviceOnly),
            0,
        )?;
        options.set_access_control(protection);
        set_generic_password_options(value.as_bytes(), options)?;
        Ok(())
    }

    fn retrieve(&self, key: &str) -> Result<Option<String>, Report> {
        use security_framework::passwords::generic_password;
        match generic_password(self.options(key)) {
            Ok(data) => Ok(Some(String::from_utf8(data)?)),
            Err(error) if error.code() == -25300 => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    fn delete(&self, key: &str) -> Result<(), Report> {
        use security_framework::passwords::delete_generic_password_options;
        match delete_generic_password_options(self.options(key)) {
            Ok(()) => Ok(()),
            Err(error) if error.code() == -25300 => Ok(()),
            Err(error) => Err(error.into()),
        }
    }
}
