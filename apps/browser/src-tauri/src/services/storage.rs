use std::{path::Path, sync::Mutex};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use veltrix_core::BrowserSnapshot;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Visit {
    pub title: String,
    pub url: String,
    pub visited_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedPage {
    pub title: String,
    pub url: String,
    pub saved_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct DownloadRecord { pub id:String,pub url:String,pub file_name:String,pub destination:String,pub status:String,pub downloaded:u64,pub total:Option<u64>,pub speed:u64,pub error:Option<String>,pub created_at:i64,pub updated_at:i64 }
impl DownloadRecord { pub fn new(id:&str,url:&str,file_name:&str,destination:&str,status:&str)->Self { let now=chrono_unix_ms(); Self{id:id.into(),url:url.into(),file_name:file_name.into(),destination:destination.into(),status:status.into(),downloaded:0,total:None,speed:0,error:None,created_at:now,updated_at:now} } }

pub struct Storage {
    connection: Mutex<Connection>,
}

impl Storage {
    pub fn new(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let connection = Connection::open(path).map_err(|e| e.to_string())?;
        connection.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                url TEXT NOT NULL,
                visited_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_history_visited_at ON history(visited_at DESC);
             CREATE TABLE IF NOT EXISTS bookmarks (
                url TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                saved_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS browser_session (
                id INTEGER PRIMARY KEY CHECK (id = 1), snapshot TEXT NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS downloads (
                id TEXT PRIMARY KEY, url TEXT NOT NULL, file_name TEXT NOT NULL, destination TEXT NOT NULL,
                status TEXT NOT NULL, downloaded INTEGER NOT NULL DEFAULT 0, total INTEGER, speed INTEGER NOT NULL DEFAULT 0,
                error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_downloads_created ON downloads(created_at DESC);"
        ).map_err(|e| e.to_string())?;
        Ok(Self { connection: Mutex::new(connection) })
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
        self.connection.lock().map_err(|_| "Storage database lock poisoned".to_string())
    }

    pub fn list_history(&self) -> Result<Vec<Visit>, String> {
        let connection = self.lock()?;
        let mut statement = connection.prepare(
            "SELECT title, url, visited_at FROM history ORDER BY visited_at DESC, id DESC LIMIT 500"
        ).map_err(|e| e.to_string())?;
        let rows = statement.query_map([], |row| Ok(Visit {
            title: row.get(0)?, url: row.get(1)?, visited_at: row.get(2)?,
        })).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn add_history(&self, visit: Visit) -> Result<(), String> {
        let connection = self.lock()?;
        connection.execute(
            "INSERT INTO history(title, url, visited_at) VALUES (?1, ?2, ?3)",
            params![visit.title, visit.url, visit.visited_at],
        ).map_err(|e| e.to_string())?;
        connection.execute(
            "DELETE FROM history WHERE id NOT IN
             (SELECT id FROM history ORDER BY visited_at DESC, id DESC LIMIT 500)",
            [],
        ).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn clear_history(&self) -> Result<(), String> {
        self.lock()?.execute("DELETE FROM history", []).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_bookmarks(&self) -> Result<Vec<SavedPage>, String> {
        let connection = self.lock()?;
        let mut statement = connection.prepare(
            "SELECT title, url, saved_at FROM bookmarks ORDER BY saved_at DESC"
        ).map_err(|e| e.to_string())?;
        let rows = statement.query_map([], |row| Ok(SavedPage {
            title: row.get(0)?, url: row.get(1)?, saved_at: row.get(2)?,
        })).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn save_bookmark(&self, page: SavedPage) -> Result<(), String> {
        self.lock()?.execute(
            "INSERT INTO bookmarks(title, url, saved_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(url) DO UPDATE SET title=excluded.title, saved_at=excluded.saved_at",
            params![page.title, page.url, page.saved_at],
        ).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_bookmark(&self, url: &str) -> Result<(), String> {
        self.lock()?.execute("DELETE FROM bookmarks WHERE url=?1", [url]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn clear_bookmarks(&self) -> Result<(), String> {
        self.lock()?.execute("DELETE FROM bookmarks", []).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        self.lock()?.query_row("SELECT value FROM settings WHERE key=?1", [key], |row| row.get(0))
            .optional().map_err(|e| e.to_string())
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        self.lock()?.execute(
            "INSERT INTO settings(key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![key, value],
        ).map_err(|e| e.to_string())?;
        Ok(())
    }


    pub fn upsert_download(&self, d:&DownloadRecord)->Result<(),String>{
        self.lock()?.execute("INSERT INTO downloads(id,url,file_name,destination,status,downloaded,total,speed,error,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11) ON CONFLICT(id) DO UPDATE SET status=excluded.status,downloaded=excluded.downloaded,total=excluded.total,speed=excluded.speed,error=excluded.error,updated_at=excluded.updated_at",params![d.id,d.url,d.file_name,d.destination,d.status,d.downloaded,d.total,d.speed,d.error,d.created_at,d.updated_at]).map_err(|e|e.to_string())?; Ok(())
    }
    pub fn update_download_progress(&self,id:&str,status:&str,downloaded:u64,total:Option<u64>,speed:u64,error:Option<String>)->Result<(),String>{
        self.lock()?.execute("UPDATE downloads SET status=?2,downloaded=?3,total=COALESCE(?4,total),speed=?5,error=?6,updated_at=?7 WHERE id=?1",params![id,status,downloaded,total,speed,error,chrono_unix_ms()]).map_err(|e|e.to_string())?;Ok(())
    }
    pub fn list_downloads(&self)->Result<Vec<DownloadRecord>,String>{
        let c=self.lock()?;let mut q=c.prepare("SELECT id,url,file_name,destination,status,downloaded,total,speed,error,created_at,updated_at FROM downloads ORDER BY created_at DESC LIMIT 1000").map_err(|e|e.to_string())?;
        let rows=q.query_map([],|r|Ok(DownloadRecord{id:r.get(0)?,url:r.get(1)?,file_name:r.get(2)?,destination:r.get(3)?,status:r.get(4)?,downloaded:r.get(5)?,total:r.get(6)?,speed:r.get(7)?,error:r.get(8)?,created_at:r.get(9)?,updated_at:r.get(10)?})).map_err(|e|e.to_string())?;rows.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())
    }
    pub fn delete_download(&self,id:&str)->Result<(),String>{self.lock()?.execute("DELETE FROM downloads WHERE id=?1",[id]).map_err(|e|e.to_string())?;Ok(())}
    pub fn clear_downloads(&self)->Result<(),String>{self.lock()?.execute("DELETE FROM downloads",[]).map_err(|e|e.to_string())?;Ok(())}

    pub fn load_session(&self) -> Result<Option<BrowserSnapshot>, String> {
        let json: Option<String> = self.lock()?.query_row(
            "SELECT snapshot FROM browser_session WHERE id=1", [], |row| row.get(0)
        ).optional().map_err(|e| e.to_string())?;
        json.map(|value| serde_json::from_str(&value).map_err(|e| e.to_string())).transpose()
    }

    pub fn save_session(&self, snapshot: &BrowserSnapshot) -> Result<(), String> {
        let json = serde_json::to_string(snapshot).map_err(|e| e.to_string())?;
        self.lock()?.execute(
            "INSERT INTO browser_session(id, snapshot, updated_at) VALUES (1, ?1, ?2)
             ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot, updated_at=excluded.updated_at",
            params![json, chrono_unix_ms()],
        ).map_err(|e| e.to_string())?;
        Ok(())
    }
}

fn chrono_unix_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64).unwrap_or_default()
}
