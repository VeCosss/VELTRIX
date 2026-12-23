
mod services;

use services::webview_manager::WebviewManager;
use services::downloads::DownloadManager;
use services::storage::DownloadRecord;
use services::storage::{SavedPage, Storage, Visit};

use std::{
    path::PathBuf,
    process::Command,
    sync::Mutex,
};

use tauri::{
    webview::{NewWindowResponse, WebviewBuilder},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, WebviewUrl,
};

use veltrix_core::{BrowserCore, BrowserSnapshot};

fn webview_error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn page_id(label: &str) -> Option<u64> {
    label.strip_prefix("page-")?.parse().ok()
}


#[tauri::command]
fn restore_browser_session(
    app: AppHandle,
    storage: State<'_, Storage>,
    core: State<'_, Mutex<BrowserCore>>,
) -> Result<BrowserSnapshot, String> {
    let mut saved = storage.load_session()?;

    // One-time migration from the earlier session.json storage format.
    if saved.is_none() {
        if let Ok(data_dir) = app.path().app_data_dir() {
            let legacy_path = data_dir.join("session.json");
            if let Ok(contents) = std::fs::read_to_string(&legacy_path) {
                if let Ok(snapshot) = serde_json::from_str::<BrowserSnapshot>(&contents) {
                    storage.save_session(&snapshot)?;
                    saved = Some(snapshot);
                    let _ = std::fs::rename(&legacy_path, data_dir.join("session.json.migrated"));
                }
            }
        }
    }

    let mut state = core.lock().map_err(|_| "Browser core lock poisoned".to_string())?;
    if let Some(snapshot) = saved {
        state.restore_snapshot(snapshot);
    }
    Ok(state.snapshot())
}

#[tauri::command]
fn list_history(storage: State<'_, Storage>) -> Result<Vec<Visit>, String> {
    storage.list_history()
}

#[tauri::command]
fn add_history_entry(storage: State<'_, Storage>, visit: Visit) -> Result<(), String> {
    storage.add_history(visit)
}

#[tauri::command]
fn clear_history(storage: State<'_, Storage>) -> Result<(), String> {
    storage.clear_history()
}

#[tauri::command]
fn list_bookmarks(storage: State<'_, Storage>) -> Result<Vec<SavedPage>, String> {
    storage.list_bookmarks()
}

#[tauri::command]
fn save_bookmark(storage: State<'_, Storage>, page: SavedPage) -> Result<(), String> {
    storage.save_bookmark(page)
}

#[tauri::command]
fn delete_bookmark(storage: State<'_, Storage>, url: String) -> Result<(), String> {
    storage.delete_bookmark(&url)
}

#[tauri::command]
fn clear_bookmarks(storage: State<'_, Storage>) -> Result<(), String> {
    storage.clear_bookmarks()
}

#[tauri::command]
fn get_setting(storage: State<'_, Storage>, key: String) -> Result<Option<String>, String> {
    storage.get_setting(&key)
}

#[tauri::command]
fn set_setting(storage: State<'_, Storage>, key: String, value: String) -> Result<(), String> {
    storage.set_setting(&key, &value)
}


