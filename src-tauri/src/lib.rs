mod ai_runner;
mod bridge_server;
mod config;

use ai_runner::{resolve_agy_executable, run_chat, AgyStatus, ChatRequest};
use bridge_server::{spawn_bridge_server, RuntimePetState, BRIDGE_PORT};
use config::{read_notes, read_settings, write_notes, write_settings, PetNote, PetSettings};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tokio::sync::RwLock;

static DRAG_GENERATION: AtomicU64 = AtomicU64::new(0);

#[cfg(target_os = "windows")]
#[link(name = "user32")]
extern "system" {
    fn GetAsyncKeyState(v_key: i32) -> i16;
    fn GetSystemMetrics(n_index: i32) -> i32;
}

/// 检测 Windows 物理主鼠标键（默认左键，兼容左手交换主键设置）是否仍处于按下状态
#[cfg(target_os = "windows")]
fn is_primary_mouse_pressed() -> bool {
    const SM_SWAPBUTTON: i32 = 23;
    const VK_LBUTTON: i32 = 0x01;
    const VK_RBUTTON: i32 = 0x02;
    unsafe {
        let vk = if GetSystemMetrics(SM_SWAPBUTTON) != 0 {
            VK_RBUTTON
        } else {
            VK_LBUTTON
        };
        (GetAsyncKeyState(vk) as u16 & 0x8000) != 0
    }
}

#[cfg(not(target_os = "windows"))]
fn is_primary_mouse_pressed() -> bool {
    false
}

struct AppState {
    runtime: Arc<RwLock<RuntimePetState>>,
}

#[tauri::command]
async fn load_settings(app: AppHandle, state: State<'_, AppState>) -> Result<PetSettings, String> {
    let settings = read_settings(&app);
    state.runtime.write().await.settings = settings.clone();
    Ok(settings)
}

#[tauri::command]
async fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: PetSettings,
) -> Result<(), String> {
    write_settings(&app, &settings)?;
    state.runtime.write().await.settings = settings;
    Ok(())
}

#[tauri::command]
async fn load_notes(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<PetNote>, String> {
    let notes = read_notes(&app);
    state.runtime.write().await.notes = notes.clone();
    Ok(notes)
}

#[tauri::command]
async fn save_notes(
    app: AppHandle,
    state: State<'_, AppState>,
    notes: Vec<PetNote>,
) -> Result<(), String> {
    write_notes(&app, &notes)?;
    state.runtime.write().await.notes = notes;
    Ok(())
}

#[tauri::command]
async fn update_pet_runtime_state(
    state: State<'_, AppState>,
    mood: String,
    interactions: u64,
) -> Result<(), String> {
    let mut guard = state.runtime.write().await;
    guard.mood = mood;
    guard.interactions = interactions;
    Ok(())
}

#[tauri::command]
async fn check_agy_status(state: State<'_, AppState>) -> Result<AgyStatus, String> {
    let preferred = state.runtime.read().await.settings.agy_path.clone();
    let resolved = resolve_agy_executable(&preferred);
    Ok(AgyStatus {
        available: resolved.is_some(),
        resolved_path: resolved.map(|p| p.display().to_string()),
        bridge_port: BRIDGE_PORT,
    })
}

#[tauri::command]
async fn chat_with_ai(request: ChatRequest) -> Result<String, String> {
    run_chat(request).await
}

/// 启动原生窗口拖拽，并在独立异步任务中追踪物理鼠标主键直到真正松开后再通知前端结束拖拽态
#[tauri::command]
async fn start_pet_drag(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let drag_gen = DRAG_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    window
        .start_dragging()
        .map_err(|e| format!("启动窗口拖拽失败: {e}"))?;

    tauri::async_runtime::spawn(async move {
        // 给原生拖拽循环留一点初始建立时间，随后持续监测物理主键状态
        tokio::time::sleep(Duration::from_millis(60)).await;
        let mut released_ticks = 0u8;
        loop {
            if DRAG_GENERATION.load(Ordering::SeqCst) != drag_gen {
                return;
            }
            if is_primary_mouse_pressed() {
                released_ticks = 0;
            } else {
                released_ticks += 1;
                if released_ticks >= 2 {
                    let _ = app.emit("pet-drag-ended", drag_gen);
                    return;
                }
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    });

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            let initial_settings = read_settings(&handle);
            let initial_notes = read_notes(&handle);
            let runtime = Arc::new(RwLock::new(RuntimePetState::new(
                initial_settings,
                initial_notes,
            )));

            app.manage(AppState {
                runtime: Arc::clone(&runtime),
            });

            // 启动 Antigravity Hooks / MCP 本地事件接收服务
            spawn_bridge_server(handle.clone(), runtime);

            // 初始化系统托盘菜单
            let show_i = MenuItem::with_id(app, "show", "显示 / 置顶猫娘", true, None::<&str>)?;
            let chat_i = MenuItem::with_id(app, "open_chat", "打开 AI 陪伴舱", true, None::<&str>)?;
            let fish_i = MenuItem::with_id(app, "feed_fish", "投喂小鱼干 🐟", true, None::<&str>)?;
            let mode_i = MenuItem::with_id(
                app,
                "toggle_render_mode",
                "切换 Live2D / 经典立绘",
                true,
                None::<&str>,
            )?;
            let dnd_i = MenuItem::with_id(app, "toggle_dnd", "切换勿扰模式", true, None::<&str>)?;
            let settings_i =
                MenuItem::with_id(app, "open_settings", "联动与 AI 设置", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "退出桌宠", true, None::<&str>)?;

            let menu = Menu::with_items(
                app,
                &[
                    &show_i,
                    &chat_i,
                    &fish_i,
                    &mode_i,
                    &dnd_i,
                    &settings_i,
                    &quit_i,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Gemini 异色瞳猫娘桌宠")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_always_on_top(true);
                            let _ = win.set_focus();
                        }
                    }
                    "open_chat"
                    | "feed_fish"
                    | "toggle_render_mode"
                    | "toggle_dnd"
                    | "open_settings" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                        }
                        let _ = app.emit("tray-action", event.id.as_ref());
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_settings,
            save_settings,
            load_notes,
            save_notes,
            update_pet_runtime_state,
            check_agy_status,
            chat_with_ai,
            start_pet_drag
        ])
        .run(tauri::generate_context!())
        .expect("error while running Gemini Desk Pet");
}
