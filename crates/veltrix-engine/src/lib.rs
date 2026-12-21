//! Early independent HTML inspection prototype.
//! This is deliberately not advertised as a complete HTML5 parser or renderer.

use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum EngineError {
    #[error("HTML input is too large (limit: {limit} bytes)")]
    InputTooLarge { limit: usize },
}

#[derive(Debug, Clone, Serialize)]
pub struct DocumentSummary {
    pub bytes: usize,
    pub elements: usize,
    pub text_characters: usize,
    pub title: Option<String>,
    pub tags: Vec<String>,
}

pub fn inspect_html(source: &str) -> Result<DocumentSummary, EngineError> {
    const MAX_INPUT: usize = 2 * 1024 * 1024;
    if source.len() > MAX_INPUT {
        return Err(EngineError::InputTooLarge { limit: MAX_INPUT });
    }

    let mut elements = 0usize;
    let mut tags = Vec::new();
    let mut title = None;
    let mut in_title = false;
    let mut title_text = String::new();
    let mut text_characters = 0usize;
    let mut in_tag = false;
    let mut token = String::new();

    for ch in source.chars() {
        if ch == '<' {
            if !in_tag {
                in_tag = true;
                token.clear();
            } else {
                text_characters += 1;
            }
        } else if ch == '>' && in_tag {
            in_tag = false;
            let name = token.trim().trim_start_matches('/').split_whitespace()
                .next().unwrap_or("").trim_end_matches('/');
            let name = name.to_ascii_lowercase();
            if !name.is_empty() && !token.trim_start().starts_with('!') && !token.trim_start().starts_with('?') {
                if !token.trim_start().starts_with('/') {
                    elements += 1;
                    if tags.len() < 64 && !tags.iter().any(|tag| tag == &name) {
                        tags.push(name.clone());
                    }
                    if name == "title" { in_title = true; }
                } else if name == "title" {
                    in_title = false;
                    let cleaned = title_text.split_whitespace().collect::<Vec<_>>().join(" ");
                    if !cleaned.is_empty() { title = Some(cleaned); }
                }
            }
        } else if in_tag {
            token.push(ch);
        } else {
            text_characters += 1;
            if in_title { title_text.push(ch); }
        }
    }

    Ok(DocumentSummary { bytes: source.len(), elements, text_characters, title, tags })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_basic_summary() {
        let result = inspect_html("<html><head><title>Hello</title></head><body><p>World</p></body></html>").unwrap();
        assert_eq!(result.title.as_deref(), Some("Hello"));
        assert!(result.elements >= 5);
        assert!(result.tags.contains(&"p".to_string()));
    }
}
