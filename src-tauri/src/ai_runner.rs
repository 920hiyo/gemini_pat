use crate::config::PetSettings;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::env;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::process::Command;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatHistoryItem {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    pub message: String,
    pub history: Vec<ChatHistoryItem>,
    pub settings: PetSettings,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyStatus {
    pub available: bool,
    pub resolved_path: Option<String>,
    pub bridge_port: u16,
}

/// 在 PATH 或指定绝对路径中查找 agy 可执行文件（兼容 Windows .exe/.cmd）
pub fn resolve_agy_executable(preferred: &str) -> Option<PathBuf> {
    let trimmed = preferred.trim();
    let candidate = if trimmed.is_empty() { "agy" } else { trimmed };
    let direct = Path::new(candidate);
    if direct.is_absolute() && direct.is_file() {
        return Some(direct.to_path_buf());
    }

    let path_var = env::var_os("PATH")?;
    let suffixes: &[&str] = if cfg!(target_os = "windows") {
        &["", ".exe", ".cmd", ".bat"]
    } else {
        &[""]
    };

    for dir in env::split_paths(&path_var) {
        for ext in suffixes {
            let full = dir.join(format!("{candidate}{ext}"));
            if full.is_file() {
                return Some(full);
            }
        }
    }
    None
}

pub async fn run_chat(req: ChatRequest) -> Result<String, String> {
    match req.settings.provider.as_str() {
        "antigravity_cli" => run_agy_cli(&req).await,
        "ollama" | "openai_compat" => run_openai_compatible(&req).await,
        "gemini_api" => run_gemini_rest(&req).await,
        _ => Ok("……哼！当前处于本地零耗电模式，请到设置页切换对话引擎哦~".to_string()),
    }
}

/// 严格仅在用户手动发送消息时单次调用官方 `agy -p`，复用个人 Antigravity 订阅配额
async fn run_agy_cli(req: &ChatRequest) -> Result<String, String> {
    let resolved = resolve_agy_executable(&req.settings.agy_path).ok_or_else(|| {
        "本机未检测到 `agy` CLI。请先安装 Antigravity CLI 并使用 Google 账号登录，或在设置中切换为「本地 Ollama」/「自定义接口」模式。".to_string()
    })?;

    let mut prompt_parts = Vec::new();
    prompt_parts.push(format!("【角色设定】\n{}", req.settings.system_prompt));

    if !req.history.is_empty() {
        prompt_parts.push("【最近对话】".to_string());
        for item in req.history.iter().rev().take(6).rev() {
            let speaker = if item.role == "user" { "铲屎官" } else { "Gemini" };
            prompt_parts.push(format!("{speaker}: {}", item.content));
        }
    }
    prompt_parts.push(format!("【铲屎官刚才说】\n{}", req.message));
    prompt_parts.push("请直接以 Gemini 猫娘身份简短回复，不要调用任何本地工具。".to_string());
    let full_prompt = prompt_parts.join("\n\n");

    let mut args = vec![
        "-p".to_string(),
        full_prompt,
        "--output-format".to_string(),
        "text".to_string(),
    ];
    if !req.settings.agy_model.trim().is_empty() {
        args.push("--model".to_string());
        args.push(req.settings.agy_model.trim().to_string());
    }

    let is_cmd_script = resolved
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"))
        .unwrap_or(false);

    let mut cmd = if cfg!(target_os = "windows") && is_cmd_script {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(&resolved).args(&args);
        c
    } else {
        let mut c = Command::new(&resolved);
        c.args(&args);
        c
    };

    // Windows 下隐藏控制台黑框（CREATE_NO_WINDOW = 0x08000000）
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x08000000);
    }

    let output = tokio::time::timeout(Duration::from_secs(60), cmd.output())
        .await
        .map_err(|_| "调用 agy CLI 超时（60秒），请检查网络或登录状态。".to_string())?
        .map_err(|e| format!("启动 agy CLI 失败: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("agy 执行失败: {detail}"));
    }

    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() {
        Ok("……喵？Antigravity 这次没有返回文本内容呢。".to_string())
    } else {
        Ok(text)
    }
}

async fn run_openai_compatible(req: &ChatRequest) -> Result<String, String> {
    let base = req.settings.api_base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("请先填写接口 Base URL（例如 http://127.0.0.1:11434/v1）。".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| e.to_string())?;

    let mut messages = vec![json!({
        "role": "system",
        "content": req.settings.system_prompt
    })];
    for item in &req.history {
        messages.push(json!({
            "role": item.role,
            "content": item.content
        }));
    }
    messages.push(json!({
        "role": "user",
        "content": req.message
    }));

    let mut builder = client
        .post(format!("{base}/chat/completions"))
        .json(&json!({
            "model": if req.settings.model_name.trim().is_empty() { "qwen2.5:7b" } else { req.settings.model_name.trim() },
            "messages": messages,
            "temperature": 0.8
        }));

    if !req.settings.api_key.trim().is_empty() {
        builder = builder.bearer_auth(req.settings.api_key.trim());
    }

    let resp = builder.send().await.map_err(|e| format!("请求失败: {e}"))?;
    let status = resp.status();
    let body_text = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("HTTP {status}: {body_text}"));
    }

    let parsed: Value = serde_json::from_str(&body_text).map_err(|e| e.to_string())?;
    let content = parsed["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("……喵？接口未返回有效文本。")
        .trim()
        .to_string();
    Ok(content)
}

async fn run_gemini_rest(req: &ChatRequest) -> Result<String, String> {
    let key = req.settings.api_key.trim();
    if key.is_empty() {
        return Err("请先填写 Gemini API Key，或切换为 Antigravity 订阅 CLI / 本地 Ollama 模式。".to_string());
    }
    let model = if req.settings.model_name.trim().is_empty() {
        "gemini-2.5-flash"
    } else {
        req.settings.model_name.trim()
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| e.to_string())?;

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
    );

    let resp = client
        .post(url)
        .json(&json!({
            "systemInstruction": {
                "parts": [{ "text": req.settings.system_prompt }]
            },
            "contents": [{
                "role": "user",
                "parts": [{ "text": req.message }]
            }]
        }))
        .send()
        .await
        .map_err(|e| format!("请求 Gemini API 失败: {e}"))?;

    let status = resp.status();
    let body_text = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("Gemini API HTTP {status}: {body_text}"));
    }

    let parsed: Value = serde_json::from_str(&body_text).map_err(|e| e.to_string())?;
    let content = parsed["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .unwrap_or("……喵？Gemini 没有返回内容。")
        .trim()
        .to_string();
    Ok(content)
}
