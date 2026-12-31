use serde_json::{json, Value};
use std::{fs, net::{TcpStream, ToSocketAddrs}, path::{Path, PathBuf}, process::Stdio, time::Duration};
use tokio::{process::Command, time::{timeout, Duration as TokioDuration}};

const TARGETS: &[(&str, &str)] = &[("Gitee", "gitee.com:443"), ("GitHub", "github.com:443"), ("npm", "registry.npmjs.org:443")];
const MAX_OUTPUT: usize = 8192;
const VPN_SCRIPT: &str = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -and ($_.InterfaceDescription -match 'TUN|Wintun|TAP|Clash|WireGuard') } | Select-Object -ExpandProperty Name";

fn only(v: &Value, fields: &[&str]) -> bool {
  v.as_object().is_some_and(|o| o.keys().all(|k| fields.contains(&k.as_str())))
}
fn owned_file() -> Result<PathBuf, String> {
  let root = crate::portable::root()?.ok_or("无法定位便携客户端目录")?;
  let path = root.join("data").join("owned-skills.json");
  if !path.is_file() { return Err("缺少自研技能清单".into()); }
  crate::portable::check_path(&path, false, false)?;
  Ok(path)
}
fn installed_dir() -> Result<PathBuf, String> {
  Ok(std::env::home_dir().ok_or("无法定位用户目录")?.join(".agents").join("skills"))
}
fn version_of(dir: &Path) -> String {
  let file = dir.join("SKILL.md");
  let Ok(text) = fs::read_to_string(&file) else { return String::new(); };
  for line in text.lines() {
    let trimmed = line.trim();
    if let Some(rest) = trimmed.strip_prefix("version:") {
      return rest.trim().trim_matches('"').trim_matches('\'').to_string();
    }
  }
  String::new()
}
fn modified_of(dir: &Path) -> Option<String> {
  fs::metadata(dir.join("SKILL.md")).ok()?.modified().ok()
    .and_then(|t| chrono::DateTime::<chrono::Local>::from(t).format("%Y-%m-%d %H:%M:%S").to_string().into())
}

const LATEST_SCRIPT: &str = r#"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $names = @(__NAMES__); foreach ($n in $names) { try { $r = Invoke-WebRequest -Uri ("https://gitee.com/sdtckj/skill-repo/raw/main/skills/" + $n + "/SKILL.md") -TimeoutSec 6 -UseBasicParsing; $line = $r.Content -split "`n" | Where-Object { $_ -match "^\s*version:" } | Select-Object -First 1; $v = if ($line) { ($line -replace "^\s*version:\s*", "").Trim([char]34, [char]39) } else { "" }; Write-Output ($n + "`t" + $v) } catch { Write-Output ($n + "`t") } }"#;

fn status_of(local: &str, latest: &str) -> &'static str {
  if latest.is_empty() { return "unknown"; }
  if local.is_empty() { return "missing"; }
  if local == latest { "current" } else { "outdated" }
}

