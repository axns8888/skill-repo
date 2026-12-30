//! 评估专用的请求与响应边界；各字段口径由前端和本地服务共享的模块校验。
use super::{digest,only,public_values,task_id};
use serde_json::Value;
fn rows(v:&Value)->bool {
  v.as_array().is_some_and(|items| items.len()<=80 && items.iter().all(|item| {
    item.as_object().is_some_and(|row| row.len()<=40 && row.contains_key("id") && row.iter().all(|(key,value)| {
      key.len()<=40 && key.bytes().all(|b|b.is_ascii_alphabetic()) && (value.is_null() || value.is_boolean() || value.is_number() ||
        value.as_str().is_some_and(|s| s.chars().count()<=80 && !s.contains("..") && s.chars().all(|c|c.is_alphanumeric() || matches!(c,'_'|'-'|'.'))))
    }))
  })) && public_values(v)
}
fn kind(v:&Value)->bool {matches!(v.as_str(),Some("development"|"application"))}
pub(super) fn request(action:&str,v:&Value)->bool {
  let Some(scope)=v["scope"].as_str() else {return false;};
  if scope!="@local" && !scope.split_once('+').is_some_and(|(h,p)| crate::service::catalog_service::valid_id(h) && crate::service::catalog_service::valid_id(p)) {return false;}
  match action {
    "pilotFacts"=>task_id(&v["taskId"]),
    "pilotRead"=>kind(&v["kind"]),
    "pilotSave"|"pilotExport"=>kind(&v["kind"]) && v["confirm"]==true && (digest(&v["revision"])||v["revision"]=="missing") && (action!="pilotSave"||rows(&v["rows"])),
    _=>false,
  }
}
pub(super) fn response(action:&str,v:&Value)->bool {
  match action {
    "pilotRead" | "pilotSave" => only(v,&["kind","rows","revision"]) && kind(&v["kind"]) && rows(&v["rows"])
      && (digest(&v["revision"]) || (action=="pilotRead" && v["revision"]=="missing" && v["rows"].as_array().is_some_and(Vec::is_empty))),
    "pilotExport" => only(v,&["kind","revision","name","count"]) && kind(&v["kind"]) && digest(&v["revision"])
      && v["count"].as_u64().is_some_and(|n|(1..=80).contains(&n)) && v["name"].as_str().is_some_and(|s|s.ends_with(".json") && s.len()<80 && s[..s.len()-5].bytes().all(|c|c.is_ascii_alphanumeric() || c==b'-')),
    "pilotFacts" => only(v,&["taskId","scene","elapsedMinutes","recoveryMinutes","model","routeVerified","status","notes"])
      && task_id(&v["taskId"]) && v["routeVerified"].is_boolean() && ["scene","model","status"].iter().all(|&k|v[k].as_str().is_some_and(|s|s.len()<1024))
      && ["elapsedMinutes","recoveryMinutes"].iter().all(|&k|v.get(k).is_some_and(|x|x.is_null()||x.as_f64().is_some_and(|n|n>=0.0)))
      && v["notes"].as_array().is_some_and(|a|a.len()<=24 && a.iter().all(|n|n.as_str().is_some_and(|s|s.len()<2048))),
    _=>false,
  }
}
