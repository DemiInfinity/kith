//! The session token in the login Keychain: a generic password, service = the bundle id, account =
//! `session:<server>`. Never written anywhere else, never logged.

use super::SecureStore;

pub struct Keychain {
    service: String,
}

impl Keychain {
    pub fn new(service: &str) -> Keychain {
        Keychain { service: service.to_string() }
    }
}

#[cfg(target_os = "macos")]
impl SecureStore for Keychain {
    fn get(&self, key: &str) -> Option<String> {
        let b = security_framework::passwords::get_generic_password(&self.service, key).ok()?;
        String::from_utf8(b).ok()
    }
    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        security_framework::passwords::set_generic_password(&self.service, key, value.as_bytes()).map_err(|e| e.to_string())
    }
    fn delete(&self, key: &str) {
        let _ = security_framework::passwords::delete_generic_password(&self.service, key);
    }
}

/// Other platforms (CI on Linux, a future Windows build): not stored between launches.
#[cfg(not(target_os = "macos"))]
impl SecureStore for Keychain {
    fn get(&self, _key: &str) -> Option<String> {
        None
    }
    fn set(&self, _key: &str, _value: &str) -> Result<(), String> {
        Err("no secure store on this platform yet".into())
    }
    fn delete(&self, _key: &str) {}
}
