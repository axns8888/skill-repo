//! 便携包只信任可执行文件同级固定资源；发现标记后不再回退到宿主环境。
#[path = "pilot.rs"]
mod pilot;
#[path = "operations.rs"]
mod operations;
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

/// 首次在新主机运行时，从同一父目录下的旧版本主体目录合并用户配置与基线。
fn migrate_legacy_user_data(root: &Path, target: &Path) -> Result<(), String> {
  if target.join("baseline.json").is_file() && target.join("model-routing.json").is_file() { return Ok(()); }
  let parent = root.parent().ok_or("无法定位客户端父目录")?;
  let mut parents = vec![parent.to_path_buf()];
  if let Some(upper) = parent.parent() { parents.push(upper.to_path_buf()); }
  let mut candidates = Vec::new();
  for parent in parents {
    let Ok(entries) = fs::read_dir(&parent) else { continue };
    for entry in entries.flatten() {
    let path = entry.path();
    if path == root { continue; }
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
    if !name.starts_with("DevFlow-") || !name.ends_with("-win-x64") { continue; }
    if check_path(&path, true, true).unwrap_or(false) {
      let time = fs::metadata(&path).map(|m| m.modified().ok()).ok().flatten();
      candidates.push((time, path));
    }
    }
  }
  candidates.sort_by(|a, b| b.0.cmp(&a.0));
  let Some((_, latest)) = candidates.first() else { return Ok(()); };
  fs::create_dir_all(target).map_err(|_| "无法创建外置数据目录")?;
  fn copy_if_newer(from: &Path, to: &Path) -> Result<(), String> {
    if !check_path(from, false, true).unwrap_or(false) { return Ok(()); }
    let meta = fs::metadata(from).map_err(|_| "无法读取旧配置")?;
    if meta.len() > 1024 * 1024 { return Ok(()); }
    if to.is_file() && fs::metadata(to).map(|m| m.modified().ok()).ok().flatten() >= meta.modified().ok() { return Ok(()); }
    if let Some(parent) = to.parent() { fs::create_dir_all(parent).map_err(|_| "无法创建配置目录")?; }
    fs::copy(from, to).map_err(|_| "合并旧配置失败")?;
    Ok(())
  }
  for name in ["baseline.json", "model-routing.json", "catalog.json", "project-state.json", "routing-resources.json"] {
    copy_if_newer(&latest.join("data").join(name), &target.join(name))?;
  }
  for (from_rel, to_rel) in [("data/templates", "templates"), ("data/deployments", "deployments"), ("data/backups", "backups"), ("version", "version")] {
    let from_dir = latest.join(from_rel);
    if !check_path(&from_dir, true, true).unwrap_or(false) { continue; }
    for entry in fs::read_dir(&from_dir).map_err(|_| "无法读取旧配置目录")?.flatten() {
      if entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
        copy_if_newer(&entry.path(), &target.join(to_rel).join(entry.file_name()))?;
      }
    }
  }
  if !check_path(&latest.join("data"), true, true).unwrap_or(false) { return Ok(()); }
  for entry in fs::read_dir(latest.join("data")).map_err(|_| "无法读取旧数据目录")?.flatten() {
    let name = entry.file_name();
    let text = name.to_string_lossy();
    if text.starts_with("project-binding-") && text.ends_with(".json") {
      copy_if_newer(&entry.path(), &target.join(name))?;
    }
  }
  Ok(())
}

