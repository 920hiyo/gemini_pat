import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BridgeEventPayload,
  ChatMessage,
  PetMood,
  PetNote,
  PetSettings,
} from './types/pet';
import {
  DEFAULT_SETTINGS,
  PET_DIALOGUES,
  getTimeGreeting,
  pickRandom,
} from './data/dialogue';
import {
  isTauriEnv,
  listenBridgeEvents,
  listenDragEnded,
  listenTrayActions,
  loadNotes,
  loadSettings,
  reportPetState,
  saveNotes,
  saveSettings,
  startClickThroughHitTest,
  startWindowDrag,
} from './services/tauriBridge';
import { sendAiChat } from './services/aiClient';
import { SpriteRenderer, type SpriteRendererHandle } from './components/SpriteRenderer';
import { Live2DRigRenderer } from './components/Live2DRigRenderer';
import { ParticleLayer, type ParticleLayerHandle } from './components/ParticleLayer';
import { SpeechBubble } from './components/SpeechBubble';
import { ChatPanel } from './components/ChatPanel';
import { SettingsModal } from './components/SettingsModal';
import { PreviewToolbar } from './components/PreviewToolbar';

const IDLE_SLEEP_MS = 180_000; // 3 分钟无交互进入打盹模式

export const App: React.FC = () => {
  const [mood, setMood] = useState<PetMood>('idle');
  const [bubble, setBubble] = useState<{ text: string; title?: string; visible: boolean }>({
    text: '',
    visible: false,
  });
  const [settings, setSettings] = useState<PetSettings>(DEFAULT_SETTINGS);
  const [chatOpen, setChatOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: '这次，也和你在一起 ♡ 双击我可以随时打开陪伴舱，或者直接用 Antigravity 联动我哦~',
      mood: 'happy',
      timestamp: Date.now(),
    },
  ]);
  const [notes, setNotes] = useState<PetNote[]>([]);

  const petCanvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<SpriteRendererHandle>(null);
  const particlesRef = useRef<ParticleLayerHandle>(null);
  const gazeRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isTalking, setIsTalking] = useState(false);
  const talkTimerRef = useRef<number | null>(null);

  const bubbleTimerRef = useRef<number | null>(null);
  const moodRevertTimerRef = useRef<number | null>(null);
  const sleepTimerRef = useRef<number | null>(null);
  const isDraggingRef = useRef<boolean>(false);
  const lastDragEndTsRef = useRef<number>(0);
  const pokeStreakRef = useRef<{ count: number; lastTs: number }>({ count: 0, lastTs: 0 });
  const interactionsRef = useRef<number>(0);
  const settingsRef = useRef<PetSettings>(settings);
  settingsRef.current = settings;

  const showBubble = useCallback((text: string, durationMs = 5200, title?: string) => {
    if (!text) return;
    setBubble({ text, title, visible: true });
    // 气泡弹起时同步触发一段自然口型动画
    const talkMs = Math.min(3400, Math.max(900, text.length * 95));
    setIsTalking(true);
    if (talkTimerRef.current !== null) {
      window.clearTimeout(talkTimerRef.current);
    }
    talkTimerRef.current = window.setTimeout(() => {
      setIsTalking(false);
    }, talkMs);

    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
    }
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubble((prev) => ({ ...prev, visible: false }));
    }, durationMs);
  }, []);

  const resetSleepTimer = useCallback(() => {
    if (sleepTimerRef.current !== null) {
      window.clearTimeout(sleepTimerRef.current);
    }
    sleepTimerRef.current = window.setTimeout(() => {
      setMood('sleepy');
      if (!settingsRef.current.dndMode) {
        showBubble(pickRandom(PET_DIALOGUES.sleepy), 4500);
      }
    }, IDLE_SLEEP_MS);
  }, [showBubble]);

  const setMoodTemporary = useCallback(
    (nextMood: PetMood, revertAfterMs?: number) => {
      // 拖拽期间保持被拎起表情，避免外部定时器或事件提前切回
      if (isDraggingRef.current && nextMood !== 'dragged') {
        return;
      }
      setMood(nextMood);
      if (moodRevertTimerRef.current !== null) {
        window.clearTimeout(moodRevertTimerRef.current);
        moodRevertTimerRef.current = null;
      }
      if (revertAfterMs && nextMood !== 'sleepy' && nextMood !== 'dragged') {
        moodRevertTimerRef.current = window.setTimeout(() => {
          if (!isDraggingRef.current) {
            setMood('idle');
          }
        }, revertAfterMs);
      }
      interactionsRef.current += 1;
      void reportPetState(nextMood, interactionsRef.current);
      resetSleepTimer();
    },
    [resetSleepTimer]
  );

  const finishDrag = useCallback(() => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    lastDragEndTsRef.current = Date.now();
    setIsDragging(false);
    rendererRef.current?.triggerSquish(0.5);
    setMoodTemporary('idle', 2500);
    showBubble(pickRandom(PET_DIALOGUES.dragEnd), 3200);
  }, [setMoodTemporary, showBubble]);

  // 处理来自 Antigravity Hooks / MCP 的实时事件
  const handleBridgeEvent = useCallback(
    (payload: BridgeEventPayload) => {
      const nextMood: PetMood = payload.mood ?? 'idle';

      if (payload.event === 'thinking' || payload.event === 'tool_start') {
        setIsThinking(true);
      } else if (
        payload.event === 'turn_done' ||
        payload.event === 'turn_error' ||
        payload.event === 'turn_canceled' ||
        payload.event === 'tool_error'
      ) {
        setIsThinking(false);
      }

      if (nextMood === 'angry') {
        particlesRef.current?.burst('anger', 6);
        setMoodTemporary('angry', 6500);
      } else if (nextMood === 'happy') {
        particlesRef.current?.burst('heart', 7);
        setMoodTemporary('happy', 6000);
      } else {
        setMoodTemporary(nextMood, payload.event === 'thinking' ? undefined : 4500);
      }

      rendererRef.current?.triggerSquish(0.45);

      if (payload.bubble && !payload.silent && !settingsRef.current.dndMode) {
        showBubble(payload.bubble, 6200, payload.title);
      }
    },
    [setMoodTemporary, showBubble]
  );

  // 初始化设置、便签、问候语及 Tauri 监听器
  useEffect(() => {
    void loadSettings().then(setSettings);
    void loadNotes().then(setNotes);

    const greeting = getTimeGreeting();
    setMoodTemporary(greeting.mood, greeting.mood === 'sleepy' ? undefined : 5500);
    showBubble(greeting.text, 5500);

    let cleanupBridge = () => {};
    let cleanupTray = () => {};
    let cleanupDragEnded = () => {};

    void listenBridgeEvents(handleBridgeEvent).then((fn) => {
      cleanupBridge = fn;
    });

    void listenTrayActions((action) => {
      if (action === 'open_chat') {
        setChatOpen(true);
        setSettingsOpen(false);
      } else if (action === 'open_settings') {
        setSettingsOpen(true);
        setChatOpen(false);
      } else if (action === 'toggle_dnd') {
        setSettings((prev) => {
          const next = { ...prev, dndMode: !prev.dndMode };
          void saveSettings(next);
          showBubble(next.dndMode ? '已开启勿扰模式，本喵乖乖安静待机~' : '勿扰已关闭，本喵满血复活！', 3500);
          return next;
        });
      } else if (action === 'feed_fish') {
        particlesRef.current?.burst('heart', 9);
        rendererRef.current?.triggerSquish(0.6);
        setMoodTemporary('happy', 5500);
        showBubble(pickRandom(PET_DIALOGUES.feedFish), 4800);
      } else if (action === 'toggle_render_mode') {
        setSettings((prev) => {
          const nextMode: PetSettings['renderMode'] =
            prev.renderMode === 'live2d_rig' ? 'sprite' : 'live2d_rig';
          const next = { ...prev, renderMode: nextMode };
          void saveSettings(next);
          showBubble(
            nextMode === 'live2d_rig'
              ? '已切换到 Live2D 实时骨骼模式，本喵会盯着你哦~✦'
              : '已切换到经典 5 态整图立绘模式~',
            3600
          );
          return next;
        });
      }
    }).then((fn) => {
      cleanupTray = fn;
    });

    void listenDragEnded(() => {
      finishDrag();
    }).then((fn) => {
      cleanupDragEnded = fn;
    });

    const updateGazeFromRel = (relX: number, relY: number) => {
      const canvas = petCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      // 头部中心位于角色画布上方约 34% 处
      const headX = rect.left + rect.width * 0.5;
      const headY = rect.top + rect.height * 0.34;
      const nx = Math.max(-1, Math.min(1, (relX - headX) / 260));
      const ny = Math.max(-1, Math.min(1, (headY - relY) / 220));
      gazeRef.current = { x: nx, y: ny };
    };

    const onBrowserPointerMove = (e: PointerEvent) => {
      updateGazeFromRel(e.clientX, e.clientY);
    };
    if (!isTauriEnv()) {
      window.addEventListener('pointermove', onBrowserPointerMove);
    }

    const stopHitTest = startClickThroughHitTest(
      petCanvasRef,
      (nx, ny) => (rendererRef.current ? rendererRef.current.isPixelOpaque(nx, ny) : true),
      updateGazeFromRel
    );

    return () => {
      cleanupBridge();
      cleanupTray();
      cleanupDragEnded();
      stopHitTest();
      if (!isTauriEnv()) {
        window.removeEventListener('pointermove', onBrowserPointerMove);
      }
      if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current);
      if (talkTimerRef.current !== null) window.clearTimeout(talkTimerRef.current);
      if (moodRevertTimerRef.current !== null) window.clearTimeout(moodRevertTimerRef.current);
      if (sleepTimerRef.current !== null) window.clearTimeout(sleepTimerRef.current);
    };
  }, [finishDrag, handleBridgeEvent, setMoodTemporary, showBubble]);

  // 鼠标拖拽（超过 6px 阈值即切换被拎起表情，并持续保持直到物理左键真正松开）
  const handlePetPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    setMenuOpen(false);
    const startX = e.clientX;
    const startY = e.clientY;
    let startedDrag = false;

    const onMove = (ev: PointerEvent) => {
      const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (!startedDrag && dist > 6) {
        startedDrag = true;
        window.removeEventListener('pointermove', onMove);

        // 清除所有可能覆盖拖拽表情的旧定时器（欢迎语、摸头、打盹定时器等）
        if (moodRevertTimerRef.current !== null) {
          window.clearTimeout(moodRevertTimerRef.current);
          moodRevertTimerRef.current = null;
        }
        if (sleepTimerRef.current !== null) {
          window.clearTimeout(sleepTimerRef.current);
          sleepTimerRef.current = null;
        }

        isDraggingRef.current = true;
        setIsDragging(true);
        setMood('dragged');
        showBubble(pickRandom(PET_DIALOGUES.dragStart), 2600);

        if (isTauriEnv()) {
          window.removeEventListener('pointerup', onUp);
          // 等待一帧让 dragged 表情完成渲染后再进入系统原生窗口拖拽
          window.requestAnimationFrame(() => {
            if (isDraggingRef.current) {
              void startWindowDrag().catch(() => {
                finishDrag();
              });
            }
          });
        }
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (startedDrag && !isTauriEnv()) {
        finishDrag();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // 单击互动：点头部摸头撒娇；连点身体触发炸毛吐槽！
  const handlePetClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isDraggingRef.current || Date.now() - lastDragEndTsRef.current < 260) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = (e.clientY - rect.top) / rect.height;
    rendererRef.current?.triggerSquish(0.55);

    if (relY < 0.44) {
      // 摸头区域
      pokeStreakRef.current.count = 0;
      particlesRef.current?.burst('heart', 7);
      setMoodTemporary('happy', 5000);
      showBubble(pickRandom(PET_DIALOGUES.petHead), 4500);
      return;
    }

    const now = Date.now();
    if (now - pokeStreakRef.current.lastTs < 2400) {
      pokeStreakRef.current.count += 1;
    } else {
      pokeStreakRef.current.count = 1;
    }
    pokeStreakRef.current.lastTs = now;

    if (pokeStreakRef.current.count >= 3) {
      pokeStreakRef.current.count = 0;
      particlesRef.current?.burst('anger', 6);
      setMoodTemporary('angry', 5200);
      showBubble(pickRandom(PET_DIALOGUES.angryPoke), 4800);
    } else {
      particlesRef.current?.burst('star', 4);
      setMoodTemporary('idle', 3800);
      showBubble(pickRandom(PET_DIALOGUES.poke), 3800);
    }
  };

  const handleFeedFish = () => {
    setMenuOpen(false);
    particlesRef.current?.burst('heart', 9);
    rendererRef.current?.triggerSquish(0.65);
    setMoodTemporary('happy', 5500);
    showBubble(pickRandom(PET_DIALOGUES.feedFish), 4800);
  };

  const handleSendChat = async (text: string) => {
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
      timestamp: Date.now(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setIsSending(true);
    setIsThinking(true);
    setMood('idle');

    try {
      const res = await sendAiChat(text, nextHistory, settings);
      const replyMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: res.reply,
        mood: res.mood,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, replyMsg]);
      setMoodTemporary(res.mood, 6500);
      particlesRef.current?.burst(res.mood === 'angry' ? 'anger' : 'heart', 5);
      showBubble(res.reply.slice(0, 80), 6000, res.providerLabel);
    } catch (err) {
      const errText = err instanceof Error ? err.message : String(err);
      const failMsg: ChatMessage = {
        id: `e-${Date.now()}`,
        role: 'system',
        text: `调用失败：${errText}`,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, failMsg]);
      setMoodTemporary('angry', 5000);
      particlesRef.current?.burst('anger', 5);
      showBubble('门都没有！刚才连接 AI 出错了，点设置检查一下吧~', 5500);
    } finally {
      setIsSending(false);
      setIsThinking(false);
    }
  };

  const handleSaveSettings = (next: PetSettings) => {
    setSettings(next);
    void saveSettings(next);
    showBubble('设置已保存，反重力核心同步完成~✦', 3600);
  };

  const handleAddNote = (text: string) => {
    const next: PetNote[] = [
      { id: `n-${Date.now()}`, text, done: false, createdAt: Date.now() },
      ...notes,
    ];
    setNotes(next);
    void saveNotes(next);
  };

  const handleToggleNote = (id: string) => {
    const next = notes.map((n) => (n.id === id ? { ...n, done: !n.done } : n));
    setNotes(next);
    void saveNotes(next);
  };

  const handleDeleteNote = (id: string) => {
    const next = notes.filter((n) => n.id !== id);
    setNotes(next);
    void saveNotes(next);
  };

  const stageSize = Math.round(280 * settings.petScale);
  const previewMode = !isTauriEnv();

  return (
    <div className={`app-shell ${previewMode ? 'browser-preview' : ''}`}>
      {previewMode && (
        <PreviewToolbar
          currentMood={mood}
          renderMode={settings.renderMode}
          onToggleRenderMode={(mode) => {
            const next = { ...settings, renderMode: mode };
            setSettings(next);
            void saveSettings(next);
          }}
          onSelectMood={(m) => {
            setMood(m);
            rendererRef.current?.triggerSquish(0.45);
          }}
          onSimulateBridgeEvent={handleBridgeEvent}
        />
      )}

      <div className="workspace-stack">
        <div className="drawer-slot">
          <ChatPanel
            open={chatOpen}
            messages={messages}
            notes={notes}
            settings={settings}
            isSending={isSending}
            onSend={handleSendChat}
            onAddNote={handleAddNote}
            onToggleNote={handleToggleNote}
            onDeleteNote={handleDeleteNote}
            onOpenSettings={() => {
              setChatOpen(false);
              setSettingsOpen(true);
            }}
            onClose={() => setChatOpen(false)}
          />
          <SettingsModal
            open={settingsOpen}
            settings={settings}
            onSave={handleSaveSettings}
            onClose={() => setSettingsOpen(false)}
          />
        </div>

        <div className="pet-anchor">
          <SpeechBubble
            text={bubble.text}
            title={bubble.title}
            mood={mood}
            visible={bubble.visible}
            onDismiss={() => setBubble((prev) => ({ ...prev, visible: false }))}
          />

          <div className="pet-stage-box" style={{ width: stageSize, height: stageSize }}>
            {settings.renderMode === 'live2d_rig' ? (
              <Live2DRigRenderer
                ref={rendererRef}
                canvasRef={petCanvasRef}
                gazeRef={gazeRef}
                mood={mood}
                scale={settings.petScale}
                floatEnabled={settings.floatEnabled}
                eyeFollowEnabled={settings.eyeFollowEnabled}
                isDragging={isDragging}
                isThinking={isThinking}
                isTalking={isTalking}
                onContinuousPat={() => {
                  particlesRef.current?.burst('heart', 3);
                  resetSleepTimer();
                }}
                onPointerDown={handlePetPointerDown}
                onClick={handlePetClick}
                onDoubleClick={() => {
                  setSettingsOpen(false);
                  setMenuOpen(false);
                  setChatOpen((v) => !v);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenuOpen((v) => !v);
                }}
              />
            ) : (
              <SpriteRenderer
                ref={rendererRef}
                canvasRef={petCanvasRef}
                mood={mood}
                scale={settings.petScale}
                floatEnabled={settings.floatEnabled}
                isDragging={isDragging}
                isThinking={isThinking}
                onPointerDown={handlePetPointerDown}
                onClick={handlePetClick}
                onDoubleClick={() => {
                  setSettingsOpen(false);
                  setMenuOpen(false);
                  setChatOpen((v) => !v);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenuOpen((v) => !v);
                }}
              />
            )}
            <ParticleLayer
              ref={particlesRef}
              mood={mood}
              isThinking={isThinking}
              size={stageSize}
            />

            {/* 快捷悬浮胶囊按钮（右键或悬停显示） */}
            <div
              className={`quick-dock ${menuOpen ? 'pinned' : ''}`}
              data-pet-ui="true"
            >
              <button type="button" onClick={handleFeedFish} title="投喂小鱼干">
                🐟
              </button>
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setMenuOpen(false);
                  setChatOpen((v) => !v);
                }}
                title="打开 AI 陪伴舱 / 便签"
              >
                💬
              </button>
              <button
                type="button"
                onClick={() => {
                  setChatOpen(false);
                  setMenuOpen(false);
                  setSettingsOpen((v) => !v);
                }}
                title="设置与反重力联动"
              >
                ⚙
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
