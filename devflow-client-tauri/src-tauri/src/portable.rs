//! 便携包只信任可执行文件同级固定资源；发现标记后不再回退到宿主环境。
use crate::service::{config_service, environment_service};
use serde_json::Value;
use std::{fs, path::{Path, PathBuf}, process::{Command, Stdio}, time::Duration};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};

pub(crate) fn check_path(path: &Path, directory: bool, optional: bool) -> Result<bool, String> {
  let meta = match fs::symlink_metadata(path) {
    Ok(meta) => meta,
    Err(e) if optional && e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
    Err(_) => return Err("便携资源缺失或不可读取，请重新解压完整客户端".into()),
  };
  #[cfg(windows)]
  let linked = { use std::os::windows::fs::MetadataExt; meta.file_attributes() & 0x400 != 0 };
  #[cfg(not(windows))]
  let linked = meta.is_symlink();
  if linked || (if directory { !meta.is_dir() } else { !meta.is_file() }) {
    return Err("便携资源类型不正确或为链接".into());
  }
  Ok(true)
}

#[cfg(windows)]
fn local_drive(path: &Path) -> bool {
  use std::path::{Component, Prefix};
  let Some(Component::Prefix(prefix)) = path.components().next() else { return false };
  let Prefix::Disk(drive) = prefix.kind() else { return false };
  // 盘符也可能映射到共享目录；访问路径前仅允许本地磁盘、移动磁盘与内存盘。
  #[link(name = "kernel32")]
  unsafe extern "system" { fn GetDriveTypeW(root: *const u16) -> u32; }
  let root = [drive as u16, b':' as u16, b'\\' as u16, 0];
  // SAFETY: root 是当前调用期间有效、以空字符结尾的 UTF-16 盘符根目录。
  matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 6)
}

/// 绑定、回读与部署共用同一目录边界，逐级检查，不能跟随父目录链接。
pub(crate) fn project_directory(project: &str) -> Result<(), String> {
  use std::path::Component;
  let path = Path::new(project);
  let invalid = "请选择存在的本机项目绝对目录，不支持根目录、链接或版本库内部目录";
  if !path.is_absolute() || project.starts_with('\\') || project.starts_with("//")
    || project.chars().any(char::is_control) || path.parent().is_none() {
    return Err(invalid.into());
  }
  #[cfg(windows)]
  if !local_drive(path) { return Err(invalid.into()); }
  for part in path.components() {
    match part {
      Component::ParentDir => return Err(invalid.into()),
      Component::Normal(part) => {
        let name = part.to_str().ok_or(invalid)?;
        if name.eq_ignore_ascii_case(".git") || name.contains(':') || name.ends_with(['.', ' ']) {
          return Err(invalid.into());
        }
      }
      _ => {}
    }
  }
  // 末尾的分隔符或 “/.” 会令某些系统即便在查询链接元数据时也跟随链接。
  let clean: PathBuf = path.components().collect();
  for parent in clean.ancestors().collect::<Vec<_>>().into_iter().rev() {
    check_path(parent, true, false).map_err(|_| invalid)?;
  }
  Ok(())
}

pub(crate) fn root() -> Result<Option<PathBuf>, String> {
  let exe = std::env::current_exe().map_err(|_| "无法定位客户端")?;
  let dir = exe.parent().ok_or("无法定位客户端目录")?;
  Ok(check_path(&dir.join("devflow-portable.json"), false, true)?.then(|| dir.to_owned()))
}

pub(crate) fn data_path(root: &Path) -> Result<PathBuf, String> {
  let data = root.join("data");
  check_path(&data, true, true)?;
  Ok(data)
}

fn resource(root: &Path, name: &str) -> Result<PathBuf, String> {
  let mut path = root.to_owned();
  let mut parts = Path::new(name).components().peekable();
  while let Some(part) = parts.next() {
    let std::path::Component::Normal(segment) = part else { return Err("资源路径非法".into()); };
    path.push(segment);
    check_path(&path, parts.peek().is_some(), false)?;
  }
  Ok(path)
}

pub(crate) fn skill(relative: &'static str) -> Result<PathBuf, String> {
  match root()? {
    Some(root) => resource(&root, &format!("skills/{relative}")),
    None => Ok(std::env::home_dir().ok_or("无法定位用户目录")?.join(".agents/skills").join(relative)),
  }
}

