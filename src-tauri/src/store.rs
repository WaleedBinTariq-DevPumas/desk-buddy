//! Saved buddies live in the app data folder, one folder each:
//!
//! ```text
//! pets/<id>/pet.png       the cut-out image
//! pets/<id>/sprites.png   animation frames (optional)
//! pets/<id>/pet.json      name, size, personality, sprite layout
//! ```
//!
//! Plain files, so people can back them up or share them.

use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PetMeta {
    pub name: String,
    /// On-screen height in px.
    pub size: f64,
    pub energy: f64,
    pub sleepiness: f64,
    pub speed: f64,
    /// 1 if the image faces right, -1 if it faces left.
    pub facing: i8,
    /// Sprite sheet layout (see src/shared/sprites.ts). Kept as raw JSON so
    /// the format can grow without changes here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sprite: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StoredPet {
    pub id: String,
    pub meta: PetMeta,
    /// `data:image/png;base64,...`
    pub image: String,
    /// The sprite sheet, if the buddy has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sprites: Option<String>,
}

fn pets_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("pets");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Ids are generated here, but they come back from the page: never let one
/// point outside the pets folder.
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn slug(name: &str) -> String {
    let s: String = name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let s = s.trim_matches('-').chars().take(24).collect::<String>();
    if s.is_empty() { "buddy".into() } else { s }
}

fn read_pet(dir: &PathBuf, id: &str) -> Option<StoredPet> {
    let folder = dir.join(id);
    let meta: PetMeta = serde_json::from_slice(&fs::read(folder.join("pet.json")).ok()?).ok()?;
    let png = fs::read(folder.join("pet.png")).ok()?;
    let sprites = fs::read(folder.join("sprites.png"))
        .ok()
        .map(|b| format!("data:image/png;base64,{}", STANDARD.encode(b)));
    Some(StoredPet {
        id: id.to_string(),
        meta,
        image: format!("data:image/png;base64,{}", STANDARD.encode(png)),
        sprites,
    })
}

#[tauri::command]
pub fn save_pet(
    app: AppHandle,
    meta: PetMeta,
    png_base64: String,
    sprites_base64: Option<String>,
) -> Result<StoredPet, String> {
    let decode_png = |b64: &str| -> Result<Vec<u8>, String> {
        let bytes = STANDARD.decode(b64.as_bytes()).map_err(|e| e.to_string())?;
        if bytes.starts_with(b"\x89PNG") { Ok(bytes) } else { Err("not a PNG image".into()) }
    };
    let png = decode_png(&png_base64)?;
    let sprites = sprites_base64.as_deref().map(decode_png).transpose()?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let id = format!("{}-{:x}", slug(&meta.name), stamp);
    let dir = pets_dir(&app)?;
    let folder = dir.join(&id);
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    fs::write(folder.join("pet.png"), &png).map_err(|e| e.to_string())?;
    if let Some(sprites) = &sprites {
        fs::write(folder.join("sprites.png"), sprites).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec_pretty(&meta).map_err(|e| e.to_string())?;
    fs::write(folder.join("pet.json"), json).map_err(|e| e.to_string())?;
    read_pet(&dir, &id).ok_or_else(|| "saved buddy could not be read back".into())
}

#[tauri::command]
pub fn list_pets(app: AppHandle) -> Result<Vec<StoredPet>, String> {
    let dir = pets_dir(&app)?;
    let mut ids: Vec<String> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|id| valid_id(id))
        .collect();
    ids.sort();
    Ok(ids.iter().filter_map(|id| read_pet(&dir, id)).collect())
}

/// Change a buddy's settings, and its sprite sheet if one is given.
#[tauri::command]
pub fn update_pet(
    app: AppHandle,
    id: String,
    meta: PetMeta,
    sprites_base64: Option<String>,
) -> Result<StoredPet, String> {
    if !valid_id(&id) {
        return Err("invalid id".into());
    }
    let dir = pets_dir(&app)?;
    let folder = dir.join(&id);
    if !folder.join("pet.json").is_file() {
        return Err("that buddy no longer exists".into());
    }
    if let Some(b64) = sprites_base64 {
        let bytes = STANDARD.decode(b64.as_bytes()).map_err(|e| e.to_string())?;
        if !bytes.starts_with(b"\x89PNG") {
            return Err("not a PNG image".into());
        }
        fs::write(folder.join("sprites.png"), bytes).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec_pretty(&meta).map_err(|e| e.to_string())?;
    fs::write(folder.join("pet.json"), json).map_err(|e| e.to_string())?;
    read_pet(&dir, &id).ok_or_else(|| "updated buddy could not be read back".into())
}

#[tauri::command]
pub fn delete_pet(app: AppHandle, id: String) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("invalid id".into());
    }
    let folder = pets_dir(&app)?.join(&id);
    if folder.is_dir() {
        fs::remove_dir_all(folder).map_err(|e| e.to_string())?;
    }
    Ok(())
}
