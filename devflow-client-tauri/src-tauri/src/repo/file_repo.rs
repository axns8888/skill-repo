use crate::domain::MAX_BYTES;
use chrono::Local;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

pub fn sha256_hex(bytes: &[u8]) -> String {
  let mut hasher = Sha256::new();
  hasher.update(bytes);
  hasher.finalize().iter().map(|b| format!("{:02x}", b)).collect()
}
pub fn ensure_dir(path: PathBuf) -> Result<PathBuf, String> {
  fs::create_dir_all(&path).map_err(|e| format!("无法创建数据目录 {}: {}", path.display(), e))?;
  Ok(path)
}
pub fn data_dir(_app: &AppHandle) -> Result<PathBuf, String> {
  if let Some(root) = crate::portable::root()? {
    return ensure_dir(crate::portable::data_path(&root)?);
  }
  if let Ok(dir) = std::env::var("DEVFLOW_CLIENT_DATA_DIR") {
    if !dir.trim().is_empty() { return ensure_dir(PathBuf::from(dir)); }
  }
  let exe = std::env::current_exe().map_err(|e| format!("无法定位可执行文件: {}", e))?;
  let mut cursor = exe.parent().unwrap_or(Path::new(".")).to_path_buf();
  for _ in 0..8 {
    let pkg = cursor.join("package.json");
    if pkg.is_file() {
      if let Ok(text) = fs::read_to_string(&pkg) {
        if text.contains("\"devflow-client-tauri\"") { return ensure_dir(cursor.join("data")); }
      }
    }
    match cursor.parent() { Some(parent) => cursor = parent.to_path_buf(), None => break }
  }
  ensure_dir(exe.parent().unwrap_or(Path::new(".")).join("data"))
}
pub fn working_file(dir: &Path) -> PathBuf { dir.join("model-routing.json") }
pub fn baseline_file(dir: &Path) -> PathBuf { dir.join("baseline.json") }
pub fn project_file(dir: &Path) -> PathBuf { dir.join("project-state.json") }
pub fn backups_dir(dir: &Path) -> PathBuf { dir.join("backups") }
pub fn template_dir(dir: &Path) -> PathBuf { dir.join("templates") }

pub fn safe_child(dir: &Path, name: &str) -> Result<PathBuf, String> {
  if name.is_empty() || name.contains(['/', '\\']) || name.contains("..") { return Err("非法文件名".into()); }
  let candidate = dir.join(name);
  let root = fs::canonicalize(dir).map_err(|e| format!("无法解析数据目录: {}", e))?;
  let child = fs::canonicalize(&candidate).map_err(|e| format!("文件不存在: {}", e))?;
  if !child.starts_with(&root) { return Err("路径越界".into()); }
  Ok(child)
}
pub fn read_json(file: &Path) -> Result<Value, String> {
  if !file.is_file() { return Ok(Value::Null); }
  let text = fs::read_to_string(file).map_err(|e| format!("读取 {} 失败: {}", file.display(), e))?;
  serde_json::from_str(&text).map_err(|e| format!("JSON 无效: {}", e))
}
pub fn write_json(file: &Path, value: &Value) -> Result<(), String> {
  let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
  atomic_write(file, &(text + "\n"))
}
pub fn atomic_write(path: &Path, text: &str) -> Result<(), String> {
  if text.len() > MAX_BYTES { return Err("配置文件超过128 KiB".into()); }
  use std::io::Write;
  let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
  let mut output = fs::File::create_new(&tmp).map_err(|e| format!("创建临时文件失败: {}",e))?;
  let written = output.write_all(text.as_bytes()).and_then(|_| output.sync_all());
  drop(output);
  if let Err(e) = written.and_then(|_| fs::rename(&tmp,path)) {
    let _ = fs::remove_file(&tmp); return Err(format!("原子替换失败: {}",e));
  }
  Ok(())
}
pub fn list_backups(dir: &Path) -> Vec<String> {
  let mut names = fs::read_dir(backups_dir(dir)).ok().map(|entries| entries
    .filter_map(|e| e.ok())
    .filter(|e| e.path().is_file() && e.path().extension().and_then(|s| s.to_str()) == Some("json"))
    .map(|e| e.file_name().to_string_lossy().to_string())
    .collect::<Vec<_>>()).unwrap_or_default();
  names.sort_by(|a, b| b.cmp(a));
  names
}
pub fn backup_current(dir: &Path) -> Result<(), String> {
  let file = working_file(dir);
  if !file.is_file() { return Ok(()); }
  let bytes = fs::read(&file).map_err(|e| e.to_string())?;
  let name = format!("{}-{}.json", Local::now().format("%Y%m%d-%H%M%S"), &sha256_hex(&bytes)[..8]);
  let target = ensure_dir(backups_dir(dir))?.join(name);
  fs::write(target, bytes).map_err(|e| format!("备份失败: {}", e))
}
