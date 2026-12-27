use crate::domain::MAX_BYTES;
use crate::repo::file_repo::{atomic_write, backups_dir, data_dir, ensure_dir, sha256_hex};
use crate::service::config_service::{assert_text, canonical_text, config_state_payload, commit, loaded_state, validate_doc};
use chrono::Local;
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use tauri::AppHandle;

static PROFILE_WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(());
const PROFILE_MAX: usize = 192 * 1024;
const CONFLICT: &str = "CONFLICT: 方案档案已变化，请重新加载后再保存";

pub(super) fn linked(meta: &fs::Metadata) -> bool {
  #[cfg(windows)]
  {
    use std::os::windows::fs::MetadataExt;
    // 同时拒绝目录联接和其他重解析点。
    meta.file_attributes() & 0x400 != 0
  }
  #[cfg(not(windows))]
  { meta.is_symlink() }
}

fn profiles_dir(dir: &Path) -> Result<PathBuf, String> {
  let dir = std::path::absolute(dir).map_err(|e| e.to_string())?;
  if linked(&fs::symlink_metadata(&dir).map_err(|e| e.to_string())?) { return Err("数据目录不能是链接".into()); }
  let base = dir.join("profiles");
  match fs::create_dir(&base) {
    Ok(()) => (),
    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
    Err(e) => return Err(format!("创建方案目录失败: {}", e)),
  }
  let meta = fs::symlink_metadata(&base).map_err(|e| e.to_string())?;
  if !meta.is_dir() || linked(&meta) { return Err("方案目录无效或为链接".into()); }
  Ok(base)
}

#[cfg(windows)]
fn single_link(file: &fs::File) -> Result<bool, String> {
  use std::os::windows::io::AsRawHandle;
  // 稳定版 MetadataExt 尚未开放 number_of_links。
  #[repr(C)]
  #[derive(Default)]
  struct FileInfo {
    attributes: u32, times: [u32; 6], volume: u32, size: [u32; 2], links: u32, index: [u32; 2],
  }
  #[link(name = "kernel32")]
  unsafe extern "system" {
    fn GetFileInformationByHandle(handle: *mut std::ffi::c_void, info: *mut FileInfo) -> i32;
  }
  let mut info = FileInfo::default();
  // SAFETY: 借用有效文件句柄，提供完整的 BY_HANDLE_FILE_INFORMATION 输出缓冲区。
  if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
    return Err(std::io::Error::last_os_error().to_string());
  }
  Ok(info.links == 1)
}

pub(crate) fn regular_file(path: &Path) -> Result<Option<fs::File>, String> {
  let meta = match fs::symlink_metadata(path) {
    Ok(meta) => meta,
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
    Err(e) => return Err(e.to_string()),
  };
  if !meta.is_file() || linked(&meta) { return Err("方案档案必须是普通文件，不能是链接".into()); }
  let mut options = fs::OpenOptions::new();
  options.read(true);
  #[cfg(windows)]
  {
    use std::os::windows::fs::OpenOptionsExt;
    options.custom_flags(0x00200000); // FILE_FLAG_OPEN_REPARSE_POINT
  }
  let file = options.open(path).map_err(|e| e.to_string())?;
  let meta = file.metadata().map_err(|e| e.to_string())?;
  if !meta.is_file() || linked(&meta) { return Err("方案档案无效".into()); }
  #[cfg(unix)]
  let single = std::os::unix::fs::MetadataExt::nlink(&meta) == 1;
  #[cfg(windows)]
  let single = single_link(&file)?;
  #[cfg(any(unix, windows))]
  if !single { return Err("方案档案不能是硬链接".into()); }
  Ok(Some(file))
}

fn profile_bytes(file: &Path) -> Result<Option<Vec<u8>>, String> {
  let Some(handle) = regular_file(file)? else { return Ok(None) };
  let mut bytes = Vec::new();
  handle.take(PROFILE_MAX as u64 + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
  if bytes.len() > PROFILE_MAX { return Err("方案档案超过192 KiB".into()); }
  Ok(Some(bytes))
}

fn publish_new(tmp: &Path, file: &Path) -> std::io::Result<()> {
  #[cfg(windows)]
  {
    use std::os::windows::ffi::OsStrExt;
    // MoveFileW 不覆盖已有文件，在不支持硬链接的便携盘上也可用。
    #[link(name = "kernel32")]
    unsafe extern "system" { fn MoveFileW(src: *const u16, dst: *const u16) -> i32; }
    let wide = |path: &Path| path.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let (src, dst) = (wide(tmp), wide(file));
    // SAFETY: 两个以零结尾的 UTF-16 缓冲区在调用期间保持有效。
    if unsafe { MoveFileW(src.as_ptr(), dst.as_ptr()) } == 0 { return Err(std::io::Error::last_os_error()); }
    Ok(())
  }
  #[cfg(not(windows))]
  { fs::hard_link(tmp, file) }
}

fn lock_profiles(dir: &Path) -> Result<fs::File, String> {
  let lock = fs::File::options().create(true).truncate(false).write(true)
    .open(dir.join(".profiles.lock")).map_err(|e| format!("无法建立方案写锁: {}", e))?;
  lock.lock().map_err(|e| format!("无法锁定方案目录: {}", e))?;
  Ok(lock)
}

pub(super) fn catalog_lock(dir: &Path) -> Result<fs::File, String> {
  lock_profiles(&profiles_dir(dir)?)
}

fn store_profile(file: &Path, profile: &Value, expected: Option<&str>) -> Result<String, String> {
  // 普通保存只可按原摘要更新已有版本；首次发布只走 create_version。
  if let Some((host, project, _, _)) = file.file_stem().and_then(|s| s.to_str()).and_then(version_parts) {
    if !expected.is_some_and(|digest| digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit())) {
      return Err("CONFLICT: 请先加载已有版本，或另存为新版本".into());
    }
    if profile["hosts"] != json!([host]) || profile["projects"] != json!([project]) {
      return Err("版本化方案不能更改主机或项目".into());
    }
  }
  let _lock = lock_profiles(file.parent().ok_or("方案文件缺少目录")?)?;
  store_locked(file, profile, expected)
}

