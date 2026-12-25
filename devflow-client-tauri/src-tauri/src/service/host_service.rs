use crate::domain::MAX_BYTES;
use crate::repo::file_repo::{data_dir, ensure_dir, write_json};
use crate::service::config_service::{assert_text, config_state_payload, commit, loaded_state, validate_doc};
use chrono::Local;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

fn hosts_dir(dir: &Path) -> PathBuf { dir.join("hosts") }

fn valid_id(id: &str) -> bool {
  let bytes = id.as_bytes();
  !bytes.is_empty() && bytes.len() <= 64 && bytes[0].is_ascii_lowercase()
    && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'-')
}

fn host_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
  if !valid_id(id) { return Err("主机编号需要以小写字母开头，仅含小写字母、数字、下划线或连字符".into()); }
  let base = ensure_dir(hosts_dir(dir))?;
  Ok(base.join(format!("{}.json", id)))
}

fn load_host_file(file: &Path, id: &str) -> Result<Value, String> {
  let text = fs::read_to_string(file).map_err(|e| format!("读取主机档案失败: {}", e))?;
  if text.len() > MAX_BYTES { return Err("主机档案超过128 KiB".into()); }
  let profile: Value = serde_json::from_str(&text).map_err(|e| format!("主机档案 JSON 无效: {}", e))?;
  if profile.get("id").and_then(Value::as_str) != Some(id) { return Err("主机档案编号与文件名不一致".into()); }
  validate_doc(profile.get("config").ok_or("主机档案缺少 config")?)?;
  Ok(profile)
}

fn summary(profile: &Value) -> Value {
  let config = profile.get("config").unwrap_or(&Value::Null);
  json!({
    "id": profile.get("id"), "name": profile.get("name"), "description": profile.get("description"),
    "updated_at": profile.get("updated_at"),
    "active_preset": config.get("active_preset"),
    "models_count": config.get("models").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    "scenarios_count": config.get("scenarios").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    "presets_count": config.get("presets").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0)
  })
}

pub fn host_list(app: AppHandle) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  let base = ensure_dir(hosts_dir(&dir))?;
  let mut hosts = Vec::new();
  for entry in fs::read_dir(base).map_err(|e| format!("读取主机目录失败: {}", e))? {
    let entry = entry.map_err(|e| e.to_string())?;
    let path = entry.path();
    if path.extension().and_then(|s| s.to_str()) != Some("json") { continue; }
    let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
    if !valid_id(id) { continue; }
    let profile = load_host_file(&path, id)?;
    hosts.push(summary(&profile));
  }
  hosts.sort_by(|a, b| b.get("updated_at").and_then(Value::as_str).cmp(&a.get("updated_at").and_then(Value::as_str)).then_with(|| a.get("id").and_then(Value::as_str).cmp(&b.get("id").and_then(Value::as_str))));
  Ok(json!({ "hosts": hosts }))
}

pub fn host_get(app: AppHandle, id: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  let profile = load_host_file(&host_path(&dir, &id)?, &id)?;
  Ok(json!({ "host": profile }))
}

pub fn host_save(app: AppHandle, id: String, name: String, description: String, config: Option<Value>) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  let file = host_path(&dir, &id)?;
  assert_text(&Value::String(name.clone()), &format!("hosts.{}.name", id), 128)?;
  if description.len() > 500 { return Err("主机说明不能超过500字".into()); }
  let config = match config { Some(value) => value, None => loaded_state(&dir)?.doc };
  validate_doc(&config)?;
  let profile = json!({
    "id": id, "name": name, "description": description,
    "updated_at": Local::now().to_rfc3339(), "config": config
  });
  write_json(&file, &profile)?;
  Ok(json!({ "host": summary(&profile) }))
}

pub fn host_delete(app: AppHandle, id: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  let file = host_path(&dir, &id)?;
  if !file.is_file() { return Err(format!("主机档案不存在: {}", id)); }
  fs::remove_file(file).map_err(|e| format!("删除主机档案失败: {}", e))?;
  Ok(json!({ "ok": true }))
}

pub fn host_apply(app: AppHandle, id: String, revision: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  let profile = load_host_file(&host_path(&dir, &id)?, &id)?;
  let current = loaded_state(&dir)?;
  if !revision.is_empty() && current.revision != revision {
    return Err("CONFLICT: 当前配置已被其他窗口修改，请重新加载后再套用主机档案".into());
  }
  commit(profile.get("config").ok_or("主机档案缺少 config")?, &dir)?;
  config_state_payload(&app)
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn host_ids_are_restricted() {
    assert!(valid_id("host-a_1"));
    assert!(!valid_id("../evil"));
    assert!(!valid_id("1host"));
  }
}
