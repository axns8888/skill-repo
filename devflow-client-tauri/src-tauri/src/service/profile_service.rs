use crate::domain::MAX_BYTES;
use crate::repo::file_repo::{atomic_write, backups_dir, data_dir, ensure_dir, sha256_hex, write_json};
use crate::service::config_service::{assert_text, canonical_text, config_state_payload, commit, loaded_state, validate_doc};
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
      "hosts": [id], "projects": [], "states": [], "updated_at": old_profile.get("updated_at").unwrap_or(&json!("")), "config": config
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
    "hosts": profile.get("hosts"), "projects": profile.get("projects"), "states": profile.get("states"), "updated_at": profile.get("updated_at"),
    "active_preset": config.get("active_preset"),
    "models_count": config.get("models").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    "scenarios_count": config.get("scenarios").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    "presets_count": config.get("presets").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0)
  })
}

pub fn profile_list(app: AppHandle, host: Option<String>, project: Option<String>, state: Option<String>) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let base = ensure_dir(profiles_dir(&dir))?;
  let mut profiles = Vec::new();
  let mut known_hosts = std::collections::BTreeSet::new();
  let mut known_projects = std::collections::BTreeSet::new();
  let mut known_states = std::collections::BTreeSet::new();
  for entry in fs::read_dir(base).map_err(|e| format!("读取方案目录失败: {}", e))? {
    let entry = entry.map_err(|e| e.to_string())?;
    let path = entry.path();
    if path.extension().and_then(|s| s.to_str()) != Some("json") { continue; }
    let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
    if !valid_id(id) { continue; }
    let profile = load_profile_file(&path, id)?;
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
    profiles.push(summary(&profile));
  }
  profiles.sort_by(|a, b| b.get("updated_at").and_then(Value::as_str).cmp(&a.get("updated_at").and_then(Value::as_str)).then_with(|| a.get("id").and_then(Value::as_str).cmp(&b.get("id").and_then(Value::as_str))));
  Ok(json!({ "profiles": profiles, "hosts": known_hosts.into_iter().collect::<Vec<_>>(), "projects": known_projects.into_iter().collect::<Vec<_>>(), "states": known_states.into_iter().collect::<Vec<_>>() }))
}

pub fn profile_get(app: AppHandle, id: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let profile = load_profile_file(&profile_path(&dir, &id)?, &id)?;
  Ok(json!({ "profile": profile }))
}

pub fn profile_save(app: AppHandle, id: String, name: String, description: String, hosts: Vec<String>, projects: Vec<String>, states: Vec<String>, config: Option<Value>) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let file = profile_path(&dir, &id)?;
  assert_text(&Value::String(name.clone()), &format!("profiles.{}.name", id), 128)?;
  if description.len() > 500 { return Err("方案说明不能超过500字".into()); }
  let hosts: Vec<String> = hosts.into_iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
  valid_hosts(&hosts)?;
  let projects: Vec<String> = projects.into_iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
  valid_tags(&projects, "项目")?;
  let states: Vec<String> = states.into_iter().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).collect();
  valid_tags(&states, "状态")?;
  let config = match config { Some(value) => value, None => loaded_state(&dir)?.doc };
  validate_doc(&config)?;
  let profile = json!({
    "id": id, "name": name, "description": description, "hosts": hosts, "projects": projects, "states": states,
    "updated_at": Local::now().to_rfc3339(), "config": config
  });
  write_json(&file, &profile)?;
  Ok(json!({ "profile": summary(&profile) }))
}

pub fn profile_update_meta(app: AppHandle, id: String, name: String, description: String, hosts: Vec<String>, projects: Vec<String>, states: Vec<String>) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let file = profile_path(&dir, &id)?;
  let mut profile = load_profile_file(&file, &id)?;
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

