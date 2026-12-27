//! 项目根目录只保存在客户端数据区，不写入可迁移的方案或项目本身。
use crate::domain::MAX_BYTES;
use crate::portable::{check_path, project_directory};
use crate::repo::file_repo::{data_dir, sha256_hex, write_json};
use crate::service::{catalog_service::valid_id, profile_service::regular_file};
use serde::Deserialize;
use serde_json::json;
use std::{env, fs, io::Read, path::{Path, PathBuf}};
use tauri::AppHandle;

const INVALID: &str = "本机项目目录关联不可读取或已损坏，请检查客户端数据目录并重新关联";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Binding {
  version: u8,
  hostname: String,
  scope: String,
  project: String,
}

fn hostname() -> Result<String, String> {
  #[cfg(windows)]
  let name = env::var("COMPUTERNAME").ok();
  #[cfg(not(windows))]
  let name = env::var("HOSTNAME").ok().or_else(|| fs::read_to_string("/etc/hostname").ok());
  let name = name.unwrap_or_default().trim().to_lowercase();
  if name.is_empty() || name.len() > 255 || name.chars().any(char::is_control) {
    return Err("无法确定本机名称，不能读取或修改项目关联".into());
  }
  Ok(name)
}

fn binding_file(dir: &Path, host: &str, scope: &str) -> Result<PathBuf, String> {
  if scope != "@local" && !scope.split_once('+').is_some_and(|(h, p)| valid_id(h) && valid_id(p)) {
    return Err("请选择有效的主机与项目档案，或使用本机范围".into());
  }
  check_path(dir, true, false).map_err(|_| INVALID)?;
  // 每个键对应独立文件，避免多个窗口同时保存不同项目时覆盖彼此的记录。
  let key = sha256_hex(format!("{host}\0{scope}").as_bytes());
  Ok(dir.join(format!("project-binding-{key}.json")))
}

fn load(dir: &Path, host: &str, scope: &str) -> Result<Option<String>, String> {
  let file = binding_file(dir, host, scope)?;
  let Some(handle) = regular_file(&file).map_err(|_| INVALID)? else { return Ok(None) };
  let mut bytes = Vec::new();
  handle.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes).map_err(|_| INVALID)?;
  if bytes.len() > MAX_BYTES { return Err(INVALID.into()); }
  let binding: Binding = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
  if binding.version != 1 || binding.hostname != host || binding.scope != scope { return Err(INVALID.into()); }
  project_directory(&binding.project).map_err(|_| "已关联目录不存在或不再安全，请重新选择或解除关联")?;
  Ok(Some(binding.project))
}

fn store(dir: &Path, host: &str, scope: &str, project: Option<String>) -> Result<Option<String>, String> {
  let file = binding_file(dir, host, scope)?;
  let exists = regular_file(&file).map_err(|_| INVALID)?.is_some();
  if let Some(path) = &project {
    project_directory(path)?;
    write_json(&file, &json!({"version": 1, "hostname": host, "scope": scope, "project": path}))
      .map_err(|_| "无法保存项目目录关联，请检查客户端数据目录权限")?;
  } else if exists {
    // 即使项目已移动或损坏，也允许解除本机的关联；绝不删除目标目录。
    fs::remove_file(file).map_err(|_| "无法解除项目目录关联，请检查客户端数据目录权限")?;
  }
  Ok(project)
}

pub(crate) fn bound(app: &AppHandle, scope: &str) -> Result<Option<String>, String> {
  load(&data_dir(app)?, &hostname()?, scope)
}

pub(crate) fn bind(app: &AppHandle, scope: &str, project: Option<String>) -> Result<Option<String>, String> {
  store(&data_dir(app)?, &hostname()?, scope, project)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn directories_are_atomic_local_and_scoped() {
    let dir = env::temp_dir().join(format!("devflow-bind-{}-{}", std::process::id(), chrono::Utc::now().timestamp_micros()));
    let first = dir.join("项目甲");
    let second = dir.join("project-b");
    fs::create_dir_all(&first).unwrap();
    fs::create_dir(&second).unwrap();
    let a = Some(first.to_str().unwrap().to_owned());
    let b = Some(second.to_str().unwrap().to_owned());
    let scope = "office-1+demo_v2";
    assert_eq!(load(&dir, "pc", scope).unwrap(), None);
    let git = first.join(".git");
    fs::create_dir(&git).unwrap();
    assert!(store(&dir, "pc", scope, Some(git.to_str().unwrap().to_owned())).is_err());
    assert_eq!(store(&dir, "pc", scope, a.clone()).unwrap(), a);
    assert_eq!(store(&dir, "pc", "@local", b.clone()).unwrap(), b);
    assert_eq!(load(&dir, "other", scope).unwrap(), None);
    assert_eq!(load(&dir, "pc", scope).unwrap(), a);
    assert_eq!(load(&dir, "pc", "@local").unwrap(), b);
    let file = binding_file(&dir, "pc", scope).unwrap();
    let temp = file.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&temp, b"busy").unwrap();
    assert!(store(&dir, "pc", scope, b.clone()).is_err());
    assert_eq!(load(&dir, "pc", scope).unwrap(), a);
    fs::remove_file(temp).unwrap();
    let alias = dir.join("alias");
    fs::hard_link(&file, &alias).unwrap();
    assert!(load(&dir, "pc", scope).is_err());
    assert!(store(&dir, "pc", scope, None).is_err());
    fs::remove_file(alias).unwrap();
    fs::copy(&file, binding_file(&dir, "other", scope).unwrap()).unwrap();
    assert!(load(&dir, "other", scope).is_err());
    assert_eq!(store(&dir, "pc", scope, b.clone()).unwrap(), b);
    fs::remove_dir(&second).unwrap();
    assert!(load(&dir, "pc", scope).is_err());
    assert_eq!(store(&dir, "pc", scope, None).unwrap(), None);
    assert_eq!(load(&dir, "pc", scope).unwrap(), None);
    assert!(first.is_dir());
    fs::remove_dir_all(dir).unwrap();
  }

  #[test]
  fn rejects_path_scopes_and_unsafe_directories() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    for scope in ["", "local", "../project", "a+../b", "a+b/c", "a+b\\c", "a+b+c", "a+", "@local+demo"] {
      assert!(binding_file(dir, "pc", scope).is_err());
    }
    for project in ["", "relative", "//host/share", r"\\host\share", "C:/", "/"] {
      assert!(project_directory(project).is_err());
    }
    assert!(project_directory(dir.join("..").to_str().unwrap()).is_err());
    assert!(project_directory(dir.join("Cargo.toml").to_str().unwrap()).is_err());
  }
}