fn validate_profile(profile: &Value) -> Result<(), String> {
  let config = profile.get("config").ok_or("方案档案缺少 config")?;
  validate_doc(config)?;
  if canonical_text(config)?.len() > MAX_BYTES { return Err("模型配置文件超过128 KiB".into()); }
  if let Some(env) = profile.get("environment") { super::environment_service::validate(env)?; }
  Ok(())
}

fn store_locked(file: &Path, profile: &Value, expected: Option<&str>) -> Result<String, String> {
  validate_profile(profile)?;
  let text = serde_json::to_string_pretty(profile).map_err(|e| e.to_string())? + "\n";
  if text.len() > PROFILE_MAX { return Err("方案档案超过192 KiB".into()); }
  // 独占创建临时文件，写完再检查修订；替换失败时保留原文件。
  let tmp = file.with_extension(format!("{}.tmp", std::process::id()));
  let mut out = fs::File::create_new(&tmp).map_err(|e| format!("创建方案临时文件失败: {}", e))?;
  let result = (|| -> Result<(), String> {
    out.write_all(text.as_bytes()).and_then(|_| out.sync_all()).map_err(|e| e.to_string())?;
    drop(out);
    let current = profile_bytes(file)?;
    if let Some(expected) = expected {
      let actual = current.as_deref().map(sha256_hex).unwrap_or_else(|| "missing".into());
      if expected != actual { return Err(CONFLICT.into()); }
    }
    if let Some(bytes) = current {
      let existing: Value = serde_json::from_slice(&bytes).map_err(|_| "不能覆盖无效方案档案")?;
      if existing.get("id") != profile.get("id") { return Err("方案档案编号与文件名不一致".into()); }
      for attempt in 0..=4 {
        match fs::rename(&tmp, file) {
          Ok(()) => return Ok(()),
          Err(e) if cfg!(windows) && matches!(e.raw_os_error(),Some(32 | 33)) && attempt<4 => {
            std::thread::sleep(std::time::Duration::from_millis(15*(attempt+1)));
            if profile_bytes(file)?.as_deref()!=Some(bytes.as_slice()) {return Err(CONFLICT.into());}
          }
          Err(e) => return Err(format!("替换方案失败: {}",e)),
        }
      }
      Err(CONFLICT.into())
    } else {
      // 原子新增，不覆盖并发创建的同名方案。
      publish_new(&tmp, file).map_err(|e| if e.kind() == std::io::ErrorKind::AlreadyExists { CONFLICT.into() } else { e.to_string() })
    }
  })();
  if result.is_err() || !cfg!(windows) { let _ = fs::remove_file(&tmp); }
  result?;
  Ok(sha256_hex(text.as_bytes()))
}

pub fn location_target(dir: &Path, id: Option<&str>, action: &str) -> Result<PathBuf, String> {
  match action {
    "folder" => profiles_dir(dir),
    "open" | "reveal" => {
      let file = profile_path(dir, id.ok_or("缺少方案编号")?)?;
      regular_file(&file)?.ok_or("方案档案不存在")?;
      Ok(file)
    }
    _ => Err("未知方案操作".into()),
  }
}

fn version_parts(id: &str) -> Option<(&str, &str, &str, u16)> {
  let mut parts = id.split('+');
  let (host, project, date, serial) = (parts.next()?, parts.next()?, parts.next()?, parts.next()?);
  if parts.next().is_some() || !super::catalog_service::valid_id(host) || !super::catalog_service::valid_id(project)
    || date.len() != 8 || !date.bytes().all(|b| b.is_ascii_digit()) || date.starts_with("0000")
    || serial.len() != 4 || !serial.bytes().all(|b| b.is_ascii_digit()) || serial == "0000" { return None; }
  chrono::NaiveDate::parse_from_str(date, "%Y%m%d").ok()?;
  Some((host, project, date, serial.parse().ok()?))
}

pub(crate) fn valid_id(id: &str) -> bool {
  legacy_id(id) || version_parts(id).is_some()
}

fn legacy_id(id: &str) -> bool {
  let bytes = id.as_bytes();
  if matches!(id, "con" | "prn" | "aux" | "nul") || (matches!(id.get(..3), Some("com" | "lpt")) && bytes.len() == 4 && bytes[3].is_ascii_digit()) { return false; }
  !bytes.is_empty() && bytes.len() <= 64 && bytes[0].is_ascii_lowercase()
    && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'-')
}

fn profile_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
  if !valid_id(id) { return Err("方案编号需要以小写字母开头，仅含小写字母、数字、下划线或连字符".into()); }
  let base = profiles_dir(dir)?;
  Ok(base.join(format!("{}.json", id)))
}

fn valid_hosts(hosts: &[String]) -> Result<(), String> {
  if hosts.len() > 32 { return Err("单份方案最多关联32台主机".into()); }
  let mut seen = std::collections::HashSet::new();
  for host in hosts {
    let trimmed = host.trim();
    if trimmed.is_empty() || trimmed.len() > 64 || trimmed.contains([',', '/', '\\']) { return Err("主机标签无效".into()); }
    if !seen.insert(trimmed.to_string()) { return Err("主机标签重复：".to_string() + trimmed); }
  }
  Ok(())
}

fn valid_tags(tags: &[String], label: &str) -> Result<(), String> {
  if tags.len() > 32 { return Err(format!("单份方案最多关联32个{}", label)); }
  let mut seen = std::collections::HashSet::new();
  for tag in tags {
    let trimmed = tag.trim();
    if trimmed.is_empty() || trimmed.len() > 64 || trimmed.contains([',', '/', '\\']) { return Err(format!("{}标签无效", label)); }
    if !seen.insert(trimmed.to_string()) { return Err(format!("{}标签重复：{}", label, trimmed)); }
  }
  Ok(())
}

