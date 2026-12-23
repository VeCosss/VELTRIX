
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Condvar, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use super::storage::{DownloadRecord, Storage};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferView {
    pub id: String,
    pub url: String,
    pub file_name: String,
    pub destination: String,
    pub status: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub speed: u64,
    pub remaining_seconds: Option<u64>,
    pub error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

struct Control {
    paused: Mutex<bool>,
    wake: Condvar,
    cancelled: AtomicBool,
}

#[derive(Default)]
pub struct DownloadManager {
    controls: Mutex<HashMap<String, Arc<Control>>>,
}

impl DownloadManager {
    pub fn start(
        &self,
        app: AppHandle,
        url: String,
        destination: String,
    ) -> Result<String, String> {
        let parsed = reqwest::Url::parse(&url).map_err(|e| e.to_string())?;

        if !matches!(parsed.scheme(), "http" | "https") {
            return Err("Only HTTP(S) downloads are supported".into());
        }

        let file_name = parsed
            .path_segments()
            .and_then(|mut s| s.next_back())
            .filter(|s| !s.is_empty())
            .unwrap_or("download.bin")
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || ".-_".contains(*c))
            .collect::<String>();

        let file_name = if file_name.is_empty() {
            "download.bin".to_string()
        } else {
            file_name
        };

        let destination = if destination.trim().is_empty() {
            let home = std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .ok_or("Could not locate home directory")?;

            PathBuf::from(home)
                .join("Downloads")
                .to_string_lossy()
                .to_string()
        } else {
            destination
        };

        let mut path = PathBuf::from(&destination);

        if destination.ends_with('/')
            || destination.ends_with('\\')
            || path.is_dir()
        {
            path.push(&file_name);
        }

        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }

        let id = format!("vx-{}-{}", now_ms(), std::process::id());

        let ctl = Arc::new(Control {
            paused: Mutex::new(false),
            wake: Condvar::new(),
            cancelled: AtomicBool::new(false),
        });

        self.controls
            .lock()
            .map_err(|_| "Download manager lock poisoned")?
            .insert(id.clone(), ctl.clone());

        app.state::<Storage>().upsert_download(
            &DownloadRecord::new(
                &id,
                &url,
                &file_name,
                &path.to_string_lossy(),
                "queued",
            ),
        )?;

        let worker_id = id.clone();

        thread::spawn(move || {
            worker(app, worker_id, url, path, ctl);
        });

        Ok(id)
    }

    fn control(&self, id: &str) -> Result<Arc<Control>, String> {
        self.controls
            .lock()
            .map_err(|_| "lock poisoned".to_string())?
            .get(id)
            .cloned()
            .ok_or_else(|| "Transfer is not active".into())
    }

    pub fn pause(&self, id: &str) -> Result<(), String> {
        *self.control(id)?
            .paused
            .lock()
            .map_err(|_| "lock poisoned")? = true;

        Ok(())
    }

    pub fn resume(&self, id: &str) -> Result<(), String> {
        let control = self.control(id)?;

        *control
            .paused
            .lock()
            .map_err(|_| "lock poisoned")? = false;

        control.wake.notify_all();

        Ok(())
    }

    pub fn cancel(&self, id: &str) -> Result<(), String> {
        let control = self.control(id)?;

        control.cancelled.store(true, Ordering::SeqCst);
        control.wake.notify_all();

        Ok(())
    }
}

