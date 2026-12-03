use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder};

struct RuntimeState(Mutex<Option<Child>>);

fn runtime_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join("runtime");
            if candidate.join("launcher.mjs").exists() {
                return Ok(candidate);
            }
        }
    }
    let resource = app.path().resource_dir().map_err(|e| e.to_string())?;
    let candidate = resource.join("runtime");
    if candidate.join("launcher.mjs").exists() {
        return Ok(candidate);
    }
    Err("找不到 runtime 目录，请确认安装包完整".into())
}

fn node_bin(dir: &PathBuf) -> PathBuf {
    dir.join("node").join(if cfg!(windows) { "node.exe" } else { "node" })
}

#[tauri::command]
fn check_runtime(app: tauri::AppHandle) -> Result<String, String> {
    let dir = runtime_dir(&app)?;
    let node = node_bin(&dir);
    let launcher = dir.join("launcher.mjs");
    Ok(format!(
        "runtime={}\nnode={} ({})\nlauncher={} ({})",
        dir.display(),
        node.exists(),
        node.display(),
        launcher.exists(),
        launcher.display()
    ))
}

#[tauri::command]
fn start_local(app: tauri::AppHandle, state: State<RuntimeState>, portable: bool) -> Result<String, String> {
    let dir = runtime_dir(&app)?;
    let node = node_bin(&dir);
    let launcher = dir.join("launcher.mjs");
    if !node.exists() {
        return Err(format!("找不到内置 Node：{}", node.display()));
    }

    let mut cmd = Command::new(&node);
    cmd.arg(&launcher);
    if portable {
        cmd.arg("--portable");
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = cmd.spawn().map_err(|e| format!("启动失败：{e}"))?;

    let stdout = child.stdout.take().ok_or("无法读取运行时输出")?;
    let reader = BufReader::new(stdout);
    let mut url: Option<String> = None;
    for line in reader.lines() {
        let line = line.map_err(|e| e.to_string())?;
        if let Some(rest) = line.strip_prefix("READY ") {
            url = Some(rest.trim().to_string());
            break;
        }
    }

    match url {
        Some(url) => {
            *state.0.lock().unwrap() = Some(child);
            Ok(url)
        }
        None => {
            let _ = child.kill();
            Err("运行时未返回 READY，请查看 data/launcher.log".into())
        }
    }
}

#[tauri::command]
fn stop_local(state: State<RuntimeState>) -> Result<(), String> {
    if let Some(mut child) = state.0.lock().unwrap().take() {
        let _ = child.kill();
    }
    Ok(())
}

#[tauri::command]
fn open_harness(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|e| e.to_string())?;
    WebviewWindowBuilder::new(&app, "harness", WebviewUrl::External(parsed))
        .title("EasyHarness")
        .inner_size(1280.0, 860.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .manage(RuntimeState(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            check_runtime,
            start_local,
            stop_local,
            open_harness
        ])
        .run(tauri::generate_context!())
        .expect("EasyHarness 启动失败");
}
