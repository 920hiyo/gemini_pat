import type { ChatMessage, PetMood, PetSettings } from '../types/pet';
import { buildOfflineReply } from '../data/dialogue';
import { isTauriEnv } from './tauriBridge';

export interface AiChatResponse {
  reply: string;
  mood: PetMood;
  providerLabel: string;
}

function inferMoodFromText(text: string): PetMood {
  if (/门都没有|焊死|报错|错误|警告|气死|笨蛋|别|不行/.test(text)) {
    return 'angry';
  }
  if (/好困|睡觉|晚安|打盹|休息/.test(text)) {
    return 'sleepy';
  }
  if (/♡|开心|舒服|太好了|成功|完成|小鱼干|哈哈|喜欢|加油/.test(text)) {
    return 'happy';
  }
  return 'idle';
}

export async function sendAiChat(
  userText: string,
  history: ChatMessage[],
  settings: PetSettings
): Promise<AiChatResponse> {
  if (settings.provider === 'offline') {
    const res = buildOfflineReply(userText);
    return { ...res, providerLabel: '本地语录' };
  }

  // 在 Tauri 桌面端，所有模式均通过 Rust 后端执行（无 CORS 限制，且可调用本机 agy 订阅 CLI）
  if (isTauriEnv()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const recentHistory = history
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.text }));

    const reply = await invoke<string>('chat_with_ai', {
      request: {
        message: userText,
        history: recentHistory,
        settings,
      },
    });

    const labelMap: Record<PetSettings['provider'], string> = {
      antigravity_cli: 'Antigravity 订阅 CLI',
      ollama: '本地 Ollama',
      openai_compat: 'OpenAI 兼容接口',
      gemini_api: 'Gemini API',
      offline: '本地语录',
    };

    return {
      reply: reply.trim(),
      mood: inferMoodFromText(reply),
      providerLabel: labelMap[settings.provider],
    };
  }

  // 浏览器预览模式下的直接调用支持（Ollama / OpenAI 兼容 / Gemini REST）
  if (settings.provider === 'antigravity_cli') {
    return {
      reply:
        '……哼！浏览器预览模式没法直接调用本机 `agy` 命令行，用 Docker 编译出 Windows 桌宠 `.exe` 运行后，就能直接用你的 Antigravity 订阅额度跟我聊天啦！',
      mood: 'idle',
      providerLabel: '预览提示',
    };
  }

  if (settings.provider === 'ollama' || settings.provider === 'openai_compat') {
    const base = settings.apiBaseUrl.replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (settings.apiKey.trim()) {
      headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
    }

    const messages = [
      { role: 'system', content: settings.systemPrompt },
      ...history
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.text })),
      { role: 'user', content: userText },
    ];

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: settings.modelName || 'qwen2.5:7b',
        messages,
        temperature: 0.8,
      }),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${await res.text()}`);
    }

    const json = await res.json();
    const reply = String(json?.choices?.[0]?.message?.content || '……喵？接口没有返回文本呢。');
    return {
      reply: reply.trim(),
      mood: inferMoodFromText(reply),
      providerLabel: settings.provider === 'ollama' ? '本地 Ollama' : 'OpenAI 兼容接口',
    };
  }

  if (settings.provider === 'gemini_api') {
    if (!settings.apiKey.trim()) {
      throw new Error('请先在设置中填写 Gemini API Key，或切换到 Antigravity 订阅 CLI / 本地 Ollama 模式。');
    }
    const model = settings.modelName || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.apiKey.trim())}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: settings.systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userText }] }],
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini API HTTP ${res.status}: ${await res.text()}`);
    }
    const json = await res.json();
    const reply = String(json?.candidates?.[0]?.content?.parts?.[0]?.text || '……喵？没有收到回复。');
    return {
      reply: reply.trim(),
      mood: inferMoodFromText(reply),
      providerLabel: 'Gemini API',
    };
  }

  const fallback = buildOfflineReply(userText);
  return { ...fallback, providerLabel: '本地语录' };
}
