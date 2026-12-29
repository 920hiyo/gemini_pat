export type PetMood = 'idle' | 'happy' | 'angry' | 'sleepy' | 'dragged';

export type RenderMode = 'live2d_rig' | 'sprite';

export type AiProviderMode =
  | 'antigravity_cli' // 走本机官方 agy -p（人工手动触发，复用个人 Antigravity 订阅额度）
  | 'ollama'          // 零成本本地模型（Ollama OpenAI 兼容接口）
  | 'openai_compat'   // 任意 OpenAI 兼容接口 / 中转 / Gemini OpenAI 端点
  | 'gemini_api'      // Google AI Studio Gemini REST API
  | 'offline';        // 纯本地傲娇猫娘语录（零 Token 消耗）

export interface PetSettings {
  provider: AiProviderMode;
  /** Antigravity CLI 可执行路径，默认 agy */
  agyPath: string;
  /** Antigravity CLI 可选模型别名，留空走默认配置 */
  agyModel: string;
  /** Ollama / OpenAI 兼容地址 */
  apiBaseUrl: string;
  /** API Key（Ollama 和 agy 订阅模式无需填写） */
  apiKey: string;
  /** 模型名称 */
  modelName: string;
  /** 系统人设提示词 */
  systemPrompt: string;
  /** 勿扰模式：开启后静默接收 Hook 事件但不自动弹气泡 */
  dndMode: boolean;
  /** 桌宠缩放比例（0.75 ~ 1.35） */
  petScale: number;
  /** 反重力悬浮幅度 */
  floatEnabled: boolean;
  /** 立绘渲染模式：live2d_rig（实时分件骨骼）或 sprite（经典 5 态立绘） */
  renderMode: RenderMode;
  /** Live2D 模式下是否开启全屏鼠标视线与转头跟随 */
  eyeFollowEnabled: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  mood?: PetMood;
  timestamp: number;
}

export interface PetNote {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
}

export interface BridgeEventPayload {
  source: string;
  event: string;
  mood?: PetMood;
  bubble?: string;
  title?: string;
  toolName?: string;
  silent?: boolean;
}

export interface AgyStatus {
  available: boolean;
  resolvedPath: string | null;
  bridgePort: number;
}

/** 预留可插拔渲染器接口（后续可无缝替换为分层骨骼或 Live2D 渲染器） */
export interface PetRendererProps {
  mood: PetMood;
  scale: number;
  floatEnabled: boolean;
  isDragging: boolean;
  isThinking: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  onClick: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onDoubleClick: () => void;
  onContextMenu: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  canvasRef: React.RefObject<HTMLCanvasElement>;
}
