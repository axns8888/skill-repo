use crate::repo::file_repo::{data_dir, sha256_hex, working_file};
use super::profile_service::{linked, regular_file};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashSet, env, fs, io::{Read, Write}, path::Path};
use tauri::AppHandle;

pub const LIMIT: usize = 64 * 1024;
const TOOLS: [&str; 3] = ["codex", "claude", "dsh"];
const INVALID: &str = "请核对供应商字段、标识、名称、描述和执行工具，不可填写路径、网址或凭据";
const CONFLICT: &str = "CONFLICT：供应商档案已变化或正在保存，请重新加载";

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Provider {
  host: String,
  id: String,
  label: String,
  executors: Vec<String>,
  enabled: bool,
  description: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Registry { providers: Vec<Provider> }

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update { revision: String, providers: Vec<Provider> }

fn safe_text(s: &str, max: usize) -> bool {
  let lower = s.to_ascii_lowercase();
  let compact = lower.replace([' ', '-', '_'], "");
  s.chars().count() <= max && !s.chars().any(char::is_control)
    && !s.contains(['/', '\\']) && !lower.contains("www.")
    && !["sk-", "ghp_", "github_pat_", "xoxb-", "bearer ", "private key"].iter().any(|k| lower.contains(*k))
    && !["apikey", "token", "password", "secret", "authorization", "密钥", "密码", "令牌"].iter()
      .any(|k| compact.match_indices(*k).any(|(i, _)| compact[i+k.len()..].starts_with([':', '=', '：'])))
}

fn valid_id(id: &str) -> bool {
  !id.is_empty() && id.trim() == id && !matches!(id, "." | "..") && safe_text(id, 128)
    && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '一'..='鿿' | '_' | '-' | '.' | ' '))
}

fn valid_host(host: &str) -> bool {
  host == "@local" || (host.len() <= 64 && host.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
    && host.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-'))
}

impl Registry {
  fn validate(&self) -> Result<(), String> {
    let mut ids = HashSet::new();
    if self.providers.len() > 128 { return Err("供应商不能超过 128 项".into()); }
    for p in &self.providers {
      if !valid_host(&p.host) || !valid_id(&p.id)
        || !ids.insert((&p.host, &p.id)) || p.label.trim().is_empty()
        || !safe_text(&p.label, 96) || !safe_text(&p.description, 400)
        || p.executors.is_empty() || p.executors.len() > TOOLS.len()
        || p.executors.iter().enumerate().any(|(i, v)| !TOOLS.contains(&v.as_str()) || p.executors[..i].contains(v))
      { return Err(INVALID.into()); }
    }
    Ok(())
  }

  fn protect_references(&self, next: &Self, dir: &Path) -> Result<(), String> {
    let removed: Vec<_> = self.providers.iter().filter_map(|old| {
      if old.host != "@local" { return None; }
      let new = next.providers.iter().find(|p| p.host == old.host && p.id == old.id);
      if new.is_some_and(|p| old.executors.iter().all(|e| p.executors.contains(e))) { return None; }
      Some((old, new))
    }).collect();
    if removed.is_empty() { return Ok(()); }
    let file = working_file(dir);
    let error = "无法核对当前模型引用，请检查工作配置";
    let bytes = checked_read(&file, crate::domain::MAX_BYTES)?.ok_or(error)?;
    let doc: Value = serde_json::from_slice(&bytes).map_err(|_| error)?;
    for model in doc["models"].as_object().ok_or(error)?.values() {
      let executor = model["executor"].as_str().ok_or(error)?;
      for (old, new) in &removed {
        if model["provider"].as_str() == Some(old.id.as_str())
          && (new.is_none() || (old.executors.iter().any(|e| e == executor)
            && !new.is_some_and(|p| p.executors.iter().any(|e| e == executor))))
        { return Err("已保存的模型仍引用该供应商或执行工具，请先调整模型（含停用模型）".into()); }
      }
    }
    Ok(())
  }
}

fn checked_read(file: &Path, limit: usize) -> Result<Option<Vec<u8>>, String> {
  let error = "文件不可读取、为链接或超过大小限制";
  let Some(handle) = regular_file(file).map_err(|_| error)? else { return Ok(None) };
  let mut bytes = Vec::new();
  handle.take(limit as u64 + 1).read_to_end(&mut bytes).map_err(|_| error)?;
  if bytes.len() > limit { return Err(error.into()); }
  Ok(Some(bytes))
}

fn parse_registry<T: serde::de::DeserializeOwned>(value: Value) -> Result<T, String> {
  // 结构体反序列化默认也接受位置数组，这里只允许具名字段。
  if !value["providers"].as_array().is_some_and(|items| items.iter().all(Value::is_object)) {
    return Err(INVALID.into());
  }
  serde_json::from_value(value).map_err(|_| INVALID.into())
}

fn load(file: &Path) -> Result<(Registry, String), String> {
  let Some(bytes) = checked_read(file, LIMIT)? else {
    return Ok((Registry { providers: vec![] }, "missing".into()));
  };
  // Only legacy files may carry a retired association key; ignore it on read.
  let mut data: Value = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
  if let Some(items) = data["providers"].as_array_mut() {
    for p in items { if let Some(fields) = p.as_object_mut() { fields.remove("key"); } }
  }
  let registry: Registry = parse_registry(data)?;
  registry.validate()?;
  Ok((registry, sha256_hex(&bytes)))
}

pub fn host_in_use(dir: &Path, id: &str) -> Result<bool, String> {
  if !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && !linked(&m)) { return Err("数据目录不能是链接".into()); }
  Ok(load(&dir.join("routing-resources.json"))?.0.providers.iter().any(|p| p.host == id))
}

