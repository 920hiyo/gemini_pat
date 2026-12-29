use crate::config::{PetNote, PetSettings};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::RwLock;

pub const BRIDGE_PORT: u16 = 17890;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePetState {
    pub mood: String,
    pub interactions: u64,
    pub notes: Vec<PetNote>,
    pub settings: PetSettings,
}

impl RuntimePetState {
    pub fn new(settings: PetSettings, notes: Vec<PetNote>) -> Self {
        Self {
            mood: "idle".to_string(),
            interactions: 0,
            notes,
            settings,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeEventPayload {
    pub source: String,
    pub event: String,
    #[serde(default)]
    pub mood: Option<String>,
    #[serde(default)]
    pub bubble: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub tool_name: Option<String>,
    #[serde(default)]
    pub silent: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct SayPayload {
    text: String,
    #[serde(default)]
    mood: Option<String>,
    #[serde(default)]
    source: Option<String>,
}

#[derive(Debug, Deserialize)]
struct NotifyPayload {
    #[serde(default)]
    title: Option<String>,
    message: String,
    #[serde(default)]
    mood: Option<String>,
    #[serde(default)]
    source: Option<String>,
}

pub fn spawn_bridge_server(app: AppHandle, state: Arc<RwLock<RuntimePetState>>) {
    tauri::async_runtime::spawn(async move {
        let addr = format!("127.0.0.1:{BRIDGE_PORT}");
        let Ok(listener) = TcpListener::bind(&addr).await else {
            eprintln!("[gemini-pet] 本地联动端口 {addr} 绑定失败（可能已有实例运行）");
            return;
        };

        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    let app_clone = app.clone();
                    let state_clone = Arc::clone(&state);
                    tauri::async_runtime::spawn(async move {
                        let _ = handle_connection(stream, app_clone, state_clone).await;
                    });
                }
                Err(_) => continue,
            }
        }
    });
}

async fn handle_connection(
    mut stream: TcpStream,
    app: AppHandle,
    state: Arc<RwLock<RuntimePetState>>,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let mut buffer = Vec::with_capacity(4096);
    let mut chunk = [0u8; 2048];
    let mut header_end: Option<usize> = None;
    let mut content_length: usize = 0;

    // 读取完整 HTTP 头部及 Content-Length 指定的请求体
    loop {
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            break;
        }
        buffer.extend_from_slice(&chunk[..n]);
        if buffer.len() > 256 * 1024 {
            write_json_response(&mut stream, "413 Payload Too Large", &json!({ "ok": false })).await?;
            return Ok(());
        }

        if header_end.is_none() {
            if let Some(pos) = find_header_end(&buffer) {
                header_end = Some(pos);
                let header_str = String::from_utf8_lossy(&buffer[..pos]);
                for line in header_str.lines() {
                    if let Some((k, v)) = line.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            content_length = v.trim().parse::<usize>().unwrap_or(0);
                        }
                    }
                }
            }
        }

        if let Some(end_pos) = header_end {
            let body_start = end_pos + 4;
            if buffer.len() >= body_start + content_length {
                break;
            }
        }
    }

    let Some(end_pos) = header_end else {
        return Ok(());
    };

    let header_text = String::from_utf8_lossy(&buffer[..end_pos]);
    let mut lines = header_text.lines();
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let path = parts.next().unwrap_or("/").split('?').next().unwrap_or("/");

    let body_start = end_pos + 4;
    let body_end = (body_start + content_length).min(buffer.len());
    let body_bytes = &buffer[body_start..body_end];

    if method == "OPTIONS" {
        write_json_response(&mut stream, "204 No Content", &json!({})).await?;
        return Ok(());
    }

    match (method, path) {
        ("GET", "/health") => {
            write_json_response(
                &mut stream,
                "200 OK",
                &json!({ "ok": true, "bridgePort": BRIDGE_PORT }),
            )
            .await?;
        }
        ("GET", "/status") => {
            let snapshot = state.read().await;
            let payload = json!({
                "ok": true,
                "mood": snapshot.mood,
                "interactions": snapshot.interactions,
                "dndMode": snapshot.settings.dnd_mode,
                "notes": snapshot.notes,
                "bridgePort": BRIDGE_PORT
            });
            write_json_response(&mut stream, "200 OK", &payload).await?;
        }
        ("POST", "/event") => {
            match serde_json::from_slice::<BridgeEventPayload>(body_bytes) {
                Ok(ev) => {
                    if let Some(ref m) = ev.mood {
                        state.write().await.mood = m.clone();
                    }
                    let _ = app.emit("pet-bridge-event", ev);
                    write_json_response(&mut stream, "200 OK", &json!({ "ok": true })).await?;
                }
                Err(e) => {
                    write_json_response(
                        &mut stream,
                        "400 Bad Request",
                        &json!({ "ok": false, "error": e.to_string() }),
                    )
                    .await?;
                }
            }
        }
        ("POST", "/say") => {
            match serde_json::from_slice::<SayPayload>(body_bytes) {
                Ok(say) => {
                    let mood = say.mood.unwrap_or_else(|| "happy".to_string());
                    state.write().await.mood = mood.clone();
                    let ev = BridgeEventPayload {
                        source: say.source.unwrap_or_else(|| "antigravity-mcp".to_string()),
                        event: "mcp_say".to_string(),
                        mood: Some(mood),
                        bubble: Some(say.text),
                        title: Some("Antigravity".to_string()),
                        tool_name: None,
                        silent: Some(false),
                    };
                    let _ = app.emit("pet-bridge-event", ev);
                    write_json_response(&mut stream, "200 OK", &json!({ "ok": true })).await?;
                }
                Err(e) => {
                    write_json_response(
                        &mut stream,
                        "400 Bad Request",
                        &json!({ "ok": false, "error": e.to_string() }),
                    )
                    .await?;
                }
            }
        }
        ("POST", "/notify") => {
            match serde_json::from_slice::<NotifyPayload>(body_bytes) {
                Ok(note) => {
                    let mood = note.mood.unwrap_or_else(|| "happy".to_string());
                    state.write().await.mood = mood.clone();
                    let ev = BridgeEventPayload {
                        source: note.source.unwrap_or_else(|| "antigravity-mcp".to_string()),
                        event: "mcp_notify".to_string(),
                        mood: Some(mood),
                        bubble: Some(note.message),
                        title: Some(note.title.unwrap_or_else(|| "反重力提醒".to_string())),
                        tool_name: None,
                        silent: Some(false),
                    };
                    let _ = app.emit("pet-bridge-event", ev);
                    write_json_response(&mut stream, "200 OK", &json!({ "ok": true })).await?;
                }
                Err(e) => {
                    write_json_response(
                        &mut stream,
                        "400 Bad Request",
                        &json!({ "ok": false, "error": e.to_string() }),
                    )
                    .await?;
                }
            }
        }
        _ => {
            write_json_response(
                &mut stream,
                "404 Not Found",
                &json!({ "ok": false, "error": "Not found" }),
            )
            .await?;
        }
    }

    Ok(())
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

async fn write_json_response(
    stream: &mut TcpStream,
    status: &str,
    value: &serde_json::Value,
) -> std::io::Result<()> {
    let body = serde_json::to_string(value).unwrap_or_else(|_| "{}".to_string());
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    stream.write_all(resp.as_bytes()).await
}
