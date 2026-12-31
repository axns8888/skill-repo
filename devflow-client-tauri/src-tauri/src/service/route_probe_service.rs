use serde_json::{json, Value};
use std::{path::PathBuf, process::Stdio};
use tokio::{process::Command, time::{timeout, Duration}};

pub enum Operation {
  Plan(Value),
  Receipts(Option<Value>),
}

fn bridge() -> Result<PathBuf, String> {
  crate::portable::script("scripts/route-probe-bridge.cjs")
}

const BRIDGE: &str = "require(process.argv[1]).main().then(r=>process.stdout.write(JSON.stringify(r)));";

impl Operation {
  fn request(self) -> Result<(&'static str, Value), String> {
    match self {
      Self::Plan(v) if v.as_object().is_some_and(|o| o.len() == 1 && crate::portable::only(&v, &["doc"])
        && v["doc"].is_object() && v.to_string().len() <= 256 * 1024) => Ok(("plan", v)),
      Self::Receipts(v) if v.as_ref().is_none_or(|p| p.as_object().is_some_and(|o|
        crate::portable::only(p, &["plan"]) && o.len() <= 1 && p.to_string().len() <= 64 * 1024
        && p["plan"].as_object().is_none_or(|plan| plan.get("probes").is_none_or(|x| x.as_array().is_some_and(|a| a.len() <= 64)))))
        => Ok(("receipts", v.unwrap_or_else(|| json!({})))),
      _ => Err("请核对探针参数与数据范围".into()),
    }
  }
}

pub async fn run(operation: Operation) -> Result<Value, String> {
  let (action, input) = operation.request()?;
  let script = bridge()?;
  let mut cmd = Command::from(crate::portable::node()?);
  cmd.args(["-e", BRIDGE, "--"]).arg(script).arg(action).arg(input.to_string())
    .env_remove("NODE_OPTIONS").stdin(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
  let output = timeout(Duration::from_secs(20), cmd.output()).await
    .map_err(|_| "路由实测超时，请重试")?.map_err(|_| "无法启动探针模块，请检查 Node.js 环境")?;
  if !output.status.success() { return Err("路由实测失败，请检查本机 DSH 会话记录权限".into()); }
  serde_json::from_slice(&output.stdout).map_err(|_| "探针模块返回格式无效".into())
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn rejects_unlisted_fields_and_oversized_payloads() {
    assert!(Operation::Plan(json!({"doc":{"a":1},"path":"C:/"})).request().is_err());
    assert!(Operation::Plan(json!({"doc":"text"})).request().is_err());
    assert!(Operation::Receipts(Some(json!({"plan":{"probes":[]},"dir":"C:/"}))).request().is_err());
    let big = vec!["x"; 300 * 1024].join("");
    assert!(Operation::Plan(json!({"doc":big})).request().is_err());
    assert!(Operation::Receipts(None).request().is_ok());
  }
}