fn command_found(id: &str) -> bool {
  let paths = env::var_os("PATH").unwrap_or_default();
  env::split_paths(&paths).filter(|p| p.is_absolute()).any(|dir| {
    #[cfg(windows)]
    { ["exe", "cmd", "bat", "com"].iter().any(|ext| dir.join(format!("{id}.{ext}")).is_file()) }
    #[cfg(unix)]
    {
      use std::os::unix::fs::PermissionsExt;
      dir.join(id).metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
  })
}

fn resources(dir: &Path, body: Option<Value>) -> Result<Value, String> {
  if !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && !linked(&m)) { return Err("数据目录不能是链接".into()); }
  let file = dir.join("routing-resources.json");
  let (registry, revision) = if let Some(value) = body {
    let update: Update = parse_registry(value)?;
    let next = Registry { providers: update.providers };
    next.validate()?;
    let bytes = serde_json::to_vec(&next).map_err(|_| INVALID)?;
    if bytes.len() > LIMIT { return Err("供应商档案超过 64 KiB".into()); }
    // 两端以同一个独占临时文件串行化修订检查与原子替换，不先删除旧档案。
    let tmp = file.with_extension("json.tmp");
    let mut out = fs::OpenOptions::new().write(true).create_new(true).open(&tmp)
      .map_err(|e| if e.kind() == std::io::ErrorKind::AlreadyExists { CONFLICT } else { "无法创建供应商临时档案" })?;
    let result = (|| -> Result<(), String> {
      let (old, current) = load(&file)?;
      if current != update.revision { return Err(CONFLICT.into()); }
      old.protect_references(&next, dir)?;
      out.write_all(&bytes).and_then(|_| out.sync_all()).map_err(|_| "写入供应商档案失败")?;
      drop(out);
      fs::rename(&tmp, &file).map_err(|_| "替换供应商档案失败".into())
    })();
    if result.is_err() { let _ = fs::remove_file(tmp); }
    result?;
    (next, sha256_hex(&bytes))
  } else { load(&file)? };
  let tools = TOOLS.map(|id| json!({"id":id, "available":command_found(id)}));
  let hostname = env::var(if cfg!(windows) { "COMPUTERNAME" } else { "HOSTNAME" })
    .or_else(|_| fs::read_to_string("/etc/hostname")).unwrap_or_default();
  Ok(json!({"file":file, "revision":revision, "providers":registry.providers, "tools":tools, "hostname":hostname.trim()}))
}

pub async fn run(app: AppHandle, body: Option<Value>) -> Result<Value, String> {
  tokio::task::spawn_blocking(move || resources(&data_dir(&app)?, body)).await
    .map_err(|_| "无法访问供应商档案")?
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn legacy_records_load_without_linking_hosts() {
    let file = env::temp_dir().join(format!("provider-{}-{}.json",std::process::id(),chrono::Utc::now().timestamp_micros()));
    let bytes = br#"{"providers":[{"host":"office","key":"same","id":"office-a","label":"a","executors":["dsh"],"description":"","enabled":true},{"host":"home","key":"same","id":"home-b","label":"b","executors":["dsh"],"description":"","enabled":true}]}"#;
    fs::write(&file, bytes).unwrap();
    let (records, revision) = load(&file).unwrap();
    assert_eq!(records.providers.len(), 2);
    assert_eq!(revision,sha256_hex(bytes));
    assert!(json!(records.providers)[0].get("key").is_none());
    assert_eq!(fs::read(&file).unwrap(),bytes);
    fs::remove_file(file).unwrap();
  }

  #[test]
  fn only_host_and_provider_id_determine_uniqueness() {
    let p = json!({"host":"@local", "id":"Claude Code", "label":"供应商",
      "description":"", "executors":["claude"], "enabled":true});
    let check = |other: Value| {
      parse_registry::<Registry>(json!({"providers":[p,other]})).and_then(|r| r.validate())
    };
    let mut other = p.clone();
    other["host"] = json!("remote");
    assert!(check(other.clone()).is_ok());
    other["host"] = json!("@local");
    assert!(check(other.clone()).is_err());
    other["id"] = json!("claude code");
    assert!(check(other.clone()).is_ok());
    other["key"] = json!("deprecated");
    assert!(check(other).is_err());
    assert!(check(json!([])).is_err());
    assert!(!safe_text("api_key = confidential", 400));
    assert!(!safe_text("https://example.test", 400));
  }
}
