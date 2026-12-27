use crate::domain::{ProjectSavePayload, SavePayload};
use crate::repo;
use crate::service::browser_service;
use crate::service::routing_resources;
use crate::service::dsh_service::{run, Operation};
use crate::repo::file_repo::{data_dir, list_backups};
use crate::service::{catalog_service, config_service, profile_service, project_service, template_service};
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::AppHandle;
use tokio::sync::oneshot;

#[derive(Clone)]
pub struct HttpState {
  pub app: AppHandle,
  pub token: String,
  pub shutdown: Arc<Mutex<Option<oneshot::Sender<()>>>>,
}

fn to_response<T: serde::Serialize>(result: Result<T, String>) -> Response {
  match result {
    Ok(value) => Json(value).into_response(),
    Err(message) => {
      let status = if message.starts_with("CONFLICT") { StatusCode::CONFLICT } else { StatusCode::BAD_REQUEST };
      (status, Json(json!({"error": message}))).into_response()
    }
  }
}

async fn cors(req: Request, next: Next) -> Response {
  let is_options = req.method() == Method::OPTIONS;
  let mut response = if is_options { StatusCode::NO_CONTENT.into_response() } else { next.run(req).await };
  let headers = response.headers_mut();
  headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
  headers.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static("content-type, x-devflow-token"));
  headers.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("GET, POST, PUT, OPTIONS"));
  headers.insert(header::ACCESS_CONTROL_MAX_AGE, HeaderValue::from_static("600"));
  response
}

async fn auth(State(state): State<HttpState>, headers: HeaderMap, req: Request, next: Next) -> Response {
  if headers.get("x-devflow-token").and_then(|v| v.to_str().ok()) != Some(state.token.as_str()) {
    return (StatusCode::FORBIDDEN, Json(json!({"error": "页面令牌无效，请重新打开客户端"}))).into_response();
  }
  next.run(req).await
}

async fn health(State(state): State<HttpState>) -> Response {
  let revision = data_dir(&state.app)
    .ok().and_then(|dir| config_service::loaded_state(&dir).ok())
    .map(|s| s.revision).unwrap_or_default();
  Json(json!({"status":"ok","service":"devflow-client-tauri","revision":revision})).into_response()
}

async fn get_config(State(state): State<HttpState>) -> Response {
  to_response(config_service::config_state_payload(&state.app))
}

async fn put_config(State(state): State<HttpState>, Json(payload): Json<SavePayload>) -> Response {
  if payload.settings.is_some() {
    let ps = ProjectSavePayload { revision: payload.revision, settings: payload.settings.unwrap(), doc: Some(payload.doc) };
    return to_response(project_service::project_save(state.app, ps));
  }
  to_response(config_service::config_save(state.app, payload))
}

#[derive(Debug, Deserialize)]
struct TemplateRequest {
  action: String,
  #[serde(default)]
  doc: Option<Value>,
  #[serde(default)]
  source: Option<String>,
  #[serde(default)]
  keys: Option<Vec<String>>,
  #[serde(default)]
  revision: Option<String>,
}

async fn template_update(State(state): State<HttpState>, Json(payload): Json<TemplateRequest>) -> Response {
  let source = payload.source.unwrap_or_else(|| "personal".into());
  match payload.action.as_str() {
    "preview" => to_response(template_service::template_preview(state.app, payload.doc.unwrap_or(json!({})), source)),
    "apply" => to_response(template_service::template_apply(state.app, payload.doc.unwrap_or(json!({})), source, payload.keys.unwrap_or_default(), payload.revision.unwrap_or_default())),
    _ => (StatusCode::BAD_REQUEST, Json(json!({"error":"模板更新操作无效"}))).into_response(),
  }
}

async fn put_project_settings(State(state): State<HttpState>, Json(payload): Json<ProjectSavePayload>) -> Response {
  to_response(project_service::project_save(state.app, payload))
}

async fn get_backups(State(state): State<HttpState>) -> Response {
  let result = repo::data_dir(&state.app).map(|dir| json!({"backups": list_backups(&dir)}));
  to_response(result)
}

