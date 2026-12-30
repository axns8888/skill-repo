use crate::domain::{LoadedState, SavePayload, ValidationReport, MAX_BYTES, REQUIRED_SCENARIOS, STAGES, EXECUTORS, TOP_KEYS};
use crate::repo::{atomic_write, backup_current, backups_dir, baseline_file, data_dir, list_backups, safe_child, sha256_hex, working_file};
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::path::Path;
use std::time::Duration;
use tauri::AppHandle;

pub fn assert_keys(value: &Value, allowed: &[&str], label: &str) -> Result<(), String> {
  let obj = value.as_object().ok_or_else(|| format!("{} 需要对象", label))?;
  for key in obj.keys() {
    if !allowed.contains(&key.as_str()) { return Err(format!("{}.{} 未知字段", label, key)); }
  }
  Ok(())
}

pub fn assert_text(value: &Value, label: &str, limit: usize) -> Result<(), String> {
  let text = value.as_str().ok_or_else(|| format!("{} 需要有界单行文本", label))?;
  if text.trim().is_empty() || text.len() > limit || text.chars().any(|c| c == '\r' || c == '\n' || c == '\0') {
    return Err(format!("{} 需要有界单行文本", label));
  }
  Ok(())
}

pub fn assert_dict(value: &Value, label: &str) -> Result<(), String> {
  let obj = value.as_object().ok_or_else(|| format!("{} 需要对象", label))?;
  if obj.is_empty() || obj.len() > 64 { return Err(format!("{} 需要 1–64 项", label)); }
  for key in obj.keys() {
    let bytes = key.as_bytes();
    let ok = !bytes.is_empty() && bytes[0].is_ascii_lowercase() && bytes.len() <= 64
      && bytes.iter().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_' || *b == b'-');
    if !ok { return Err(format!("{} 名称无效：{}", label, key)); }
  }
  Ok(())
}

pub fn assert_selector(value: &Value, models: &Value, label: &str) -> Result<(), String> {
  assert_keys(value, &["tier", "team", "reasoning"], label)?;
  if let Some(tier) = value.get("tier") {
    let id = tier.as_str().ok_or_else(|| format!("{}.tier 无效", label))?;
    if !models.get(id).is_some() { return Err(format!("{}.tier 必须引用已配置模型档位", label)); }
  }
  if let Some(reasoning) = value.get("reasoning") {
    assert_text(reasoning, &format!("{}.reasoning", label), 256)?;
    let level = reasoning.as_str().unwrap_or_default();
    if let Some(tier) = value.get("tier").and_then(Value::as_str) {
      if let Some(supported) = models.get(tier).and_then(|m| m.get("supported_reasoning")).and_then(Value::as_array) {
        if !supported.iter().any(|item| item.as_str() == Some(level)) {
          return Err(format!("{}.reasoning 不在所选模型声明的可选推理深度中", label));
        }
      }
    }
  }
  if let Some(team) = value.get("team") {
    let obj = team.as_object().ok_or_else(|| format!("{}.team 需要对象", label))?;
    for key in obj.keys() {
      if !["enabled", "max_members", "mode", "worktree"].contains(&key.as_str()) { return Err(format!("{}.team.{} 未知字段", label, key)); }
    }
    let enabled = obj.get("enabled").and_then(Value::as_bool).ok_or_else(|| format!("{}.team.enabled 必须为布尔值", label))?;
    if let Some(mode) = obj.get("mode").and_then(Value::as_str) {
      if !enabled || !["subagent", "team"].contains(&mode) { return Err(format!("{}.team.mode 仅在启用时允许 subagent/team", label)); }
    }
  }
  Ok(())
}