fn worker(
    app: AppHandle,
    id: String,
    url: String,
    path: PathBuf,
    ctl: Arc<Control>,
) {
    let mut downloaded = fs::metadata(&path)
        .map(|metadata| metadata.len())
        .unwrap_or(0);

    loop {
        if ctl.cancelled.load(Ordering::SeqCst) {
            finish(&app, &id, "cancelled", downloaded, None, None);
            return;
        }

        if let Ok(mut paused) = ctl.paused.lock() {
            while *paused && !ctl.cancelled.load(Ordering::SeqCst) {
                paused = ctl.wake.wait(paused).unwrap();
            }
        }

        if ctl.cancelled.load(Ordering::SeqCst) {
            finish(&app, &id, "cancelled", downloaded, None, None);
            return;
        }

        let client = match reqwest::blocking::Client::builder()
            .user_agent("VELTRIX Browser/0.2")
            .build()
        {
            Ok(client) => client,
            Err(error) => {
                finish(
                    &app,
                    &id,
                    "failed",
                    downloaded,
                    None,
                    Some(error.to_string()),
                );
                return;
            }
        };

        let mut request = client.get(&url);

        if downloaded > 0 {
            request = request.header(
                reqwest::header::RANGE,
                format!("bytes={}-", downloaded),
            );
        }

        let mut response = match request.send() {
            Ok(response) => response,
            Err(error) => {
                finish(
                    &app,
                    &id,
                    "failed",
                    downloaded,
                    None,
                    Some(error.to_string()),
                );
                return;
            }
        };

        if !response.status().is_success()
            && response.status() != reqwest::StatusCode::PARTIAL_CONTENT
        {
            finish(
                &app,
                &id,
                "failed",
                downloaded,
                None,
                Some(format!("HTTP {}", response.status())),
            );
            return;
        }

        if downloaded > 0
            && response.status() != reqwest::StatusCode::PARTIAL_CONTENT
        {
            downloaded = 0;
            let _ = fs::remove_file(&path);
        }

        let total = response
            .content_length()
            .map(|length| length + downloaded);

        let mut file = match OpenOptions::new()
            .create(true)
            .write(true)
            .append(downloaded > 0)
            .truncate(downloaded == 0)
            .open(&path)
        {
            Ok(file) => file,
            Err(error) => {
                finish(
                    &app,
                    &id,
                    "failed",
                    downloaded,
                    total,
                    Some(error.to_string()),
                );
                return;
            }
        };

        let _ = emit(
            &app,
            &id,
            "running",
            downloaded,
            total,
            0,
            None,
        );

        let (mut last, mut last_bytes) = (Instant::now(), downloaded);
        let mut buffer = [0u8; 65536];

        loop {
            if ctl.cancelled.load(Ordering::SeqCst) {
                let _ = file.flush();

                finish(
                    &app,
                    &id,
                    "cancelled",
                    downloaded,
                    total,
                    None,
                );

                return;
            }

            if let Ok(mut paused) = ctl.paused.lock() {
                if *paused {
                    let _ = file.flush();

                    let _ = emit(
                        &app,
                        &id,
                        "paused",
                        downloaded,
                        total,
                        0,
                        None,
                    );

                    while *paused && !ctl.cancelled.load(Ordering::SeqCst) {
                        paused = ctl.wake.wait(paused).unwrap();
                    }

                    drop(paused);
                    break;
                }
            }

            match response.read(&mut buffer) {
                Ok(0) => {
                    let _ = file.flush();

                    finish(
                        &app,
                        &id,
                        "completed",
                        downloaded,
                        total,
                        None,
                    );

                    return;
                }

                Ok(size) => {
                    if let Err(error) = file.write_all(&buffer[..size]) {
                        finish(
                            &app,
                            &id,
                            "failed",
                            downloaded,
                            total,
                            Some(error.to_string()),
                        );

                        return;
                    }

                    downloaded += size as u64;

                    if last.elapsed() >= Duration::from_millis(500) {
                        let elapsed = last.elapsed().as_secs_f64();

                        let speed = if elapsed > 0.0 {
                            ((downloaded - last_bytes) as f64 / elapsed) as u64
                        } else {
                            0
                        };

                        let remaining = total.and_then(|total_size| {
                            if speed > 0 {
                                Some(
                                    total_size.saturating_sub(downloaded) / speed,
                                )
                            } else {
                                None
                            }
                        });

                        let _ = emit(
                            &app,
                            &id,
                            "running",
                            downloaded,
                            total,
                            speed,
                            remaining,
                        );

                        last = Instant::now();
                        last_bytes = downloaded;
                    }
                }

                Err(error) => {
                    finish(
                        &app,
                        &id,
                        "failed",
                        downloaded,
                        total,
                        Some(error.to_string()),
                    );

                    return;
                }
            }
        }
    }
}

fn emit(
    app: &AppHandle,
    id: &str,
    status: &str,
    downloaded: u64,
    total: Option<u64>,
    speed: u64,
    remaining: Option<u64>,
) -> Result<(), String> {
    let storage = app.state::<Storage>();

    let _ = storage.update_download_progress(
        id,
        status,
        downloaded,
        total,
        speed,
        None,
    );

    app.emit(
        "veltrix://download-progress",
        serde_json::json!({
            "id": id,
            "status": status,
            "downloaded": downloaded,
            "total": total,
            "speed": speed,
            "remainingSeconds": remaining,
            "error": null
        }),
    )
    .map_err(|error| error.to_string())
}

fn finish(
    app: &AppHandle,
    id: &str,
    status: &str,
    downloaded: u64,
    total: Option<u64>,
    error: Option<String>,
) {
    let storage = app.state::<Storage>();

    let _ = storage.update_download_progress(
        id,
        status,
        downloaded,
        total,
        0,
        error.clone(),
    );

    let _ = app.emit(
        "veltrix://download-progress",
        serde_json::json!({
            "id": id,
            "status": status,
            "downloaded": downloaded,
            "total": total,
            "speed": 0,
            "remainingSeconds": null,
            "error": error
        }),
    );
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
