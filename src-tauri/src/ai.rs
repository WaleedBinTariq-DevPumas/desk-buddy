//! One-click sprite sheets: sends the user's photo and our prompt to OpenAI
//! with the user's own API key, and hands the drawn sheet back to the Studio.
//!
//! The key lives in the system keychain and never goes back to the web side.

use base64::{Engine, engine::general_purpose::STANDARD};
use std::time::Duration;

const SERVICE: &str = "desk-buddy";
const ACCOUNT: &str = "openai-api-key";
const EDITS_URL: &str = "https://api.openai.com/v1/images/edits";
const MODELS_URL: &str = "https://api.openai.com/v1/models";

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| format!("keychain: {e}"))
}

fn stored_key() -> Option<String> {
    entry().ok()?.get_password().ok().filter(|k| !k.is_empty())
}

fn agent(timeout: u64) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(timeout)))
        .http_status_as_error(false)
        .build()
        .into()
}

/// Turns an OpenAI error response into something a person can act on.
fn explain(status: u16, body: &str) -> String {
    let message = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_owned))
        .unwrap_or_default();
    println!("[ai] OpenAI said {status}: {message}");
    match status {
        401 => "OpenAI didn't accept that key. Check it, or make a new one.".into(),
        403 => format!(
            "OpenAI refused: {message} (image models may need your organization verified in the OpenAI dashboard)"
        ),
        429 => "OpenAI says you're out of credit or going too fast. Check your billing, or try again in a minute.".into(),
        400 if message.to_lowercase().contains("safety") || message.to_lowercase().contains("moderation") => {
            "OpenAI's safety filter refused this photo. Try a different one.".into()
        }
        _ if message.is_empty() => format!("OpenAI returned an error ({status}). Try again."),
        _ => format!("OpenAI: {message}"),
    }
}

/// Checks a key with a free request, then stores it in the keychain.
#[tauri::command]
pub async fn set_api_key(key: String) -> Result<(), String> {
    let key = key.trim().to_owned();
    if !key.starts_with("sk-") || key.len() < 20 {
        return Err("That doesn't look like an OpenAI key (they start with \"sk-\").".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut res = agent(20)
            .get(MODELS_URL)
            .header("Authorization", &format!("Bearer {key}"))
            .call()
            .map_err(|e| format!("Couldn't reach OpenAI: {e}"))?;
        let status = res.status().as_u16();
        if status != 200 {
            let body = res.body_mut().read_to_string().unwrap_or_default();
            return Err(explain(status, &body));
        }
        entry()?.set_password(&key).map_err(|e| format!("keychain: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn has_api_key() -> bool {
    stored_key().is_some()
}

#[tauri::command]
pub fn forget_api_key() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("keychain: {e}")),
    }
}

/// Draws a sprite sheet from a photo. Takes a minute or two; returns PNG as base64.
#[tauri::command]
pub async fn draw_sheet(photo_base64: String, mime: String, prompt: String, quality: String) -> Result<String, String> {
    let key = stored_key().ok_or("Add your OpenAI key first.")?;
    let quality = if quality == "high" { "high" } else { "medium" };
    if !matches!(mime.as_str(), "image/png" | "image/jpeg" | "image/webp") {
        return Err("Unsupported photo type.".into());
    }
    let body = serde_json::json!({
        "prompt": prompt,
        "images": [{ "image_url": format!("data:{mime};base64,{photo_base64}") }],
        "size": "1024x1536",
        "quality": quality,
        "background": "opaque",
        "output_format": "png",
        "n": 1,
    });
    tauri::async_runtime::spawn_blocking(move || {
        println!("[ai] drawing a sprite sheet ({quality})");
        let mut res = agent(300)
            .post(EDITS_URL)
            .header("Authorization", &format!("Bearer {key}"))
            .header("Content-Type", "application/json")
            .send(body.to_string())
            .map_err(|e| format!("Couldn't reach OpenAI: {e}"))?;
        let status = res.status().as_u16();
        let text = res
            .body_mut()
            .with_config()
            .limit(64 * 1024 * 1024)
            .read_to_string()
            .map_err(|e| format!("Couldn't read OpenAI's answer: {e}"))?;
        if status != 200 {
            return Err(explain(status, &text));
        }
        let value: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        let b64 = value["data"][0]["b64_json"]
            .as_str()
            .ok_or("OpenAI didn't send an image back. Try again.")?;
        // Make sure it really is a PNG before the Studio decodes it.
        let bytes = STANDARD.decode(b64).map_err(|e| e.to_string())?;
        if !bytes.starts_with(b"\x89PNG") {
            return Err("OpenAI sent something that isn't a PNG.".into());
        }
        println!("[ai] sheet received ({} KB)", bytes.len() / 1024);
        Ok(b64.to_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens OpenAI's API key page in the browser (the only page we ever open).
#[tauri::command]
pub fn open_key_page() -> Result<(), String> {
    const URL: &str = "https://platform.openai.com/api-keys";
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(URL).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer").arg(URL).spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result = std::process::Command::new("xdg-open").arg(URL).spawn();
    result.map(|_| ()).map_err(|e| e.to_string())
}