pub fn validate_doc(doc: &Value) -> Result<(), String> {
  assert_keys(doc, TOP_KEYS, "model_config")?;
  if doc.get("version").and_then(Value::as_i64) != Some(1) { return Err("model_config.version 必须为 1".into()); }
  if let Some(desc) = doc.get("description") { assert_text(desc, "description", 2000)?; }
  if let Some(notes) = doc.get("notes") {
    let list = notes.as_array().ok_or("notes 需要数组")?;
    if list.len() > 16 { return Err("notes 需要最多16条文本".into()); }
    for (i, note) in list.iter().enumerate() { assert_text(note, &format!("notes[{}]", i), 2000)?; }
  }
  let models = doc.get("models").ok_or("缺少 models")?;
  let scenarios = doc.get("scenarios").ok_or("缺少 scenarios")?;
  let presets = doc.get("presets").ok_or("缺少 presets")?;
  assert_dict(models, "models")?;
  assert_dict(scenarios, "scenarios")?;
  assert_dict(presets, "presets")?;
  for (id, entry) in models.as_object().unwrap() {
    assert_keys(entry, &["label", "description", "enabled", "executor", "provider", "model", "reasoning", "supported_reasoning", "supports_vision", "strengths", "strengths_description"], &format!("models.{}", id))?;
    assert_text(entry.get("label").ok_or_else(|| format!("models.{}.label 缺少", id))?, &format!("models.{}.label", id), 128)?;
    if entry.get("enabled").and_then(Value::as_bool).is_none() { return Err(format!("models.{}.enabled 需要 true/false", id)); }
    let executor = entry.get("executor").and_then(Value::as_str).ok_or_else(|| format!("models.{}.executor 不能为空", id))?;
    if !EXECUTORS.contains(&executor) { return Err(format!("models.{}.executor 需要 codex、claude 或 dsh", id)); }
    if entry.get("enabled").and_then(Value::as_bool) == Some(true) {
      for key in ["provider", "model"] {
        let value = entry.get(key).and_then(Value::as_str).ok_or_else(|| format!("models.{}.{} 必须为实际路由", id, key))?;
        if value.trim().is_empty() || value.contains('<') || value.contains('>') { return Err(format!("models.{}.{} 必须为实际路由", id, key)); }
      }
    }
  }
  for (id, entry) in scenarios.as_object().unwrap() {
    let mut allowed = vec!["label", "description", "required_capabilities"];
    if id == "browser_operation" { allowed.push("browser"); }
    assert_keys(entry, &allowed, &format!("scenarios.{}", id))?;
    assert_text(entry.get("label").ok_or_else(|| format!("scenarios.{}.label 缺少", id))?, &format!("scenarios.{}.label", id), 128)?;
    assert_text(entry.get("description").ok_or_else(|| format!("scenarios.{}.description 缺少", id))?, &format!("scenarios.{}.description", id), 2000)?;
  }
  for required in REQUIRED_SCENARIOS {
    if !scenarios.get(required).is_some() { return Err(format!("缺少必备场景：{}", required)); }
  }
  let stages = doc.get("stage_scenarios").ok_or("缺少 stage_scenarios")?;
  assert_keys(stages, STAGES, "stage_scenarios")?;
  for (stage, scene) in stages.as_object().unwrap() {
    let id = scene.as_str().ok_or_else(|| format!("stage_scenarios.{} 无效", stage))?;
    if !scenarios.get(id).is_some() { return Err(format!("stage_scenarios.{} 引用了不存在的场景", stage)); }
  }
  for (id, preset) in presets.as_object().unwrap() {
    assert_keys(preset, &["label", "description", "use_case", "default", "scenarios"], &format!("presets.{}", id))?;
    assert_text(preset.get("label").ok_or_else(|| format!("presets.{}.label 缺少", id))?, &format!("presets.{}.label", id), 128)?;
    let default = preset.get("default").ok_or_else(|| format!("presets.{}.default 缺少", id))?;
    assert_selector(default, models, &format!("presets.{}.default", id))?;
    if default.get("tier").is_none() { return Err(format!("presets.{}.default.tier 必填", id)); }
    let scene_keys: Vec<&str> = scenarios.as_object().unwrap().keys().map(String::as_str).collect();
    if let Some(overrides) = preset.get("scenarios") {
      assert_keys(overrides, &scene_keys, &format!("presets.{}.scenarios", id))?;
      for (scene, selection) in overrides.as_object().unwrap() {
        assert_selector(selection, models, &format!("presets.{}.{}", id, scene))?;
      }
    }
  }
  let active = doc.get("active_preset").and_then(Value::as_str).ok_or("active_preset 必须引用已列出的预设")?;
  if !presets.get(active).is_some() { return Err("active_preset 必须引用已列出的预设".into()); }
  if let Some(dsh) = doc.get("dsh") {
    assert_keys(dsh, &["child_preset", "scenarios", "native_reasoning_models"], "dsh")?;
    if let Some(child) = dsh.get("child_preset").and_then(Value::as_str) {
      if !presets.get(child).is_some() { return Err("dsh.child_preset 必须引用已登记预设".into()); }
    }
  }
  Ok(())
}