pub(crate) fn node() -> Result<Command, String> {
  let mut cmd = match root()? {
    Some(root) => Command::new(resource(&root, "runtime/node.exe")?),
    None => Command::new("node"),
  };
  #[cfg(windows)]
  { use std::os::windows::process::CommandExt; cmd.creation_flags(0x08000000); }
  cmd.env_remove("NODE_OPTIONS").env_remove("NODE_PATH");
  Ok(cmd)
}

fn digest(v: &Value) -> bool {
  v.as_str().is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

fn only(v: &Value, fields: &[&str]) -> bool {
  v.as_object().is_some_and(|obj| obj.keys().all(|k| fields.contains(&k.as_str())))
}

fn task_id(v: &Value) -> bool {
  v.as_str().is_some_and(|s| s.len() <= 80 && s.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
    && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')))
}

fn smoke_stage(v: &Value) -> bool {
  matches!(v.as_str(), Some("P0" | "P1" | "P2" | "P3" | "P4"))
}

fn validate(v: &Value) -> Result<&str, String> {
  let action = v["action"].as_str().ok_or("缺少部署操作")?;
  let allowed: &[&str] = match action {
    "inspect" | "history" | "readProject" => &["action", "project"],
    "verifyProject" => &["action", "project", "taskId"],
    "smoke" => &["action", "project", "stage", "configHash", "confirm"],
    "preview" => &["action", "project", "config", "environment", "options", "baseRevision"],
    "apply" => &["action", "project", "config", "environment", "options", "baseRevision", "revision", "confirm", "confirmExecution"],
    "rollbackPreview" => &["action", "project", "record"],
    "rollback" => &["action", "project", "record", "revision", "confirm", "confirmExecution"],
    _ => return Err("不支持的部署操作".into()),
  };
  if !only(v, allowed) || v.get("confirmExecution").is_some_and(|b| !b.is_boolean()) {
    return Err("部署请求字段不正确".into());
  }
  let project = v["project"].as_str().ok_or("缺少项目目录")?;
  project_directory(project)?;
  if v.get("taskId").is_some_and(|id| !task_id(id)) { return Err("任务编号格式无效".into()); }
  if v.get("baseRevision").is_some_and(|rev| !digest(rev)) { return Err("请重新读取项目后再预览".into()); }
  if action == "smoke" && (v["confirm"] != true || !smoke_stage(&v["stage"]) || !digest(&v["configHash"])) {
    return Err("请先核验项目和阶段，再单独确认可能产生费用的真实模型调用".into());
  }
  if matches!(action, "apply" | "rollback") && (v["confirm"] != true || !digest(&v["revision"])) {
    return Err("请先预览后确认操作".into());
  }
  if matches!(action, "rollbackPreview" | "rollback") && !digest(&v["record"]) {
    return Err("回滚记录编号无效".into());
  }
  if matches!(action, "preview" | "apply") {
    let opts = &v["options"];
    let flags = ["initialize", "associate", "worktree", "autopilot", "execution"];
    if !opts.as_object().is_some_and(|o| o.len() == flags.len() + 1)
      || !flags.iter().all(|&key| opts[key].is_boolean())
      || !opts["branch"].as_str().is_some_and(|s| s.len() <= 1024 && !s.chars().any(char::is_control)) {
      return Err("项目初始化选项不正确".into());
    }
    if opts["execution"] == true && (opts["autopilot"] != true || (action == "apply" && v["confirmExecution"] != true)) {
      return Err("开启自动执行需要启用自驱调度并另行确认".into());
    }
    config_service::validate_doc(&v["config"]).map_err(|_| "请检查模型表结构及引用")?;
    config_service::canonical_text(&v["config"])?;
    if let Some(env) = v.get("environment") { environment_service::validate(env)?; }
  }
  Ok(action)
}

// 脚本按模型表、环境和字段摘要各自的白名单输出；原生层仍按不可信回执逐层检查。
fn public_text(s: &str) -> bool {
  if s.chars().any(|c| c.is_control() || matches!(c, '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')) { return false; }
  let lower = s.to_ascii_lowercase();
  if lower.contains("bearer ") || lower.contains("basic ") || lower.contains("private key-----")
    || (lower.contains("://") && lower.contains('@')) { return false; }
  let prefixes = ["sk-", "sk_", "ghp_", "ghs_", "gho_", "ghu_", "ghr_", "github_pat_", "glpat-", "xoxb-", "xoxp-"];
  if lower.split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
    .any(|part| prefixes.iter().any(|p| part.starts_with(p))) { return false; }
  !lower.match_indices([':', '=', '：']).any(|(i, _)| {
    let label = lower[..i].trim_end_matches([' ', '"', '\'']);
    ["api_key", "api-key", "api key", "apikey", "access_key", "token", "password", "secret", "authorization",
     "cookie", "密钥", "密码", "令牌"].iter().any(|key| label.ends_with(key))
  })
}

fn public_values(v: &Value) -> bool {
  match v {
    Value::String(s) => public_text(s),
    Value::Array(list) => list.iter().all(public_values),
    Value::Object(map) => map.iter().all(|(key, value)| {
      public_text(key) && (!value.is_string() || public_text(&format!("{key}:"))) && public_values(value)
    }),
    _ => true,
  }
}

fn strings(v: &Value, keys: &[&str], limit: usize) -> bool {
  only(v, keys) && keys.iter().all(|&k| v[k].as_str().is_some_and(|s| s.chars().count() <= limit))
}

fn model_file(v: &Value) -> bool {
  v.as_str().is_some_and(|name| name.is_empty() || (name.to_ascii_lowercase().ends_with(".json")
    && !name.contains([':', '\\']) && name.split('/').all(|part| !part.is_empty()
      && !part.ends_with([' ', '.']) && !part.eq_ignore_ascii_case(".git"))))
}

fn field_diff(v: &Value) -> bool {
  v.as_array().is_some_and(|list| list.len() <= 120 && list.iter().all(|row| {
    strings(row, &["field", "before", "after"], 160) && row["field"].as_str().is_some_and(|field| {
      !field.is_empty() && field.chars().all(|c| c.is_ascii_alphanumeric() || ('一'..='龥').contains(&c) || " ·_-…".contains(c))
    }) && ["before", "after"].iter().all(|&k| row[k].as_str().is_some_and(|s| {
      matches!(s, "已设置" | "已修改" | "开启" | "关闭") || s.split(',').all(|part| {
        part == "Claude Code" || part.chars().all(|c| c.is_ascii_alphanumeric() || "_./@:+-…".contains(c))
      })
    }))
  }))
}

fn verification(v: &Value) -> bool {
  only(v, &["state", "modelFile", "configHash", "preset", "routes", "checks", "task"])
    && matches!(v["state"].as_str(), Some("uninitialized" | "unlinked" | "disabled" | "loaded" | "error"))
    && model_file(&v["modelFile"]) && v["preset"].is_string()
    && (digest(&v["configHash"]) || (v["state"] != "loaded" && v["configHash"] == ""))
    && v["routes"].as_array().is_some_and(|a| a.iter().all(|r| {
      strings(r, &["stage", "scenario", "tier", "executor", "provider", "model", "reasoning", "source"], 512)
    }))
    && v["checks"].as_array().is_some_and(|a| a.iter().all(|c| {
      strings(c, &["label", "status", "detail"], 1024)
        && matches!(c["status"].as_str(), Some("pass" | "warn" | "fail" | "unknown"))
    }))
    && v.get("task").is_none_or(|task| {
      strings(task, &["id", "stage", "status", "source", "configured", "effective", "evidence"], 2048)
        && task_id(&task["id"])
    })
}

fn smoke_result(v: &Value) -> bool {
  let fields = ["status", "stage", "executor", "provider", "model", "reasoning", "evidence", "time"];
  strings(v, &fields, 1024) && smoke_stage(&v["stage"]) && match v["status"].as_str() {
    Some("verified") => fields.iter().all(|&k| v[k].as_str().is_some_and(|s| !s.trim().is_empty())),
    Some("unverified" | "failed") => true,
    _ => false,
  }
}

fn response(action: &str, v: &Value) -> bool {
  if !public_values(v) { return false; }
  let files = || v["files"].as_array().is_some_and(|list| list.iter().all(|f| {
    only(f, &["path", "action"]) && f["path"].is_string()
      && matches!(f["action"].as_str(), Some("create" | "update" | "unchanged" | "delete"))
  }));
  match action {
    "readProject" => only(v, &["config", "environment", "modelFile", "projectRevision"])
      && digest(&v["projectRevision"]) && model_file(&v["modelFile"])
      && v.get("config").is_some_and(|doc| doc.is_null() || (config_service::validate_doc(doc).is_ok()
        && config_service::canonical_text(doc).is_ok()))
      && v.get("environment").is_none_or(|env| environment_service::validate(env).is_ok()),
    "verifyProject" => verification(v),
    "smoke" => smoke_result(v),
    "inspect" => only(v, &["initialized", "associate", "worktree", "branch", "autopilot", "execution",
      "hasModel", "hasDsh", "hasBrowser", "projectRevision"]) && v["branch"].is_string() && digest(&v["projectRevision"])
      && ["initialized", "associate", "worktree", "autopilot", "execution"].iter().all(|&k| v[k].is_boolean())
      && ["hasModel", "hasDsh", "hasBrowser"].iter().all(|&k| v.get(k).is_none_or(Value::is_boolean)),
    "preview" | "rollbackPreview" => only(v, &["revision", "files", "warnings", "summary", "diff"])
      && digest(&v["revision"]) && field_diff(&v["diff"])
      && files() && v["warnings"].as_array().is_some_and(|a| a.iter().all(Value::is_string))
      && v.get("summary").is_none_or(Value::is_string),
    "apply" | "rollback" => only(v, &["verified", "record", "files"]) && v["verified"] == true && digest(&v["record"]) && files(),
    "history" => only(v, &["records"]) && v["records"].as_array().is_some_and(|a| a.iter().all(|r| {
      only(r, &["id", "time", "kind"]) && digest(&r["id"]) && r["time"].is_string()
        && matches!(r["kind"].as_str(), Some("apply" | "rollback"))
    })),
    _ => false,
  }
}

async fn bounded(stream: impl AsyncRead + Unpin, limit: u64) -> Result<Vec<u8>, String> {
  let mut bytes = Vec::new();
  stream.take(limit + 1).read_to_end(&mut bytes).await.map_err(|_| "无法读取部署结果")?;
  if bytes.len() as u64 > limit { return Err("部署返回内容超限，请重新检查项目状态".into()); }
  Ok(bytes)
}

async fn communicate(mut cmd: tokio::process::Command, action: &str, data: &[u8]) -> Result<Value, String> {
  let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
    .kill_on_drop(true).spawn().map_err(|_| "无法启动项目部署程序，请检查客户端运行环境")?;
  let mut input = child.stdin.take().ok_or("无法打开部署输入")?;
  let output = child.stdout.take().ok_or("无法打开部署输出")?;
  let errors = child.stderr.take().ok_or("无法打开部署提示")?;
  // 三条管道并发读写，避免超过管道缓冲区时死锁；超限或超时即释放子进程。
  let send = async move { input.write_all(data).await.map_err(|_| "写入部署请求失败".to_owned()) };
  let wait = async { child.wait().await.map_err(|_| "部署程序异常中断".to_owned()) };
  let (_, stdout, stderr, status) = tokio::try_join!(send, bounded(output, 256 * 1024), bounded(errors, 4096), wait)?;
  if !status.success() {
    let hint = std::str::from_utf8(&stderr).unwrap_or("").trim();
    if !hint.is_empty() && hint.chars().count() <= 128
      && hint.chars().all(|c| ('一'..='龥').contains(&c) || "，。；、！（）：".contains(c)) {
      return Err(hint.to_owned());
    }
    return Err(match action {
      "smoke" => "未取得真实调用结果，请先核对本次调用记录及费用，不要重复提交",
      "verifyProject" => "项目核验失败，请检查项目声明、模型关联及任务编号",
      "readProject" => "无法安全读取项目，请检查模型表、环境设置及文件权限",
      _ => "部署未完成，请重新预览并检查项目状态",
    }.into());
  }
  serde_json::from_slice(&stdout).map_err(|_| "部署返回格式无效".into())
}

fn deployment_command(home: &Path, action: &str) -> Result<tokio::process::Command, String> {
  let script = match root()? {
    Some(root) => {
      check_path(&root.join("skills"), true, false)?;
      resource(&root, "scripts/lib/deployment.cjs")?;
      if matches!(action, "verifyProject" | "smoke") {
        resource(&root, "scripts/lib/verification-entry.cjs")?;
        resource(&root, "scripts/lib/verify-project.cjs")?;
      }
      if action == "smoke" { resource(&root, "scripts/lib/smoke.cjs")?; }
      resource(&root, "scripts/deploy.cjs")?
    }
    None => Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/deploy.cjs"),
  };
  if !script.is_file() { return Err("未找到项目部署脚本".into()); }
  check_path(home, true, true)?;
  let mut cmd = tokio::process::Command::from(node()?);
  cmd.current_dir(script.parent().ok_or("部署脚本目录无效")?).arg("--").arg(&script)
    .env("DEVFLOW_DEPLOY_HOME", std::path::absolute(home).map_err(|_| "部署数据目录无效")?);
  Ok(cmd)
}

fn deadline(action: &str) -> Duration {
  Duration::from_secs(if action == "smoke" { 180 } else { 60 })
}

async fn run_command(cmd: tokio::process::Command, payload: &Value) -> Result<Value, String> {
  let data = serde_json::to_vec(payload).map_err(|_| "部署请求无效")?;
  if data.len() > 192 * 1024 { return Err("部署请求过大".into()); }
  let action = validate(payload)?;
  let result = tokio::time::timeout(deadline(action), communicate(cmd, action, &data)).await
    .map_err(|_| match action {
      "smoke" => "真实调用超时，结果未知。请核对调用记录及费用，不要重复提交",
      "readProject" | "verifyProject" => "读取项目超时，请检查项目目录与文件权限",
      _ => "部署超时，请检查项目和历史记录后重新预览",
    })??;
  if !response(action, &result) || (action == "smoke" && result["stage"] != payload["stage"])
    || (action == "verifyProject" && result.get("task").is_some_and(|task| task["id"] != payload["taskId"])) {
    return Err("回执与请求不匹配，请核实项目或调用记录，勿直接重复提交".into());
  }
  Ok(result)
}

pub(crate) async fn deploy(app: &tauri::AppHandle, payload: Value) -> Result<Value, String> {
  let home = crate::repo::file_repo::data_dir(app)?.join("deployments");
  let cmd = deployment_command(&home, payload["action"].as_str().unwrap_or_default())?;
  run_command(cmd, &payload).await
}

#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::json;

  #[test]
  fn only_known_actions_and_confirmed_revisions() {
    let project = env!("CARGO_MANIFEST_DIR");
    let hash = "a".repeat(64);
    let mut req = json!({"action":"rollback", "project":project, "record":hash, "revision":hash});
    assert!(validate(&req).is_err());
    req["confirm"] = json!(true);
    req["confirmExecution"] = json!(true);
    assert!(validate(&req).is_ok());
    req["record"] = json!("../history");
    assert!(validate(&req).is_err());
    for value in [
      json!({"action":"history", "project":project, "script":"evil.cjs"}),
      json!({"action":"inspect", "project":"relative"}),
      json!({"action":"preview", "project":project}),
      json!({"action":"execute", "project":project}),
      json!({"action":"readProject", "project":project, "file":"secret.json"}),
      json!({"action":"verifyProject", "project":project, "config":{}}),
      json!({"action":"verifyProject", "project":project, "taskId":"../outside"}),
      json!({"action":"verifyProject", "project":project, "taskId":"x".repeat(81)}),
      json!({"action":"smoke", "project":project, "stage":"P0", "configHash":hash}),
      json!({"action":"smoke", "project":project, "stage":"P0", "configHash":"bad", "confirm":true}),
      json!({"action":"smoke", "project":project, "stage":"P5", "configHash":hash, "confirm":true}),
      json!({"action":"smoke", "project":project, "stage":"P1", "configHash":hash, "confirm":true, "model":"x"}),
    ] { assert!(validate(&value).is_err()); }
    assert!(validate(&json!({"action":"verifyProject", "project":project, "taskId":"A-1_2"})).is_ok());
    assert_eq!(deadline("verifyProject"), Duration::from_secs(60));
    assert_eq!(deadline("smoke"), Duration::from_secs(180));
  }

  #[test]
  fn execution_requires_autopilot_and_a_second_confirmation() {
    let model = json!({
      "version":1, "active_preset":"p", "stage_scenarios":{},
      "models":{"m":{"label":"M","enabled":true,"executor":"dsh","provider":"p","model":"x"}},
      "scenarios":{"planning":{"label":"P","description":"d"},"implementation":{"label":"I","description":"d"},
        "simple_execution":{"label":"S","description":"d"}},
      "presets":{"p":{"label":"P","default":{"tier":"m"},"scenarios":{}}}
    });
    let mut req = json!({"action":"preview", "project":env!("CARGO_MANIFEST_DIR"), "config":model,
      "environment":{"version":1}, "options":{"initialize":true, "associate":true, "branch":"main",
      "worktree":false, "autopilot":true, "execution":true}});
    assert!(validate(&req).is_ok());
    req["baseRevision"] = json!("stale");
    assert!(validate(&req).is_err());
    req["baseRevision"] = json!("b".repeat(64));
    req["action"] = json!("apply");
    req["confirm"] = json!(true);
    req["revision"] = json!("a".repeat(64));
    assert!(validate(&req).is_err());
    req["confirmExecution"] = json!(true);
    assert!(validate(&req).is_ok());
    req["options"]["autopilot"] = json!(false);
    assert!(validate(&req).is_err());
    req["options"]["autopilot"] = json!(true);
    req["environment"]["token"] = json!("disallowed");
    assert!(validate(&req).is_err());
  }

  #[tokio::test]
  async fn bridge_roundtrip_is_verified_and_does_not_write_host_settings() {
    let base=std::env::temp_dir().join(format!("devflow-portable-{}-{}",std::process::id(),chrono::Utc::now().timestamp_micros()));
    let project=base.join("新建项目");
    fs::create_dir_all(&project).unwrap();
    let home=base.join("backup");
    let client=Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let model:Value=serde_json::from_slice(&fs::read(client.join("data/baseline.json")).unwrap()).unwrap();
    let mut request=json!({"action":"preview","project":project,"config":model,"environment":{"version":1,"dsh":{"defaultEnabled":false,"maxTasks":99}},
      "options":{"initialize":true,"associate":true,"branch":"main","worktree":false,"autopilot":true,"execution":false}});
    let call=|v:Value| {
      let mut cmd = deployment_command(&home, v["action"].as_str().unwrap()).unwrap();
      cmd.env_clear().env("DEVFLOW_DEPLOY_HOME", &home);
      for key in ["PATH", "SystemRoot", "WINDIR", "PATHEXT"] {
        if let Some(value) = std::env::var_os(key) { cmd.env(key, value); }
      }
      for key in ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "DSH_HOME", "DSH_PROFILE_DIR", "XDG_CONFIG_HOME"] {
        cmd.env(key, base.join("unused"));
      }
      for key in ["TMP", "TEMP", "TMPDIR"] { cmd.env(key, &base); }
      async move { run_command(cmd, &v).await }
    };
    let read = json!({"action":"readProject", "project":project});
    let verify = json!({"action":"verifyProject", "project":project});
    let initial = call(read.clone()).await.unwrap();
    assert!(initial["config"].is_null());
    assert_eq!(call(verify.clone()).await.unwrap()["state"], "uninitialized");
    // 仅测试空项目、无效摘要的前置拒绝，绝不对有模型的项目提交冒烟请求。
    let denied = call(json!({"action":"smoke", "project":project, "stage":"P2",
      "configHash":"0".repeat(64), "confirm":true})).await.unwrap_err();
    assert!(denied.contains("项目配置未加载"));
    request["baseRevision"] = initial["projectRevision"].clone();
    let preview = call(request.clone()).await.unwrap();
    assert!(!preview["diff"].as_array().unwrap().is_empty());
    assert_eq!(fs::read_dir(&project).unwrap().count(),0);
    let stale = request.clone();
    request["action"]=json!("apply");request["confirm"]=json!(true);request["revision"]=preview["revision"].clone();
    let receipt = call(request).await.unwrap();
    assert!(project.join(".devflow/environment.json").is_file());
    let inspected = call(json!({"action":"inspect","project":project})).await.unwrap();
    assert_eq!(inspected["hasDsh"],true);assert_eq!(inspected["execution"],false);
    let loaded = call(read.clone()).await.unwrap();
    assert_eq!(loaded["config"], model);
    assert_eq!(loaded["environment"]["dsh"]["maxTasks"], 99);
    assert_eq!(loaded["projectRevision"], inspected["projectRevision"]);
    assert_ne!(loaded["projectRevision"], initial["projectRevision"]);
    assert!(call(stale).await.unwrap_err().contains("项目配置已变化"));
    let report = call(verify).await.unwrap();
    assert_eq!(report["state"], "loaded");
    assert_eq!(report["routes"].as_array().unwrap().len(), 5);
    assert_eq!(report["preset"], model["active_preset"]);
    assert_eq!(report["modelFile"], loaded["modelFile"]);
    let id = "20261220-bridge";
    let runtime = project.join("_plan/autopilot").join(id);
    fs::create_dir_all(&runtime).unwrap();
    fs::write(project.join("_plan/.active_plan"), id).unwrap();
    fs::write(runtime.join("stage.json"), json!({"task_id":id, "stage":"P1", "state":"ready",
      "owner":"bridge", "updated_at":"2020-01-01T00:00:00Z"}).to_string()).unwrap();
    let task = call(json!({"action":"verifyProject", "project":project, "taskId":id})).await.unwrap();
    assert_eq!(task["task"]["id"], id);
    assert_eq!(task["task"]["evidence"], "");
    let rollback = json!({"action":"rollbackPreview", "record":receipt["record"], "project":project});
    assert!(call(rollback.clone()).await.unwrap_err().contains("已有活动任务"));
    fs::remove_file(project.join("_plan/.active_plan")).unwrap();
    let plan = call(rollback).await.unwrap();
    assert!(!plan["diff"].as_array().unwrap().is_empty());
    call(json!({"action":"rollback","confirm":true,"record":receipt["record"],"revision":plan["revision"],"project":project})).await.unwrap();
    assert!(call(read).await.unwrap()["config"].is_null());
    assert!(!project.join(".devflow/environment.json").exists());assert!(!base.join("unused").exists());
    fs::remove_dir_all(base).unwrap();
  }

  #[tokio::test]
  async fn limits_and_filters_output() {
    assert!(bounded(&b"abcd"[..], 3).await.is_err());
    assert!(!response("history", &json!({"records":[],"config":{}})));
    assert!(response("history", &json!({"records":[]})));
    assert!(!response("apply", &json!({"verified":false,"files":[],"record":"a".repeat(64)})));
    let hash = "a".repeat(64);
    let mut read = json!({"config":null,"modelFile":"_plan/model-routing.json","projectRevision":hash});
    assert!(response("readProject", &read));
    read["modelFile"] = json!("../outside.json");
    assert!(!response("readProject", &read));
    read["modelFile"] = json!("model-routing.json");
    read["environment"] = json!({"version":1, "password":"forbidden"});
    assert!(!response("readProject", &read));
    assert!(!public_values(&json!({"nested":{"apiKey":"forbidden"}})));
    let safe = json!({"field":"阶段 · P1", "before":"", "after":"implementation"});
    assert!(field_diff(&json!([safe])));
    assert!(!field_diff(&json!(vec![safe; 121])));
    assert!(!field_diff(&json!([{"field":"字段", "before":"", "after":"x".repeat(161)}])));
    assert!(!field_diff(&json!([{"field":"字段", "before":"", "after":"不允许任意文字"}])));
    let mut report = json!({"state":"uninitialized", "configHash":"", "preset":"", "modelFile":"",
      "routes":[], "checks":[{"label":"核验", "status":"unknown", "detail":""}]});
    assert!(response("verifyProject", &report));
    report["checks"][0]["detail"] = json!("Bearer sample");
    assert!(!response("verifyProject", &report));
    report["checks"][0]["detail"] = json!("");
    report["checks"][0]["extra"] = json!("forbidden");
    assert!(!response("verifyProject", &report));
    let mut smoke = json!({"status":"unverified", "stage":"P1", "executor":"dsh", "provider":"p",
      "model":"m", "reasoning":"high", "evidence":"", "time":"2020-01-01T00:00:00Z"});
    assert!(response("smoke", &smoke));
    smoke["status"] = json!("verified");
    assert!(!response("smoke", &smoke));
    smoke["evidence"] = json!("核验一致");
    assert!(response("smoke", &smoke));
  }
}
