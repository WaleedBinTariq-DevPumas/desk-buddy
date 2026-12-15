//! Background removal, natively: BiRefNet-lite (MIT) on ONNX Runtime, using
//! the CPU.
//!
//! The model (~224 MB) is downloaded once into the app data folder. Photos
//! never leave the computer.

use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::imageops::FilterType;
use ort::session::Session;
use ort::value::Tensor;
use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager};

const MODEL_URL: &str =
    "https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model.onnx";
const MODEL_FILE: &str = "birefnet-lite-fp32.onnx";
const SIZE: usize = 1024;
const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const STD: [f32; 3] = [0.229, 0.224, 0.225];

/// ONNX Runtime environment + loaded model, created on first use.
struct Model {
    session: Session,
    _env: ort::environment::Environment,
}

static MODEL: Mutex<Option<Model>> = Mutex::new(None);

#[derive(Clone, Serialize)]
struct Progress {
    message: String,
    fraction: Option<f64>,
}

fn progress(app: &AppHandle, message: &str, fraction: Option<f64>) {
    let _ = app.emit_to(
        "studio",
        "cutout-progress",
        Progress { message: message.into(), fraction },
    );
}

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("models");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Download the model if we don't have it yet.
fn ensure_model(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = models_dir(app)?;
    let path = dir.join(MODEL_FILE);
    if path.exists() {
        return Ok(path);
    }
    println!("[cutout] downloading model");
    progress(app, "Downloading the cut-out model (first time only)…", Some(0.0));
    let response = ureq::get(MODEL_URL)
        .call()
        .map_err(|e| format!("download failed: {e}"))?;
    let total = response
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    let mut reader = response.into_body().into_reader();

    let partial = dir.join(format!("{MODEL_FILE}.part"));
    let mut file = fs::File::create(&partial).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 1 << 20];
    let mut done: u64 = 0;
    let mut last_report = 0.0;
    loop {
        let n = reader.read(&mut buf).map_err(|e| format!("download failed: {e}"))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        if let Some(total) = total {
            let f = done as f64 / total as f64;
            if f - last_report >= 0.01 {
                last_report = f;
                progress(app, "Downloading the cut-out model (first time only)…", Some(f));
            }
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    if let Some(total) = total {
        if done != total {
            let _ = fs::remove_file(&partial);
            return Err("download was incomplete, please try again".into());
        }
    }
    fs::rename(&partial, &path).map_err(|e| e.to_string())?;
    println!("[cutout] model downloaded ({done} bytes)");
    Ok(path)
}

fn build_model(app: &AppHandle, model: &Path) -> Result<Model, String> {
    progress(app, "Starting the model (first run takes a little longer)…", None);
    load_model(model, &models_dir(app)?.join("coreml-cache"))
}

fn load_model(model: &Path, cache: &Path) -> Result<Model, String> {
    let started = Instant::now();
    let env = ort::init().with_name("desk-buddy").build().map_err(|e| e.to_string())?;
    let mut builder = Session::builder(&env).map_err(|e| e.to_string())?;

    // CPU only. CoreML can't compile this model (and hangs trying), and the
    // CPU path is fast enough for a one-off cut-out.
    let _ = cache;
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    builder = builder
        .with_auto_device(ort::session::builder::AutoDevicePolicy::PreferCPU)
        .map_err(|e| e.to_string())?
        .with_intra_threads(threads)
        .map_err(|e| e.to_string())?;

    let session = builder.commit_from_file(model).map_err(|e| e.to_string())?;
    println!("[cutout] session ready in {:.1}s", started.elapsed().as_secs_f32());
    Ok(Model { session, _env: env })
}

/// The subject mask for a photo, the same size as the photo.
fn infer(session: &mut Session, rgb: &image::RgbImage) -> Result<image::GrayImage, String> {
    let (w, h) = rgb.dimensions();

    // Resize to 1024x1024 and normalise into a 1x3xHxW tensor.
    let small = image::imageops::resize(rgb, SIZE as u32, SIZE as u32, FilterType::Triangle);
    let plane = SIZE * SIZE;
    let mut data = vec![0f32; 3 * plane];
    for (i, px) in small.pixels().enumerate() {
        for c in 0..3 {
            data[c * plane + i] = (px[c] as f32 / 255.0 - MEAN[c]) / STD[c];
        }
    }
    let input = Tensor::from_array(([1usize, 3, SIZE, SIZE], data)).map_err(|e| e.to_string())?;

    let started = Instant::now();
    let outputs = session.run(ort::inputs![input]).map_err(|e| e.to_string())?;
    let (_, logits) = outputs[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    if logits.len() < plane {
        return Err("unexpected model output".into());
    }
    println!("[cutout] inference took {:.2}s", started.elapsed().as_secs_f32());

    // Sigmoid -> 0..255 mask, back to the photo's size.
    let mask: Vec<u8> = logits[..plane]
        .iter()
        .map(|&x| ((1.0 / (1.0 + (-x).exp())) * 255.0).round() as u8)
        .collect();
    let mask = image::GrayImage::from_raw(SIZE as u32, SIZE as u32, mask).ok_or("mask size")?;
    Ok(image::imageops::resize(&mask, w, h, FilterType::Triangle))
}

/// PNG in, alpha mask out (one byte per pixel, same size as the input).
fn remove(app: &AppHandle, png_base64: &str) -> Result<String, String> {
    let bytes = STANDARD.decode(png_base64.as_bytes()).map_err(|e| e.to_string())?;
    let rgb = image::load_from_memory(&bytes)
        .map_err(|e| format!("couldn't read image: {e}"))?
        .to_rgb8();

    let model = ensure_model(app)?;
    let mut guard = MODEL.lock().map_err(|_| "model lock poisoned")?;
    if guard.is_none() {
        *guard = Some(build_model(app, &model)?);
    }
    progress(app, "Cutting out the background…", None);
    let mask = infer(&mut guard.as_mut().unwrap().session, &rgb)?;
    Ok(STANDARD.encode(mask.into_raw()))
}

#[tauri::command]
pub async fn remove_background(app: AppHandle, png_base64: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let result = remove(&app, &png_base64);
        if let Err(e) = &result {
            println!("[cutout] failed: {e}");
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Needs the model already downloaded (the app does that on first use):
    /// DESK_BUDDY_MODEL=/path/to/model.onnx cargo test cutout -- --ignored --nocapture
    #[test]
    #[ignore]
    fn cutout_runs_on_a_real_image() {
        let model = std::env::var("DESK_BUDDY_MODEL").expect("set DESK_BUDDY_MODEL");
        let cache = std::env::temp_dir().join("desk-buddy-coreml-test");
        let mut m = load_model(Path::new(&model), &cache).expect("model loads");

        let img = image::open(concat!(env!("CARGO_MANIFEST_DIR"), "/icons/icon.png")).unwrap().to_rgb8();
        let mask = infer(&mut m.session, &img).expect("inference runs");
        assert_eq!(mask.dimensions(), img.dimensions());
        let mean = mask.pixels().map(|p| p[0] as f64).sum::<f64>() / mask.len() as f64;
        println!("mask mean = {mean:.1} (0 = all background, 255 = all subject)");
        // Second run: should be fast once CoreML has compiled.
        infer(&mut m.session, &img).expect("second run");
    }
}
