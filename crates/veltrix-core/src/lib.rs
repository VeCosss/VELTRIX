
use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Tab {
    pub id: u64,
    pub title: String,
    pub url: Option<String>,
    pub loading: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrowserSnapshot {
    pub tabs: Vec<Tab>,
    pub active_tab: Option<u64>,
}

#[derive(Debug, Default)]
pub struct BrowserCore {
    tabs: Vec<Tab>,
    active_tab: Option<u64>,
    next_id: u64,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CoreError {
    #[error("tab not found: {0}")]
    TabNotFound(u64),
}

impl BrowserCore {
    pub fn new() -> Self {
        Self {
            tabs: Vec::new(),
            active_tab: None,
            next_id: 1,
        }
    }

    pub fn create_tab(&mut self) -> &Tab {
        let id = self.next_id.max(1);
        self.next_id = id.saturating_add(1);

        self.upsert_tab(id, "New Tab", None, false);
        self.tabs.last().expect("tab was just inserted")
    }

    pub fn upsert_tab(
        &mut self,
        id: u64,
        title: impl Into<String>,
        url: Option<String>,
        loading: bool,
    ) {
        let title = title.into();

        if let Some(tab) = self.tabs.iter_mut().find(|tab| tab.id == id) {
            tab.title = title;
            tab.url = url;
            tab.loading = loading;
        } else {
            self.tabs.push(Tab {
                id,
                title,
                url,
                loading,
            });
        }

        self.next_id = self.next_id.max(id.saturating_add(1));

        if self.active_tab.is_none() {
            self.active_tab = Some(id);
        }
    }

    pub fn close_tab(&mut self, id: u64) -> Result<(), CoreError> {
        let index = self.tabs
            .iter()
            .position(|tab| tab.id == id)
            .ok_or(CoreError::TabNotFound(id))?;

        self.tabs.remove(index);

        if self.active_tab == Some(id) {
            self.active_tab = self.tabs.last().map(|tab| tab.id);
        }

        Ok(())
    }

    pub fn set_active_tab(&mut self, id: u64) -> Result<(), CoreError> {
        if !self.tabs.iter().any(|tab| tab.id == id) {
            return Err(CoreError::TabNotFound(id));
        }

        self.active_tab = Some(id);
        Ok(())
    }

    pub fn set_tab_url(
        &mut self,
        id: u64,
        url: String,
    ) -> Result<(), CoreError> {
        let tab = self.tabs
            .iter_mut()
            .find(|tab| tab.id == id)
            .ok_or(CoreError::TabNotFound(id))?;

        tab.url = Some(url);
        Ok(())
    }

    pub fn set_tab_title(
        &mut self,
        id: u64,
        title: String,
    ) -> Result<(), CoreError> {
        let tab = self.tabs
            .iter_mut()
            .find(|tab| tab.id == id)
            .ok_or(CoreError::TabNotFound(id))?;

        tab.title = title;
        Ok(())
    }

    pub fn set_tab_loading(
        &mut self,
        id: u64,
        loading: bool,
    ) -> Result<(), CoreError> {
        let tab = self.tabs
            .iter_mut()
            .find(|tab| tab.id == id)
            .ok_or(CoreError::TabNotFound(id))?;

        tab.loading = loading;
        Ok(())
    }

    pub fn tabs(&self) -> &[Tab] {
        &self.tabs
    }

    pub fn active_tab(&self) -> Option<u64> {
        self.active_tab
    }

    pub fn snapshot(&self) -> BrowserSnapshot {
        BrowserSnapshot {
            tabs: self.tabs.clone(),
            active_tab: self.active_tab,
        }
    }

    pub fn sync_tabs(
        &mut self,
        tabs: Vec<Tab>,
        active_tab: Option<u64>,
    ) {
        self.tabs = tabs;

        self.next_id = self.tabs
            .iter()
            .map(|tab| tab.id.saturating_add(1))
            .max()
            .unwrap_or(1);

        self.active_tab = active_tab.filter(|id| {
            self.tabs.iter().any(|tab| tab.id == *id)
        });

        if self.active_tab.is_none() {
            self.active_tab = self.tabs.last().map(|tab| tab.id);
        }
    }

    /// Restores a previously saved browser session.
    /// Loading flags are reset because native WebViews are recreated.
    pub fn restore_snapshot(&mut self, snapshot: BrowserSnapshot) {
        let tabs = snapshot.tabs
            .into_iter()
            .map(|mut tab| {
                tab.loading = false;
                tab
            })
            .collect();

        self.sync_tabs(tabs, snapshot.active_tab);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_and_closes_tabs() {
        let mut core = BrowserCore::new();

        let first = core.create_tab().id;
        let second = core.create_tab().id;

        assert_eq!(core.tabs().len(), 2);

        core.close_tab(second).unwrap();

        assert_eq!(core.active_tab(), Some(first));
    }

    #[test]
    fn syncs_frontend_tab_ids() {
        let mut core = BrowserCore::new();

        core.upsert_tab(
            42,
            "Example",
            Some("https://example.com".into()),
            true,
        );

        assert_eq!(core.tabs().len(), 1);
        assert_eq!(core.tabs()[0].id, 42);
        assert_eq!(core.tabs()[0].title, "Example");
        assert_eq!(
            core.tabs()[0].url.as_deref(),
            Some("https://example.com")
        );
        assert!(core.tabs()[0].loading);
    }

    #[test]
    fn changes_active_tab() {
        let mut core = BrowserCore::new();

        core.upsert_tab(10, "First", None, false);
        core.upsert_tab(20, "Second", None, false);

        core.set_active_tab(20).unwrap();

        assert_eq!(core.active_tab(), Some(20));
    }

    #[test]
    fn restores_session_and_resets_loading() {
        let mut core = BrowserCore::new();

        core.restore_snapshot(BrowserSnapshot {
            tabs: vec![
                Tab {
                    id: 5,
                    title: "Example".into(),
                    url: Some("https://example.com".into()),
                    loading: true,
                },
                Tab {
                    id: 8,
                    title: "New Tab".into(),
                    url: None,
                    loading: false,
                },
            ],
            active_tab: Some(5),
        });

        assert_eq!(core.tabs().len(), 2);
        assert_eq!(core.active_tab(), Some(5));
        assert!(!core.tabs()[0].loading);
    }
}
