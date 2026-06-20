use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
};
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Default)]
struct ProcessState {
    children: Mutex<HashMap<String, Arc<Mutex<Child>>>>,
}

#[derive(Debug, Deserialize)]
struct GalleryDlRunRequest {
    executable_path: String,
    args: Vec<String>,
    task_id: Option<String>,
    working_dir: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
struct GalleryDlLogEvent {
    task_id: String,
    stream: String,
    level: String,
    line: String,
    timestamp: String,
}

#[derive(Debug, Serialize, Clone)]
struct GalleryDlStatusEvent {
    task_id: String,
    status: String,
    exit_code: Option<i32>,
    message: Option<String>,
    timestamp: String,
}

#[derive(Debug, Serialize, Clone)]
struct AppPaths {
    data_dir: String,
    settings_file: String,
    profiles_file: String,
    queue_file: String,
    history_db: String,
    portable: bool,
}

fn now_rfc3339() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn sanitize_line(line: &str) -> String {
    let mut sanitized = line.to_string();

    let sensitive_keys = [
        "cookie",
        "cookies",
        "authorization",
        "auth",
        "token",
        "password",
        "passwd",
        "secret",
        "session",
    ];

    for key in sensitive_keys {
        let lower = sanitized.to_lowercase();
        if lower.contains(key) {
            sanitized = "[redacted sensitive log line]".to_string();
            break;
        }
    }

    sanitized
}

fn infer_level(line: &str, stream: &str) -> String {
    let lower = line.to_lowercase();

    if lower.contains("error") || lower.contains("exception") || stream == "stderr" {
        "error".to_string()
    } else if lower.contains("warning") || lower.contains("warn") {
        "warning".to_string()
    } else if lower.contains("debug") || lower.contains("[debug]") {
        "debug".to_string()
    } else {
        "info".to_string()
    }
}

fn portable_marker_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let exe_dir = exe.parent()?.to_path_buf();
    let marker = exe_dir.join("gdl-gui.portable");

    if std::env::var("GDL_GUI_PORTABLE").ok().as_deref() == Some("1") || marker.exists() {
        Some(exe_dir.join("gdl-gui-data"))
    } else {
        None
    }
}

fn resolve_data_dir(app: &AppHandle) -> Result<(PathBuf, bool), String> {
    if let Some(path) = portable_marker_dir() {
        fs::create_dir_all(&path).map_err(|err| format!("Failed to create portable data directory: {err}"))?;
        return Ok((path, true));
    }

    let path = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("Failed to resolve app data directory: {err}"))?;

    fs::create_dir_all(&path).map_err(|err| format!("Failed to create app data directory: {err}"))?;
    Ok((path, false))
}

fn resolve_app_file(app: &AppHandle, file_name: &str) -> Result<PathBuf, String> {
    if file_name.contains('/') || file_name.contains('\\') || file_name.contains("..") {
        return Err("Invalid app file name".to_string());
    }

    let (data_dir, _) = resolve_data_dir(app)?;
    Ok(data_dir.join(file_name))
}

fn emit_status(app: &AppHandle, task_id: &str, status: &str, exit_code: Option<i32>, message: Option<String>) {
    let _ = app.emit(
        "gallery-dl://status",
        GalleryDlStatusEvent {
            task_id: task_id.to_string(),
            status: status.to_string(),
            exit_code,
            message,
            timestamp: now_rfc3339(),
        },
    );
}

fn emit_log(app: &AppHandle, task_id: &str, stream: &str, line: &str) {
    let safe_line = sanitize_line(line);
    let _ = app.emit(
        "gallery-dl://log",
        GalleryDlLogEvent {
            task_id: task_id.to_string(),
            stream: stream.to_string(),
            level: infer_level(&safe_line, stream),
            line: safe_line,
            timestamp: now_rfc3339(),
        },
    );
}

#[tauri::command]
fn get_app_paths(app: AppHandle) -> Result<AppPaths, String> {
    let (data_dir, portable) = resolve_data_dir(&app)?;

    Ok(AppPaths {
        data_dir: data_dir.display().to_string(),
        settings_file: data_dir.join("settings.json").display().to_string(),
        profiles_file: data_dir.join("profiles.json").display().to_string(),
        queue_file: data_dir.join("queue.json").display().to_string(),
        history_db: data_dir.join("history.db").display().to_string(),
        portable,
    })
}

#[tauri::command]
fn read_app_file(app: AppHandle, file_name: String) -> Result<Option<String>, String> {
    let path = resolve_app_file(&app, &file_name)?;

    if !path.exists() {
        return Ok(None);
    }

    fs::read_to_string(&path).map(Some).map_err(|err| format!("Failed to read {}: {err}", path.display()))
}

#[tauri::command]
fn write_app_file(app: AppHandle, file_name: String, content: String) -> Result<(), String> {
    let path = resolve_app_file(&app, &file_name)?;

    fs::write(&path, content).map_err(|err| format!("Failed to write {}: {err}", path.display()))
}

#[tauri::command]
fn check_gallery_dl(executable_path: String) -> Result<String, String> {
    let mut command = Command::new(&executable_path);
    command.arg("--version").stdout(Stdio::piped()).stderr(Stdio::piped());

    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);

    let output = command.output().map_err(|err| format!("Failed to run gallery-dl: {err}"))?;

    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