/// 用户可编辑数据目录：优先取便携标记声明的同级外置目录（../<name>），否则用包内 data。
pub(crate) fn data_path(root: &Path) -> Result<PathBuf, String> {
  if let Ok(text) = fs::read_to_string(root.join("devflow-portable.json")) {
    if let Ok(value) = serde_json::from_str::<Value>(&text) {
      if let Some(dir) = value.get("userDataDir").and_then(Value::as_str) {
        if let Some(name) = dir.strip_prefix("../") {
          if !name.is_empty() && name.len() <= 64 && !name.contains(['/', '\\', ':']) && !name.contains("..") {
            let target = root.parent().ok_or("无法解析外置数据目录")?.join(name);
            for part in target.ancestors().collect::<Vec<_>>().into_iter().rev() {
              check_path(part, true, true)?;
            }
            #[cfg(windows)]
            if !local_drive(&target) { return Err("外置数据目录必须在本地磁盘".into()); }
            migrate_legacy_user_data(root, &target)?;
            return Ok(target);
          }
        }
      }
    }
  }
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

pub(crate) fn script(relative: &'static str) -> Result<PathBuf, String> {
  match root()? {
    Some(root) => resource(&root, relative),
    None => Ok(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(relative)),
  }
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

pub(crate) fn only(v: &Value, fields: &[&str]) -> bool {
  v.as_object().is_some_and(|obj| obj.keys().all(|k| fields.contains(&k.as_str())))
}

fn operation_key(v: &Value) -> bool {
  v.as_str().is_some_and(|s| {
    let b=s.as_bytes();
    b.len()==36 && b[14]==b'4' && matches!(b[19],b'8'|b'9'|b'a'|b'b') && b.iter().enumerate().all(|(i,c)|
      if matches!(i,8|13|18|23) {*c==b'-'} else {c.is_ascii_digit() || (b'a'..=b'f').contains(c)})
  })
}
fn task_id(v: &Value) -> bool {
  v.as_str().is_some_and(|s| s.len() <= 80 && s.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
    && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')))
}

fn scenario_id(v: &Value) -> bool {
  v.as_str().is_some_and(|id| id.len() <= 64 && id.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
    && id.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c,b'_' | b'-')))
}

fn smoke_stage(v: &Value) -> bool {
  matches!(v.as_str(), Some("P0" | "P1" | "P2" | "P3" | "P4"))
}

fn validate(v: &Value) -> Result<&str, String> {
  let action = v["action"].as_str().ok_or("缺少部署操作")?;
  let allowed: &[&str] = match action {
    "inspect" | "history" | "readProject" | "branches" => &["action", "project"],
    "verifyProject" | "handoffCheck" => &["action", "project", "taskId"],
    "unitPreview" => &["action","project","scope","baseRevision","preset","unit"],
    "unitExport" => &["action","project","scope","baseRevision","preset","unit","revision","confirm"],
    "repairList" => &["action","project"],
    "repairDraft" => &["action","project","baseRevision","sourceId","confirm","confirmLegacy"],
    "repairPreview" => &["action","project","baseRevision","sourceId","config"],
    "repairApply" => &["action","project","baseRevision","sourceId","config","revision","confirm","confirmLegacy"],
    "pilotRead" => &["action","project","scope","kind"],
    "pilotSave" => &["action","project","scope","kind","rows","revision","confirm"],
    "pilotExport" => &["action","project","scope","kind","revision","confirm"],
    "pilotFacts" => &["action","project","scope","taskId"],
    "previewScene" => &["action","project","scene","preset","baseRevision","sensitive"],
    "smoke" => &["action", "project", "stage", "configHash", "confirm"],
    "preview" => &["action", "project", "config", "environment", "options", "baseRevision", "overwriteActive"],
    "apply" => &["action", "project", "config", "environment", "options", "baseRevision", "revision", "confirm", "confirmExecution", "operationId", "overwriteActive"],
    "rollbackPreview" => &["action", "project", "record", "operationId"],
    "rollback" => &["action", "project", "record", "revision", "confirm", "confirmExecution", "operationId"],
    _ => return Err("不支持的部署操作".into()),
  };
  if !only(v, allowed) || v.get("confirmExecution").is_some_and(|b| !b.is_boolean()) {
    return Err("部署请求字段不正确".into());
  }
  if v.get("overwriteActive").is_some_and(|b| !b.is_boolean()) { return Err("覆盖活动任务选项无效".into()); }
  let project = v["project"].as_str().ok_or("缺少项目目录")?;
  project_directory(project)?;
  if matches!(action,"unitPreview"|"unitExport") && (!scenario_id(&v["preset"]) || !scenario_id(&v["unit"]["launch"]["scenario"])
    || !digest(&v["baseRevision"]) || !v["scope"].is_string() || !public_values(&v["unit"])
    || (action=="unitExport" && (!digest(&v["revision"]) || v["confirm"]!=true))) {return Err("请核对短工单、场景与项目版本".into());}
  if action.starts_with("repair") && !operations::repair_request(action,v) {return Err("请核实恢复来源和预览确认状态".into());}
  if action=="handoffCheck" && !task_id(&v["taskId"]) {return Err("请指定已登记的工单编号".into());}
  if action.starts_with("pilot") && !pilot::request(action,v) {return Err("请核实评估范围、脱敏样本与确认状态".into());}
  if v.get("operationId").is_some_and(|id|!operation_key(id)) { return Err("操作标识无效".into()); }
  if v.get("taskId").is_some_and(|id| !task_id(id)) { return Err("任务编号格式无效".into()); }
  if v.get("baseRevision").is_some_and(|rev| !digest(rev)) { return Err("请重新读取项目后再预览".into()); }
  if action == "previewScene" && (!scenario_id(&v["scene"]) || !scenario_id(&v["preset"])
      || !digest(&v["baseRevision"]) || !v["sensitive"].is_boolean()) {
    return Err("请先读取项目并选择有效场景和方案".into());
  }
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
    && v.get("task").is_none_or(operations::task)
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
    "unitPreview"|"unitExport" => only(v,&["revision","scene","preset","name","folder"]) && digest(&v["folder"]) && digest(&v["revision"]) && scenario_id(&v["scene"])
      && scenario_id(&v["preset"]) && v["name"]==format!("unit-{}.json",v["revision"].as_str().unwrap_or_default()),
    "handoffCheck" => operations::handoff(v),
    a if a.starts_with("repair") => operations::repair_response(a,v),
    "readProject" => only(v, &["config", "environment", "modelFile", "projectRevision", "modelHash"])
      && (digest(&v["modelHash"]) || (v["config"].is_null() && v["modelHash"]==""))
      && digest(&v["projectRevision"]) && model_file(&v["modelFile"])
      && v.get("config").is_some_and(|doc| doc.is_null() || (config_service::validate_doc(doc).is_ok()
        && config_service::canonical_text(doc).is_ok()))
      && v.get("environment").is_none_or(|env| environment_service::validate(env).is_ok()),
    "verifyProject" => verification(v),
    a if a.starts_with("pilot") => pilot::response(a,v),
    "previewScene" => only(v,&["scene","preset","baseRevision","sensitive","available","source","resource","delegation","read","action","evidence","stop","guard"])
      && scenario_id(&v["scene"]) && scenario_id(&v["preset"]) && digest(&v["baseRevision"])
      && v["available"].is_boolean() && v["sensitive"].is_boolean()
      && ["source","resource","delegation","read","action","evidence","stop","guard"].iter().all(|&k|v[k].as_str().is_some_and(|s|s.chars().count()<=1536)),
    "smoke" => smoke_result(v),
    "inspect" => only(v, &["initialized", "associate", "worktree", "branch", "autopilot", "execution",
      "hasModel", "hasDsh", "hasBrowser", "projectRevision"]) && v["branch"].is_string() && digest(&v["projectRevision"])
      && ["initialized", "associate", "worktree", "autopilot", "execution"].iter().all(|&k| v[k].is_boolean())
      && ["hasModel", "hasDsh", "hasBrowser"].iter().all(|&k| v.get(k).is_none_or(Value::is_boolean)),
    "branches" => only(v, &["branches"]) && v["branches"].as_array().is_some_and(|list| list.len() <= 200
      && list.iter().all(|b| b.as_str().is_some_and(|s| s.len() <= 200 && !s.chars().any(char::is_control)))),
    "preview" | "rollbackPreview" => only(v, &["revision", "files", "warnings", "summary", "diff"])
      && digest(&v["revision"]) && field_diff(&v["diff"])
      && files() && v["warnings"].as_array().is_some_and(|a| a.iter().all(Value::is_string))
      && v.get("summary").is_none_or(Value::is_string),
    "apply" | "rollback" => only(v, &["verified", "record", "files", "operationId"]) && v.get("operationId").is_none_or(operation_key) && v["verified"] == true && digest(&v["record"]) && files(),
    "history" => only(v, &["records"]) && v["records"].as_array().is_some_and(|a| a.iter().all(|r| {
      only(r, &["id", "time", "kind", "operationId"]) && r.get("operationId").is_none_or(operation_key) && digest(&r["id"]) && r["time"].is_string()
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
      a if a.starts_with("pilot") => "评估操作未核实，请检查绑定、权限与原记录，不要重复写入",
      "repairApply" => "恢复状态未知，请重新诊断并核对原备份，不可直接重发",
      "repairList" | "repairDraft" | "repairPreview" => "不能安全读取该备份或目标，请检查模型来源、项目状态和目录限制",
      "handoffCheck" => "交接预检失败，请先核实登记状态和执行权",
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
      if action.starts_with("unit") {
        resource(&root,"scripts/lib/unit-draft.cjs")?;resource(&root,"scripts/lib/verify-project.cjs")?;
        resource(&root,"skills/axns-devflow-ext-autopilot/scripts/lib/units.cjs")?;
      }
      if action.starts_with("repair") {resource(&root,"scripts/lib/repair.cjs")?;}
      if action=="handoffCheck" {
        resource(&root,"scripts/lib/handoff.cjs")?;resource(&root,"scripts/lib/delivery-evidence.cjs")?;
        resource(&root,"src/lib/delivery-pilot.mjs")?;
      }
      if matches!(action, "verifyProject" | "previewScene" | "smoke" | "handoffCheck") {
        resource(&root, "scripts/lib/plan-facts.cjs")?;
        if action=="previewScene" { resource(&root,"skills/axns-devflow/scripts/lib/scene-guide.cjs")?; }
        resource(&root, "scripts/lib/verification-entry.cjs")?;
        resource(&root, "scripts/lib/verify-project.cjs")?;
      }
      if action.starts_with("pilot") {
        resource(&root,"scripts/lib/pilot-store.cjs")?;
        if action=="pilotFacts" { resource(&root,"scripts/lib/delivery-evidence.cjs")?; } else {
          resource(&root,"src/lib/delivery-pilot.mjs")?;resource(&root,"src/lib/application-bench.mjs")?;
        }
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
      "readProject" | "verifyProject" | "previewScene" => "读取项目超时，请检查项目目录与文件权限",
      _ => "部署超时，请检查项目和历史记录后重新预览",
    })??;
  if !response(action, &result) || (action == "smoke" && result["stage"] != payload["stage"])
    || (matches!(action,"apply"|"rollback") && result.get("operationId")!=payload.get("operationId"))
    || (action.starts_with("unit") && (result["scene"]!=payload["unit"]["launch"]["scenario"] || result["preset"]!=payload["preset"]))
    || (action=="unitExport" && result["revision"]!=payload["revision"])
    || (action=="pilotFacts" && result["taskId"]!=payload["taskId"])
    || (matches!(action,"pilotRead" | "pilotSave" | "pilotExport") && result["kind"]!=payload["kind"])
    || (action=="pilotSave" && result["rows"]!=payload["rows"])
    || (action=="pilotExport" && result["revision"]!=payload["revision"])
    || (action == "previewScene" && ["scene","preset","baseRevision","sensitive"].iter().any(|&k|result[k]!=payload[k]))
    || (action == "verifyProject" && result.get("task").is_some_and(|task| task["id"] != payload["taskId"])) {
    return Err("回执与请求不匹配，请核实项目或调用记录，勿直接重复提交".into());
  }
  Ok(result)
}

fn paths_overlap(left: &Path, right: &Path) -> bool {
  let norm = |p: &Path| -> PathBuf {
    #[cfg(windows)] {
      let s = fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().to_lowercase();
      PathBuf::from(s.strip_prefix(r"\\?\").unwrap_or(&s))
    }
    #[cfg(not(windows))] { fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()) }
  };
  let (left, right) = (norm(left), norm(right));
  left.starts_with(&right) || right.starts_with(&left)
}

pub(crate) async fn deploy(app: &tauri::AppHandle, payload: Value) -> Result<Value, String> {
  let action=validate(&payload)?;
  let mut home = crate::repo::file_repo::data_dir(app)?.join("deployments");
  // 便携客户端放在项目仓库内时，其 data/deployments 会与项目重叠；此时改用用户目录备份。
  if let Some(project) = payload["project"].as_str() {
    if paths_overlap(&home, Path::new(project)) {
      let local = std::env::var("LOCALAPPDATA").map_err(|_| "无法定位本机部署备份目录".to_string())?;
      let fallback = PathBuf::from(local).join("com.nikos.devflow-client-tauri").join("deployments");
      if paths_overlap(&fallback, Path::new(project)) { return Err("部署备份目录不得与项目目录重叠".into()); }
      home = crate::repo::file_repo::ensure_dir(fallback)?;
    }
  }
  if action.starts_with("pilot") || action.starts_with("unit") {
    let scope=payload["scope"].as_str().ok_or("请选择评估范围")?;
    let project=crate::bindings::bound(app,scope)?.ok_or("请先在项目接入页绑定目录")?;
    if payload["project"]!=project {return Err("绑定已变化，请重新读取项目".into());}
  }
  let cmd = deployment_command(&home, payload["action"].as_str().unwrap_or_default())?;
  let mut result=run_command(cmd, &payload).await?;
  if action=="pilotExport" {
    use tauri_plugin_opener::OpenerExt;
    let dir=home.join("pilot-reports");check_path(&dir,true,false)?;
    let file=dir.join(result["name"].as_str().ok_or("报告名称无效")?);check_path(&file,false,false)?;
    result["revealed"]=Value::Bool(app.opener().reveal_item_in_dir(&file).is_ok());
  }
  Ok(result)
}

#[cfg(test)]
mod tests {
  #[test]
  fn data_path_uses_external_user_data_dir_and_rejects_unsafe_names() {
    let tmp = std::env::temp_dir().join(format!("df-external-{}", std::process::id()));
    let root = tmp.join("DevFlow-0.2.25-win-x64");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("devflow-portable.json"), r#"{"version":"0.2.25","userDataDir":"../DevFlowUserData","files":{}}"#).unwrap();
    assert_eq!(data_path(&root).unwrap(), tmp.join("DevFlowUserData"));
    fs::write(root.join("devflow-portable.json"), r#"{"version":"0.2.25","userDataDir":"../bad/name","files":{}}"#).unwrap();
    assert_eq!(data_path(&root).unwrap(), root.join("data"));
    fs::remove_dir_all(&tmp).unwrap();
  }

  #[test]
  fn first_run_merges_previous_version_user_data() {
    let tmp = std::env::temp_dir().join(format!("df-migrate-{}-{}", std::process::id(), 1));
    let old = tmp.join("DevFlow-0.2.24-win-x64");
    let new = tmp.join("DevFlow-0.2.25-win-x64");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(old.join("data")).unwrap();
    fs::create_dir_all(old.join("version")).unwrap();
    fs::create_dir_all(&new).unwrap();
    fs::write(old.join("data/baseline.json"), "{}").unwrap();
    fs::write(old.join("data/model-routing.json"), "{\"version\":1}").unwrap();
    fs::write(old.join("version/p-demo.json"), "{}").unwrap();
    fs::write(new.join("devflow-portable.json"), r#"{"version":"0.2.25","userDataDir":"../DevFlowUserData","files":{}}"#).unwrap();
    let dir = data_path(&new).unwrap();
    assert_eq!(dir, tmp.join("DevFlowUserData"));
    assert_eq!(fs::read_to_string(dir.join("model-routing.json")).unwrap(), "{\"version\":1}");
    assert!(dir.join("version/p-demo.json").is_file());
    fs::write(dir.join("model-routing.json"), "{\"version\":2}").unwrap();
    let _ = data_path(&new).unwrap();
    assert_eq!(fs::read_to_string(dir.join("model-routing.json")).unwrap(), "{\"version\":2}");
    fs::remove_dir_all(&tmp).unwrap();
  }
  use super::*;
  use serde_json::json;

  #[test]
  fn deploy_home_overlap_detection_covers_nested_paths() {
    let project = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    assert!(super::paths_overlap(&project.join("data/deployments"), &project));
    assert!(!super::paths_overlap(&PathBuf::from("C:/Users/nikos/AppData/Local/com.nikos.devflow-client-tauri/deployments"), &project));
  }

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
    let pilot=json!({"action":"pilotRead","scope":"@local","project":project,"kind":"development"});
    let empty=call(pilot.clone()).await.unwrap();
    assert_eq!(empty["revision"],"missing");
    let sample=json!({"id":"T001","scene":"quick_fix","criteria":"acl1","days":7,"model":"baseline","arm":"基线","complexity":"简单","risk":"高","outcome":"通过","unauthorized":false,"duplicate":false,"missed":false,"positive":true,"negative":null,"reworked":false,"labor":12,"maintenance":2,"rework":0,"elapsed":30,"recovery":null,"interventions":0,"faults":0,"tokens":null});
    let mut save=json!({"action":"pilotSave","project":project,"kind":"development","scope":"@local","rows":[sample],"revision":"missing","confirm":true});
    let saved=call(save.clone()).await.unwrap(); assert_eq!(saved,call(pilot.clone()).await.unwrap());
    assert!(call(save.clone()).await.is_err());
    save["confirm"]=json!(false);assert!(validate(&save).is_err());
    save["confirm"]=json!(true);save["rows"][0]["model"]=json!("../outside");assert!(validate(&save).is_err());
    let other=json!({"action":"pilotRead","scope":"@local","project":project,"kind":"application"});
    assert_eq!(call(other).await.unwrap()["revision"],"missing");
    let summary=call(json!({"action":"pilotExport","scope":"@local","project":project,"kind":"development","revision":saved["revision"],"confirm":true})).await.unwrap();
    assert_eq!(summary["count"],1); assert!(home.join("pilot-reports").join(summary["name"].as_str().unwrap()).is_file());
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
    let operation="12345678-1234-4234-9234-123456789abc";
    request["operationId"]=json!(operation);
    let receipt = call(request).await.unwrap();
    assert_eq!(receipt["operationId"],operation);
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
    assert_eq!(loaded["modelHash"],report["configHash"]);
    let mut unit=json!({"action":"unitPreview","project":project,"scope":"@local","baseRevision":loaded["projectRevision"],
      "preset":loaded["config"]["active_preset"],"unit":{"id":"fix-filter","goal":"核对样本",
        "inputs":[],"write_scope":["result.json"],"done_when":["回读与原输入一致"],"stop_when":["出现权限问题"],
        "budget":{"max_steps":5,"max_minutes":10},"launch":{"scenario":"quick_fix"}}});
    let checked=call(unit.clone()).await.unwrap();assert_eq!(checked["scene"],"quick_fix");
    unit["action"]=json!("unitExport");unit["revision"]=checked["revision"].clone();unit["confirm"]=json!(true);
    let exported=call(unit.clone()).await.unwrap();assert_eq!(exported,checked);
    assert_eq!(call(unit.clone()).await.unwrap(),exported);
    let name=home.join(exported["folder"].as_str().unwrap()).join("work-orders").join(exported["name"].as_str().unwrap());
    let written:Value=serde_json::from_slice(&fs::read(name).unwrap()).unwrap();assert_eq!(written,unit["unit"]);
    unit["unit"]["write_scope"]=json!(["../outside"]);assert!(call(unit.clone()).await.is_err());
    unit["unit"]["write_scope"]=json!(["result.json"]);unit["baseRevision"]=json!("0".repeat(64));assert!(call(unit).await.is_err());
    assert!(!project.join("result.json").exists());
    let sample=json!({"action":"previewScene", "project":project, "baseRevision":loaded["projectRevision"],
      "scene":"quick_fix", "preset":model["active_preset"], "sensitive":false});
    let light=call(sample.clone()).await.unwrap();
    assert_eq!(light["available"],true);
    let mut elevated=sample.clone(); elevated["sensitive"]=json!(true);
    let risk=call(elevated).await.unwrap();
    assert_eq!(light["resource"],risk["resource"]);
    assert!(risk["evidence"].as_str().unwrap().contains("普通账号"));
    let mut invalid=sample.clone(); invalid["confirm"]=json!(true);
    assert!(validate(&invalid).is_err());
    invalid=sample.clone();invalid["scene"]=json!("../model");assert!(validate(&invalid).is_err());
    assert_eq!(call(read.clone()).await.unwrap(),loaded);
    let id = "20261220-bridge";
    let runtime = project.join("_plan/autopilot").join(id);
    fs::create_dir_all(&runtime).unwrap();
    fs::write(project.join("_plan/.active_plan"), id).unwrap();
    fs::write(runtime.join("stage.json"), json!({"task_id":id, "stage":"P1", "state":"ready",
      "owner":"bridge", "updated_at":"2020-01-01T00:00:00Z"}).to_string()).unwrap();
    let task = call(json!({"action":"verifyProject", "project":project, "taskId":id})).await.unwrap();
    assert_eq!(task["task"]["id"], id);
    assert_eq!(task["task"]["evidence"], "");
    let handoff=call(json!({"action":"handoffCheck","project":project,"taskId":id})).await.unwrap();
    assert_eq!(handoff["blocked"],true);assert_eq!(handoff["summary"]["schema"],"devflow.handoff.v1");
    let facts=call(json!({"action":"pilotFacts","scope":"@local","project":project,"taskId":id})).await.unwrap();
    assert!(facts["elapsedMinutes"].is_null());assert_eq!(facts["routeVerified"],false);
    let rollback = json!({"action":"rollbackPreview", "record":receipt["record"], "project":project});
    assert!(call(rollback.clone()).await.unwrap_err().contains("已有活动任务"));
    fs::remove_file(project.join("_plan/.active_plan")).unwrap();
    let plan = call(rollback).await.unwrap();
    assert!(!plan["diff"].as_array().unwrap().is_empty());
    let reverse_op="12345678-1234-4234-9234-123456789def";
    let undone=call(json!({"action":"rollback","confirm":true,"record":receipt["record"],"revision":plan["revision"],"project":project,"operationId":reverse_op})).await.unwrap();
    assert_eq!(undone["operationId"],reverse_op);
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
    let mut read = json!({"config":null,"modelFile":"_plan/model-routing.json","projectRevision":hash,"modelHash":""});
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
