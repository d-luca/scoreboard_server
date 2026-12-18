//! Immutable, app-managed team logo assets shared by presets, live state and recordings.

use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};

use base64::Engine;
use image::{ImageFormat, ImageReader};
use serde::Serialize;
use tauri::{AppHandle, Manager};
use uuid::Uuid;

pub const MAX_LOGO_BYTES: usize = 5 * 1024 * 1024;
const MAX_LOGO_DIMENSION: u32 = 4096;
const MAX_LOGO_PIXELS: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogoAsset {
    pub id: String,
    pub mime_type: String,
    pub data: Vec<u8>,
}

impl LogoAsset {
    pub fn data_url(&self) -> String {
        let encoded = base64::engine::general_purpose::STANDARD.encode(&self.data);
        format!("data:{};base64,{encoded}", self.mime_type)
    }
}

pub fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|path| path.join("team-logos"))
        .map_err(|error| format!("cannot resolve team logo directory: {error}"))
}

pub fn validate_id(id: &str) -> Result<(), String> {
    let parsed = Uuid::parse_str(id).map_err(|_| "invalid team logo id".to_string())?;
    if parsed.to_string() != id {
        return Err("invalid team logo id".into());
    }
    Ok(())
}

fn image_format(bytes: &[u8]) -> Result<(ImageFormat, &'static str, &'static str), String> {
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| format!("cannot identify team logo image: {error}"))?;
    match reader.format() {
        Some(ImageFormat::Png) => Ok((ImageFormat::Png, "png", "image/png")),
        Some(ImageFormat::Jpeg) => Ok((ImageFormat::Jpeg, "jpg", "image/jpeg")),
        _ => Err("team logos must be PNG or JPEG images".into()),
    }
}

fn validate_image(bytes: &[u8]) -> Result<(ImageFormat, &'static str, &'static str), String> {
    if bytes.is_empty() || bytes.len() > MAX_LOGO_BYTES {
        return Err(format!(
            "team logo must be between 1 byte and {} MiB",
            MAX_LOGO_BYTES / (1024 * 1024)
        ));
    }
    let (format, extension, mime_type) = image_format(bytes)?;
    let reader = ImageReader::with_format(Cursor::new(bytes), format);
    let (width, height) = reader
        .into_dimensions()
        .map_err(|error| format!("cannot read team logo dimensions: {error}"))?;
    if width == 0
        || height == 0
        || width > MAX_LOGO_DIMENSION
        || height > MAX_LOGO_DIMENSION
        || u64::from(width) * u64::from(height) > MAX_LOGO_PIXELS
    {
        return Err("team logo dimensions must be at most 4096×4096 and 16 megapixels".into());
    }
    image::load_from_memory_with_format(bytes, format)
        .map_err(|error| format!("invalid team logo image: {error}"))?;
    Ok((format, extension, mime_type))
}

fn read_limited(path: &Path) -> Result<Vec<u8>, String> {
    let file = std::fs::File::open(path)
        .map_err(|error| format!("cannot read {}: {error}", path.display()))?;
    let length = file
        .metadata()
        .map_err(|error| format!("cannot inspect {}: {error}", path.display()))?
        .len();
    if length == 0 || length > MAX_LOGO_BYTES as u64 {
        return Err("team logo exceeds the size limit".into());
    }
    let mut bytes = Vec::with_capacity(length as usize);
    file.take((MAX_LOGO_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("cannot read {}: {error}", path.display()))?;
    if bytes.len() > MAX_LOGO_BYTES {
        return Err("team logo exceeds the size limit".into());
    }
    Ok(bytes)
}

pub fn validate_asset_bytes(bytes: &[u8], mime_type: &str) -> Result<(), String> {
    let (_, _, actual_mime_type) = validate_image(bytes)?;
    if actual_mime_type != mime_type {
        return Err("team logo MIME type does not match its image data".into());
    }
    Ok(())
}

pub fn import(app: &AppHandle, source: &Path) -> Result<String, String> {
    let bytes = read_limited(source)?;
    let (_, extension, _) = validate_image(&bytes)?;
    let id = Uuid::new_v4().to_string();
    let directory = directory(app)?;
    std::fs::create_dir_all(&directory)
        .map_err(|error| format!("cannot create {}: {error}", directory.display()))?;
    let path = directory.join(format!("{id}.{extension}"));
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|error| format!("cannot create team logo asset: {error}"))?;
    file.write_all(&bytes)
        .and_then(|()| file.sync_all())
        .map_err(|error| format!("cannot save team logo asset: {error}"))?;
    Ok(id)
}

pub fn read(app: &AppHandle, id: &str) -> Result<LogoAsset, String> {
    validate_id(id)?;
    let directory = directory(app)?;
    for (extension, mime_type) in [("png", "image/png"), ("jpg", "image/jpeg")] {
        let path = directory.join(format!("{id}.{extension}"));
        match std::fs::metadata(&path) {
            Ok(_) => {
                let data = read_limited(&path)?;
                validate_asset_bytes(&data, mime_type)?;
                return Ok(LogoAsset {
                    id: id.to_string(),
                    mime_type: mime_type.to_string(),
                    data,
                });
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                return Err(format!("cannot read team logo {}: {error}", path.display()));
            }
        }
    }
    Err(format!("team logo {id} was not found"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logo_ids_must_be_canonical_uuids() {
        assert!(validate_id("00000000-0000-4000-8000-000000000001").is_ok());
        assert!(validate_id("../settings.json").is_err());
        assert!(validate_id("00000000000040008000000000000001").is_err());
    }

    #[test]
    fn logo_import_validation_rejects_non_images_and_oversized_data() {
        assert!(validate_image(b"not an image").is_err());
        assert!(validate_image(&vec![0; MAX_LOGO_BYTES + 1]).is_err());
    }

    #[test]
    fn logo_import_validation_accepts_small_png_and_checks_mime() {
        let mut output = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            1,
            1,
            image::Rgba([255, 0, 0, 255]),
        ))
        .write_to(&mut output, ImageFormat::Png)
        .unwrap();
        let bytes = output.into_inner();
        validate_asset_bytes(&bytes, "image/png").unwrap();
        assert!(validate_asset_bytes(&bytes, "image/jpeg").is_err());
    }
}
