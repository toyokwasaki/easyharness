use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

struct RuntimeState(Mutex<Option<Child>>);

fn extract_zip(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| format!("打开 runtime.zip 失败：{e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("读取 runtime.zip 失败：{e}"))?;
    archive
        .extract(dest)
        .map_err(|e| format!("解压 runtime.zip 失败：{e}"))?;
    Ok(())
}

fn runtime_complete(dir: &Path) -> bool {
    dir.join("launcher.mjs").exists()
        && dir
            .join("node")
            .join(if cfg!(windows) { "node.exe" } else { "node" })
            .exists()
        && dir
            .join("node_modules")
            .join("@deepseek-ai")
            .join("dsh")
            .join("lib")
            .join("bin.js")
            .exists()
}

fn ensure_runtime_at(dir: &Path) -> Result<Option<PathBuf>, String> {
    let candidate = dir.join("runtime");
    if runtime_complete(&candidate) {
        return Ok(Some(candidate));
    }
    let zip = dir.join("runtime.zip");
    if zip.exists() {
        if candidate.exists() {
            std::fs::remove_dir_all(&candidate)
                .map_err(|e| format!("清理不完整运行时失败：{e}"))?;
        }
        let tmp = dir.join("runtime.extracting");
        let _ = std::fs::remove_dir_all(&tmp);
        extract_zip(&zip, &tmp)?;
        std::fs::rename(&tmp, &candidate).map_err(|e| format!("启用运行时失败：{e}"))?;
        if runtime_complete(&candidate) {
            return Ok(Some(candidate));
        }
    }
    Ok(None)
}

fn runtime_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if let Some(found) = ensure_runtime_at(dir)? {
                return Ok(found);
            }
        }
    }
    let resource = app.path().resource_dir().map_err(|e| e.to_string())?;
    if let Some(found) = ensure_runtime_at(&resource)? {
        return Ok(found);
    }
    Err("找不到 runtime 目录或 runtime.zip，请重新安装".into())
}

fn node_bin(dir: &PathBuf) -> PathBuf {
    dir.join("node").join(if cfg!(windows) { "node.exe" } else { "node" })
}

#[tauri::command]
async fn check_runtime(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || check_runtime_blocking(app))
        .await
        .map_err(|e| e.to_string())?
}

fn check_runtime_blocking(app: tauri::AppHandle) -> Result<String, String> {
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
async fn start_local(
    app: tauri::AppHandle,
    portable: bool,
) -> Result<String, String> {
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<RuntimeState>();
        start_local_blocking(&app2, &state, portable)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn start_local_blocking(
    app: &tauri::AppHandle,
    state: &RuntimeState,
    portable: bool,
) -> Result<String, String> {
    let dir = runtime_dir(app)?;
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
async fn deploy_cloud(
    app: tauri::AppHandle,
    host: String,
    password: String,
    domain: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || deploy_blocking(app, host, password, domain))
        .await
        .map_err(|e| e.to_string())?
}

fn deploy_blocking(
    app: tauri::AppHandle,
    host: String,
    password: String,
    domain: Option<String>,
) -> Result<String, String> {
    let dir = runtime_dir(&app)?;
    let node = node_bin(&dir);
    let deploy = dir.join("deploy.mjs");
    if !deploy.exists() {
        return Err("找不到 deploy.mjs，请确认安装包完整".into());
    }
    if host.trim().is_empty() {
        return Err("请填写服务器 IP".into());
    }
    if password.is_empty() {
        return Err("请填写 root 密码".into());
    }

    let mut cmd = Command::new(node);
    cmd.arg(deploy)
        .arg("--host")
        .arg(host.trim())
        .env("EH_SSH_PASSWORD", password);
    if let Some(domain) = domain {
        let domain = domain.trim();
        if !domain.is_empty() {
            cmd.arg("--domain").arg(domain);
        }
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::null());

    let mut child = cmd.spawn().map_err(|e| format!("启动部署进程失败：{e}"))?;
    let stdout = child.stdout.take().ok_or("无法读取部署输出")?;
    let mut url = String::new();

    for line in BufReader::new(stdout).lines() {
        let line = line.map_err(|e| e.to_string())?;
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) else {
            let _ = app.emit("deploy-log", line);
            continue;
        };
        match value["type"].as_str() {
            Some("log") => {
                if let Some(text) = value["line"].as_str() {
                    let _ = app.emit("deploy-log", text);
                }
            }
            Some("error") => {
                if let Some(text) = value["message"].as_str() {
                    let _ = app.emit("deploy-log", text);
                }
            }
            Some("url") => {
                if let Some(text) = value["url"].as_str() {
                    url = text.to_string();
                }
            }
            _ => {}
        }
    }

    let status = child.wait().map_err(|e| e.to_string())?;
    if status.success() && !url.is_empty() {
        Ok(url)
    } else if !url.is_empty() {
        Err(format!("部署未完成，但拿到地址：{url}"))
    } else {
        Err("部署失败，请查看日志".into())
    }
}

#[tauri::command]
fn open_harness(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|e| e.to_string())?;

    if let Some(window) = app.get_webview_window("harness") {
        let _ = window.navigate(parsed);
        let _ = window.show();
        let _ = window.set_focus();
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.hide();
        }
        return Ok(());
    }

    let window = WebviewWindowBuilder::new(&app, "harness", WebviewUrl::External(parsed))
        .title("EasyHarness")
        .inner_size(1280.0, 860.0)
        .min_inner_size(900.0, 600.0)
        .center()
        .focused(true)
        .build()
        .map_err(|e| e.to_string())?;

    if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }

    let app_for_close = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
            if let Some(main) = app_for_close.get_webview_window("main") {
                let _ = main.show();
                let _ = main.set_focus();
            }
        }
    });

    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .manage(RuntimeState(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            check_runtime,
            start_local,
            stop_local,
            open_harness,
            deploy_cloud
        ])
        .run(tauri::generate_context!())
        .expect("EasyHarness 启动失败");
}