#[tauri::command]
fn start_gallery_dl(
    app: AppHandle,
    state: tauri::State<ProcessState>,
    request: GalleryDlRunRequest,
) -> Result<String, String> {
    if request.executable_path.trim().is_empty() {
        return Err("gallery-dl executable path is required".to_string());
    }

    let task_id = request.task_id.unwrap_or_else(|| Uuid::new_v4().to_string());

    let mut command = Command::new(&request.executable_path);
    command.args(&request.args);
    command.stdout(Stdio::piped()).stderr(Stdio::piped());

    if let Some(working_dir) = request.working_dir.as_ref().filter(|value| !value.trim().is_empty()) {
        let working_dir = PathBuf::from(working_dir);

        fs::create_dir_all(&working_dir).map_err(|err| {
            format!(
                "Output folder does not exist and could not be created: {} ({err})",
                working_dir.display()
            )
        })?;

        command.current_dir(&working_dir);
    }

    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);

    let mut child = command.spawn().map_err(|err| {
        if err.raw_os_error() == Some(267) {
            "Failed to spawn gallery-dl: output folder is invalid or inaccessible.".to_string()
        } else {
            format!("Failed to spawn gallery-dl: {err}")
        }
    })?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let child_ref = Arc::new(Mutex::new(child));

    {
        let mut children = state.children.lock().map_err(|_| "Process state lock poisoned")?;
        children.insert(task_id.clone(), Arc::clone(&child_ref));
    }

    emit_status(&app, &task_id, "running", None, None);

    if let Some(stdout) = stdout {
        let app_for_stdout = app.clone();
        let task_for_stdout = task_id.clone();

        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                emit_log(&app_for_stdout, &task_for_stdout, "stdout", &line);
            }
        });
    }

    if let Some(stderr) = stderr {
        let app_for_stderr = app.clone();
        let task_for_stderr = task_id.clone();

        thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines().map_while(Result::ok) {
                emit_log(&app_for_stderr, &task_for_stderr, "stderr", &line);
            }
        });
    }

    let app_for_wait = app.clone();
    let task_for_wait = task_id.clone();

    thread::spawn(move || {
        let exit_code = match child_ref.lock() {
            Ok(mut child) => child.wait().ok().and_then(|status| status.code()),
            Err(_) => None,
        };

        let status = match exit_code {
            Some(0) => "completed",
            Some(_) => "failed",
            None => "cancelled",
        };

        emit_status(&app_for_wait, &task_for_wait, status, exit_code, None);

        if let Some(process_state) = app_for_wait.try_state::<ProcessState>() {
            if let Ok(mut children) = process_state.children.lock() {
                children.remove(&task_for_wait);
            }
        }
    });

    Ok(task_id)
}

#[tauri::command]
fn cancel_gallery_dl(state: tauri::State<ProcessState>, task_id: String) -> Result<(), String> {
    let child_ref = {
        let children = state.children.lock().map_err(|_| "Process state lock poisoned")?;
        children.get(&task_id).cloned()
    };

    match child_ref {
        Some(child_ref) => {
            let mut child = child_ref.lock().map_err(|_| "Process lock poisoned")?;
            child.kill().map_err(|err| format!("Failed to cancel gallery-dl: {err}"))?;
            Ok(())
        }
        None => Err("No running task found for provided id".to_string()),
    }
}

fn resolve_openable_folder(path: String) -> Result<PathBuf, String> {
    let trimmed = path.trim();

    if trimmed.is_empty() {
        return Err("Folder path is empty".to_string());
    }

    let path = PathBuf::from(trimmed);
    let absolute = if path.is_absolute() {
        path
    } else {
        std::env::current_dir()
            .map_err(|err| format!("Failed to resolve current directory: {err}"))?
            .join(path)
    };

    if !absolute.exists() {
        return Err(format!("Folder does not exist: {}", absolute.display()));
    }

    if absolute.is_dir() {
        return absolute
            .canonicalize()
            .map_err(|err| format!("Failed to resolve folder path: {err}"));
    }

    absolute
        .parent()
        .ok_or_else(|| "Path has no parent folder".to_string())?
        .canonicalize()
        .map_err(|err| format!("Failed to resolve parent folder: {err}"))
}

#[tauri::command]
fn open_folder_path(path: String) -> Result<(), String> {
    let folder = resolve_openable_folder(path)?;

    #[cfg(windows)]
    {
        let mut command = Command::new("explorer");
        command.arg(folder.as_os_str());
        command.creation_flags(CREATE_NO_WINDOW);
        command
            .spawn()
            .map_err(|err| format!("Failed to open folder in Explorer: {err}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(folder.as_os_str())
            .spawn()
            .map_err(|err| format!("Failed to open folder: {err}"))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(folder.as_os_str())
            .spawn()
            .map_err(|err| format!("Failed to open folder: {err}"))?;
        return Ok(());
    }

    #[allow(unreachable_code)]
    Err("Opening folders is not supported on this platform".to_string())
}

#[tauri::command]
fn validate_gallery_dl_args(args: Vec<String>) -> Result<(), String> {
    let blocked_flags = [
        "--exec",
        "--exec-after",
        "--exec-before",
        "--write-pages",
        "--write-unsupported",
    ];

    for arg in args {
        if arg.contains('\0') || arg.contains('\n') || arg.contains('\r') {
            return Err("Arguments may not contain control characters".to_string());
        }

        if blocked_flags.iter().any(|blocked| arg == *blocked || arg.starts_with(&format!("{blocked}="))) {
            return Err(format!("Blocked unsafe argument: {arg}"));
        }

        let lower = arg.to_lowercase();
        if lower.contains("password=") || lower.contains("token=") || lower.contains("authorization=") {
            return Err("Sensitive values must not be passed through extra arguments".to_string());
        }
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ProcessState::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            get_app_paths,
            read_app_file,
            write_app_file,
            check_gallery_dl,
            start_gallery_dl,
            cancel_gallery_dl,
            open_folder_path,
            validate_gallery_dl_args
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}