pub fn migrate_hosts(dir: &Path) -> Result<(), String> {
  let old = dir.join("hosts");
  if !old.is_dir() { return Ok(()); }
  let _guard = PROFILE_WRITES.lock().map_err(|_| "方案写入锁异常")?;
  if !old.is_dir() { return Ok(()); }
  if linked(&fs::symlink_metadata(&old).map_err(|e| e.to_string())?) { return Err("旧主机目录不能是链接".into()); }
  let base = profiles_dir(dir)?;
  for entry in fs::read_dir(&old).map_err(|e| format!("读取旧主机目录失败: {}", e))? {
    let entry = entry.map_err(|e| e.to_string())?;
    let path = entry.path();
    if path.extension().and_then(|s| s.to_str()) != Some("json") { continue; }
    let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
    if !legacy_id(id) || base.join(format!("{}.json", id)).exists() { continue; }
    let text = profile_bytes(&path)?.ok_or("旧主机档案不存在")?;
    let old_profile: Value = serde_json::from_slice(&text).map_err(|e| format!("旧主机档案 JSON 无效: {}", e))?;
    let config = old_profile.get("config").ok_or("旧主机档案缺少 config")?;
    validate_doc(config)?;
    let profile = json!({
      "id": id, "name": old_profile.get("name").unwrap_or(&json!(id)),
      "description": old_profile.get("description").unwrap_or(&json!("")),
      "hosts": [id], "projects": [], "states": [], "updated_at": old_profile.get("updated_at").unwrap_or(&json!("")), "config": config
    });
    store_profile(&base.join(format!("{}.json", id)), &profile, Some("missing"))?;
  }
  let backup = dir.join(format!("hosts-migrated-{}", Local::now().format("%Y%m%d-%H%M%S")));
  fs::rename(&old, &backup).map_err(|e| format!("归档旧主机目录失败: {}", e))?;
  Ok(())
}

fn load_profile_file(file: &Path, id: &str) -> Result<(Value, String), String> {
  let text = profile_bytes(file)?.ok_or("方案档案不存在")?;
  let profile: Value = serde_json::from_slice(&text).map_err(|e| format!("方案档案 JSON 无效: {}", e))?;
  if profile.get("id").and_then(Value::as_str) != Some(id) { return Err("方案档案编号与文件名不一致".into()); }
  validate_profile(&profile)?;
  Ok((profile, sha256_hex(&text)))
}

fn summary(profile: &Value, file: &Path, revision: &str) -> Value {
  let config = profile.get("config").unwrap_or(&Value::Null);
  json!({
    "file": file, "revision": revision,
    "id": profile.get("id"), "name": profile.get("name"), "description": profile.get("description"),
    "hosts": profile.get("hosts"), "projects": profile.get("projects"), "states": profile.get("states"), "updated_at": profile.get("updated_at"),
    "hasDsh": profile["environment"].get("dsh").is_some(),
    "hasBrowser": profile["environment"].get("browser").is_some(),
    "active_preset": config.get("active_preset"),
    "models_count": config.get("models").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    "scenarios_count": config.get("scenarios").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    "presets_count": config.get("presets").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0)
  })
}

pub(super) fn referencing_profile(dir: &Path, kind: &str, id: &str) -> Result<Option<String>, String> {
  for entry in fs::read_dir(profiles_dir(dir)?).map_err(|e| format!("读取方案目录失败: {}", e))? {
    let file = entry.map_err(|e| e.to_string())?.path();
    let Some(key) = file.file_name().and_then(|s| s.to_str()).and_then(|s| s.strip_suffix(".json")) else { continue; };
    if !valid_id(key) { continue; }
    let (profile, _) = load_profile_file(&file, key)?;
    if profile[kind].as_array().is_some_and(|tags| tags.iter().any(|v| v.as_str().map(str::trim) == Some(id))) {
      return Ok(Some(key.to_owned()));
    }
  }
  Ok(None)
}

pub fn profile_list(app: AppHandle, host: Option<String>, project: Option<String>, state: Option<String>) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let base = profiles_dir(&dir)?;
  let mut profiles = Vec::new();
  let mut known_hosts = std::collections::BTreeSet::new();
  let mut known_projects = std::collections::BTreeSet::new();
  let mut known_states = std::collections::BTreeSet::new();
  for entry in fs::read_dir(&base).map_err(|e| format!("读取方案目录失败: {}", e))? {
    let entry = entry.map_err(|e| e.to_string())?;
    let path = entry.path();
    if path.extension().and_then(|s| s.to_str()) != Some("json") { continue; }
    let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
    if !valid_id(id) { continue; }
    let (profile, revision) = load_profile_file(&path, id)?;
    let hosts = profile.get("hosts").and_then(Value::as_array).cloned().unwrap_or_default();
    for value in hosts.iter().filter_map(Value::as_str) { known_hosts.insert(value.to_string()); }
    let projects = profile.get("projects").and_then(Value::as_array).cloned().unwrap_or_default();
    for value in projects.iter().filter_map(Value::as_str) { known_projects.insert(value.to_string()); }
    let states = profile.get("states").and_then(Value::as_array).cloned().unwrap_or_default();
    for value in states.iter().filter_map(Value::as_str) { known_states.insert(value.to_string()); }
    let matches = |filter: Option<&str>, tags: &[Value]| -> bool {
      match filter.map(str::trim).filter(|v| !v.is_empty()) {
        None => true,
        Some("__generic__") => tags.is_empty(),
        Some(value) => tags.is_empty() || tags.iter().any(|v| v.as_str() == Some(value)),
      }
    };
    if !matches(host.as_deref(), &hosts) || !matches(project.as_deref(), &projects) || !matches(state.as_deref(), &states) { continue; }
    profiles.push(summary(&profile, &path, &revision));
  }
  profiles.sort_by(|a, b| b.get("updated_at").and_then(Value::as_str).cmp(&a.get("updated_at").and_then(Value::as_str)).then_with(|| a.get("id").and_then(Value::as_str).cmp(&b.get("id").and_then(Value::as_str))));
  Ok(json!({ "directory": base, "profiles": profiles, "hosts": known_hosts.into_iter().collect::<Vec<_>>(), "projects": known_projects.into_iter().collect::<Vec<_>>(), "states": known_states.into_iter().collect::<Vec<_>>() }))
}

pub fn profile_get(app: AppHandle, id: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let file = profile_path(&dir, &id)?;
  let (profile, revision) = load_profile_file(&file, &id)?;
  Ok(json!({ "profile": profile, "file": file, "revision": revision }))
}

