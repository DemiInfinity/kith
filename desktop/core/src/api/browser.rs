//! Parent browser settings. The server owns the category catalogue and each band's defaults.
use super::enc;
use crate::http::{Client, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Age {
    pub birth_year: i32,
    pub birth_month: i32,
    pub band: String,
}

impl Default for Age {
    fn default() -> Self {
        Self { birth_year: 0, birth_month: 0, band: "auto".into() }
    }
}

impl Age {
    pub fn effective(&self, year: i32, month: i32) -> &str {
        if self.band != "auto" {
            return &self.band;
        }
        if self.birth_year == 0 {
            return "";
        }
        let years = year - self.birth_year - i32::from(month < self.birth_month);
        match years {
            ..=10 => "8-10",
            11..=12 => "11-12",
            13..=15 => "13-15",
            _ => "16-17",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ExtraList {
    pub url: String,
    pub category: String,
}

#[derive(Deserialize)]
pub struct Category {
    pub key: String,
    pub label: String,
    pub tier: String,
}

#[derive(Deserialize)]
pub struct Bands {
    pub categories: Vec<Category>,
    pub defaults: BTreeMap<String, Vec<String>>,
}

impl Bands {
    pub fn categories_for(&self, band: &str) -> Vec<String> {
        self.categories.iter()
            .filter(|c| c.tier == "primary" || self.defaults.get(band).is_none_or(|keys| keys.contains(&c.key)))
            .map(|c| c.key.clone()).collect()
    }
}

pub fn bands(client: &Client) -> Result<Bands> {
    client.get("/api/parent/browser/bands")
}

#[derive(Deserialize)]
struct Verdict {
    blocked: bool,
    host: String,
    why: String,
    label: Option<String>,
}

pub fn test_site(client: &Client, site: &str) -> Result<String> {
    let result: Verdict = client.get(&format!("/api/parent/browser/test?site={}", enc(site)))?;
    let status = if result.blocked { "Blocked" } else { "Allowed" };
    let category = result.label.map(|label| format!(" · {label}")).unwrap_or_default();
    Ok(format!("{status} · {}{category}\n{}", result.host, result.why))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn age_band_changes_in_the_birth_month_and_a_manual_band_wins() {
        let mut age = Age { birth_year: 2013, birth_month: 8, ..Default::default() };
        assert_eq!(age.effective(2026, 7), "11-12");
        assert_eq!(age.effective(2026, 8), "13-15");
        age.band = "8-10".into();
        assert_eq!(age.effective(2026, 8), "8-10");
        assert_eq!(Age::default().effective(2026, 8), "");
    }

    #[test]
    fn primary_categories_stay_on_and_an_unknown_band_blocks_all() {
        let bands: Bands = serde_json::from_str(r#"{"categories":[{"key":"adult","label":"Adult","tier":"primary"},{"key":"social","label":"Social","tier":"priority"}],"defaults":{"13-15":[]}}"#).unwrap();
        assert_eq!(bands.categories_for("13-15"), ["adult"]);
        assert_eq!(bands.categories_for(""), ["adult", "social"]);
    }
}