#[tauri::command]
fn start_download(app:AppHandle, manager:State<'_,DownloadManager>, url:String, destination:String)->Result<String,String>{ manager.start(app,url,destination) }
#[tauri::command]
fn list_downloads(storage:State<'_,Storage>)->Result<Vec<DownloadRecord>,String>{storage.list_downloads()}
#[tauri::command]
fn pause_download(manager:State<'_,DownloadManager>,id:String)->Result<(),String>{manager.pause(&id)}
#[tauri::command]
fn resume_download(manager:State<'_,DownloadManager>,id:String)->Result<(),String>{manager.resume(&id)}
#[tauri::command]
fn cancel_download(manager:State<'_,DownloadManager>,id:String)->Result<(),String>{manager.cancel(&id)}
#[tauri::command]
fn retry_download(app:AppHandle,manager:State<'_,DownloadManager>,storage:State<'_,Storage>,id:String)->Result<String,String>{let item=storage.list_downloads()?.into_iter().find(|d|d.id==id).ok_or("Download not found")?;manager.start(app,item.url,item.destination)}
#[tauri::command]
fn delete_download(storage:State<'_,Storage>,id:String)->Result<(),String>{storage.delete_download(&id)}
#[tauri::command]
fn clear_downloads(storage:State<'_,Storage>)->Result<(),String>{storage.clear_downloads()}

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

#[tauri::command]
fn get_browser_state(
    core: State<'_, Mutex<BrowserCore>>,
) -> Result<BrowserSnapshot, String> {
    let core = core
        .lock()
        .map_err(|_| "Browser core lock poisoned".to_string())?;

    Ok(core.snapshot())
}


#[tauri::command]
fn sync_browser_tabs(
    storage: State<'_, Storage>,
    core: State<'_, Mutex<BrowserCore>>,
    tabs: Vec<veltrix_core::Tab>,
    active_tab: Option<u64>,
) -> Result<(), String> {
    let snapshot = {
        let mut state = core
            .lock()
            .map_err(|_| "Browser core lock poisoned".to_string())?;

        state.sync_tabs(tabs, active_tab);
        state.snapshot()
    };

    storage.save_session(&snapshot)
}


#[tauri::command]
fn set_active_tab(
    core: State<'_, Mutex<BrowserCore>>,
    id: u64,
) -> Result<(), String> {
    let mut core = core
        .lock()
        .map_err(|_| "Browser core lock poisoned".to_string())?;

    core.set_active_tab(id)
        .map_err(|error| error.to_string())
}

/// Creates a native WebView as a child of the main browser window.
#[tauri::command]
async fn create_page_view(
    app: AppHandle,
    manager: State<'_, WebviewManager>,
    core: State<'_, Mutex<BrowserCore>>,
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

    let id = page_id(&label).ok_or("Invalid page ID")?;
    let parsed = url.parse().map_err(webview_error)?;

    let parent = app
        .get_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    manager.reserve(&label)?;

    // Register the tab before creating the WebView so page-load events
    // cannot arrive before the corresponding core entry exists.
    {
        let mut state = core
            .lock()
            .map_err(|_| "Browser core lock poisoned".to_string())?;

        state.upsert_tab(id, "Loading", Some(url.clone()), true);
        let _ = state.set_active_tab(id);
    }

    let load_label = label.clone();
    let title_label = label.clone();
    let popup_source = label.clone();

    let load_app = app.clone();
    let title_app = app.clone();
    let popup_app = app.clone();

    let builder = WebviewBuilder::new(label.clone(), WebviewUrl::External(parsed))
        .on_page_load(move |_webview, payload| {
            let loaded_url = payload.url().as_str().to_string();
            let event = format!("{:?}", payload.event());

            if let Ok(mut state) =
                load_app.state::<Mutex<BrowserCore>>().lock()
            {
                if let Some(id) = page_id(&load_label) {
                    let _ = state.set_tab_url(id, loaded_url.clone());

                    if event == "Finished" {
                        let _ = state.set_tab_loading(id, false);
                    }
                }
            }

            let _ = load_app.emit(
                "veltrix-page-load",
                serde_json::json!({
                    "label": load_label,
                    "url": loaded_url,
                    "event": event
                }),
            );
        })
        .on_document_title_changed(move |_webview, title| {
            if let Ok(mut state) =
                title_app.state::<Mutex<BrowserCore>>().lock()
            {
                if let Some(id) = page_id(&title_label) {
                    let _ = state.set_tab_title(id, title.clone());
                }
            }

            let _ = title_app.emit(
                "veltrix-page-title",
                serde_json::json!({
                    "label": title_label,
                    "title": title
                }),
            );
        })
        .on_new_window(move |url, _features| {
            let _ = popup_app.emit(
                "veltrix-new-tab-request",
                serde_json::json!({
                    "source": popup_source,
                    "url": url.as_str()
                }),
            );

            NewWindowResponse::Deny
        });

    match parent.add_child(
        builder,
        LogicalPosition::new(x, y),
        LogicalSize::new(width.max(1.0), height.max(1.0)),
    ) {
        Ok(_) => Ok(()),
        Err(error) => {
            manager.release(&label);

            if let Ok(mut state) = core.lock() {
                let _ = state.close_tab(id);
            }

            Err(webview_error(error))
        }
    }
}

#[tauri::command]
fn navigate_page(
    app: AppHandle,
    core: State<'_, Mutex<BrowserCore>>,
    label: String,
    url: String,
) -> Result<(), String> {
    let id = page_id(&label).ok_or("Invalid page ID")?;

    let view = app
        .get_webview(&label)
        .ok_or_else(|| "Page view not found".to_string())?;

    let parsed = url.parse().map_err(webview_error)?;
    view.navigate(parsed).map_err(webview_error)?;

    let mut state = core
        .lock()
        .map_err(|_| "Browser core lock poisoned".to_string())?;

    state.set_tab_url(id, url).map_err(|error| error.to_string())?;
    state.set_tab_loading(id, true).map_err(|error| error.to_string())?;

    Ok(())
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
    let view = app
        .get_webview(&label)
        .ok_or_else(|| "Page view not found".to_string())?;

    view.set_position(LogicalPosition::new(x, y))
        .map_err(webview_error)?;

    view.set_size(LogicalSize::new(width.max(1.0), height.max(1.0)))
        .map_err(webview_error)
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
fn close_page(
    app: AppHandle,
    manager: State<'_, WebviewManager>,
    core: State<'_, Mutex<BrowserCore>>,
    label: String,
) -> Result<(), String> {
    let id = page_id(&label).ok_or("Invalid page ID")?;

    if let Some(view) = app.get_webview(&label) {
        view.close().map_err(webview_error)?;
    }

    manager.release(&label);

    let mut state = core
        .lock()
        .map_err(|_| "Browser core lock poisoned".to_string())?;

    if state.tabs().iter().any(|tab| tab.id == id) {
        state.close_tab(id).map_err(|error| error.to_string())?;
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
    let view = app
        .get_webview(&label)
        .ok_or_else(|| "Page view not found".to_string())?;

    view.eval("history.back()").map_err(webview_error)
}

#[tauri::command]
fn forward_page(app: AppHandle, label: String) -> Result<(), String> {
    let view = app
        .get_webview(&label)
        .ok_or_else(|| "Page view not found".to_string())?;

    view.eval("history.forward()").map_err(webview_error)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let database_path = app.path().app_data_dir()?.join("veltrix.sqlite3");
            let storage = Storage::new(&database_path)
                .map_err(|error| std::io::Error::new(std::io::ErrorKind::Other, error))?;
            app.manage(storage);
            Ok(())
        })
        .manage(WebviewManager::default())
        .manage(DownloadManager::default())
        .manage(Mutex::new(BrowserCore::new()))
        .invoke_handler(tauri::generate_handler![
            restore_browser_session,
            list_history,
            add_history_entry,
            clear_history,
            list_bookmarks,
            save_bookmark,
            delete_bookmark,
            clear_bookmarks,
            get_setting,
            set_setting,
            engine_status,
            open_downloads_folder,
            start_download, list_downloads, pause_download, resume_download, cancel_download, retry_download, delete_download, clear_downloads,
            inspect_html,
            get_browser_state,
            sync_browser_tabs,
            set_active_tab,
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