fn create_version(dir: &Path, host: &str, project: &str, mut profile: Value) -> Result<Value, String> {
  let base = profiles_dir(dir)?;
  // 同一次锁定覆盖档案校验、取最大流水及发布，避免与删除档案或其他窗口竞态。
  let _lock = lock_profiles(&base)?;
  let catalog = super::catalog_service::load_catalog(dir)?;
  for (kind, id, label) in [("hosts", host, "主机"), ("projects", project, "项目")] {
    if !super::catalog_service::valid_id(id) || !catalog[kind].as_array().is_some_and(|items| {
      items.iter().any(|item| item["id"].as_str() == Some(id))
    }) { return Err(format!("请先在基础档案中登记{}：{}", label, id)); }
  }
  let now = Local::now();
  let prefix = format!("{}+{}+{}+", host, project, now.format("%Y%m%d"));
  let mut max = 0u16;
  for entry in fs::read_dir(&base).map_err(|e| e.to_string())? {
    let name = entry.map_err(|e| e.to_string())?.file_name();
    if let Some(id) = name.to_str().and_then(|s| s.strip_suffix(".json")).filter(|s| s.starts_with(&prefix)) {
      if let Some((_, _, _, serial)) = version_parts(id) { max = max.max(serial); }
    }
  }
  profile["updated_at"] = json!(now.to_rfc3339());
  profile["hosts"] = json!([host]);
  profile["projects"] = json!([project]);
  for serial in max + 1..=9999 {
    let id = format!("{}{:04}", prefix, serial);
    let file = base.join(format!("{}.json", id));
    profile["id"] = json!(id);
    match store_locked(&file, &profile, Some("missing")) {
      Ok(revision) => return Ok(json!({ "profile": summary(&profile, &file, &revision) })),
      Err(e) if e == CONFLICT => continue,
      Err(e) => return Err(e),
    }
  }
  Err("该主机和项目今日的方案流水号已用尽".into())
}

pub fn profile_save(app: AppHandle, id: String, name: String, description: String, hosts: Vec<String>, projects: Vec<String>, states: Vec<String>, config: Option<Value>, revision: Option<String>, version_host: Option<String>, version_project: Option<String>, environment: Option<Value>) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let version = match (version_host, version_project) {
    (Some(host), Some(project)) => Some((host, project)),
    (None, None) => None,
    _ => return Err("保存新版本必须同时选择主机和项目".into()),
  };
  let (id, hosts, projects) = if version.is_some() { (String::new(), vec![], vec![]) } else { (id, hosts, projects) };
  assert_text(&Value::String(name.clone()), "方案名称", 128)?;
  if description.len() > 500 { return Err("方案说明不能超过500字".into()); }
  let hosts: Vec<String> = hosts.into_iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
  valid_hosts(&hosts)?;
  let projects: Vec<String> = projects.into_iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
  valid_tags(&projects, "项目")?;
  let states: Vec<String> = states.into_iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
  valid_tags(&states, "状态")?;
  let config = match config { Some(value) => value, None => loaded_state(&dir)?.doc };
  validate_doc(&config)?;
  let mut profile = json!({
    "id": id, "name": name, "description": description, "hosts": hosts, "projects": projects, "states": states,
    "updated_at": Local::now().to_rfc3339(), "config": config
  });
  let _guard = PROFILE_WRITES.lock().map_err(|_| "方案写入锁异常")?;
  if let Some(value) = environment { profile["environment"] = value; }
  if let Some((host, project)) = version { return create_version(&dir, &host, &project, profile); }
  let file = profile_path(&dir, &id)?;
  save_existing_or_new(&file, profile, revision.as_deref())
}

fn save_existing_or_new(file: &Path, mut profile: Value, expected: Option<&str>) -> Result<Value, String> {
  // 旧客户端不提交环境时，继承原值并以原摘要防止读写间丢失更新。
  let id = profile["id"].as_str().ok_or("缺少方案编号")?;
  let legacy = version_parts(id).is_none();
  let mut previous = "missing".to_owned();
  let inherit = profile.get("environment").is_none();
  if inherit && regular_file(file)?.is_some() {
    let (old, digest) = load_profile_file(file, id)?;
    if let Some(value) = old.get("environment") { profile["environment"] = value.clone(); }
    previous = digest;
  }
  let revision = store_profile(file, &profile, expected.or((legacy && inherit).then_some(previous.as_str())))?;
  Ok(json!({ "profile": summary(&profile, &file, &revision) }))
}

pub fn profile_update_meta(app: AppHandle, id: String, name: String, description: String, hosts: Vec<String>, projects: Vec<String>, states: Vec<String>) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let file = profile_path(&dir, &id)?;
  let _guard = PROFILE_WRITES.lock().map_err(|_| "方案写入锁异常")?;
  let (mut profile, previous) = load_profile_file(&file, &id)?;
  assert_text(&Value::String(name.clone()), &format!("profiles.{}.name", id), 128)?;
  if description.len() > 500 { return Err("方案说明不能超过500字".into()); }
  let hosts: Vec<String> = hosts.into_iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
  let projects: Vec<String> = projects.into_iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
  let states: Vec<String> = states.into_iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
  valid_hosts(&hosts)?; valid_tags(&projects, "项目")?; valid_tags(&states, "状态")?;
  profile["name"] = json!(name);
  profile["description"] = json!(description);
  profile["hosts"] = json!(hosts);
  profile["projects"] = json!(projects);
  profile["states"] = json!(states);
  profile["updated_at"] = json!(Local::now().to_rfc3339());
  if let Some(fields) = profile.as_object_mut() { fields.remove("file"); fields.remove("revision"); }
  let revision = store_profile(&file, &profile, Some(&previous))?;
  Ok(json!({ "profile": summary(&profile, &file, &revision) }))
}

pub fn profile_delete(app: AppHandle, id: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let file = profile_path(&dir, &id)?;
  let _guard = PROFILE_WRITES.lock().map_err(|_| "方案写入锁异常")?;
  regular_file(&file)?.ok_or("方案档案不存在")?;
  fs::remove_file(file).map_err(|e| format!("删除方案档案失败: {}", e))?;
  Ok(json!({ "ok": true }))
}

