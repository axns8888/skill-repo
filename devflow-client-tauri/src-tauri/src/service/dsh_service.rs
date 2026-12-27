use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}, process::Stdio};
use tokio::{process::Command, time::{timeout, Duration}};

pub enum Operation { Read, Save(Value), Check, Apply(Value) }

fn module() -> Result<PathBuf, String> {
  let path = std::env::home_dir().ok_or("无法定位用户目录")?
    .join(".agents/skills/axns-devflow-ext-autopilot/scripts/lib/dsh-profile.cjs");
  if !path.is_file() { return Err("未找到通用技能的 DSH 参数模块".into()); }
  Ok(path)
}

// 只传固定操作和独立 JSON 参数。路径由宿主指定，绝不展开请求对象。
const BRIDGE: &str = r#"
const [modulePath, dir, action, data] = process.argv.slice(1);
const profile = require(modulePath);
const path = require("node:path");
const files = {
  patchFile: path.join(dir, "profiles", "desktop", "cordis.patch.yml"),
  desiredFile: path.join(dir, "devflow-dsh-settings.json"),
};
function validate(expected) {
  if (!expected || typeof expected !== "object" || Array.isArray(expected) ||
      Object.keys(expected).some(key => !profile.KEYS.includes(key))) throw Error();
  profile.validateSettings(expected);
}
function execute() {
  const input = JSON.parse(data);
  if (action === "save") {
    validate(input.expected);
    return profile.saveExpected({ ...files, desiredRevision: input.desiredRevision, expected: input.expected });
  }
  if (action === "read") return profile.read(files);
  const preview = profile.plan(files);
  if (action === "check") return preview;
  if (action !== "apply" || input.confirm !== true) throw Error();
  validate(preview.expected);
  if (preview.revision !== input.patchRevision || preview.desiredRevision !== input.desiredRevision) {
    throw Object.assign(Error(), { status: 409 });
  }
  return profile.applyExpected(files);
}
try {
  const result = execute();
  // 期望值文件可能经手工编辑，禁止回传白名单外的内容。
  validate(result.expected);
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  process.exitCode = error.status === 409 ? 9 : 1;
}
"#;

fn revision(value: &Value) -> bool {
  value.as_str().is_some_and(|s| s == "missing" || (s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())))
}

impl Operation {
  fn request(self) -> Result<(&'static str, Value), String> {
    match self {
      Self::Read => Ok(("read", json!({}))),
      Self::Check => Ok(("check", json!({}))),
      Self::Save(v) if v.as_object().is_some_and(|o| o.len() == 2) && revision(&v["desiredRevision"])
        && v["expected"].as_object().is_some_and(|o| o.len() <= 6 && o.iter().all(|(key, n)| {
          match key.as_str() {
            "defaultEnabled" => n.is_boolean(),
            "defaultMaxGoalRounds" | "blockedAfterConsecutiveRounds" | "maxTasks" | "maxActiveSubagents" | "maxRounds" => n.is_u64(),
            _ => false,
          }
        })) => Ok(("save", v)),
      Self::Apply(v) if v.as_object().is_some_and(|o| o.len() == 3) && v["confirm"] == true
        && revision(&v["patchRevision"]) && revision(&v["desiredRevision"]) => Ok(("apply", v)),
      _ => Err("请核对参数、修订号和应用确认信息".into()),
    }
  }
}

pub async fn run(operation: Operation) -> Result<Value, String> {
  let dir = std::env::home_dir().ok_or("无法定位用户目录")?.join(".dsh");
  execute(operation, &dir, &module()?).await
}

