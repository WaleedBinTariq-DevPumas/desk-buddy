//! The few web pages Desk Buddy opens in the browser. Fixed URLs only: the
//! web side picks one by name and can't open anything else.

pub const COFFEE: &str = "https://buymeacoffee.com/w_b_t";
pub const OPENAI_KEYS: &str = "https://platform.openai.com/api-keys";

pub fn open(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer").arg(url).spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result = std::process::Command::new("xdg-open").arg(url).spawn();
    result.map(|_| ()).map_err(|e| e.to_string())
}

/// Opens one of our pages: "coffee" or "openai-keys".
#[tauri::command]
pub fn open_link(name: String) -> Result<(), String> {
    match name.as_str() {
        "coffee" => open(COFFEE),
        "openai-keys" => open(OPENAI_KEYS),
        _ => Err("unknown link".into()),
    }
}