fn bind_browser_profile(dir: &Path, id: &str) -> Result<(), String> {
  let file = crate::repo::project_file(dir);
  let mut state = crate::repo::read_json(&file)?;
  if !state.is_object() || !valid_id(id) { return Err("项目状态或方案编号无效".into()); }
  let project = state["project"].as_str().unwrap_or_default().trim().to_owned();
  state["browserProfile"] = json!(id);
  let bytes = serde_json::to_vec_pretty(&state).map_err(|e| e.to_string())?;
  if bytes.len() > MAX_BYTES { return Err("项目状态过大".into()); }
  let tmp = file.with_extension(format!("browser-{}.tmp", std::process::id()));
  let mut target = fs::File::create_new(&tmp).map_err(|e| e.to_string())?;
  let result = target.write_all(&bytes).and_then(|_| target.sync_all());
  drop(target);
  if let Err(e) = result.and_then(|_| fs::rename(&tmp, &file)) {
    let _ = fs::remove_file(&tmp); return Err(e.to_string());
  }
  if project.is_empty() { return Ok(()); }
  if !Path::new(&project).is_absolute() { return Err("请关联绝对项目路径".into()); }
  let script = crate::portable::skill("dsh-browser-execution/viewport.cjs")?;
  let mut cmd = crate::portable::node()?;
  use std::process::Stdio;
  let status = cmd.arg(script).args(["bind", "--project", &project, "--profile", id])
    .env_remove("NODE_OPTIONS").env_remove("DEVFLOW_VIEWPORT_FILE")
    .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map_err(|e|e.to_string())?;
  if !status.success() { return Err("请更新浏览器执行技能".into()); }
  Ok(())
}

pub fn profile_apply(app: AppHandle, id: String, revision: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let file = profile_path(&dir, &id)?;
  let (profile, _) = load_profile_file(&file, &id)?;
  let current = loaded_state(&dir)?;
  if !revision.is_empty() && current.revision != revision {
    return Err("CONFLICT: 当前配置已被其他窗口修改，请重新加载后再套用方案".into());
  }
  commit(profile.get("config").ok_or("方案档案缺少 config")?, &dir)?;
  let binding = bind_browser_profile(&dir, &id);
  let mut result = config_state_payload(&app)?;
  if let Err(e) = binding { result["browserWarning"] = json!(format!("模型方案已应用，浏览器尺寸关联未完全同步：{}", e)); }
  Ok(result)
}

fn project_root(project: &str) -> Result<PathBuf, String> {
  let raw = Path::new(project);
  let meta = fs::symlink_metadata(raw).map_err(|_| "目标项目目录不存在")?;
  if !meta.is_dir() || linked(&meta) { return Err("目标项目目录无效或为链接".into()); }
  fs::canonicalize(raw).map_err(|e| format!("无法解析目标项目目录: {}", e))
}

// 逐层检查，包括尚未创建的目录和悬空链接。
fn safe_target(root: &Path, target: &Path) -> Result<(), String> {
  let meta = fs::symlink_metadata(root).map_err(|e| e.to_string())?;
  if linked(&meta) || !meta.is_dir() { return Err("目标项目已变化".into()); }
  let relative = target.strip_prefix(root).map_err(|_| "不能访问项目外的配置文件")?;
  let mut path = root.to_owned();
  for part in relative.components() {
    let std::path::Component::Normal(name) = part else { return Err("项目路径越界".into()); };
    if name.to_string_lossy().contains(':') { return Err("项目路径无效".into()); }
    path.push(name);
    match fs::symlink_metadata(&path) {
      Ok(meta) if linked(&meta) => return Err("项目配置路径不能含链接".into()),
      Ok(_) => (),
      Err(err) if err.kind() == std::io::ErrorKind::NotFound => (),
      Err(err) => return Err(err.to_string()),
    }
  }
  Ok(())
}