fn export_target(project: &str) -> Result<PathBuf, String> {
  let raw = Path::new(project);
  if !raw.is_dir() { return Err("目标项目目录不存在".into()); }
  if fs::symlink_metadata(raw).map_err(|e| e.to_string())?.file_type().is_symlink() { return Err("目标项目目录不能是符号链接".into()); }
  let root = fs::canonicalize(raw).map_err(|e| format!("无法解析目标项目目录: {}", e))?;
  let agents = root.join("AGENTS.md");
  if agents.is_file() {
    let text = fs::read_to_string(&agents).map_err(|e| e.to_string())?;
    if let Some(line) = text.lines().find_map(|line| line.trim_start().strip_prefix("autopilot_config:")) {
      let name = line.trim().trim_matches(|c| c == '\'' || c == '"');
      let cfg = if Path::new(name).is_absolute() { PathBuf::from(name) } else { root.join(name) };
      if cfg.is_file() {
        let raw_cfg: Value = serde_json::from_str(&fs::read_to_string(&cfg).map_err(|e| e.to_string())?).map_err(|e| format!("autopilot 配置不是有效 JSON: {}", e))?;
        if let Some(file) = raw_cfg.get("model_config_file").and_then(Value::as_str) {
          let target = if Path::new(file).is_absolute() { PathBuf::from(file) } else { root.join(file) };
          let parent = fs::canonicalize(target.parent().ok_or("目标模型表缺少父目录")?).map_err(|_| "目标模型表父目录不存在".to_string())?;
          if !parent.starts_with(&root) { return Err("目标项目使用项目外共享模型表；客户端不写入共享或项目外文件".into()); }
          return Ok(parent.join(target.file_name().ok_or("目标模型表文件名无效")?));
        }
      }
    }
  }
  let candidates = [root.join("_plan/model-routing.json"), root.join("model-routing.json")];
  let existing: Vec<&PathBuf> = candidates.iter().filter(|p| p.is_file()).collect();
  if existing.len() > 1 { return Err("目标项目存在两份模型表，请先明确指定".into()); }
  if let Some(target) = existing.first() { return Ok((*target).clone()); }
  Ok(root.join("_plan/model-routing.json"))
}

fn target_revision(file: &Path) -> Result<String, String> {
  if !file.is_file() { return Ok("missing".into()); }
  Ok(sha256_hex(&fs::read(file).map_err(|e| format!("读取目标模型表失败: {}", e))?))
}

pub fn profile_export_preview(app: AppHandle, id: String, project: String) -> Result<Value, String> {
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let profile = load_profile_file(&profile_path(&dir, &id)?, &id)?;
  let target = export_target(&project)?;
  let revision = target_revision(&target)?;
  Ok(json!({ "target": target, "exists": target.is_file(), "revision": revision, "profile": summary(&profile) }))
}

pub fn profile_export_to_project(app: AppHandle, id: String, project: String, expected_revision: String, confirm: bool) -> Result<Value, String> {
  if !confirm { return Err("导出到项目需要明确确认目标路径与覆盖操作".into()); }
  let dir = data_dir(&app)?;
  migrate_hosts(&dir)?;
  let profile = load_profile_file(&profile_path(&dir, &id)?, &id)?;
  let config = profile.get("config").ok_or("方案档案缺少 config")?;
  validate_doc(config)?;
  let target = export_target(&project)?;
  let current = target_revision(&target)?;
  if !expected_revision.is_empty() && current != expected_revision {
    return Err("CONFLICT: 目标项目模型表已变化，请重新预览后再导出".into());
  }
  let mut backed_up = None;
  if target.is_file() {
    let base = ensure_dir(backups_dir(&dir))?;
    let name = format!("project-{}-{}.json", Local::now().format("%Y%m%d-%H%M%S"), &current[..8.min(current.len())]);
    fs::write(base.join(&name), fs::read(&target).map_err(|e| format!("读取目标模型表失败: {}", e))?).map_err(|e| format!("备份目标模型表失败: {}", e))?;
    backed_up = Some(name);
  }
  if let Some(parent) = target.parent() { ensure_dir(parent.to_path_buf())?; }
  let text = canonical_text(config)?;
  atomic_write(&target, &text)?;
  Ok(json!({ "target": target, "revision": sha256_hex(&fs::read(&target).map_err(|e| e.to_string())?), "backed_up": backed_up }))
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
    assert!(valid_tags(&["skill-repo".into()], "项目").is_ok());
    assert!(valid_tags(&["phase3".into(), "phase3".into()], "状态").is_err());
  }
}