async fn latest_versions(names: &[String]) -> std::collections::HashMap<String, String> {
  let mut map = std::collections::HashMap::new();
  let safe: Vec<&str> = names.iter().filter(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')).map(|n| n.as_str()).collect();
  if safe.is_empty() { return map; }
  let quoted = safe.iter().map(|n| format!("'{}'", n)).collect::<Vec<_>>().join(",");
  let script = LATEST_SCRIPT.replace("__NAMES__", &quoted);
  let mut cmd = Command::new("powershell");
  cmd.args(["-NoProfile", "-Command", &script]).stdin(Stdio::null()).stderr(Stdio::null());
  #[cfg(windows)] { cmd.creation_flags(0x08000000); }
  if let Ok(text) = bounded(cmd, 60).await {
    for line in text.lines() { if let Some((name, version)) = line.split_once('\t') { map.insert(name.trim().to_string(), version.trim().to_string()); } }
  }
  map
}

pub async fn inventory(refresh_latest: bool) -> Result<Value, String> {
  let text = fs::read_to_string(owned_file()?).map_err(|_| "读取自研技能清单失败".to_string())?;
  let owned: Value = serde_json::from_str(&text).map_err(|_| "自研技能清单格式无效".to_string())?;
  let names = owned.get("skills").and_then(Value::as_array).ok_or("自研技能清单无效")?;
  let target = installed_dir()?;
  let list: Vec<String> = names.iter().filter_map(Value::as_str)
    .filter(|n| !n.is_empty() && !n.contains(['/', '\\', ':']) && !n.contains(".."))
    .map(|n| n.to_string()).collect();
  let latest = if refresh_latest { latest_versions(&list).await } else { std::collections::HashMap::new() };
  let skills: Vec<Value> = list.iter().map(|name| {
    let dir = target.join(name);
    let version = version_of(&dir);
    let latest_version = latest.get(name).cloned().unwrap_or_default();
    let status = status_of(&version, &latest_version);
    json!({"name":name,"installed":!version.is_empty(),"version":version,"latestVersion":latest_version,"status":status,"modifiedAt":modified_of(&dir)})
  }).collect();
  Ok(json!({"targetDir":target.to_string_lossy(),"skills":skills}))
}

pub fn diff(before: &Value, after: &Value) -> Vec<Value> {
  let after_map: std::collections::HashMap<String, &Value> = after["skills"].as_array()
    .map(|a| a.iter().filter_map(|i| i["name"].as_str().map(|n| (n.to_string(), i))).collect())
    .unwrap_or_default();
  (before["skills"].as_array().map(|a| a.as_slice()).unwrap_or(&[])).iter().map(|item| {
    let name = item["name"].as_str().unwrap_or("").to_string();
    let old_v = item["version"].as_str().unwrap_or("");
    let new_item = after_map.get(&name).copied();
    let new_v = new_item.and_then(|i| i["version"].as_str()).unwrap_or("");
    let status = if new_v.is_empty() { "missing" } else if new_v != old_v || item.get("modifiedAt") != new_item.and_then(|i| i.get("modifiedAt")) { "updated" } else { "unchanged" };
    json!({"name":name,"before":old_v,"after":new_v,"status":status})
  }).collect()
}

async fn bounded(mut cmd: Command, secs: u64) -> Result<String, String> {
  let out = timeout(TokioDuration::from_secs(secs), cmd.output()).await.map_err(|_| "操作超时".to_string())?
    .map_err(|_| "无法启动命令".to_string())?;
  let mut text = String::from_utf8_lossy(&out.stdout).to_string();
  if text.len() > MAX_OUTPUT { text.truncate(MAX_OUTPUT); text.push_str("\n…（输出已截断）"); }
  Ok(text)
}

pub async fn env_probe(action: &str) -> Result<Value, String> {
  match action {
    "vpn" => {
      let mut cmd = Command::new("powershell");
      cmd.args(["-NoProfile", "-Command", VPN_SCRIPT]).stdin(Stdio::null()).stderr(Stdio::null());
      #[cfg(windows)] { cmd.creation_flags(0x08000000); }
      let text = bounded(cmd, 12).await?;
      let adapters: Vec<String> = text.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
      Ok(json!({"ok":!adapters.is_empty(),"adapters":adapters}))
    },
    "network" => {
      let results: Vec<Value> = TARGETS.iter().map(|(label, addr)| {
        let ok = addr.to_socket_addrs().ok().and_then(|mut list| list.next())
          .and_then(|sa| TcpStream::connect_timeout(&sa, Duration::from_secs(3)).ok()).is_some();
        json!({"target":label,"ok":ok})
      }).collect();
      Ok(json!({"ok":results.iter().all(|r| r["ok"] == true),"results":results}))
    },
    _ => Err("探测操作无效".into()),
  }
}

pub async fn update(payload: Value) -> Result<Value, String> {
  if !only(&payload, &["confirm"]) || payload.get("confirm") != Some(&json!(true)) {
    return Err("请先确认再执行技能更新".into());
  }
  let before = inventory(false).await?;
  let mut cmd = Command::new("cmd");
  cmd.args(["/C", "npx skills update -y 2>&1"]);
  cmd.current_dir(std::env::home_dir().ok_or("无法定位用户目录")?);
  cmd.stdin(Stdio::null()).stderr(Stdio::null());
  #[cfg(windows)] { cmd.creation_flags(0x08000000); }
  let output = bounded(cmd, 240).await?;
  let after = inventory(false).await?;
  let changes = diff(&before, &after);
  Ok(json!({"command":"npx skills update -y","output":output,"before":before,"after":after,"changes":changes}))
}

#[cfg(test)]
mod tests {
  use super::*;
  #[tokio::test]
  async fn parses_skill_version_and_rejects_unconfirmed_update() {
    let dir = std::env::temp_dir().join(format!("df-skill-ver-{}", std::process::id()));
    let _ = fs::create_dir_all(&dir);
    fs::write(dir.join("SKILL.md"), "---\nname: demo\nversion: \"1.0.0-rc.18\"\n---\n").unwrap();
    assert_eq!(version_of(&dir), "1.0.0-rc.18");
    fs::remove_dir_all(&dir).unwrap();
    assert!(update(json!({"confirm":false})).await.is_err());
    assert!(update(json!({"confirm":true,"cmd":"whoami"})).await.is_err());
  }
  #[test]
  fn status_distinguishes_outdated_current_missing_and_unknown() {
    assert_eq!(status_of("1.0.0", "1.0.1"), "outdated");
    assert_eq!(status_of("1.0.0", "1.0.0"), "current");
    assert_eq!(status_of("", "1.0.0"), "missing");
    assert_eq!(status_of("1.0.0", ""), "unknown");
  }
  #[test]
  fn diff_detects_updated_unchanged_and_missing() {
    let before = json!({"skills":[{"name":"a","version":"1","modifiedAt":"t1"},{"name":"b","version":"1","modifiedAt":"t1"},{"name":"c","version":"1","modifiedAt":"t1"}]});
    let after = json!({"skills":[{"name":"a","version":"2","modifiedAt":"t2"},{"name":"b","version":"1","modifiedAt":"t1"}]});
    let rows = diff(&before, &after);
    assert_eq!(rows[0]["status"], "updated");
    assert_eq!(rows[1]["status"], "unchanged");
    assert_eq!(rows[2]["status"], "missing");
  }
}
