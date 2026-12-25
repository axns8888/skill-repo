use crate::domain::{LoadedState, ProjectSavePayload};
use crate::repo::{data_dir, project_file, read_json, sha256_hex, write_json};
use crate::service::config_service::{loaded_state, commit};
use serde_json::{json, Value};
use tauri::AppHandle;

pub fn project_load(app: AppHandle) -> Result<Value, String> {
  read_json(&project_file(&data_dir(&app)?))
}

pub fn project_save(app: AppHandle, payload: ProjectSavePayload) -> Result<LoadedState, String> {
  let dir = data_dir(&app)?;
  let current = loaded_state(&dir)?;
  if current.revision != payload.revision { return Err("CONFLICT: 配置已被其他窗口修改".into()); }
  let s = &payload.settings;
  let mut doc = payload.doc.clone().unwrap_or_else(|| current.doc.clone());
  if let Some(mode) = s.get("browserMode").and_then(Value::as_str) {
    if !mode.is_empty() {
      let scenarios = doc.get_mut("scenarios").and_then(Value::as_object_mut).ok_or("缺少 scenarios")?;
      if !scenarios.contains_key("browser_operation") {
        scenarios.insert("browser_operation".into(), json!({"label":"浏览器操作","description":"使用页面结构或经确认的截图完成网页导航、字段读取及表单操作；执行前仍须按任务授权。","required_capabilities":["reasoning"]}));
      }
      let scene = scenarios.get_mut("browser_operation").unwrap();
      let browser = if mode == "workflow" {
        json!({"mode":"workflow","workflow": s.get("browserWorkflow").and_then(Value::as_str).unwrap_or("")})
      } else { json!({"mode":mode}) };
      scene["browser"] = browser;
    }
  }
  let mut project = read_json(&project_file(&dir))?;
  let declared = s.get("autopilotEnabled").and_then(Value::as_bool).unwrap_or(false);
  let execution = declared && s.get("executionEnabled").and_then(Value::as_bool).unwrap_or(false);
  let worktree = s.get("worktreeEnabled").and_then(Value::as_bool).unwrap_or(false);
  let association = if s.get("modelRouting").and_then(Value::as_str) == Some("project") {
    json!({"workspace_mode": if worktree { "worktree" } else { "single" }, "preset": doc.get("active_preset").cloned().unwrap_or(json!(""))})
  } else { Value::Null };
  let project_settings = json!({"version":1,"model_association":association});
  let settings_rev = sha256_hex(project_settings.to_string().as_bytes());
  if !project.get("autopilot").is_some_and(|v| v.is_object()) { project["autopilot"] = json!({}); }
  let autopilot = project.get_mut("autopilot").unwrap();
  autopilot["declared"] = json!(declared);
  autopilot["executionEnabled"] = json!(execution);
  autopilot["worktreeEnabled"] = json!(worktree);
  autopilot["orcaAddonEnabled"] = json!(s.get("orcaAddonEnabled").and_then(Value::as_bool).unwrap_or(false));
  autopilot["taskWorkspace"] = json!(if worktree { "worktree" } else { "single" });
  if worktree {
    if let Some(branch) = s.get("integrationBranch").and_then(Value::as_str) { if !branch.is_empty() { autopilot["integrationBranch"] = json!(branch); } }
  }
  project["autopilot"] = autopilot.clone();
  project["projectSettings"] = project_settings;
  project["projectSettingsRevision"] = json!(settings_rev);
  commit(&doc, &dir)?;
  write_json(&project_file(&dir), &project)?;
  loaded_state(&dir)
}