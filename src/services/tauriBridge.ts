import type {
  AgyStatus,
  BridgeEventPayload,
  PetMood,
  PetNote,
  PetSettings,
} from '../types/pet';
import { DEFAULT_SETTINGS } from '../data/dialogue';

const STORAGE_SETTINGS_KEY = 'gemini_pet_settings_v1';
const STORAGE_NOTES_KEY = 'gemini_pet_notes_v1';

export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function loadSettings(): Promise<PetSettings> {
  if (isTauriEnv()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const loaded = await invoke<PetSettings>('load_settings');
      return { ...DEFAULT_SETTINGS, ...loaded };
    } catch (err) {
      console.warn('load_settings failed, falling back to defaults:', err);
    }
  }
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (raw) {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_SETTINGS };
}

export async function saveSettings(settings: PetSettings): Promise<void> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('save_settings', { settings });
    return;
  }
  localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
}

export async function loadNotes(): Promise<PetNote[]> {
  if (isTauriEnv()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<PetNote[]>('load_notes');
    } catch {
      return [];
    }
  }
  try {
    const raw = localStorage.getItem(STORAGE_NOTES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function saveNotes(notes: PetNote[]): Promise<void> {
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('save_notes', { notes });
    return;
  }
  localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(notes));
}

export async function reportPetState(mood: PetMood, interactions: number): Promise<void> {
  if (!isTauriEnv()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('update_pet_runtime_state', { mood, interactions });
  } catch {
    // ignore
  }
}

export async function checkAgyStatus(): Promise<AgyStatus> {
  if (isTauriEnv()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<AgyStatus>('check_agy_status');
    } catch {
      return { available: false, resolvedPath: null, bridgePort: 17890 };
    }
  }
  return { available: false, resolvedPath: null, bridgePort: 17890 };
}

export async function startWindowDrag(): Promise<void> {
  if (!isTauriEnv()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('start_pet_drag');
}

export async function listenDragEnded(handler: () => void): Promise<() => void> {
  if (!isTauriEnv()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen('pet-drag-ended', () => {
    handler();
  });
  return unlisten;
}

export async function listenBridgeEvents(
  handler: (payload: BridgeEventPayload) => void
): Promise<() => void> {
  if (!isTauriEnv()) {
    return () => {};
  }
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<BridgeEventPayload>('pet-bridge-event', (event) => {
    handler(event.payload);
  });
  return unlisten;
}

export async function listenTrayActions(
  handler: (action: string) => void
): Promise<() => void> {
  if (!isTauriEnv()) {
    return () => {};
  }
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<string>('tray-action', (event) => {
    handler(event.payload);
  });
  return unlisten;
}

export async function listenWindowMoved(handler: () => void): Promise<() => void> {
  if (!isTauriEnv()) return () => {};
  const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const unlisten = await getCurrentWebviewWindow().onMoved(() => {
    handler();
  });
  return unlisten;
}

/**
 * 动态像素级鼠标穿透循环（仅在 Tauri 窗口下生效）：
 * - 当鼠标位于任意 UI 面板或猫娘不透明像素区域内时，捕获鼠标；
 * - 位于透明背景区域时，将点击完全穿透给底层 IDE/浏览器。
 */
export function startClickThroughHitTest(
  petCanvasRef: React.RefObject<HTMLCanvasElement>,
  isPixelOpaque: (canvasX: number, canvasY: number) => boolean,
  onGlobalCursor?: (relX: number, relY: number) => void
): () => void {
  if (!isTauriEnv()) {
    return () => {};
  }

  let disposed = false;
  let lastIgnore: boolean | null = null;
  let timerId: number | null = null;

  const tick = async () => {
    if (disposed) return;
    try {
      const [{ getCurrentWebviewWindow }, { cursorPosition }] = await Promise.all([
        import('@tauri-apps/api/webviewWindow'),
        import('@tauri-apps/api/window'),
      ]);
      const win = getCurrentWebviewWindow();
      const [cursor, winPos, scale] = await Promise.all([
        cursorPosition(),
        win.innerPosition(),
        win.scaleFactor(),
      ]);

      const relX = (cursor.x - winPos.x) / scale;
      const relY = (cursor.y - winPos.y) / scale;
      onGlobalCursor?.(relX, relY);

      let interactive = false;

      if (relX >= 0 && relY >= 0 && relX <= window.innerWidth && relY <= window.innerHeight) {
        const el = document.elementFromPoint(relX, relY);
        if (el) {
          if (el.closest('[data-pet-ui="true"]')) {
            interactive = true;
          } else if (petCanvasRef.current && (el === petCanvasRef.current || el.closest('[data-pet-stage="true"]'))) {
            const rect = petCanvasRef.current.getBoundingClientRect();
            const localX = relX - rect.left;
            const localY = relY - rect.top;
            if (localX >= 0 && localY >= 0 && localX <= rect.width && localY <= rect.height) {
              interactive = isPixelOpaque(localX / rect.width, localY / rect.height);
            }
          }
        }
      }

      const shouldIgnore = !interactive;
      if (shouldIgnore !== lastIgnore) {
        lastIgnore = shouldIgnore;
        await win.setIgnoreCursorEvents(shouldIgnore);
      }
    } catch {
      // ignore transient window query errors
    } finally {
      if (!disposed) {
        timerId = window.setTimeout(tick, 45);
      }
    }
  };

  void tick();

  return () => {
    disposed = true;
    if (timerId !== null) {
      window.clearTimeout(timerId);
    }
  };
}
