//! Rust side of the planner: file IO (atomic writes, backups) and file watching.
//! Deliberately small: all planning logic lives in the TypeScript core.

use notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebouncedEventKind, Debouncer};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

mod grok;

type WatchMap = Mutex<HashMap<String, Debouncer<notify::RecommendedWatcher>>>;

#[derive(Default)]
struct Watchers(WatchMap);

#[derive(Serialize, Clone)]
struct FileChanged {
    path: String,
    hash: String,
    exists: bool,
}

fn sha(content: &[u8]) -> String {
    hex::encode(Sha256::digest(content))
}

fn hash_path(path: &Path) -> Option<String> {
    fs::read(path).ok().map(|b| sha(&b))
}

#[tauri::command]
fn default_file_path() -> String {
    let base = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("planning").join("planning.txt").to_string_lossy().into_owned()
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    Path::new(&path).is_file()
}

#[tauri::command]
fn read_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("{}: {}", path, e))
}

#[tauri::command]
fn hash_file(path: String) -> Result<Option<String>, String> {
    Ok(hash_path(Path::new(&path)))
}

/// Create the file with `content` only if it does not exist. Returns true when created.
#[tauri::command]
fn create_if_missing(path: String, content: String) -> Result<bool, String> {
    let p = Path::new(&path);
    if p.is_file() {
        return Ok(false);
    }
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, content).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Copy the previous content to `<file>.bak` and, once a day, to `backups/<stem>-YYYY-MM-DD.txt`
/// (keeping the last 30 snapshots per stem).
fn backup(p: &Path) -> Result<(), String> {
    if !p.is_file() {
        return Ok(());
    }
    let bak = p.with_extension("txt.bak");
    let _ = fs::copy(p, &bak);
    let dir = p.parent().unwrap_or(Path::new(".")).join("backups");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("planning");
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let snap = dir.join(format!("{}-{}.txt", stem, today));
    if !snap.exists() {
        let _ = fs::copy(p, &snap);
        // Prune: keep the newest 30 for this stem.
        let prefix = format!("{}-", stem);
        let mut snaps: Vec<PathBuf> = fs::read_dir(&dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .map(|e| e.path())
            .filter(|q| {
                q.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.starts_with(&prefix) && n.ends_with(".txt"))
                    .unwrap_or(false)
            })
            .collect();
        snaps.sort();
        while snaps.len() > 30 {
            let old = snaps.remove(0);
            let _ = fs::remove_file(old);
        }
    }
    Ok(())
}

/// Write atomically (tmp + fsync + rename) after taking a backup. Returns the content hash.
#[tauri::command]
fn write_file_atomic(path: String, content: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    backup(&p)?;
    let tmp = p.with_extension("txt.tmp");
    {
        let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
        f.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    fs::rename(&tmp, &p).map_err(|e| e.to_string())?;
    Ok(sha(content.as_bytes()))
}

#[tauri::command]
fn write_bytes(path: String, bytes: Vec<u8>) -> Result<(), String> {
    fs::write(&path, bytes).map_err(|e| format!("{}: {}", path, e))
}

#[tauri::command]
fn start_watch(app: AppHandle, watchers: State<Watchers>, path: String) -> Result<(), String> {
    let mut map = watchers.0.lock().map_err(|e| e.to_string())?;
    if map.contains_key(&path) {
        return Ok(());
    }
    let p = PathBuf::from(&path);
    let dir = p.parent().map(Path::to_path_buf).ok_or("no parent dir")?;
    let target = p.clone();
    let handle = app.clone();
    let mut debouncer = new_debouncer(Duration::from_millis(250), move |res: notify_debouncer_mini::DebounceEventResult| {
        if let Ok(events) = res {
            let hit = events.iter().any(|e: &notify_debouncer_mini::DebouncedEvent| {
                matches!(e.kind, DebouncedEventKind::Any | DebouncedEventKind::AnyContinuous)
                    && e.path == target
            });
            if hit {
                let payload = FileChanged {
                    path: target.to_string_lossy().into_owned(),
                    hash: hash_path(&target).unwrap_or_default(),
                    exists: target.is_file(),
                };
                let _ = handle.emit("file-changed", payload);
            }
        }
    })
    .map_err(|e| e.to_string())?;
    debouncer
        .watcher()
        .watch(&dir, RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;
    map.insert(path, debouncer);
    Ok(())
}

#[tauri::command]
fn stop_watch(watchers: State<Watchers>, path: String) -> Result<(), String> {
    let mut map = watchers.0.lock().map_err(|e| e.to_string())?;
    map.remove(&path);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .manage(Watchers::default())
        .setup(|app| {
            #[cfg(debug_assertions)]
            {
                let _ = app.get_webview_window("main").map(|w| w.open_devtools());
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            default_file_path,
            file_exists,
            read_file,
            hash_file,
            create_if_missing,
            write_file_atomic,
            write_bytes,
            start_watch,
            stop_watch,
            grok::grok_key_set,
            grok::grok_key_delete,
            grok::grok_key_hint,
            grok::grok_models,
            grok::grok_chat,
            grok::grok_ping
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
