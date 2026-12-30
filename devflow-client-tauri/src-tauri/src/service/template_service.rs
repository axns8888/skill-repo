use crate::domain::LoadedState;
use crate::repo::{data_dir, project_file, read_json, sha256_hex, template_dir, write_json};
use std::fs;
use std::path::Path;
use crate::service::config_service::{validate_doc, loaded_state};
use serde_json::{json, Value};
use tauri::AppHandle;

fn template_version(dir: &Path) -> String {
  read_json(&template_dir(dir).join("version.json")).ok()
    .and_then(|value| value.as_str().filter(|s| !s.is_empty() && s.len()<=64 && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c,b'.'|b'-'|b'+'))).map(str::to_owned))
    .unwrap_or_else(|| "未标记".to_owned())
}

pub fn template_doc(dir: &Path, source: &str) -> Result<Value, String> {
  let name = if source == "generic" { "generic.json" } else { "personal.json" };
  read_json(&template_dir(dir).join(name))
}
pub fn same_value(a: &Value, b: &Value) -> bool { a == b }
pub fn template_differences(current: &Value, incoming: &Value, previous: Option<&Value>, path: &[String], out: &mut Vec<Value>) {
  if same_value(current, incoming) { return; }
  if incoming.is_null() { return; }
  if let (Some(a), Some(b)) = (current.as_object(), incoming.as_object()) {
    let mut names: Vec<String> = b.keys().cloned().collect();
    if let Some(p) = previous.and_then(Value::as_object) { for key in p.keys() { if !names.contains(key) { names.push(key.clone()); } } }
    for key in names {
      let mut next = path.to_vec(); next.push(key.clone());
      template_differences(a.get(&key).unwrap_or(&Value::Null), b.get(&key).unwrap_or(&Value::Null), previous.and_then(|p| p.get(&key)), &next, out);
    }
    return;
  }
  let protected = path.len() == 1 && (path[0] == "version" || path[0] == "active_preset");
  let kind = if protected { "customized" }
    else if current.is_null() && previous.is_none() { "added" }
    else if previous.is_none() { "conflict" }
    else if let Some(p) = previous { if p == incoming { "customized" } else if current == p { "updated" } else { "conflict" } }
    else { "conflict" };
  let key = serde_json::to_string(path).unwrap_or_default();
  let mut entry = json!({"path":path,"kind":kind,"selectable":!protected,"key":key,"incoming":incoming});
  if !current.is_null() { entry["current"] = current.clone(); }
  if let Some(p) = previous { entry["previous"] = p.clone(); }
  if protected { entry["note"] = json!("保留项目当前版本及活动预设"); }
  out.push(entry);
}

pub fn template_preview_state(dir: &Path, doc: &Value, source: &str) -> Result<Value, String> {
  let tpl = template_doc(dir, source)?;
  let project = read_json(&project_file(dir))?;
  let sync = project.get("templateSync");
  let mut meta_revision = "missing".to_string();
  let mut base = None;
  if let Some(s) = sync.and_then(Value::as_object) {
    if s.get("source").and_then(Value::as_str) == Some(source) {
      let base_file = template_dir(dir).join(format!("{}-baseline.json", source));
      if base_file.is_file() {
        meta_revision = sha256_hex(&fs::read(&base_file).map_err(|e| e.to_string())?);
        base = Some(read_json(&base_file)?);
      }
    }
  }
  let mut entries = Vec::new();
  template_differences(doc, &tpl, base.as_ref(), &[], &mut entries);
  let mut counts = serde_json::Map::new();
  for entry in &entries {
    let kind = entry.get("kind").and_then(Value::as_str).unwrap_or("");
    *counts.entry(kind.to_string()).or_insert(json!(0)) = json!(counts.get(kind).cloned().unwrap_or(json!(0)).as_i64().unwrap_or(0) + 1);
  }
  Ok(json!({
    "template": {"source":source,"label": if source == "generic" { "通用模板" } else { "常用模板" },"version":template_version(dir),"revision":sha256_hex(tpl.to_string().as_bytes())},
    "state_revision":meta_revision,
    "last_sync":sync.and_then(|s| s.get("adopted_revision")).map(|rev| json!({"source":source,"revision":rev,"updated_at":sync.and_then(|s| s.get("updated_at"))})),
    "entries":entries,
    "counts":counts
  }))
}

pub fn template_preview(app: AppHandle, doc: Value, source: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  validate_doc(&doc)?;
  template_preview_state(&dir, &doc, &source)
}

pub fn template_apply(app: AppHandle, doc: Value, source: String, keys: Vec<String>, revision: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  validate_doc(&doc)?;
  let prev = template_preview_state(&dir, &doc, &source)?;
  if prev["template"]["revision"].as_str() != Some(revision.as_str()) { return Err("模板版本已变化，请重新检查".into()); }
  let entries = prev["entries"].as_array().ok_or("模板预览无效")?;
  let mut merged = doc.clone();
  for key in keys {
    let entry = entries.iter().find(|e| e["key"].as_str() == Some(key.as_str()) && e["selectable"].as_bool() == Some(true)).ok_or("所选模板差异已失效")?;
    let path = entry["path"].as_array().ok_or("路径无效")?;
    let mut target = &mut merged;
    for part in &path[..path.len() - 1] {
      let name = part.as_str().ok_or("路径无效")?;
      target = target.get_mut(name).ok_or("模板目标结构已变化")?;
    }
    let last = path.last().and_then(Value::as_str).ok_or("路径无效")?;
    target[last] = entry["incoming"].clone();
  }
  validate_doc(&merged)?;
  Ok(json!({"doc":merged,"templateUpdate":{"source":source,"revision":prev["template"]["revision"],"state_revision":prev["state_revision"]}}))
}

pub fn template_record(app: AppHandle, source: String) -> Result<LoadedState, String> {
  let dir = data_dir(&app)?;
  let tpl = template_doc(&dir, &source)?;
  let rev = sha256_hex(tpl.to_string().as_bytes());
  let base_file = template_dir(&dir).join(format!("{}-baseline.json", source));
  write_json(&base_file, &tpl)?;
  let mut project = read_json(&project_file(&dir))?;  project["templateSync"] = json!({"source":source,"label": if source == "generic" { "通用模板" } else { "常用模板" },"version":template_version(&dir),"revision":rev,"adopted_revision":rev,"updated_at":chrono::Local::now().to_rfc3339(),"update_available":false});
  project["templateUpdate"] = Value::Null;
  let state = loaded_state(&dir)?;
  write_json(&project_file(&dir), &project)?;
  Ok(state)
}