use crate::repo::file_repo::{data_dir, write_json};
use crate::service::config_service::assert_text;
use chrono::Local;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

const KINDS: [&str; 3] = ["hosts", "projects", "states"];

fn catalog_file(dir: &Path) -> PathBuf { dir.join("catalog.json") }

fn valid_id(id: &str) -> bool {
  let bytes = id.as_bytes();
  !bytes.is_empty() && bytes.len() <= 64 && bytes[0].is_ascii_lowercase()
    && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'-')
}

pub fn load_catalog(dir: &Path) -> Result<Value, String> {
  let file = catalog_file(dir);
  if !file.is_file() { return Ok(json!({ "hosts": [], "projects": [], "states": [] })); }
  let text = fs::read_to_string(&file).map_err(|e| format!("读取基础档案失败: {}", e))?;
  let value: Value = serde_json::from_str(&text).map_err(|e| format!("基础档案 JSON 无效: {}", e))?;
  Ok(json!({
    "hosts": value.get("hosts").and_then(Value::as_array).cloned().unwrap_or_default(),
    "projects": value.get("projects").and_then(Value::as_array).cloned().unwrap_or_default(),
    "states": value.get("states").and_then(Value::as_array).cloned().unwrap_or_default()
  }))
}

pub fn catalog_get(app: AppHandle) -> Result<Value, String> {
  Ok(json!({ "catalog": load_catalog(&data_dir(&app)?)? }))
}

pub fn catalog_save(app: AppHandle, kind: String, id: String, name: String, description: String) -> Result<Value, String> {
  if !KINDS.contains(&kind.as_str()) { return Err("基础档案类型无效".into()); }
  if !valid_id(&id) { return Err("编号需要以小写字母开头，仅含小写字母、数字、下划线或连字符".into()); }
  assert_text(&Value::String(name.clone()), &format!("{}.{}.name", kind, id), 128)?;
  if description.len() > 500 { return Err("说明不能超过500字".into()); }
  let dir = data_dir(&app)?;
  let mut catalog = load_catalog(&dir)?;
  let list = catalog.get_mut(&kind).and_then(Value::as_array_mut).ok_or("基础档案列表无效")?;
  let item = json!({ "id": id, "name": name, "description": description, "updated_at": Local::now().to_rfc3339() });
  if let Some(existing) = list.iter_mut().find(|v| v.get("id").and_then(Value::as_str) == Some(id.as_str())) {
    *existing = item.clone();
  } else { list.push(item.clone()); }
  write_json(&catalog_file(&dir), &catalog)?;
  Ok(json!({ "catalog": catalog, "item": item }))
}

pub fn catalog_delete(app: AppHandle, kind: String, id: String) -> Result<Value, String> {
  if !KINDS.contains(&kind.as_str()) { return Err("基础档案类型无效".into()); }
  let dir = data_dir(&app)?;
  let mut catalog = load_catalog(&dir)?;
  let list = catalog.get_mut(&kind).and_then(Value::as_array_mut).ok_or("基础档案列表无效")?;
  let before = list.len();
  list.retain(|v| v.get("id").and_then(Value::as_str) != Some(id.as_str()));
  if list.len() == before { return Err(format!("记录不存在: {}.{}", kind, id)); }
  write_json(&catalog_file(&dir), &catalog)?;
  Ok(json!({ "catalog": catalog }))
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn catalog_ids_are_restricted() {
    assert!(valid_id("pc-office_1"));
    assert!(!valid_id("../evil"));
    assert!(!valid_id("1bad"));
  }
}
