use serde::Serialize;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::{
    fs, io,
    io::Read,
    path::{Component, Path, PathBuf},
};
use zip::ZipArchive;

fn zip_name(path: &Path) -> io::Result<String> {
    let mut parts = Vec::new();
    for comp in path.components() {
        match comp {
            Component::Normal(seg) => parts.push(seg.to_str().ok_or_else(invalid)?),
            _ => return Err(invalid()),
        }
    }
    Ok(parts.join("/"))
}

#[cfg(not(unix))]
fn is_macho_binary(path: &Path) -> bool {
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let mut magic = [0u8; 4];
    if file.read_exact(&mut magic).is_err() {
        return false;
    }
    matches!(
        magic,
        [0xCF, 0xFA, 0xED, 0xFE]
            | [0xFE, 0xED, 0xFA, 0xCF]
            | [0xCE, 0xFA, 0xED, 0xFE]
            | [0xFE, 0xED, 0xFA, 0xCE]
            | [0xCA, 0xFE, 0xBA, 0xBE]
            | [0xBE, 0xBA, 0xFE, 0xCA]
    )
}

pub const MAX_IPA_BYTES: u64 = 256 * 1024 * 1024;
const MAX_EXPANDED_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_PLIST_BYTES: u64 = 1024 * 1024;
const MAX_ENTRIES: usize = 32_768;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppMetadata {
    pub bundle_id: String,
    pub name: String,
    pub build: String,
}

struct AppArchive {
    archive: ZipArchive<fs::File>,
    root: PathBuf,
    executable: PathBuf,
    metadata: AppMetadata,
}

pub fn inspect(input: &Path) -> io::Result<AppMetadata> {
    Ok(open(input)?.metadata)
}

