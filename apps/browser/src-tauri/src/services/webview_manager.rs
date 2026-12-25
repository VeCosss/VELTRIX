
use std::collections::HashSet;
use std::sync::Mutex;

#[derive(Default)]
pub struct WebviewManager {
    views: Mutex<HashSet<String>>,
}

impl WebviewManager {
    /// Reserves a label before creating a native WebView.
    /// This also prevents concurrent duplicate creation.
    pub fn reserve(&self, label: &str) -> Result<(), String> {
        let mut views = self.views
            .lock()
            .map_err(|_| "WebView manager lock poisoned".to_string())?;

        if !views.insert(label.to_string()) {
            return Err(format!("WebView already exists: {label}"));
        }

        Ok(())
    }

    pub fn release(&self, label: &str) {
        if let Ok(mut views) = self.views.lock() {
            views.remove(label);
        }
    }

    pub fn contains(&self, label: &str) -> bool {
        self.views
            .lock()
            .map(|views| views.contains(label))
            .unwrap_or(false)
    }

    pub fn count(&self) -> usize {
        self.views
            .lock()
            .map(|views| views.len())
            .unwrap_or(0)
    }
}
