mod bindings;
pub mod domain;
pub mod http;
mod portable;
pub mod repo;
pub mod service;

use crate::domain::{LiveSnapshotRequest, ProjectSavePayload, SavePayload};
use crate::service::{config_service, project_service, template_service};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

#[derive(Clone, Serialize)]
pub struct RuntimeState {
  pub base_url: String,
  pub token: String,
}

#[tauri::command]
fn service_info(state: tauri::State<'_, RuntimeState>) -> RuntimeState { state.inner().clone() }

#[tauri::command]
async fn pick_project(app: AppHandle) -> Result<Option<String>, String> {
  use tauri_plugin_dialog::DialogExt;
  let (tx, rx) = tokio::sync::oneshot::channel();
  app.dialog().file().set_title("选择项目根目录").pick_folder(move |folder| {
    let _ = tx.send(folder);
  });
  rx.await.map_err(|_| "无法选择项目目录")?.map(|folder| {
    let path = folder.into_path().map_err(|_| "请选择本机目录")?;
    path.into_os_string().into_string().map_err(|_| "项目目录编码无效".to_owned())
  }).transpose()
}

#[tauri::command]
async fn project_deployment(app: AppHandle, payload: Value) -> Result<Value, String> {
  portable::deploy(&app, payload).await
}

#[tauri::command]
fn bind_project_directory(app: AppHandle, scope: String, project: Option<String>) -> Result<Option<String>, String> {
  bindings::bind(&app, &scope, project)
}

#[tauri::command]
fn bound_project_directory(app: AppHandle, scope: String) -> Result<Option<String>, String> {
  bindings::bound(&app, &scope)
}

#[tauri::command]
fn profile_location(app: AppHandle, id: Option<String>, action: String) -> Result<(), String> {
  use tauri_plugin_opener::OpenerExt;
  let dir = repo::file_repo::data_dir(&app)?;
  let target = service::profile_service::location_target(&dir, id.as_deref(), &action)?;
  let result = if action == "reveal" {
    app.opener().reveal_item_in_dir(target)
  } else {
    app.opener().open_path(target.to_str().ok_or("方案路径编码无效")?, None::<&str>)
  };
  result.map_err(|e| format!("无法打开方案位置: {}", e))
}

#[tauri::command]
fn config_load(app: AppHandle) -> Result<Value, String> { config_service::config_state_payload(&app) }
#[tauri::command]
fn config_save(app: AppHandle, payload: SavePayload) -> Result<Value, String> { json_result(config_service::config_save(app, payload)) }
#[tauri::command]
fn config_import(app: AppHandle, text: String) -> Result<Value, String> { json_result(config_service::config_import(app, text)) }
#[tauri::command]
fn config_export(app: AppHandle) -> Result<String, String> { config_service::config_export(app) }
#[tauri::command]
fn config_validate(text: String) -> Result<Value, String> { json_result(config_service::config_validate(text)) }
#[tauri::command]
fn config_reset_baseline(app: AppHandle) -> Result<Value, String> { json_result(config_service::config_reset_baseline(app)) }
#[tauri::command]
fn config_restore_backup(app: AppHandle, name: String) -> Result<Value, String> { json_result(config_service::config_restore_backup(app, name)) }
#[tauri::command]
fn config_live_snapshot(payload: LiveSnapshotRequest) -> Result<Value, String> { config_service::config_live_snapshot(payload.url, payload.token) }
#[tauri::command]
async fn skill_env_probe(action: String) -> Result<Value, String> { service::skill_manager_service::env_probe(&action).await }
#[tauri::command]
async fn skill_inventory(refresh_latest: bool) -> Result<Value, String> { service::skill_manager_service::inventory(refresh_latest).await }
#[tauri::command]
async fn skill_update(confirm: bool) -> Result<Value, String> { service::skill_manager_service::update(serde_json::json!({"confirm":confirm})).await }
#[tauri::command]
fn prompt_load(app: tauri::AppHandle) -> Result<Value, String> { service::prompt_service::prompt_load(app) }
#[tauri::command]
fn prompt_save(app: tauri::AppHandle, items: Value, revision: Option<String>) -> Result<Value, String> {
  let mut payload = serde_json::Map::new();
  payload.insert("items".into(), items);
  if let Some(rev) = revision { payload.insert("revision".into(), serde_json::Value::String(rev)); }
  service::prompt_service::prompt_save(app, Value::Object(payload))
}
#[tauri::command]
async fn route_probe_plan(doc: Value) -> Result<Value, String> { service::route_probe_service::run(service::route_probe_service::Operation::Plan(doc)).await }
#[tauri::command]
async fn route_probe_receipts(plan: Value) -> Result<Value, String> { service::route_probe_service::run(service::route_probe_service::Operation::Receipts(Some(plan))).await }
#[tauri::command]
fn project_load(app: AppHandle) -> Result<Value, String> { project_service::project_load(app) }
#[tauri::command]
fn project_save(app: AppHandle, payload: ProjectSavePayload) -> Result<Value, String> { json_result(project_service::project_save(app, payload)) }
#[tauri::command]
fn template_preview(app: AppHandle, doc: Value, source: String) -> Result<Value, String> { template_service::template_preview(app, doc, source) }
#[tauri::command]
fn template_apply(app: AppHandle, doc: Value, source: String, keys: Vec<String>, revision: String) -> Result<Value, String> { template_service::template_apply(app, doc, source, keys, revision) }
#[tauri::command]
fn template_record(app: AppHandle, source: String) -> Result<Value, String> { json_result(template_service::template_record(app, source)) }

fn json_result<T: Serialize>(result: Result<T, String>) -> Result<Value, String> {
  result.and_then(|value| serde_json::to_value(value).map_err(|e| e.to_string()))
}

pub fn run() {
  use std::sync::{Arc, Mutex};
  use tokio::sync::oneshot;

  let context = tauri::generate_context!();
  let app = tauri::Builder::default()
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_dialog::init())
    .invoke_handler(tauri::generate_handler![
      service_info, config_load, config_save, config_import, config_export, config_validate,
      config_reset_baseline, config_restore_backup, config_live_snapshot,
      project_load, project_save, template_preview, template_apply, template_record, profile_location,
      route_probe_plan, route_probe_receipts, prompt_load, prompt_save,
      skill_env_probe, skill_inventory, skill_update,
      pick_project, project_deployment, bind_project_directory, bound_project_directory
    ])
    .build(context)
    .expect("build tauri app");

  let token: String = (0..32).map(|_| format!("{:02x}", rand_u8())).collect();
  let std_listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
  let addr = std_listener.local_addr().expect("local addr");
  std_listener.set_nonblocking(true).expect("nonblocking");
  let (tx, rx) = oneshot::channel::<()>();
  let state = http::server::HttpState { app: app.handle().clone(), token: token.clone(), shutdown: Arc::new(Mutex::new(Some(tx))) };
  let router = http::server::router(state);
  std::thread::spawn(move || {
    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("tokio runtime");
    rt.block_on(async move {
      let listener = tokio::net::TcpListener::from_std(std_listener).expect("tokio listener");
      axum::serve(listener, router).with_graceful_shutdown(async move { let _ = rx.await; }).await.expect("serve loopback");
    });
  });
  app.manage(RuntimeState { base_url: format!("http://{}", addr), token });
  app.run(|_app, _event| {});
}

fn rand_u8() -> u8 {
  use std::time::{SystemTime, UNIX_EPOCH};
  let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
  static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
  let c = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
  ((nanos as u64).wrapping_mul(6364136223846793005).wrapping_add(c).wrapping_add(std::process::id() as u64) >> 24) as u8
}
