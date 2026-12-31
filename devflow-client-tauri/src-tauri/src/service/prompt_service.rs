use chrono::Local;
use serde_json::{json, Value};
use std::{collections::{HashMap, HashSet}, fs, path::Path};
use crate::repo::{atomic_write, data_dir, sha256_hex};

const MAX_ITEMS: usize = 500;
const MAX_TITLE: usize = 200;
const MAX_DESC: usize = 1000;
const MAX_DETAIL: usize = 65536;
const FIELDS: &[&str] = &["id", "title", "description", "detail", "pinned", "order", "createdAt", "updatedAt"];

fn file(dir: &Path) -> std::path::PathBuf { dir.join("prompts.json") }
fn now() -> String { Local::now().to_rfc3339() }
fn revision(items: &Value) -> String { sha256_hex(items.to_string().as_bytes()) }
fn only(v: &Value, fields: &[&str]) -> bool {
  v.as_object().is_some_and(|o| o.keys().all(|k| fields.contains(&k.as_str())))
}
fn short_text(v: Option<&Value>, field: &str, max: usize, required: bool) -> Result<String, String> {
  match v {
    None | Some(Value::Null) => if required { Err(format!("缺少 {}", field)) } else { Ok(String::new()) },
    Some(Value::String(s)) => {
      let text = s.trim().to_string();
      if required && text.is_empty() { return Err(format!("{} 不能为空", field)); }
      if text.chars().count() > max { return Err(format!("{} 超过长度限制", field)); }
      Ok(text)
    },
    _ => Err(format!("{} 格式无效", field))
  }
}

pub fn normalize(raw: &Value, existing: &HashMap<String, Value>) -> Result<Value, String> {
  let stamp = now();
  let arr = raw.as_array().ok_or("提示词列表无效")?;
  if arr.len() > MAX_ITEMS { return Err("提示词数量超过上限".into()); }
  let mut seen = HashSet::new();
  let mut items = Vec::with_capacity(arr.len());
  for (idx, item) in arr.iter().enumerate() {
    if !only(item, FIELDS) { return Err("提示词包含未知字段".into()); }
    let title = short_text(item.get("title"), "标题", MAX_TITLE, true)?;
    let description = short_text(item.get("description"), "描述", MAX_DESC, false)?;
    let detail = short_text(item.get("detail"), "详情", MAX_DETAIL, false)?;
    let pinned = item.get("pinned").and_then(Value::as_bool).unwrap_or(false);
    let order = item.get("order").and_then(Value::as_u64).unwrap_or(idx as u64);
    let mut id = match item.get("id").and_then(Value::as_str) {
      Some(s) => s.trim().to_string(),
      None => String::new(),
    };
    if id.is_empty() { id = format!("p-{}", &sha256_hex(format!("{}|{}", stamp, idx).as_bytes())[..12]); }
    if id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
      return Err("提示词编号无效".into());
    }
    if !seen.insert(id.clone()) { return Err("提示词编号重复".into()); }
    let old = existing.get(&id);
    let (created_at, updated_at) = match old {
      Some(prev) => {
        let created = prev.get("createdAt").and_then(Value::as_str).unwrap_or(&stamp).to_string();
        let changed = prev.get("title") != Some(&json!(title))
          || prev.get("description") != Some(&json!(description))
          || prev.get("detail") != Some(&json!(detail))
          || prev.get("pinned") != Some(&json!(pinned))
          || prev.get("order") != Some(&json!(order));
        let updated = if changed { stamp.clone() } else { prev.get("updatedAt").and_then(Value::as_str).unwrap_or(&created).to_string() };
        (created, updated)
      },
      None => (stamp.clone(), stamp.clone()),
    };
    items.push(json!({"id":id,"title":title,"description":description,"detail":detail,
      "pinned":pinned,"order":order,"createdAt":created_at,"updatedAt":updated_at}));
  }
  items.sort_by(|a, b| {
    let pa = a["pinned"].as_bool().unwrap_or(false);
    let pb = b["pinned"].as_bool().unwrap_or(false);
    pb.cmp(&pa).then_with(|| a["order"].as_u64().cmp(&b["order"].as_u64()))
      .then_with(|| a["id"].as_str().cmp(&b["id"].as_str()))
  });
  for (idx, item) in items.iter_mut().enumerate() { item["order"] = json!(idx); }
  Ok(json!({"version":1,"revision":revision(&Value::Array(items.clone())),"items":items}))
}

fn builtin_items(stamp: &str) -> Vec<Value> {
  vec![json!({
    "id": "p-builtin-upgrade",
    "title": "更新后快速生效（DevFlow + 客户端）",
    "description": "在任意主机升级 DevFlow 技能包或客户端后交给 DSH 执行，核对并让新版本配置生效",
    "detail": "请在当前所在项目核对并让更新后的 DevFlow 与客户端快速生效，只做只读核验与明确授权的必要动作，不假设固定主机路径或版本：\n1. 核对版本与安装：识别当前项目根目录、客户端版本与通用技能包快照是否一致；确认本机工具链可用且构建测试通过，不使用未经确认的固定路径。\n2. 核对用户配置：确认客户端外置用户数据目录（如 DevFlowUserData）被沿用，工作副本、供应商档案、项目绑定、保存的方案与提示词均在；若发现旧版本主体目录，仅按较新合并用户文件，不从程序包覆盖用户配置。\n3. 核对场景与模型：读取当前项目模型路由配置，核对活动方案与子级方案是否一致、模型与推理强度是否在 DSH 子智能体允许列表内；子智能体派发必须显式传供应商/模型/强度，禁止静默回退默认模型。\n4. 运行路由实测：在客户端健康检查「路由实测」生成探针计划，在 DSH 会话执行标记探针，再读回会话回执核对显式通过率与无参默认对照。\n5. 复核浏览器场景：浏览器任务按场景解析结果显式传模型与强度；隔离窗口需完成视窗核验，失败即停，不换浏览器冒充或改用桌面控制。\n6. 输出结论：列出已生效项、偏差项与需人工确认项；不擅自改写已持权会话、不登录、不提交表单、不修改宿主全局设置。",
    "pinned": true,
    "order": 0,
    "createdAt": stamp,
    "updatedAt": stamp
  })]
}