fn configured_path(root: &Path, name: &str) -> Result<PathBuf, String> {
  let path = Path::new(name);
  let target = root.join(path);
  // Windows canonicalize 使用扩展路径前缀，允许同一项目的普通绝对路径。
  #[cfg(windows)]
  let target = if path.is_absolute() && !path.starts_with(root) {
    let plain = root.to_str().and_then(|s| s.strip_prefix(r"\\?\")).ok_or("配置文件路径无效")?;
    root.join(path.strip_prefix(plain).map_err(|_| "不能访问项目外的配置文件")?)
  } else { target };
  safe_target(root, &target)?;
  Ok(target)
}

fn export_target(root: &Path) -> Result<PathBuf, String> {
  let agents = root.join("AGENTS.md");
  safe_target(root, &agents)?;
  if regular_file(&agents)?.is_some() {
    let text = fs::read_to_string(&agents).map_err(|e| e.to_string())?;
    if let Some(line) = text.lines().find_map(|line| line.trim_start().strip_prefix("autopilot_config:")) {
      let name = line.trim().trim_matches(|c| c == '\'' || c == '"');
      let cfg = configured_path(root, name)?;
      if regular_file(&cfg)?.is_some() {
        let raw_cfg: Value = serde_json::from_str(&fs::read_to_string(&cfg).map_err(|e| e.to_string())?).map_err(|e| format!("autopilot 配置不是有效 JSON: {}", e))?;
        if let Some(file) = raw_cfg.get("model_config_file").and_then(Value::as_str) {
          let target = configured_path(root, file)?;
          if !target.parent().is_some_and(Path::is_dir) { return Err("目标模型表父目录不存在".into()); }
          return Ok(target);
        }
      }
    }
  }
  let plan = root.join("_plan/model-routing.json");
  let flat = root.join("model-routing.json");
  safe_target(root, &plan)?;
  safe_target(root, &flat)?;
  if flat.is_file() && plan.is_file() { return Err("目标项目存在两份模型表，请先明确指定".into()); }
  Ok(if flat.is_file() { flat } else { plan })
}

struct Destination {
  path: PathBuf,
  before: Option<Vec<u8>>,
  revision: String,
}

impl Destination {
  fn inspect(root: &Path, path: PathBuf) -> Result<Self, String> {
    safe_target(root, &path)?;
    let before = profile_bytes(&path)?;
    let revision = before.as_deref().map(sha256_hex).unwrap_or_else(|| "missing".into());
    Ok(Self { path, before, revision })
  }

  fn backup(&self, dir: &Path, kind: &str) -> Result<Option<String>, String> {
    let Some(bytes) = &self.before else { return Ok(None); };
    let base = ensure_dir(backups_dir(dir))?;
    if linked(&fs::symlink_metadata(&base).map_err(|e| e.to_string())?) { return Err("备份目录不能是链接".into()); }
    let name = format!("project-{}-{}-{}.{}", kind, Local::now().format("%Y%m%d-%H%M%S-%f"),
      &self.revision[..8], if kind == "model" { "json" } else { "bak" });
    let mut out = fs::File::create_new(base.join(&name)).map_err(|e| format!("创建备份失败: {}", e))?;
    out.write_all(bytes).and_then(|_| out.sync_all()).map_err(|e| format!("备份失败: {}", e))?;
    Ok(Some(name))
  }

  fn publish(&self, root: &Path, content: &str) -> Result<(), String> {
    safe_target(root, &self.path)?;
    ensure_dir(self.path.parent().ok_or("目标缺少父目录")?.to_path_buf())?;
    if Self::inspect(root, self.path.clone())?.revision != self.revision { return Err("CONFLICT: 项目文件已变化，请重新预览".into()); }
    atomic_write(&self.path, content)
  }

  fn rollback(&self, root: &Path, written: &str) -> Result<(), String> {
    if Self::inspect(root, self.path.clone())?.revision != sha256_hex(written.as_bytes()) {
      return Err("回滚前文件已变化，停止覆盖".into());
    }
    let Some(bytes) = &self.before else { return fs::remove_file(&self.path).map_err(|e| e.to_string()); };
    // 原始文件未必是合法 UTF-8，逐字节恢复。
    let tmp = self.path.with_extension(format!("{}.rollback", std::process::id()));
    let mut out = fs::File::create_new(&tmp).map_err(|e| e.to_string())?;
    let result = out.write_all(bytes).and_then(|_| out.sync_all());
    drop(out);
    result.and_then(|_| fs::rename(&tmp, &self.path)).map_err(|e| { let _ = fs::remove_file(tmp); e.to_string() })
  }
}

struct Export {
  root: PathBuf,
  model: Destination,
  environment: Option<Destination>,
  profile: Value,
  digest: String,
}

impl Export {
  fn prepare(file: &Path, id: &str, project: &str) -> Result<Self, String> {
    let (profile, digest) = load_profile_file(file, id)?;
    let root = project_root(project)?;
    let model = Destination::inspect(&root, export_target(&root)?)?;
    let path = root.join(".devflow/environment.json");
    if path.to_string_lossy().eq_ignore_ascii_case(&model.path.to_string_lossy()) { return Err("模型表与环境设置路径冲突".into()); }
    let environment = profile.get("environment").map(|_| Destination::inspect(&root, path)).transpose()?;
    Ok(Self { root, model, environment, profile, digest })
  }

  fn preview(&self, file: &Path) -> Value {
    let mut result = json!({ "target": self.model.path, "exists": self.model.before.is_some(), "revision": self.model.revision,
      "profile": summary(&self.profile, file, &self.digest) });
    if let Some(env) = &self.environment {
      result["environmentTarget"] = json!(env.path);
      result["environmentExists"] = json!(env.before.is_some());
      result["environmentRevision"] = json!(self.environment_revision(env));
    }
    result
  }

  // 同内容、同为缺失也可能指向不同项目，预览令牌须同时绑定两个目标。
  fn environment_revision(&self, env: &Destination) -> String {
    sha256_hex(format!("{}\n{}\n{}", self.model.path.display(), env.path.display(), env.revision).as_bytes())
  }

  fn write(&self, dir: &Path, revision: &str, environment_revision: Option<&str>, profile_revision: Option<&str>) -> Result<Value, String> {
    let changed = "CONFLICT: 方案或项目文件已变化，请重新预览后再导出";
    if profile_revision.is_some_and(|r| r != self.digest) || (self.environment.is_some() || !revision.is_empty()) && self.model.revision != revision {
      return Err(changed.into());
    }
    if let Some(env) = &self.environment {
      if profile_revision.is_none() || environment_revision != Some(self.environment_revision(env).as_str()) { return Err(changed.into()); }
    } else if environment_revision.is_some() { return Err(changed.into()); }
    let text = canonical_text(&self.profile["config"])?;
    let environment_text = self.profile.get("environment").map(serde_json::to_string).transpose().map_err(|e| e.to_string())?;
    let backup = self.model.backup(dir, "model")?;
    let env_backup = self.environment.as_ref().map(|env| env.backup(dir, "environment")).transpose()?.flatten();
    if export_target(&self.root)? != self.model.path { return Err(changed.into()); }
    self.model.publish(&self.root, &text)?;
    let mut result = json!({ "target": self.model.path, "revision": sha256_hex(text.as_bytes()), "backed_up": backup });
    if let (Some(env), Some(content)) = (&self.environment, environment_text) {
      if let Err(err) = env.publish(&self.root, &content) {
        self.model.rollback(&self.root, &text).map_err(|rollback| format!("环境导出失败：{}；模型回滚失败：{}，请检查备份", err, rollback))?;
        return Err(format!("环境导出失败，已回滚模型表：{}", err));
      }
      result["environmentTarget"] = json!(env.path);
      result["environmentBackedUp"] = json!(env_backup);
    }
    Ok(result)
  }
}

pub fn profile_export_preview(app: AppHandle, id: String, project: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let file = profile_path(&dir, &id)?;
  Ok(Export::prepare(&file, &id, &project)?.preview(&file))
}

pub fn profile_export_to_project(app: AppHandle, id: String, project: String, expected_revision: String, confirm: bool,
  environment_revision: Option<String>, profile_revision: Option<String>) -> Result<Value, String> {
  if !confirm { return Err("导出到项目需要明确确认目标路径与覆盖操作".into()); }
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let _guard = PROFILE_WRITES.lock().map_err(|_| "方案写入锁异常")?;
  let _lock = catalog_lock(&dir)?;
  let file = profile_path(&dir, &id)?;
  Export::prepare(&file, &id, &project)?.write(&dir, &expected_revision, environment_revision.as_deref(), profile_revision.as_deref())
}

#[cfg(test)]
mod tests {
  use super::*;
  fn sample_profile() -> Value {
    json!({
      "id": "demo", "name": "草稿", "config": {
        "version": 1, "active_preset": "demo", "stage_scenarios": {},
        "models": {"basic":{"label":"测试", "enabled":false, "executor":"dsh"}},
        "scenarios": {
          "planning":{"label":"规划", "description":"规划"},
          "implementation":{"label":"实施", "description":"实施"},
          "simple_execution":{"label":"执行", "description":"执行"}
        },
        "presets":{"demo":{"label":"测试", "default":{"tier":"basic"}}}
      }
    })
  }

  fn sample_env() -> Value {
    json!({"version":1,"dsh":{"defaultEnabled":false,"maxRounds":10000,"maxActiveSubagents":1000,
      "defaultMaxGoalRounds":1,"maxTasks":100000,"blockedAfterConsecutiveRounds":1},
      "browser":{"version":1,"enabled":true,"defaultPreset":"phone",
        "presets":[{"id":"phone","name":"手机","width":390,"height":844}],
        "matrix":["phone"],"overrides":[{"scope":"scene","key":"browser_operation","preset":"phone"}]}})
  }

  #[test]
  fn portable_environment_is_strict() {
    use crate::service::environment_service::validate;
    validate(&json!({"version":1})).unwrap();
    validate(&sample_env()).unwrap();
    for (pointer, value) in [
      ("/dsh/defaultEnabled", json!(1)), ("/dsh/maxRounds", json!(10001)), ("/dsh/maxTasks", json!(0)),
      ("/browser/matrix", json!(["phone", "phone"])), ("/browser/defaultPreset", json!("unknown")),
      ("/browser/presets/0/width", json!(319)), ("/browser/presets/0/name", json!("../local")),
      ("/browser/presets/0/name", json!("Api_Key")), ("/browser/overrides/0/scope", json!("project")),
      ("/browser/overrides/0/key", json!("../other")), ("/browser/overrides/0/preset", json!("missing")),
      ("/dsh", json!({"expected":{}})), ("/browser", Value::Null),
    ] {
      let mut env = sample_env();
      *env.pointer_mut(pointer).unwrap() = value;
      assert!(validate(&env).is_err(), "{}", pointer);
    }
    let mut env = sample_env();
    env["browser"]["revision"] = json!("private");
    assert!(validate(&env).is_err());
    env["browser"]["revision"] = json!("中".repeat(12000));
    assert!(validate(&env).unwrap_err().contains("32 KiB"));
  }

  #[test]
  fn environment_export_conflicts_backups_and_rollback() {
    let dir = std::env::temp_dir().join(format!("devflow-env-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
    let project = dir.join("target");
    fs::create_dir_all(project.join(".devflow")).unwrap();
    let file = profile_path(&dir, "demo").unwrap();
    let mut profile = sample_profile();
    profile["environment"] = sample_env();
    let digest = store_profile(&file, &profile, Some("missing")).unwrap();
    let model = project.join("model-routing.json");
    let env = project.join(".devflow/environment.json");
    fs::write(&model, b"original").unwrap();
    fs::write(&env, b"before").unwrap();
    let prepare = || Export::prepare(&file, "demo", project.to_str().unwrap());
    let link = dir.join("alias");
    fs::hard_link(&env, &link).unwrap();
    assert!(prepare().is_err());
    fs::remove_file(link).unwrap();
    let preview = prepare().unwrap().preview(&file);
    let model_rev = preview["revision"].as_str().unwrap();
    let env_rev = preview["environmentRevision"].as_str();
    let source_rev = Some(digest.as_str());
    let write = || prepare().unwrap().write(&dir, model_rev, env_rev, source_rev);
    assert!(prepare().unwrap().write(&dir, model_rev, None, source_rev).is_err());
    assert!(prepare().unwrap().write(&dir, model_rev, env_rev, None).is_err());
    assert!(prepare().unwrap().write(&dir, "", env_rev, source_rev).is_err());
    fs::write(&env, b"changed").unwrap();
    assert!(write().unwrap_err().starts_with("CONFLICT"));
    fs::write(&env, b"before").unwrap();
    let blocker = env.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&blocker, b"occupied").unwrap();
    assert!(write().unwrap_err().contains("已回滚"));
    assert_eq!(fs::read(&model).unwrap(), b"original");
    assert_eq!(fs::read(&env).unwrap(), b"before");
    fs::remove_file(blocker).unwrap();
    let result = write().unwrap();
    let backup = |key: &str| fs::read(backups_dir(&dir).join(result[key].as_str().unwrap())).unwrap();
    assert_eq!(backup("backed_up"), b"original");
    assert_eq!(backup("environmentBackedUp"), b"before");
    assert_eq!(crate::repo::read_json(&env).unwrap(), sample_env());
    assert_eq!(crate::repo::read_json(&model).unwrap(), profile["config"]);
    store_profile(&file, &sample_profile(), source_rev).unwrap();
    assert!(write().unwrap_err().starts_with("CONFLICT"));
    fs::write(&env, b"unchanged").unwrap();
    prepare().unwrap().write(&dir, "", None, None).unwrap();
    assert_eq!(fs::read(&env).unwrap(), b"unchanged");
    let invalid = json!({"version":1,"token":"denied"});
    profile["environment"] = invalid;
    fs::write(&file, profile.to_string()).unwrap();
    assert!(load_profile_file(&file, "demo").is_err());
    fs::remove_dir_all(dir).unwrap();
  }

  #[test]
  fn versions_require_matching_revision_and_scope() {
    let dir = std::env::temp_dir().join(format!("devflow-versions-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
    fs::create_dir(&dir).unwrap();
    let catalog = json!({"hosts":[{"id":"pc"}], "projects":[{"id":"app"},{"id":"other"}]});
    fs::write(dir.join("catalog.json"), catalog.to_string()).unwrap();
    let mut profile = sample_profile();
    profile["states"] = json!(["ready"]);
    profile["environment"] = sample_env();
    assert!(create_version(&dir, "missing", "app", profile.clone()).is_err());
    assert!(create_version(&dir, "pc", "missing", profile.clone()).is_err());
    let first = create_version(&dir, "pc", "app", profile.clone()).unwrap();
    let id = first["profile"]["id"].as_str().unwrap();
    let prefix = format!("pc+app+{}+", Local::now().format("%Y%m%d"));
    assert_eq!(id, format!("{}0001", prefix));
    let path = location_target(&dir, Some(id), "open").unwrap();
    let original = load_profile_file(&path, id).unwrap();
    assert_eq!(original.0["hosts"], json!(["pc"]));
    assert_eq!(original.0["projects"], json!(["app"]));
    for (kind, tag) in [("hosts", "pc"), ("projects", "app"), ("states", "ready")] {
      assert_eq!(referencing_profile(&dir, kind, tag).unwrap().as_deref(), Some(id));
    }
    assert_eq!(create_version(&dir, "pc", "app", profile.clone()).unwrap()["profile"]["id"], format!("{}0002", prefix));
    assert_eq!(load_profile_file(&path, id).unwrap(), original);
    assert_eq!(first["profile"]["hasBrowser"], true);
    assert_eq!(first["profile"]["hasDsh"], true);
    assert_eq!(original.0["environment"], sample_env());
    let mut legacy = original.0.clone();
    legacy.as_object_mut().unwrap().remove("environment");
    save_existing_or_new(&path, legacy, Some(&original.1)).unwrap();
    assert_eq!(load_profile_file(&path, id).unwrap(), original);
    let mut updated = original.0.clone();
    updated["environment"]["dsh"]["maxRounds"] = json!(12);
    updated["name"] = json!("已修改");
    assert!(store_profile(&path, &updated, None).is_err());
    assert!(store_profile(&path, &updated, Some("missing")).is_err());
    for field in ["hosts", "projects"] {
      let mut wrong = updated.clone();
      wrong[field] = json!(["other"]);
      assert!(store_profile(&path, &wrong, Some(&original.1)).is_err());
    }
    let digest = store_profile(&path, &updated, Some(&original.1)).unwrap();
    assert_eq!(load_profile_file(&path, id).unwrap().0, updated);
    assert_eq!(store_profile(&path, &updated, Some(&original.1)).unwrap_err(), CONFLICT);
    fs::remove_file(&path).unwrap();
    assert!(store_profile(&path, &updated, Some("missing")).is_err());
    assert_eq!(store_profile(&path, &updated, Some(&digest)).unwrap_err(), CONFLICT);
    assert!(!path.exists());
    assert_eq!(create_version(&dir, "pc", "app", profile.clone()).unwrap()["profile"]["id"], format!("{}0003", prefix));
    let other = create_version(&dir, "pc", "other", profile.clone()).unwrap();
    assert!(other["profile"]["id"].as_str().unwrap().ends_with("+0001"));
    fs::write(profile_path(&dir, &format!("{}9999", prefix)).unwrap(), b"{}").unwrap();
    assert!(create_version(&dir, "pc", "app", profile).unwrap_err().contains("已用尽"));
    fs::remove_dir_all(dir).unwrap();
  }

  #[test]
  fn revision_and_location_are_bound_to_the_profile_file() {
    let dir = std::env::temp_dir().join(format!("devflow-profiles-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
    fs::create_dir(&dir).unwrap();
    let folder = location_target(&dir, None, "folder").unwrap();
    assert!(folder.is_absolute());
    assert_eq!(folder, dir.join("profiles"));
    let file = profile_path(&dir, "demo").unwrap();
    assert!(location_target(&dir, Some("demo"), "open").is_err());
    assert!(location_target(&dir, Some("demo"), "unknown").is_err());
    let mut profile = sample_profile();
    assert_eq!(store_profile(&file, &profile, Some("invalid")).unwrap_err(), CONFLICT);
    let revision = store_profile(&file, &profile, Some("missing")).unwrap();
    for action in ["open", "reveal"] {
      assert_eq!(location_target(&dir, Some("demo"), action).unwrap(), file);
    }
    let (loaded, digest) = load_profile_file(&file, "demo").unwrap();
    assert_eq!(loaded, profile);
    assert_eq!(digest, revision);
    let info = summary(&loaded, &file, &digest);
    assert_eq!(info["file"], json!(file));
    assert_eq!(info["revision"], sha256_hex(&fs::read(&file).unwrap()));
    assert_eq!(store_profile(&file, &profile, Some("missing")).unwrap_err(), CONFLICT);
    fs::OpenOptions::new().append(true).open(&file).unwrap().write_all(b" ").unwrap();
    let (_, actual) = load_profile_file(&file, "demo").unwrap();
    assert_ne!(actual, digest);
    profile["name"] = json!("新名称");
    assert_eq!(store_profile(&file, &profile, Some(&digest)).unwrap_err(), CONFLICT);
    assert_eq!(load_profile_file(&file, "demo").unwrap().0, loaded);
    store_profile(&file, &profile, Some(&actual)).unwrap();
    assert_eq!(load_profile_file(&file, "demo").unwrap().0, profile);
    store_profile(&file, &profile, None).unwrap();
    let alias = dir.join("alias");
    fs::hard_link(&file, &alias).unwrap();
    assert!(location_target(&dir, Some("demo"), "open").is_err());
    assert!(store_profile(&file, &profile, None).is_err());
    fs::create_dir(folder.join("invalid.json")).unwrap();
    assert!(location_target(&dir, Some("invalid"), "reveal").is_err());
    fs::remove_dir_all(dir).unwrap();
  }

  #[test]
  fn profile_ids_and_hosts_are_restricted() {
    for id in ["con", "nul", "prn", "aux", "com1", "lpt9", "..", "a:b", "a/b", "demo.json"] {
      assert!(!valid_id(id));
    }
    assert!(valid_id("scheme-a_1"));
    assert!(valid_id("pc+app+20240229+0001"));
    for id in ["pc+app+20230229+0001", "pc+app+20240101+0000", "pc+app+20240101+1",
               "pc+../app+20240101+0001", "pc+app+20240101+0001+", "pc++20240101+0001"] {
      assert!(!valid_id(id));
    }
    assert!(!valid_id("../evil"));
    assert!(!valid_id("1scheme"));
    assert!(valid_hosts(&["pc-office".into(), "pc-home".into()]).is_ok());
    assert!(valid_hosts(&[]).is_ok());
    assert!(valid_hosts(&["pc-a".into(), "pc-a".into()]).is_err());
    assert!(valid_tags(&["skill-repo".into()], "项目").is_ok());
    assert!(valid_tags(&["phase3".into(), "phase3".into()], "状态").is_err());
  }
}