async fn execute(operation: Operation, dir: &Path, script: &Path) -> Result<Value, String> {
  let (action, input) = operation.request()?;
  // 多个客户端实例共享写锁，覆盖预览复核、备份、写入和复检。只读操作不创建目录。
  let _lock = if matches!(action, "save" | "apply") {
    fs::create_dir_all(dir).map_err(|_| "无法创建设置目录")?;
    let file = fs::File::options().create(true).truncate(false).write(true)
      .open(dir.join("devflow-dsh-settings.lock")).map_err(|_| "无法打开设置写锁")?;
    file.try_lock().map_err(|_| "CONFLICT：设置正在修改，请重新检测")?;
    Some(file)
  } else { None };
  let mut cmd = Command::new("node");
  #[cfg(windows)]
  cmd.creation_flags(0x08000000);
  cmd.args(["-e", BRIDGE, "--"]).arg(script).arg(dir).arg(action).arg(input.to_string())
    .env_remove("NODE_OPTIONS").stdin(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
  let output = timeout(Duration::from_secs(15), cmd.output()).await
    .map_err(|_| "操作超时，请重新读取设置")?.map_err(|_| "无法启动参数模块，请检查 Node.js 环境")?;
  if output.status.code() == Some(9) { return Err("CONFLICT：设置已变化，请重新检测并确认".into()); }
  if !output.status.success() { return Err("操作失败，请检查参数范围、配置格式及文件权限".into()); }
  serde_json::from_slice(&output.stdout).map_err(|_| "参数模块返回格式无效".into())
}

#[cfg(test)]
mod tests {
  use super::*;
  use Operation::*;

  #[test]
  fn rejects_unconfirmed_writes_paths_and_unlisted_parameters() {
    for v in [
      json!({"desiredRevision":"missing","patchRevision":"missing"}),
      json!({"desiredRevision":"missing","patchRevision":"missing","confirm":false}),
      json!({"desiredRevision":"missing","patchRevision":"missing","confirm":true,"patchFile":"other"}),
      json!({"desiredRevision":"bad","patchRevision":"missing","confirm":true}),
    ] { assert!(Apply(v).request().is_err()); }
    for expected in [json!({"defaultEnabled":1}), json!({"constructor":1}), json!({"maxTasks":"1"})] {
      assert!(Save(json!({"desiredRevision":"missing","expected":expected})).request().is_err());
    }
    assert!(Save(json!({"desiredRevision":"missing","expected":{},"desiredFile":"other"})).request().is_err());
  }

  #[tokio::test]
  async fn isolated_profile_roundtrip_and_conflicts() {
    let script = Path::new(env!("CARGO_MANIFEST_DIR"))
      .join("../../skills/axns-devflow-ext-autopilot/scripts/lib/dsh-profile.cjs");
    let dir = std::env::temp_dir().join(format!("devflow dsh {}-{}", std::process::id(), chrono::Utc::now().timestamp_micros()));
    fs::create_dir(&dir).unwrap();
    let call = |op| execute(op, &dir, &script);
    assert_eq!(call(Read).await.unwrap()["rows"].as_array().unwrap().len(), 6);
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    let patch = dir.join("profiles/desktop/cordis.patch.yml");
    fs::create_dir_all(patch.parent().unwrap()).unwrap();
    let source = "# unrelated-secret\n";
    fs::write(&patch, source).unwrap();
    let save = |n| Save(json!({"desiredRevision":"missing","expected":{"maxTasks":n,"defaultEnabled":true}}));
    assert!(call(save(100001)).await.is_err());
    let (a, b) = tokio::join!(call(save(17)), call(save(18)));
    assert_ne!(a.is_ok(), b.is_ok());
    assert!(call(save(19)).await.unwrap_err().starts_with("CONFLICT"));
    let plan = call(Check).await.unwrap();
    assert!(!plan.to_string().contains("unrelated-secret"));
    assert_eq!(plan["changes"].as_array().unwrap().len(), 2);
    let apply = |p: &Value, d: &Value| Apply(json!({"confirm":true,"patchRevision":p,"desiredRevision":d}));
    for op in [apply(&json!("missing"), &plan["desiredRevision"]), apply(&plan["revision"], &json!("missing"))] {
      assert!(call(op).await.unwrap_err().starts_with("CONFLICT"));
    }
    assert_eq!(fs::read_to_string(&patch).unwrap(), source);
    let result = call(apply(&plan["revision"], &plan["desiredRevision"])).await.unwrap();
    assert_eq!(result["status"], "updated");
    assert_eq!(result["changes"], json!([]));
    let backup = Path::new(result["backupFile"].as_str().unwrap());
    assert!(backup.starts_with(&dir));
    assert_eq!(fs::read_to_string(backup).unwrap(), source);
    let noop = call(apply(&result["revision"], &result["desiredRevision"])).await.unwrap();
    assert_eq!(noop["status"], "unchanged");
    assert!(noop["backupFile"].is_null());
    fs::remove_dir_all(dir).unwrap();
  }
}