#[derive(Debug, Deserialize)]
struct NameRequest { name: String }

async fn restore_backup(State(state): State<HttpState>, Json(payload): Json<NameRequest>) -> Response {
  to_response(config_service::config_restore_backup(state.app, payload.name))
}

async fn reset_baseline(State(state): State<HttpState>) -> Response {
  to_response(config_service::config_reset_baseline(state.app))
}

async fn live_snapshot(State(_state): State<HttpState>, Json(payload): Json<crate::domain::LiveSnapshotRequest>) -> Response {
  to_response(config_service::config_live_snapshot(payload.url, payload.token))
}

// 显式 null 也要交给环境校验，不能误作未提交。
fn present_environment<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Value>, D::Error> {
  Value::deserialize(d).map(Some)
}

#[derive(Debug, Deserialize)]
struct ProfileSaveRequest {
  #[serde(default)]
  id: String,
  #[serde(default, rename = "versionHost")]
  version_host: Option<String>,
  #[serde(default, rename = "versionProject")]
  version_project: Option<String>,
  name: String,
  #[serde(default)]
  description: String,
  #[serde(default)]
  hosts: Vec<String>,
  #[serde(default)]
  projects: Vec<String>,
  #[serde(default)]
  states: Vec<String>,
  #[serde(default)]
  config: Option<Value>,
  #[serde(default, deserialize_with = "present_environment")]
  environment: Option<Value>,
  #[serde(default)]
  revision: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ProfileApplyRequest {
  id: String,
  #[serde(default)]
  revision: String,
}

#[derive(Debug, Deserialize)]
struct ProfileMetaRequest {
  id: String,
  name: String,
  #[serde(default)]
  description: String,
  #[serde(default)]
  hosts: Vec<String>,
  #[serde(default)]
  projects: Vec<String>,
  #[serde(default)]
  states: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct ProfileExportRequest {
  id: String,
  project: String,
  #[serde(default, rename = "environmentRevision")]
  environment_revision: Option<String>,
  #[serde(default, rename = "profileRevision")]
  profile_revision: Option<String>,
  #[serde(default)]
  revision: String,
  #[serde(default)]
  confirm: bool,
}

#[derive(Debug, Deserialize)]
struct CatalogSaveRequest {
  kind: String,
  id: String,
  name: String,
  #[serde(default)]
  description: String,
}

#[derive(Debug, Deserialize)]
struct CatalogDeleteRequest {
  kind: String,
  id: String,
}

async fn get_profiles(State(state): State<HttpState>, axum::extract::Query(query): axum::extract::Query<HashMap<String, String>>) -> Response {
  to_response(profile_service::profile_list(state.app, query.get("host").cloned(), query.get("project").cloned(), query.get("state").cloned()))
}

async fn get_catalog(State(state): State<HttpState>) -> Response {
  to_response(catalog_service::catalog_get(state.app))
}

async fn put_catalog(State(state): State<HttpState>, Json(payload): Json<CatalogSaveRequest>) -> Response {
  to_response(catalog_service::catalog_save(state.app, payload.kind, payload.id, payload.name, payload.description))
}

async fn delete_catalog(State(state): State<HttpState>, Json(payload): Json<CatalogDeleteRequest>) -> Response {
  to_response(catalog_service::catalog_delete(state.app, payload.kind, payload.id))
}

async fn get_profile(State(state): State<HttpState>, Json(payload): Json<NameRequest>) -> Response {
  to_response(profile_service::profile_get(state.app, payload.name))
}

async fn put_profile(State(state): State<HttpState>, Json(payload): Json<ProfileSaveRequest>) -> Response {
  to_response(profile_service::profile_save(state.app, payload.id, payload.name, payload.description, payload.hosts,
    payload.projects, payload.states, payload.config, payload.revision, payload.version_host, payload.version_project, payload.environment))
}

async fn put_profile_meta(State(state): State<HttpState>, Json(payload): Json<ProfileMetaRequest>) -> Response {
  to_response(profile_service::profile_update_meta(state.app, payload.id, payload.name, payload.description, payload.hosts, payload.projects, payload.states))
}

async fn apply_profile(State(state): State<HttpState>, Json(payload): Json<ProfileApplyRequest>) -> Response {
  to_response(profile_service::profile_apply(state.app, payload.id, payload.revision))
}

async fn delete_profile(State(state): State<HttpState>, Json(payload): Json<NameRequest>) -> Response {
  to_response(profile_service::profile_delete(state.app, payload.name))
}

async fn profile_export_preview(State(state): State<HttpState>, Json(payload): Json<ProfileExportRequest>) -> Response {
  to_response(profile_service::profile_export_preview(state.app, payload.id, payload.project))
}

async fn profile_export_to_project(State(state): State<HttpState>, Json(payload): Json<ProfileExportRequest>) -> Response {
  to_response(profile_service::profile_export_to_project(state.app, payload.id, payload.project, payload.revision, payload.confirm,
    payload.environment_revision, payload.profile_revision))
}

async fn execution_center(State(state): State<HttpState>, axum::extract::Query(query): axum::extract::Query<HashMap<String,String>>) -> Response {
  let scope=query.get("scope").map(String::as_str).unwrap_or("@local");
  to_response(crate::service::execution_service::overview(state.app, scope).await)
}

async fn shutdown(State(state): State<HttpState>) -> Response {
  if let Ok(mut guard) = state.shutdown.lock() {
    if let Some(tx) = guard.take() { let _ = tx.send(()); }
  }
  Json(json!({"ok":true})).into_response()
}

pub fn router(state: HttpState) -> Router {
  Router::new()
    .route("/health", get(health))
    .merge(Router::new()
    .route("/shutdown", post(shutdown))
    .route("/api/config", get(get_config).put(put_config))
    .route("/api/routing-resources", get(|State(state): State<HttpState>| async {
      to_response(routing_resources::run(state.app, None).await)
    }).put(|State(state): State<HttpState>, Json(body): Json<Value>| async {
      to_response(routing_resources::run(state.app, Some(body)).await)
    }).layer(axum::extract::DefaultBodyLimit::max(routing_resources::LIMIT)))
    .route("/api/browser-settings", get(|State(state): State<HttpState>| async {
      to_response(browser_service::run(state.app, None).await)
    }).put(|State(state): State<HttpState>, Json(body): Json<Value>| async {
      to_response(browser_service::run(state.app, Some(body)).await)
    }).layer(axum::extract::DefaultBodyLimit::max(12 * 1024)))
    .route("/api/dsh-settings", get(|| async { to_response(run(Operation::Read).await) })
      .put(|Json(body): Json<Value>| async { to_response(run(Operation::Save(body)).await) }))
    .route("/api/dsh-env-check", get(|| async { to_response(run(Operation::Check).await) }))
    .route("/api/dsh-env-apply", post(|Json(body): Json<Value>| async { to_response(run(Operation::Apply(body)).await) }))
    .route("/api/execution-center", get(execution_center))
    .route("/api/config/reset", post(reset_baseline))
    .route("/api/project-settings", put(put_project_settings))
    .route("/api/template-update", post(template_update))
    .route("/api/backups", get(get_backups))
    .route("/api/backups/restore", post(restore_backup))
    .route("/api/live-snapshot", post(live_snapshot))
    .route("/api/profiles", get(get_profiles))
    .route("/api/catalog", get(get_catalog))
    .route("/api/catalog/save", put(put_catalog))
    .route("/api/catalog/delete", post(delete_catalog))
    .route("/api/profiles/get", post(get_profile))
    .route("/api/profiles/save", put(put_profile))
    .route("/api/profiles/meta", put(put_profile_meta))
    .route("/api/profiles/apply", post(apply_profile))
    .route("/api/profiles/delete", post(delete_profile))
    .route("/api/profiles/export-preview", post(profile_export_preview))
    .route("/api/profiles/export-to-project", post(profile_export_to_project))
    .layer(axum::middleware::from_fn_with_state(state.clone(), auth))
    )
    .layer(axum::middleware::from_fn(cors))
    .with_state(state)
}
