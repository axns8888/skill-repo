use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const MAX_BYTES: usize = 128 * 1024;
pub const TOP_KEYS: &[&str] = &["version", "description", "notes", "active_preset", "models", "scenarios", "stage_scenarios", "presets", "dsh"];
pub const STAGES: &[&str] = &["P0", "P1", "P2", "P3", "P4", "P5", "conductor"];
pub const REQUIRED_SCENARIOS: &[&str] = &["planning", "implementation", "simple_execution"];
pub const EXECUTORS: &[&str] = &["codex", "claude", "dsh"];

#[derive(Debug)]
pub struct AppError(pub StatusCode, pub String);
impl IntoResponse for AppError {
  fn into_response(self) -> Response { (self.0, Json(json!({"error": self.1}))).into_response() }
}
impl From<String> for AppError {
  fn from(value: String) -> Self { AppError(StatusCode::BAD_REQUEST, value) }
}
pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedState {
  pub doc: Value,
  pub revision: String,
  pub file: String,
  pub baseline_revision: String,
  pub backups: Vec<String>,
  pub data_dir: String,
  pub bytes: usize,
  pub models_count: usize,
  pub scenarios_count: usize,
  pub presets_count: usize,
  pub active_preset: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationReport {
  pub valid: bool,
  pub bytes: usize,
  pub models_count: usize,
  pub scenarios_count: usize,
  pub presets_count: usize,
  pub active_preset: String,
  pub ready_presets: Vec<String>,
  pub warnings: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct SavePayload {
  pub doc: Value,
  #[serde(default)]
  pub revision: String,
  #[serde(default)]
  pub settings: Option<Value>,
  #[serde(default)]
  pub template_update: Option<Value>,
}

#[derive(Debug, Deserialize)]
pub struct ProjectSavePayload {
  pub revision: String,
  pub settings: Value,
  #[serde(default)]
  pub doc: Option<Value>,
}
#[derive(Debug, Deserialize)]
pub struct LiveSnapshotRequest {
  pub url: String,
  pub token: String,
}
