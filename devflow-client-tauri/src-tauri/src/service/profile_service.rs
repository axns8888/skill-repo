use crate::domain::MAX_BYTES;
use crate::repo::file_repo::{data_dir, ensure_dir, write_json};
use crate::service::config_service::{assert_text, config_state_payload, commit, loaded_state, validate_doc};
use chrono::Local;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

fn profiles_dir(dir: &Path) -> PathBuf { dir.join("profiles") }

fn valid_id(id: &str) -> bool {
  let bytes = id.as_bytes();
  !bytes.is_empty() && bytes.len() <= 64 && bytes[0].is_ascii_lowercase()
    && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'-')
}

fn profile_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
  if !valid_id(id) { return Err("方案编号需要以小写字母开头，仅含小写字母、数字、下划线或连字符".into()); }
  let base = ensure_dir(profiles_dir(dir))?;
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

pub fn migrate_hosts(dir: &Path) -> Result<(), String> {
  let old = dir.join("hosts");
  if !old.is_dir() { return Ok(()); }
  let base = ensure_dir(profiles_dir(dir))?;
  for entry in fs::read_dir(&old).map_err(|e| format!("读取旧主机目录失败: {}", e))? {
    let entry = entry.map_err(|e| e.to_string())?;
    let path = entry.path();
    if path.extension().and_then(|s| s.to_str()) != Some("json") { continue; }
    let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
    if !valid_id(id) || base.join(format!("{}.json", id)).exists() { continue; }
    let text = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let old_profile: Value = serde_json::from_str(&text).map_err(|e| format!("旧主机档案 JSON 无效: {}", e))?;
    let config = old_profile.get("config").ok_or("旧主机档案缺少 config")?;
    validate_doc(config)?;
    let profile = json!({
      "id": id, "name": old_profile.get("name").unwrap_or(&json!(id)),
      "description": old_profile.get("description").unwrap_or(&json!("")),
      "hosts": [id], "updated_at": old_profile.get("updated_at").unwrap_or(&json!("")), "config": config
    });
    write_json(&base.join(format!("{}.json", id)), &profile)?;
  }
  let backup = dir.join(format!("hosts-migrated-{}", Local::now().format("%Y%m%d-%H%M%S")));
  fs::rename(&old, &backup).map_err(|e| format!("归档旧主机目录失败: {}", e))?;
  Ok(())
}

fn load_profile_file(file: &Path, id: &str) -> Result<Value, String> {
  let text = fs::read_to_string(file).map_err(|e| format!("读取方案档案失败: {}", e))?;
  if text.len() > MAX_BYTES { return Err("方案档案超过128 KiB".into()); }
  let profile: Value = serde_json::from_str(&text).map_err(|e| format!("方案档案 JSON 无效: {}", e))?;
  if profile.get("id").and_then(Value::as_str) != Some(id) { return Err("方案档案编号与文件名不一致".into()); }
  validate_doc(profile.get("config").ok_or("方案档案缺少 config")?)?;
  Ok(profile)
}

fn summary(profile: &Value) -> Value {
  let config = profile.get("config").unwrap_or(&Value::Null);
  json!({
    "id": profile.get("id"), "name": profile.get("name"), "description": profile.get("description"),
    "hosts": profile.get("hosts"), "updated_at": profile.get("updated_at"),
    "active_preset": config.get("active_preset"),
    "models_count": config.get("models").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    "scenarios_count": config.get("scenarios").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    "presets_count": config.get("presets").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0)
  })
}

pub fn profile_list(app: AppHandle, host: Option<String>) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let base = ensure_dir(profiles_dir(&dir))?;
  let mut profiles = Vec::new();
  let mut known_hosts = std::collections::BTreeSet::new();
  for entry in fs::read_dir(base).map_err(|e| format!("读取方案目录失败: {}", e))? {
    let entry = entry.map_err(|e| e.to_string())?;
    let path = entry.path();
    if path.extension().and_then(|s| s.to_str()) != Some("json") { continue; }
    let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
    if !valid_id(id) { continue; }
    let profile = load_profile_file(&path, id)?;
    let hosts = profile.get("hosts").and_then(Value::as_array).cloned().unwrap_or_default();
    for value in hosts.iter().filter_map(Value::as_str) { known_hosts.insert(value.to_string()); }
    if let Some(filter) = host.as_deref() {
      if !filter.trim().is_empty() {
        let filter = filter.trim();
        if filter == "__generic__" { if !hosts.is_empty() { continue; } }
        else if !hosts.iter().any(|v| v.as_str() == Some(filter)) && !hosts.is_empty() { continue; }
      }
    }
    profiles.push(summary(&profile));
  }
  profiles.sort_by(|a, b| b.get("updated_at").and_then(Value::as_str).cmp(&a.get("updated_at").and_then(Value::as_str)).then_with(|| a.get("id").and_then(Value::as_str).cmp(&b.get("id").and_then(Value::as_str))));
  Ok(json!({ "profiles": profiles, "hosts": known_hosts.into_iter().collect::<Vec<_>>() }))
}

pub fn profile_get(app: AppHandle, id: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let profile = load_profile_file(&profile_path(&dir, &id)?, &id)?;
  Ok(json!({ "profile": profile }))
}

pub fn profile_save(app: AppHandle, id: String, name: String, description: String, hosts: Vec<String>, config: Option<Value>) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let file = profile_path(&dir, &id)?;
  assert_text(&Value::String(name.clone()), &format!("profiles.{}.name", id), 128)?;
  if description.len() > 500 { return Err("方案说明不能超过500字".into()); }
  let hosts: Vec<String> = hosts.into_iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
  valid_hosts(&hosts)?;
  let config = match config { Some(value) => value, None => loaded_state(&dir)?.doc };
  validate_doc(&config)?;
  let profile = json!({
    "id": id, "name": name, "description": description, "hosts": hosts,
    "updated_at": Local::now().to_rfc3339(), "config": config
  });
  write_json(&file, &profile)?;
  Ok(json!({ "profile": summary(&profile) }))
}

pub fn profile_delete(app: AppHandle, id: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let file = profile_path(&dir, &id)?;
  if !file.is_file() { return Err(format!("方案档案不存在: {}", id)); }
  fs::remove_file(file).map_err(|e| format!("删除方案档案失败: {}", e))?;
  Ok(json!({ "ok": true }))
}

pub fn profile_apply(app: AppHandle, id: String, revision: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let profile = load_profile_file(&profile_path(&dir, &id)?, &id)?;
  let current = loaded_state(&dir)?;
  if !revision.is_empty() && current.revision != revision {
    return Err("CONFLICT: 当前配置已被其他窗口修改，请重新加载后再套用方案".into());
  }
  commit(profile.get("config").ok_or("方案档案缺少 config")?, &dir)?;
  config_state_payload(&app)
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn profile_ids_and_hosts_are_restricted() {
    assert!(valid_id("scheme-a_1"));
    assert!(!valid_id("../evil"));
    assert!(!valid_id("1scheme"));
    assert!(valid_hosts(&["pc-office".into(), "pc-home".into()]).is_ok());
    assert!(valid_hosts(&[]).is_ok());
    assert!(valid_hosts(&["pc-a".into(), "pc-a".into()]).is_err());
  }
}