pub fn parse_doc(text: &str) -> Result<Value, String> {
  if text.len() > MAX_BYTES { return Err("模型配置文件超过128 KiB".into()); }
  let doc: Value = serde_json::from_str(text.trim_start_matches('\u{FEFF}')).map_err(|e| format!("模型配置文件不是有效 JSON: {}", e))?;
  validate_doc(&doc)?;
  Ok(doc)
}

pub fn canonical_text(doc: &Value) -> Result<String, String> {
  let text = serde_json::to_string_pretty(doc).map_err(|e| format!("序列化失败: {}", e))?;
  if text.len() > MAX_BYTES { return Err("模型配置文件超过128 KiB".into()); }
  Ok(text + "\n")
}

pub fn loaded_state(dir: &Path) -> Result<LoadedState, String> {
  let file = working_file(dir);
  let bytes = fs::read(&file).map_err(|e| format!("读取配置失败: {}", e))?;
  if bytes.len() > MAX_BYTES { return Err("模型配置文件超过128 KiB".into()); }
  let text = String::from_utf8(bytes.clone()).map_err(|e| format!("配置不是 UTF-8: {}", e))?;
  let doc = parse_doc(&text)?;
  let baseline = fs::read(baseline_file(dir)).unwrap_or_default();
  Ok(LoadedState {
    models_count: doc.get("models").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    scenarios_count: doc.get("scenarios").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    presets_count: doc.get("presets").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    active_preset: doc.get("active_preset").and_then(Value::as_str).unwrap_or("").to_string(),
    revision: sha256_hex(&bytes),
    baseline_revision: sha256_hex(&baseline),
    file: file.to_string_lossy().to_string(),
    data_dir: dir.to_string_lossy().to_string(),
    backups: list_backups(dir),
    bytes: bytes.len(),
    doc,
  })
}

pub fn commit(doc: &Value, dir: &Path) -> Result<LoadedState, String> {
  validate_doc(doc)?;
  let text = canonical_text(doc)?;
  backup_current(dir)?;
  atomic_write(&working_file(dir), &text)?;
  loaded_state(dir)
}

pub fn config_load(app: AppHandle) -> Result<LoadedState, String> {
  let dir = data_dir(&app)?;
  if !working_file(&dir).is_file() {
    let baseline = baseline_file(&dir);
    let text = fs::read_to_string(&baseline).map_err(|e| format!("缺少基线与工作配置: {}", e))?;
    let doc = parse_doc(&text)?;
    atomic_write(&working_file(&dir), &canonical_text(&doc)?)?;
  }
  loaded_state(&dir)
}

pub fn config_save(app: AppHandle, payload: SavePayload) -> Result<LoadedState, String> {
  let dir = data_dir(&app)?;
  let current = loaded_state(&dir)?;
  if current.revision != payload.revision {
    return Err("CONFLICT: 配置已被其他窗口修改，请重新加载或另存副本".into());
  }
  commit(&payload.doc, &dir)
}

pub fn config_import(app: AppHandle, text: String) -> Result<LoadedState, String> {
  let dir = data_dir(&app)?;
  let doc = parse_doc(&text)?;
  commit(&doc, &dir)
}

pub fn config_export(app: AppHandle) -> Result<String, String> {
  let dir = data_dir(&app)?;
  fs::read_to_string(working_file(&dir)).map_err(|e| format!("读取配置失败: {}", e))
}