fn current(dir: &Path) -> Result<Value, String> {
  let path = file(dir);
  if !path.is_file() {
    let stamp = now();
    let items = Value::Array(builtin_items(&stamp));
    let saved = json!({"version":1,"revision":revision(&items),"items":items});
    let text = serde_json::to_string_pretty(&saved).map_err(|e| e.to_string())?;
    atomic_write(&path, &(text + "\n"))?;
    return Ok(saved);
  }
  let text = fs::read_to_string(&path).map_err(|_| "读取提示词失败".to_string())?;
  let value: Value = serde_json::from_str(&text).map_err(|_| "提示词格式无效".to_string())?;
  if value.get("version") != Some(&json!(1)) { return Err("提示词版本不受支持".into()); }
  let mut items = value.get("items").cloned().unwrap_or_else(|| json!([]));
  if let Some(arr) = items.as_array_mut() {
    let template = builtin_items(&now()).remove(0);
    for item in arr.iter_mut() {
      if item.get("id").and_then(Value::as_str) != Some("p-builtin-upgrade") { continue; }
      let old = item.get("detail").and_then(Value::as_str).unwrap_or("");
      if old.contains("D:\\Coding\\Axns8888\\skill-repo") || old.contains("FlyEnv") || old.contains("0.2.25") {
        let created = item.get("createdAt").cloned().unwrap_or_else(|| template["createdAt"].clone());
        let pinned = item.get("pinned").cloned().unwrap_or_else(|| json!(true));
        let order = item.get("order").cloned().unwrap_or_else(|| json!(0));
        *item = json!({"id":"p-builtin-upgrade","title":template["title"],"description":template["description"],"detail":template["detail"],"pinned":pinned,"order":order,"createdAt":created,"updatedAt":template["updatedAt"]});
      }
    }
  }
  let saved = json!({"version":1,"revision":revision(&items),"items":items});
  let serialized = serde_json::to_string_pretty(&saved).map_err(|e| e.to_string())?;
  atomic_write(&path, &(serialized + "\n"))?;
  Ok(saved)
}

fn index(items: &Value) -> HashMap<String, Value> {
  items.as_array().map(|arr| arr.iter()
    .filter_map(|item| item.get("id").and_then(Value::as_str).map(|id| (id.to_string(), item.clone())))
    .collect()).unwrap_or_default()
}

pub fn prompt_load(app: tauri::AppHandle) -> Result<Value, String> { current(&data_dir(&app)?) }

pub fn prompt_save(app: tauri::AppHandle, payload: Value) -> Result<Value, String> {
  if !only(&payload, &["items", "revision"]) { return Err("提示词保存参数无效".into()); }
  let dir = data_dir(&app)?;
  let before = current(&dir)?;
  if let Some(rev) = payload.get("revision").and_then(Value::as_str) {
    if rev != before["revision"] { return Err("CONFLICT: 提示词已被其他窗口修改，请重新读取".into()); }
  }
  let existing = index(&before["items"]);
  let mut saved = normalize(payload.get("items").unwrap_or(&json!([])), &existing)?;
  saved["revision"] = json!(revision(saved.get("items").unwrap_or(&json!([]))));
  let text = serde_json::to_string_pretty(&saved).map_err(|e| e.to_string())?;
  atomic_write(&file(&dir), &(text + "\n"))?;
  Ok(saved)
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn normalize_orders_pins_and_preserves_timestamps() {
    let raw = json!([{"title":"普通","description":"说明","detail":"正文","order":2},
      {"title":"置顶","description":"","detail":"升级步骤","pinned":true,"order":5}]);
    let out = normalize(&raw, &HashMap::new()).unwrap();
    let items = out["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["title"], "置顶");
    assert_eq!(items[0]["order"], 0);
    assert_eq!(items[1]["title"], "普通");
    assert_eq!(items[0]["createdAt"], items[0]["updatedAt"]);
    let mut edited = items.clone();
    edited[0]["detail"] = json!("新步骤");
    let next = normalize(&Value::Array(edited), &index(&out["items"])).unwrap();
    assert_eq!(next["items"][0]["createdAt"], items[0]["createdAt"]);
  }
  #[test]
  fn rejects_unknown_fields_duplicate_ids_and_oversize() {
    let none = HashMap::new();
    assert!(normalize(&json!([{"title":"a","evil":1}]), &none).is_err());
    assert!(normalize(&json!([{"id":"p-1","title":"a"},{"id":"p-1","title":"b"}]), &none).is_err());
    assert!(normalize(&json!([{"title":"x".repeat(300)}]), &none).is_err());
    assert!(normalize(&json!([{"title":"" }]), &none).is_err());
  }
}
