use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Tab {
    pub id: u64,
    pub title: String,
    pub url: Option<String>,
    pub loading: bool,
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
        Self { tabs: Vec::new(), active_tab: None, next_id: 1 }
    }

    pub fn create_tab(&mut self) -> &Tab {
        let id = self.next_id;
        self.next_id += 1;
        self.tabs.push(Tab {
            id,
            title: "New Tab".into(),
            url: None,
            loading: false,
        });
        self.active_tab = Some(id);
        self.tabs.last().expect("tab was just inserted")
    }

    pub fn close_tab(&mut self, id: u64) -> Result<(), CoreError> {
        let index = self.tabs.iter().position(|tab| tab.id == id)
            .ok_or(CoreError::TabNotFound(id))?;
        self.tabs.remove(index);
        if self.active_tab == Some(id) {
            self.active_tab = self.tabs.last().map(|tab| tab.id);
        }
        Ok(())
    }

    pub fn navigate(&mut self, id: u64, url: impl Into<String>) -> Result<(), CoreError> {
        let tab = self.tabs.iter_mut().find(|tab| tab.id == id)
            .ok_or(CoreError::TabNotFound(id))?;
        let url = url.into();
        tab.title = url.clone();
        tab.url = Some(url);
        tab.loading = false;
        Ok(())
    }

    pub fn tabs(&self) -> &[Tab] { &self.tabs }
    pub fn active_tab(&self) -> Option<u64> { self.active_tab }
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
}