pub fn config_validate(text: String) -> Result<ValidationReport, String> {
  let doc = parse_doc(&text)?;
  let mut ready = Vec::new();
  let mut warnings = Vec::new();
  if let Some(presets) = doc.get("presets").and_then(Value::as_object) {
    for (id, preset) in presets {
      let default_ok = preset.get("default").and_then(|d| d.get("tier")).and_then(Value::as_str)
        .and_then(|tier| doc.get("models").and_then(|m| m.get(tier)))
        .and_then(|model| model.get("enabled")).and_then(Value::as_bool) == Some(true);
      if default_ok { ready.push(id.clone()); }
      else { warnings.push(format!("预设 {} 的默认模型未启用或不匹配", id)); }
    }
  }
  Ok(ValidationReport {
    valid: true,
    bytes: text.len(),
    models_count: doc.get("models").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    scenarios_count: doc.get("scenarios").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    presets_count: doc.get("presets").and_then(Value::as_object).map(|m| m.len()).unwrap_or(0),
    active_preset: doc.get("active_preset").and_then(Value::as_str).unwrap_or("").to_string(),
    ready_presets: ready,
    warnings,
  })
}

pub fn config_reset_baseline(app: AppHandle) -> Result<LoadedState, String> {
  let dir = data_dir(&app)?;
  let text = fs::read_to_string(baseline_file(&dir)).map_err(|e| format!("缺少基线配置: {}", e))?;
  parse_doc(&text)?;
  backup_current(&dir)?;
  atomic_write(&working_file(&dir), &text)?;
  loaded_state(&dir)
}

pub fn config_restore_backup(app: AppHandle, name: String) -> Result<LoadedState, String> {
  let dir = data_dir(&app)?;
  if name.to_ascii_lowercase().starts_with("project-") { return Err("项目导出备份不可恢复到本机工作副本".into()); }
  let path = safe_child(&backups_dir(&dir), &name)?;
  let text = fs::read_to_string(path).map_err(|e| format!("读取备份失败: {}", e))?;
  parse_doc(&text)?;
  backup_current(&dir)?;
  atomic_write(&working_file(&dir), &text)?;
  loaded_state(&dir)
}

pub fn config_live_snapshot(url: String, token: String) -> Result<Value, String> {
  let parsed = url::Url::parse(&url).map_err(|e| format!("URL 无效: {}", e))?;
  if parsed.scheme() != "http" { return Err("仅允许本地 HTTP 回环地址".into()); }
  let host = parsed.host_str().ok_or("缺少主机")?;
  if host != "127.0.0.1" && host != "localhost" { return Err("仅允许 127.0.0.1 / localhost".into()); }
  let port = parsed.port().unwrap_or(19321);
  let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)), port);
  let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3)).map_err(|e| format!("无法连接本地配置服务: {}", e))?;
  stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
  stream.set_write_timeout(Some(Duration::from_secs(3))).ok();
  let request = format!("GET /api/config HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nx-devflow-token: {}\r\nConnection: close\r\n\r\n", port, token);
  stream.write_all(request.as_bytes()).map_err(|e| format!("请求失败: {}", e))?;
  let mut response = Vec::new();
  stream.read_to_end(&mut response).map_err(|e| format!("读取响应失败: {}", e))?;
  let separator = response.windows(4).position(|w| w == b"\r\n\r\n").ok_or("响应缺少头部分隔")?;
  let head = String::from_utf8_lossy(&response[..separator]);
  let status = head.lines().next().unwrap_or("");
  if !status.contains(" 200 ") { return Err(format!("本地服务返回错误: {}", status)); }
  let body = String::from_utf8_lossy(&response[separator + 4..]);
  let json: Value = serde_json::from_str(&body).map_err(|e| format!("本地服务返回无效 JSON: {}", e))?;
  let doc = json.get("doc").ok_or("本地服务缺少 doc 字段")?.clone();
  validate_doc(&doc)?;
  Ok(json)
}

