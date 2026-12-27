//! 方案中可迁移的环境期望值。不得从本机补全缺失项。
use serde_json::Value;
use std::collections::HashSet;

fn fields<'a>(value: &'a Value, allowed: &[&str]) -> Result<&'a serde_json::Map<String, Value>, String> {
  let obj = value.as_object().ok_or("环境设置必须是对象")?;
  if obj.keys().any(|key| !allowed.contains(&key.as_str())) { return Err("环境设置包含不允许的字段".into()); }
  Ok(obj)
}

fn number(value: &Value, min: u64, max: u64) -> bool {
  value.as_u64().is_some_and(|n| (min..=max).contains(&n))
}

fn valid_id(id: &str) -> bool {
  id.len() <= 64 && id.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
    && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
}

fn clean(value: &str) -> bool {
  let lower = value.to_ascii_lowercase().replace(char::is_whitespace, " ");
  !value.is_empty() && value == value.trim() && value.encode_utf16().count() <= 64
    && !value.contains(['/', '\\', ':', '@', '=']) && !value.chars().any(char::is_control)
    && !["bearer ", "sk-", "token", "password", "secret", "api_key", "api-key", "apikey"].iter().any(|word| lower.contains(*word))
}

fn browser(value: &Value) -> Result<(), String> {
  fields(value, &["version", "enabled", "defaultPreset", "presets", "matrix", "overrides"])?;
  if value["version"] != 1 || !value["enabled"].is_boolean() { return Err("浏览器版本或启用标记无效".into()); }
  let presets = value["presets"].as_array().filter(|a| (1..=64).contains(&a.len())).ok_or("浏览器预设须有1至64项")?;
  let mut ids = HashSet::new();
  for preset in presets {
    fields(preset, &["id", "name", "width", "height"])?;
    let id = preset["id"].as_str().unwrap_or_default();
    if !valid_id(id) || !ids.insert(id) || !clean(preset["name"].as_str().unwrap_or_default())
      || !number(&preset["width"], 320, 7680) || !number(&preset["height"], 240, 4320) {
      return Err("浏览器预设编号、名称或尺寸无效".into());
    }
  }
  let known = |v: &Value| v.as_str().is_some_and(|id| ids.contains(id));
  if !known(&value["defaultPreset"]) { return Err("默认浏览器预设不存在".into()); }
  let mut matrix = HashSet::new();
  for id in value["matrix"].as_array().ok_or("缺少浏览器验收组合")? {
    if !known(id) || !matrix.insert(id.as_str()) { return Err("浏览器验收组合无效或重复".into()); }
  }
  let mut scenes = HashSet::new();
  for rule in value["overrides"].as_array().filter(|a| a.len() <= 256).ok_or("浏览器覆盖规则无效")? {
    fields(rule, &["scope", "key", "preset"])?;
    let key = rule["key"].as_str().unwrap_or_default();
    if rule["scope"] != "scene" || !valid_id(key) || !scenes.insert(key) || !known(&rule["preset"]) {
      return Err("便携方案只允许有效且不重复的场景覆盖规则".into());
    }
  }
  Ok(())
}

pub(crate) fn validate(value: &Value) -> Result<(), String> {
  fields(value, &["version", "dsh", "browser"])?;
  if value["version"] != 1 { return Err("环境设置版本无效".into()); }
  if serde_json::to_vec(value).map_err(|e| e.to_string())?.len() > 32768 { return Err("环境设置超过32 KiB".into()); }
  if let Some(dsh) = value.get("dsh") {
    for (key, param) in dsh.as_object().ok_or("DSH 期望设置必须是对象")? {
      let valid = match key.as_str() {
        "defaultEnabled" => param.is_boolean(),
        "defaultMaxGoalRounds" | "maxRounds" => number(param, 1, 10000),
        "blockedAfterConsecutiveRounds" | "maxActiveSubagents" => number(param, 1, 1000),
        "maxTasks" => number(param, 1, 100000),
        _ => false,
      };
      if !valid { return Err("DSH 期望设置包含未知字段或值超出范围".into()); }
    }
  }
  if let Some(settings) = value.get("browser") { browser(settings)?; }
  Ok(())
}
