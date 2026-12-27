use crate::repo::file_repo::{data_dir, write_json};
use crate::service::config_service::assert_text;
use chrono::Local;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

const KINDS: [&str; 3] = ["hosts", "projects", "states"];

fn catalog_file(dir: &Path) -> PathBuf { dir.join("catalog.json") }

pub(crate) fn valid_id(id: &str) -> bool {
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
  let _lock = super::profile_service::catalog_lock(&dir)?;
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
  delete_record(&data_dir(&app)?, kind, id)
}

fn delete_record(dir: &Path, kind: String, id: String) -> Result<Value, String> {
  if !KINDS.contains(&kind.as_str()) { return Err("基础档案类型无效".into()); }
  super::profile_service::migrate_hosts(dir)?;
  let _lock = super::profile_service::catalog_lock(dir)?;
  if let Some(key) = super::profile_service::referencing_profile(dir, &kind, &id)? {
    return Err(format!("该档案已被方案「{}」引用，不能删除", key));
  }
  if kind == "hosts" && super::routing_resources::host_in_use(dir, &id)? {
    return Err("该主机已被路由资源引用，不能删除".into());
  }
  let mut catalog = load_catalog(dir)?;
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
  fn routing_host_cannot_be_deleted() {
    let dir = std::env::temp_dir().join(format!("devflow-catalog-{}-{}", std::process::id(), Local::now().timestamp_nanos_opt().unwrap()));
    fs::create_dir(&dir).unwrap();
    fs::write(catalog_file(&dir), json!({"hosts":[{"id":"pc"}]}).to_string()).unwrap();
    let registry = json!({"providers":[{"host":"pc", "key":"one", "id":"one", "label":"测试",
      "executors":["dsh"], "enabled":false, "description":""}]});
    fs::write(dir.join("routing-resources.json"), registry.to_string()).unwrap();
    assert!(delete_record(&dir, "hosts".into(), "pc".into()).unwrap_err().contains("路由资源引用"));
    assert_eq!(load_catalog(&dir).unwrap()["hosts"][0]["id"], "pc");
    fs::remove_dir_all(dir).unwrap();
  }

  #[test]
  fn catalog_ids_are_restricted() {
    assert!(valid_id("pc-office_1"));
    assert!(!valid_id("../evil"));
    assert!(!valid_id("1bad"));
  }
}
