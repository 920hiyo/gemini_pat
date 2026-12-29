use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn default_render_mode() -> String {
    "live2d_rig".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PetSettings {
    pub provider: String,
    pub agy_path: String,
    pub agy_model: String,
    pub api_base_url: String,
    pub api_key: String,
    pub model_name: String,
    pub system_prompt: String,
    pub dnd_mode: bool,
    pub pet_scale: f64,
    pub float_enabled: bool,
    #[serde(default = "default_render_mode")]
    pub render_mode: String,
    #[serde(default = "default_true")]
    pub eye_follow_enabled: bool,
}

impl Default for PetSettings {
    fn default() -> Self {
        Self {
            provider: "antigravity_cli".to_string(),
            agy_path: "agy".to_string(),
            agy_model: String::new(),
            api_base_url: "http://127.0.0.1:11434/v1".to_string(),
            api_key: String::new(),
            model_name: "qwen2.5:7b".to_string(),
            system_prompt: "你是名为 Gemini 的蓝紫异色瞳傲娇猫娘桌面宠物，用简洁可爱的中文（1~3句话）陪铲屎官聊天和解答问题。".to_string(),
            dnd_mode: false,
            pet_scale: 1.0,
            float_enabled: true,
            render_mode: default_render_mode(),
            eye_follow_enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PetNote {
    pub id: String,
    pub text: String,
    pub done: bool,
    pub created_at: u64,
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建应用数据目录: {e}"))?;
    Ok(dir)
}

pub fn read_settings(app: &AppHandle) -> PetSettings {
    let Ok(dir) = data_dir(app) else {
        return PetSettings::default();
    };
    let path = dir.join("settings.json");
    match fs::read_to_string(path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => PetSettings::default(),
    }
}

pub fn write_settings(app: &AppHandle, settings: &PetSettings) -> Result<(), String> {
    let dir = data_dir(app)?;
    let path = dir.join("settings.json");
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

pub fn read_notes(app: &AppHandle) -> Vec<PetNote> {
    let Ok(dir) = data_dir(app) else {
        return Vec::new();
    };
    let path = dir.join("notes.json");
    match fs::read_to_string(path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

pub fn write_notes(app: &AppHandle, notes: &[PetNote]) -> Result<(), String> {
    let dir = data_dir(app)?;
    let path = dir.join("notes.json");
    let json = serde_json::to_string_pretty(notes).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}
