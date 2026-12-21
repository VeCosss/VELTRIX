use std::{path::PathBuf, process::Command};
use tauri::{
    webview::{NewWindowResponse, WebviewBuilder},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow,
};

fn webview_error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[tauri::command]
fn open_downloads_folder() -> Result<(), String> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .ok_or_else(|| "Could not locate the user home directory".to_string())?;
    let downloads = PathBuf::from(home).join("Downloads");
    std::fs::create_dir_all(&downloads).map_err(webview_error)?;

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut cmd = Command::new("explorer.exe");
        cmd.arg(&downloads);
        cmd
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut cmd = Command::new("open");
        cmd.arg(&downloads);
        cmd
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut cmd = Command::new("xdg-open");
        cmd.arg(&downloads);
        cmd
    };

    command.spawn().map(|_| ()).map_err(webview_error)
}

#[tauri::command]
fn engine_status() -> String {
    "VELTRIX browser shell online — native WebView2".to_string()
}

#[tauri::command]
fn inspect_html(source: String) -> Result<veltrix_engine::DocumentSummary, String> {
    veltrix_engine::inspect_html(&source).map_err(|error| error.to_string())
}

/// WebView2 creation must not run inside a synchronous Tauri command on Windows:
/// WebView2 can deadlock while it initializes. Keep this command async.
#[tauri::command]
async fn create_page_view(
    window: WebviewWindow,
    label: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if !label.starts_with("page-")
        || !label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err("Invalid page WebView label".into());
    }

    let parsed = url.parse().map_err(webview_error)?;
    let app = window.app_handle().clone();
    let load_label = label.clone();
    let title_label = label.clone();
    let popup_source = label.clone();
    let event_app = app.clone();

    let builder = WebviewBuilder::new(label, WebviewUrl::External(parsed))
        .on_page_load(move |_webview, payload| {
            let _ = event_app.emit(
                "veltrix-page-load",
                serde_json::json!({
                    "label": load_label,
                    "url": payload.url().as_str(),
                    "event": format!("{:?}", payload.event())
                }),
            );
        })
        .on_document_title_changed({
            let title_app = app.clone();
            move |_webview, title| {
                let _ = title_app.emit(
                    "veltrix-page-title",
                    serde_json::json!({ "label": title_label, "title": title }),
                );
            }
        })
        .on_new_window({
            let popup_app = app.clone();
            move |url, _features| {
                let _ = popup_app.emit(
                    "veltrix-new-tab-request",
                    serde_json::json!({
                        "source": popup_source,
                        "url": url.as_str()
                    }),
                );
                NewWindowResponse::Deny
            }
        });

    let parent = app
        .get_window(window.label())
        .ok_or_else(|| "Main window not found".to_string())?;

    parent
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(width.max(1.0), height.max(1.0)),
        )
        .map(|_| ())
        .map_err(webview_error)
}

#[tauri::command]
fn navigate_page(app: AppHandle, label: String, url: String) -> Result<(), String> {
    let view = app.get_webview(&label).ok_or_else(|| "Page view not found".to_string())?;
    let parsed = url.parse().map_err(webview_error)?;
    view.navigate(parsed).map_err(webview_error)
}

#[tauri::command]
fn set_page_bounds(
    app: AppHandle,
    label: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let view = app.get_webview(&label).ok_or_else(|| "Page view not found".to_string())?;
    view.set_position(LogicalPosition::new(x, y)).map_err(webview_error)?;
    view.set_size(LogicalSize::new(width.max(1.0), height.max(1.0))).map_err(webview_error)
}

#[tauri::command]
fn show_page(app: AppHandle, label: String) -> Result<(), String> {
    app.get_webview(&label)
        .ok_or_else(|| "Page view not found".to_string())?
        .show()
        .map_err(webview_error)
}

#[tauri::command]
fn hide_page(app: AppHandle, label: String) -> Result<(), String> {
    app.get_webview(&label)
        .ok_or_else(|| "Page view not found".to_string())?
        .hide()
        .map_err(webview_error)
}

#[tauri::command]
fn close_page(app: AppHandle, label: String) -> Result<(), String> {
    if let Some(view) = app.get_webview(&label) {
        view.close().map_err(webview_error)?;
    }
    Ok(())
}

#[tauri::command]
fn reload_page(app: AppHandle, label: String) -> Result<(), String> {
    app.get_webview(&label)
        .ok_or_else(|| "Page view not found".to_string())?
        .reload()
        .map_err(webview_error)
}

#[tauri::command]
fn back_page(app: AppHandle, label: String) -> Result<(), String> {
    let view = app.get_webview(&label).ok_or_else(|| "Page view not found".to_string())?;
    view.eval("history.back()").map_err(webview_error)
}

#[tauri::command]
fn forward_page(app: AppHandle, label: String) -> Result<(), String> {
    let view = app.get_webview(&label).ok_or_else(|| "Page view not found".to_string())?;
    view.eval("history.forward()").map_err(webview_error)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            engine_status,
            open_downloads_folder,
            inspect_html,
            create_page_view,
            navigate_page,
            set_page_bounds,
            show_page,
            hide_page,
            close_page,
            reload_page,
            back_page,
            forward_page
        ])
        .run(tauri::generate_context!())
        .expect("error while running VELTRIX Browser");
}
