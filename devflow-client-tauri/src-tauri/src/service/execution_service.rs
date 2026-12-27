use crate::service::project_service::project_load;
use serde_json::{json, Value};
use std::path::Path;
use std::process::Stdio;
use tokio::{process::Command, time::{timeout, Duration}};

pub async fn overview(app: tauri::AppHandle, scope: &str) -> Result<Value, String> {
  let project=match crate::bindings::bound(&app,scope)? {
    Some(project)=>project,
    None if scope=="@local" && crate::portable::root()?.is_none()=>project_load(app)?["project"].as_str().unwrap_or("").trim().to_owned(),
    None=>String::new(),
  };
  let script = crate::portable::skill("axns-devflow-ext-autopilot/scripts/runner.cjs")?;
  let mut data=read_overview(&project, &script).await?;
  data["boundProject"]=json!(project);
  Ok(data)
}

async fn read_overview(project: &str, script: &Path) -> Result<Value, String> {
  if project.is_empty() {
    return Ok(json!({"version":1, "updated_at":null, "next_action":null, "warnings":["尚未关联项目"],
      "summary":{"total":null,"completed":0,"in_progress":0,"blocked":0,"paused":0,"review":0,"pending":0,"progress_text":"暂无项目"},
      "tasks":[], "tree":[]}));
  }
  let root = Path::new(project);
  if !root.is_absolute() || !root.is_dir() { return Err("项目目录不可用，请检查项目关联".into()); }
  if !script.is_file() { return Err("未找到已安装的自驱调度技能".into()); }
  let mut cmd = Command::from(crate::portable::node()?);
  cmd.arg(script).args(["overview", "--project"]).arg(root)
    .stdin(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
  let output = timeout(Duration::from_secs(15), cmd.output()).await
    .map_err(|_| "读取执行清单超时")?.map_err(|_| "无法启动调度器，请检查 Node.js 环境")?;
  if !output.status.success() { return Err("读取失败，请检查项目及已安装的调度器是否支持执行总览".into()); }
  let data: Value = serde_json::from_slice(&output.stdout).map_err(|_| "调度器未返回有效的执行总览")?;
  if data["version"] != 1 || !data["tasks"].is_array() || !data["tree"].is_array() {
    return Err("执行总览版本或格式不兼容".into());
  }
  Ok(data)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[tokio::test]
  async fn empty_or_invalid_project_never_calls_runner() {
    let missing = Path::new("missing.cjs");
    let empty = read_overview("", missing).await.unwrap();
    assert!(empty["summary"]["total"].is_null());
    assert_eq!(empty["tree"], json!([]));
    assert!(read_overview("relative", missing).await.unwrap_err().contains("项目目录"));
  }

  #[tokio::test]
  #[ignore = "requires the installed runner and the isolated portable acceptance kit"]
  async fn installed_runner_reads_portable_kit() {
    let sample = std::env::var("DEVFLOW_PORTABLE_SAMPLE").expect("set DEVFLOW_PORTABLE_SAMPLE to the extracted sample directory");
    let runner = std::env::home_dir().unwrap().join(".agents/skills/axns-devflow-ext-autopilot/scripts/runner.cjs");
    let data = read_overview(&sample, &runner).await.unwrap();
    assert_eq!(data["summary"]["progress_text"], "1/4");
    assert_eq!(data["summary"]["paused"], 1);
    assert_eq!(data["tasks"][0]["source"], "portable");
    assert!(data["tasks"][0]["owner"].is_null());
    assert_eq!(data["tree"][0]["children"][0]["children"][0]["children"].as_array().unwrap().len(), 4);
  }

  #[tokio::test]
  async fn reads_overview_as_json_with_fixed_arguments() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let fixture = root.join("../tests/fixtures/overview.cjs");
    let data = read_overview(root.to_str().unwrap(), &fixture).await.unwrap();
    assert_eq!(data["summary"]["progress_text"], "1/2");
    assert_eq!(data["tree"][0]["title"], "<示例>");
  }
}