pub fn config_state_payload(app: &AppHandle) -> Result<Value, String> {
  let s = config_load(app.clone())?;
  let dir = data_dir(app)?;
  let project = crate::repo::read_json(&crate::repo::project_file(&dir))?;
  Ok(json!({
    "file": s.file,
    "dataDir": s.data_dir,
    "backups": s.backups,
    "baselineRevision": s.baseline_revision,
    "project": project.get("project").cloned().unwrap_or(json!("")),
    "source": project.get("source").cloned().unwrap_or(json!("project")),
    "shared": project.get("shared").cloned().unwrap_or(json!(false)),
    "appliedProfile": crate::service::profile_service::applied_profile(&dir, &s.doc),
    "doc": s.doc,
    "revision": s.revision,
    "added": [],
    "required": REQUIRED_SCENARIOS,
    "inspection": inspect_doc(&s.doc)?,
    "autopilot": project.get("autopilot").cloned().unwrap_or(json!({})),
    "projectSettings": project.get("projectSettings").cloned().unwrap_or(json!({"version":1,"model_association":null})),
    "projectSettingsRevision": project.get("projectSettingsRevision").cloned().unwrap_or(json!("missing")),
    "templateSync": project.get("templateSync").cloned().unwrap_or(json!({})),
    "upgradePrompt": project.get("upgradePrompt").cloned().unwrap_or(json!("")),
  }))
}
fn inspect_doc(doc: &Value) -> Result<Value, String> {
  let presets = doc.get("presets").and_then(Value::as_object).ok_or("缺少 presets")?;
  let models = doc.get("models").and_then(Value::as_object).ok_or("缺少 models")?;
  let mut ready = Vec::new();
  let mut warnings = Vec::new();
  for (id, preset) in presets {
    let default_ok = preset.get("default").and_then(|d| d.get("tier")).and_then(Value::as_str)
      .and_then(|tier| models.get(tier))
      .and_then(|m| m.get("enabled")).and_then(Value::as_bool) == Some(true);
    if default_ok { ready.push(id.clone()); }
    else { warnings.push(format!("预设 {} 的默认模型未启用或不匹配", id)); }
  }
  Ok(json!({"active_preset":doc.get("active_preset"),"ready":warnings.is_empty(),"ready_presets":ready,"warnings":warnings,"models_count":models.len(),"scenarios_count":doc.get("scenarios").and_then(Value::as_object).map(|m|m.len()).unwrap_or(0),"presets_count":presets.len()}))
}
#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::json;

  #[test]
  fn validates_and_parses_baseline() {
    let text = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("data/baseline.json")).unwrap();
    let doc = parse_doc(&text).unwrap();
    assert_eq!(doc.get("active_preset").and_then(Value::as_str), Some("mixed"));
    assert_eq!(doc.get("models").unwrap().as_object().unwrap().len(), 4);
    assert_eq!(doc.get("scenarios").unwrap().as_object().unwrap().len(), 19);
    assert_eq!(doc.get("presets").unwrap().as_object().unwrap().len(), 4);
  }

  #[test]
  fn rejects_invalid_documents() {
    let base = json!({"version":1,"description":"d","notes":[],"active_preset":"p","models":{"m":{"label":"M","enabled":true,"executor":"dsh","provider":"p","model":"x"}},"scenarios":{"planning":{"label":"P","description":"d"},"implementation":{"label":"I","description":"d"},"simple_execution":{"label":"S","description":"d"}},"stage_scenarios":{},"presets":{"p":{"label":"P","description":"d","default":{"tier":"m"},"scenarios":{}}}});
    assert!(validate_doc(&base).is_ok());
    let mut bad = base.clone(); bad["version"] = json!(2); assert!(validate_doc(&bad).is_err());
    let mut bad = base.clone(); bad["active_preset"] = json!("missing"); assert!(validate_doc(&bad).is_err());
    let mut bad = base; bad["scenarios"].as_object_mut().unwrap().remove("planning"); assert!(validate_doc(&bad).is_err());
  }

  #[test]
  fn safe_child_rejects_traversal() {
    let dir = std::env::temp_dir().join("devflow-client-tauri-test");
    fs::create_dir_all(&dir).unwrap();
    assert!(safe_child(&dir, "../secret").is_err());
    assert!(safe_child(&dir, "a/b.json").is_err());
  }
}