fn open(input: &Path) -> io::Result<AppArchive> {
    let file = fs::File::open(input)?;
    let file_metadata = file.metadata()?;
    if !file_metadata.is_file() || file_metadata.len() > MAX_IPA_BYTES {
        return Err(invalid());
    }
    let mut archive = ZipArchive::new(file).map_err(io::Error::other)?;
    if archive.len() > MAX_ENTRIES {
        return Err(invalid());
    }

    let mut app_root = None;
    let mut remaining = MAX_EXPANDED_BYTES;
    for index in 0..archive.len() {
        let entry = archive.by_index_raw(index)?;
        let path = member_path(&entry)?;
        let Ok(payload_path) = path.strip_prefix("Payload") else {
            continue;
        };
        let Some(Component::Normal(app)) = payload_path.components().next() else {
            continue;
        };
        let root = Path::new(app);
        if root.extension().is_none_or(|extension| extension != "app")
            || app_root.as_deref().is_some_and(|previous| previous != root)
            || entry.is_symlink()
        {
            return Err(invalid());
        }
        app_root.get_or_insert_with(|| root.to_owned());
        remaining = remaining.checked_sub(entry.size()).ok_or_else(invalid)?;
    }
    let root = app_root.ok_or_else(invalid)?;
    let app = Path::new("Payload").join(&root);
    let plist_entry = zip_name(&app.join("Info.plist"))?;
    let mut entry = archive.by_name(&plist_entry)?;
    if !entry.is_file() || entry.size() > MAX_PLIST_BYTES {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    (&mut entry)
        .take(MAX_PLIST_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 != entry.size() {
        return Err(invalid());
    }
    drop(entry);
    let info: plist::Dictionary = plist::from_bytes(&bytes).map_err(io::Error::other)?;
    let string = |key| info.get(key).and_then(plist::Value::as_string);
    let bundle_id = string("CFBundleIdentifier")
        .filter(|id| {
            id.len() <= 255
                && id.split('.').all(|part| {
                    !part.is_empty()
                        && part
                            .bytes()
                            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
                })
        })
        .ok_or_else(invalid)?;
    let executable = app.join(executable_name(&info)?);
    let exec_entry = zip_name(&executable)?;
    if !archive.by_name(&exec_entry)?.is_file()
        || string("CFBundlePackageType").is_some_and(|kind| kind != "APPL")
        || info
            .get("CFBundleSupportedPlatforms")
            .and_then(plist::Value::as_array)
            .is_some_and(|platforms| {
                !platforms
                    .iter()
                    .any(|platform| platform.as_string() == Some("iPhoneOS"))
            })
    {
        return Err(invalid());
    }
    let name = string("CFBundleDisplayName")
        .or_else(|| string("CFBundleName"))
        .filter(|name| !name.trim().is_empty())
        .unwrap_or(bundle_id);
    let build = string("CFBundleVersion")
        .filter(|value| !value.is_empty() && value.len() <= 64)
        .ok_or_else(invalid)?;
    let metadata = AppMetadata {
        bundle_id: bundle_id.to_owned(),
        name: name
            .chars()
            .filter(|ch| !ch.is_control())
            .take(100)
            .collect(),
        build: build.to_owned(),
    };
    Ok(AppArchive {
        archive,
        root,
        executable,
        metadata,
    })
}

fn executable_name(info: &plist::Dictionary) -> io::Result<&str> {
    info.get("CFBundleExecutable")
        .and_then(plist::Value::as_string)
        .filter(|name| !matches!(*name, "" | "." | "..") && !name.contains(['/', '\\', '\0']))
        .ok_or_else(invalid)
}

fn member_path(entry: &zip::read::ZipFile<'_, fs::File>) -> io::Result<PathBuf> {
    let name = std::str::from_utf8(entry.name_raw()).map_err(io::Error::other)?;
    if name.is_empty()
        || name.contains(['\\', '\0'])
        || name.len() > 1024
        || name
            .trim_end_matches('/')
            .split('/')
            .any(|part| matches!(part, "" | "." | ".."))
    {
        return Err(invalid());
    }
    entry.enclosed_name().ok_or_else(invalid)
}

pub fn unpack(input: &Path, work: &Path) -> io::Result<(tempfile::TempDir, PathBuf)> {
    let AppArchive {
        mut archive,
        root,
        executable,
        ..
    } = open(input)?;
    let temp = tempfile::tempdir_in(work)?;
    let source_root = Path::new("Payload").join(&root);
    let app = temp.path().join(&root);
    fs::create_dir(&app)?;
    let mut remaining = MAX_EXPANDED_BYTES;
    for index in 0..archive.len() {
        let path = member_path(&archive.by_index_raw(index)?)?;
        let Ok(relative) = path.strip_prefix(&source_root) else {
            continue;
        };
        let mut entry = archive.by_index(index)?;
        let output = app.join(relative);
        if entry.is_dir() {
            fs::create_dir_all(output)?;
            continue;
        }
        let size = entry.size();
        remaining = remaining.checked_sub(size).ok_or_else(invalid)?;
        fs::create_dir_all(output.parent().ok_or_else(invalid)?)?;
        let mut file = fs::File::create_new(&output)?;
        if io::copy(&mut (&mut entry).take(size + 1), &mut file)? != size {
            return Err(invalid());
        }
        #[cfg(unix)]
        {
            let mode = entry.unix_mode().unwrap_or_default();
            if path == executable || mode & 0o111 != 0 {
                file.set_permissions(fs::Permissions::from_mode(0o755))?;
            }
        }
        #[cfg(not(unix))]
        {
            let _ = (&executable, &path);
        }
    }
    validate_nested_bundles(&app)?;
    Ok((temp, app))
}

fn validate_nested_bundles(app: &Path) -> io::Result<()> {
    for directory in ["Frameworks", "PlugIns"] {
        let path = app.join(directory);
        if !path.exists() {
            continue;
        }
        for entry in fs::read_dir(path)? {
            let entry = entry?;
            let bundle = entry.path();
            let plist_path = bundle.join("Info.plist");
            if !entry.file_type()?.is_dir() || !plist_path.exists() {
                continue;
            }
            if fs::metadata(&plist_path)?.len() > MAX_PLIST_BYTES {
                return Err(invalid());
            }
            let info: plist::Dictionary = plist::from_file(plist_path).map_err(io::Error::other)?;
            if !bundle.join(executable_name(&info)?).is_file() {
                return Err(invalid());
            }
            validate_nested_bundles(&bundle)?;
        }
    }
    Ok(())
}

pub fn package(app: &Path, output: &Path) -> io::Result<()> {
    let directory = output.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let root = Path::new("Payload").join(app.file_name().ok_or_else(invalid)?);
    let mut temporary = tempfile::NamedTempFile::new_in(directory)?;
    let mut archive = zip::ZipWriter::new(temporary.as_file_mut());
    for entry in walkdir::WalkDir::new(app).min_depth(1) {
        let entry = entry.map_err(io::Error::other)?;
        if entry.file_type().is_dir() {
            continue;
        }
        if !entry.file_type().is_file() {
            return Err(invalid());
        }
        let relative = entry.path().strip_prefix(app).map_err(io::Error::other)?;
        let path = root.join(relative);
        #[cfg(unix)]
        let unix_mode = entry
            .metadata()
            .map_err(io::Error::other)?
            .permissions()
            .mode();
        #[cfg(not(unix))]
        let unix_mode: u32 = if is_macho_binary(entry.path()) {
            0o755
        } else {
            0o644
        };
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .unix_permissions(unix_mode);
        archive.start_file(zip_name(&path)?, options)?;
        io::copy(&mut fs::File::open(entry.path())?, &mut archive)?;
    }
    archive.finish()?;
    temporary.persist(output).map_err(|error| error.error)?;
    Ok(())
}

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "Unsupported iPhone IPA archive")
}
