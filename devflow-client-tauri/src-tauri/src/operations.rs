//! 小范围命令的输入输出契约。不得让恢复请求指定文件名，或将交接信息变为执行授权。
use super::{digest, only, task_id, scenario_id, config_service};
use serde_json::Value;

fn standard_model(v: &Value) -> bool {
  matches!(v.as_str(), Some("_plan/model-routing.json" | "model-routing.json"))
}
fn backup_name(v: &Value) -> bool {
  let Some(name)=v.as_str() else {return false};
  let Some(rest)=name.strip_prefix("repair-") else {return false};
  let Some(key)=rest.strip_suffix(".bak").or_else(||rest.strip_suffix(".missing")) else {return false};
  key.len()==36 && key.bytes().enumerate().all(|(i,b)| if matches!(i,8|13|18|23) {b==b'-'} else {b.is_ascii_hexdigit()})
}
fn warnings(v: &Value) -> bool {
  v.as_array().is_some_and(|a| a.len()<=32 && a.iter().all(|m|m.as_str().is_some_and(|s|s.chars().count()<=512)))
}
fn model(v:&Value)->bool {
  config_service::validate_doc(v).is_ok() && config_service::canonical_text(v).is_ok()
}
pub(super) fn repair_request(action:&str,v:&Value)->bool {
  if action=="repairList" {return true;}
  if !digest(&v["baseRevision"]) || v.get("confirmLegacy").is_some_and(|b|!b.is_boolean()) {return false;}
  if action=="repairDraft" {return v["confirm"]==true && digest(&v["sourceId"]);}
  if v.get("config").is_some()==v.get("sourceId").is_some() {return false;}
  if v.get("sourceId").is_some_and(|d|!digest(d)) || v.get("config").is_some_and(|d|!model(d)) {return false;}
  action=="repairPreview" || (action=="repairApply" && v["confirm"]==true && digest(&v["revision"]))
}
pub(super) fn repair_response(action:&str,v:&Value)->bool {
  if !standard_model(&v["target"]) {return false;}
  let summary=|obj:&Value| scenario_id(&obj["preset"]) && obj["models"].as_u64().is_some_and(|count|(1..=64).contains(&count));
  match action {
    "repairList"=>only(v,&["target","state","revision","currentHash","warnings","sources"]) && digest(&v["revision"]) && warnings(&v["warnings"])
      && matches!(v["state"].as_str(),Some("invalid"|"valid"|"missing")) && (digest(&v["currentHash"]) || (v["state"]=="missing" && v["currentHash"]==""))
      && v["sources"].as_array().is_some_and(|items| items.len()<=512 && items.iter().all(|row| {
        only(row,&["id","origin","label","preset","models"]) && digest(&row["id"]) && summary(row)
          && matches!(row["origin"].as_str(),Some("history"|"legacy")) && row["label"].as_str().is_some_and(|s|s.chars().count()<=160)
      })),
    "repairDraft"=>only(v,&["target","sourceHash","config"]) && digest(&v["sourceHash"]) && model(&v["config"]),
    "repairPreview"=>only(v,&["target","sourceHash","revision","preset","models","warnings"]) && digest(&v["sourceHash"]) && digest(&v["revision"]) && summary(v) && warnings(&v["warnings"]),
    "repairApply"=>only(v,&["target","sourceHash","backup","verified"]) && digest(&v["sourceHash"]) && v["verified"]==true && backup_name(&v["backup"]),
    _=>false,
  }
}
pub(super) fn handoff(v:&Value)->bool {
  const IDS:[&str;8]=["registration","authority","stage","evidence","version","config","route","stability"];
  let s=&v["summary"];
  let Some(items)=v["checks"].as_array() else {return false;};
  if items.len()!=IDS.len() || !items.iter().zip(IDS).all(|(row,id)|only(row,&["id","level"]) && row["id"]==id && matches!(row["level"].as_str(),Some("ok"|"warn"|"block"))) {return false;}
  let blocks=items.iter().filter(|r|r["level"]=="block").map(|r|r["id"].clone()).collect::<Vec<_>>();
  only(v,&["blocked","checks","summary"]) && v["blocked"]==(!blocks.is_empty()) && s["blocks"]==Value::Array(blocks)
    && only(s,&["schema","task","location","checkedAt","mode","stage","state","head","snapshot","config","route","receipt","blocks","nextUnit"])
    && s["schema"]=="devflow.handoff.v1" && digest(&s["task"]) && digest(&s["location"])
    && s["checkedAt"].as_str().is_some_and(|d|d.len()==24 && chrono::DateTime::parse_from_rfc3339(d).is_ok())
    && ["config","head","snapshot","receipt","route","nextUnit"].iter().all(|&key|s.get(key).is_some_and(|d|d.is_null()||digest(d)))
    && matches!(s["mode"].as_str(),Some("single"|"worktree"|"unknown"))
    && matches!(s["stage"].as_str(),Some("P0"|"P1"|"P2"|"P3"|"P4"|"P5"|"unknown"))
    && matches!(s["state"].as_str(),Some("ready"|"running"|"completed"|"failed"|"unknown"))
}
pub(super) fn task(v:&Value)->bool {
  let required=["id","stage","status","source","configured","effective","evidence","scene","preset","configHash"];
  task_id(&v["id"]) && required.iter().all(|&k|v[k].as_str().is_some_and(|s|s.chars().count()<=2048))
    && v.as_object().is_some_and(|obj|obj.keys().all(|k|required.contains(&k.as_str()) || matches!(k.as_str(),"expectedRoute"|"actualRoute")))
    && (v["configHash"]=="" || digest(&v["configHash"])) && ["scene","preset"].iter().all(|&k|v[k]=="" || scenario_id(&v[k]))
    && ["expectedRoute","actualRoute"].iter().all(|&k|v.get(k).is_none_or(|r|super::strings(r,&["executor","provider","model","reasoning"],256)))
    && (v.get("actualRoute").is_none() || (v["evidence"]!="" && v["effective"]!=""))
}