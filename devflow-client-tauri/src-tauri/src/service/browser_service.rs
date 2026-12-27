use crate::repo::file_repo::{data_dir, project_file, read_json};
use serde_json::Value;
use std::{path::Path, process::Stdio};
use tauri::AppHandle;
use tokio::{process::Command, time::{timeout, Duration}};

// 白名单只控制传给脚本的结构；尺寸、编号、引用和修订冲突由共享脚本统一校验。
fn fields(value: &Value, keys: &[&str]) -> bool {
  value.as_object().is_some_and(|o| o.len() == keys.len() && keys.iter().all(|k| o.contains_key(*k)))
}

fn payload(body: Value) -> Result<String, String> {
  let settings = &body["settings"];
  if !fields(&body, &["revision", "settings"]) || !body["revision"].is_string()
    || !fields(settings, &["version", "enabled", "defaultPreset", "presets", "matrix", "overrides"])
    || !settings["presets"].as_array().is_some_and(|a| a.iter().all(|p| fields(p, &["id", "name", "width", "height"])))
    || !settings["overrides"].as_array().is_some_and(|a| a.iter().all(|r| fields(r, &["scope", "key", "preset"])))
  { return Err("请核对浏览器尺寸设置字段和修订号".into()); }
  let text = body.to_string();
  if text.len() > 12 * 1024 { return Err("浏览器尺寸设置超过 12 KiB".into()); }
  Ok(text)
}

pub async fn run(app: AppHandle, body: Option<Value>) -> Result<Value, String> {
  let script = std::env::home_dir().ok_or("无法定位用户目录")?
    .join(".agents/skills/dsh-browser-execution/viewport.cjs");
  if !script.is_absolute() || !script.is_file() { return Err("未找到浏览器尺寸设置脚本，请更新通用技能".into()); }
  let state = read_json(&project_file(&data_dir(&app)?))?;
  let project = state["project"].as_str().unwrap_or_default().trim();
  let profile = state["browserProfile"].as_str().unwrap_or_default().trim();
  let mut cmd = Command::new("node");
  #[cfg(windows)]
  cmd.creation_flags(0x08000000);
  cmd.arg(script).arg(if body.is_some() { "save" } else { "settings" });
  if !project.is_empty() {
    if !Path::new(project).is_absolute() { return Err("项目目录必须是绝对路径".into()); }
    cmd.arg("--project").arg(project);
  }
  if !profile.is_empty() {
    if !crate::service::profile_service::valid_id(profile) { return Err("配置方案编号无效".into()); }
    cmd.arg("--profile").arg(profile);
  }
  if let Some(value) = body { cmd.arg("--payload").arg(payload(value)?); }
  cmd.env_remove("DEVFLOW_VIEWPORT_FILE").env_remove("NODE_OPTIONS")
    .stdin(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
  let output = timeout(Duration::from_secs(15), cmd.output()).await
    .map_err(|_| "操作超时，请重新读取浏览器尺寸设置")?.map_err(|_| "无法运行浏览器尺寸设置脚本，请检查 Node.js 环境")?;
  if output.status.code() == Some(2) { return Err("CONFLICT：浏览器尺寸设置已变化，请重新加载".into()); }
  if !output.status.success() { return Err("操作失败，请检查尺寸范围、预设引用及文件权限".into()); }
  serde_json::from_slice(&output.stdout).map_err(|_| "浏览器尺寸设置返回格式无效".into())
}

#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::json;

  #[test]
  fn accepts_only_a_bounded_settings_envelope() {
    let mut body = json!({"revision":"missing","settings":{"version":1,"enabled":true,"defaultPreset":"hd",
      "presets":[{"id":"hd","name":"全高清","width":1920,"height":1080}],"matrix":["hd"],"overrides":[]}});
    assert!(payload(body.clone()).is_ok());
    body["file"] = json!("other");
    assert!(payload(body.clone()).is_err());
    body.as_object_mut().unwrap().remove("file");
    body["settings"]["presets"][0]["name"] = json!("a".repeat(12288));
    assert!(payload(body).is_err());
  }
}
